import { describe, it, expect, beforeEach } from 'vitest';
import { AiRateLimiter } from '../services/ai/rateLimiter.js';
import { AiResultCache } from '../services/ai/aiCache.js';
import {
  callGemini,
  callGroq,
  callOpenRouter,
  getProviderCandidates,
  runAiChangeAnalysis,
  SYSTEM_INSTRUCTION
} from '../services/ai/aiAnalysisService.js';
import { countInputTokens, getModelBudget } from '../services/ai/tokenBudget.js';
import { PROMPT_VERSION, SCHEMA_VERSION } from '../services/ai/contextBuilder.js';
import { redactSecrets } from '../utils/secretRedactor.js';
import { env } from '../config/env.js';

function makeContext(overrides = {}) {
  return {
    project: { _id: 'proj_1', name: 'Acme Commerce Demo' },
    changedService: {
      _id: 'svc_id',
      name: 'Identity Service',
      criticality: 'Critical',
      environment: 'Production',
      technology: 'Node.js'
    },
    title: 'Update token response contract',
    changeDescription: 'Rename user_id to subject_id in token response payload.',
    inputSnapshot: {
      apiChangeNotes: 'POST /v2/tokens/issue returns subject_id.',
      runbookExcerpts: [
        {
          runbookId: 'rb_1',
          title: 'Identity Token Contract',
          excerpt: 'Order Service reads user_id from token body.',
          updatedAt: new Date('2026-01-01T00:00:00Z')
        }
      ],
      testEvidence: 'Ran unit and integration contract tests for Identity Service.',
      deploymentNotes: 'Staged rollout with canary verification.',
      rollbackNotes: 'Revert deployment to v2.4.1.'
    },
    impactResult: {
      changedService: { id: 'svc_id', name: 'Identity Service', criticality: 'Critical' },
      directDependents: [
        {
          id: 'svc_order',
          name: 'Order Service',
          criticality: 'Critical',
          dependencyType: 'auth',
          path: ['Order Service', 'Identity Service']
        }
      ],
      indirectDependents: [
        {
          id: 'svc_web',
          name: 'Storefront',
          criticality: 'High',
          depth: 2,
          path: ['Storefront', 'Order Service', 'Identity Service']
        }
      ],
      totalAffectedCount: 2,
      cycleDetected: false
    },
    deterministicChecks: {
      completenessScore: 100,
      missingEvidence: [],
      documentationWarnings: [],
      passedChecks: ['All passed']
    },
    ...overrides
  };
}

const VALID_PAYLOAD = JSON.stringify({
  summary: 'Renaming token fields introduces a breaking change for Order Service.',
  overallRisk: 'high',
  findings: [
    {
      title: 'Token contract mismatch with Order Service',
      severity: 'high',
      category: 'documentation',
      explanation: 'Order Service reads user_id which is being renamed.',
      evidence: [
        {
          sourceType: 'runbook',
          sourceId: 'rb_1',
          excerpt: 'Order Service reads user_id from token body.'
        }
      ],
      recommendation: 'Support both fields during migration.'
    }
  ],
  reviewChecklist: ['Verify Order Service integration tests'],
  limitations: ['Static context only']
});

describe('Phase 2 & 3 — AI Service Reliability & Cache Correctness', () => {
  beforeEach(() => {
    env.openrouterApiKey = ['sk-or-v1-', 'testkey1234567890'].join('');
    env.openrouterModel = 'scaledown/toolcall-fast:free';
    env.openrouterFallbackModel = '';
    env.groqApiKey = '';
    env.groqModel = 'openai/gpt-oss-120b';
    env.groqFallbackModel = '';
    env.geminiApiKey = '';
    env.aiProvider = 'openrouter';
  });

  it('enforces rolling-window RPM/TPM boundaries without fixed-minute boundary bursts', async () => {
    let fakeNow = 59_500; // 500ms before minute boundary 60_000
    const limiter = new AiRateLimiter({
      maxConcurrent: 5,
      maxRequestsPerMinute: 2,
      maxTokensPerMinute: 1000,
      useMongoStore: false,
      nowFn: () => fakeNow
    });

    await limiter.schedule(300, async () => ({ actualTotalTokens: 300 }));
    fakeNow = 60_100; // Crossed calendar minute boundary (:00.1), only 600ms elapsed
    await limiter.schedule(300, async () => ({ actualTotalTokens: 300 }));

    // 3rd request within rolling 60s MUST be rejected even though minute rolled over
    await expect(
      limiter.schedule(200, async () => ({ actualTotalTokens: 200 }))
    ).rejects.toMatchObject({ code: 'LOCAL_RATE_LIMIT' });

    // Advance past 59_500 + 60_000 = 119_500 so first request ages out
    fakeNow = 119_600;
    const third = await limiter.schedule(200, async () => ({ actualTotalTokens: 450 }));
    expect(third.actualTotalTokens).toBe(450);

    // Advance past 60_100 + 60_000 = 120_100 so only `third` (reconciled to 450 tokens) remains
    fakeNow = 120_200;
    await expect(
      limiter.schedule(600, async () => ({ actualTotalTokens: 600 }))
    ).rejects.toMatchObject({ code: 'LOCAL_TOKEN_LIMIT' });
  });

  it('enforces concurrency lease expiry, ownership, and safe release', async () => {
    let fakeNow = 1000;
    const limiter = new AiRateLimiter({
      maxConcurrent: 1,
      maxRequestsPerMinute: 10,
      maxTokensPerMinute: 10000,
      useMongoStore: false,
      leaseTtlMs: 200,
      nowFn: () => fakeNow
    });

    const lease1 = await limiter.acquireLease({ ownerId: 'worker-A', leaseTtlMs: 200 });
    expect(limiter.activeLeases.size).toBe(1);

    // Advance time past lease1 expiry (1000 + 250 > 1200)
    fakeNow = 1250;
    const lease2 = await limiter.acquireLease({ ownerId: 'worker-B', leaseTtlMs: 500 });
    expect(lease2.ownerId).toBe('worker-B');
    expect(limiter.activeLeases.size).toBe(1);

    // Stale worker-A releasing expired lease1 MUST NOT release worker-B's lease2
    const releasedStale = await lease1.release();
    expect(releasedStale).toBe(false);
    expect(limiter.activeLeases.has(lease2.leaseId)).toBe(true);

    // Wrong owner cannot release lease2 either
    const releasedWrongOwner = await limiter.releaseLease({
      leaseId: lease2.leaseId,
      ownerId: 'worker-A'
    });
    expect(releasedWrongOwner).toBe(false);

    // Proper owner releases lease2 cleanly
    const releasedOwner = await lease2.release();
    expect(releasedOwner).toBe(true);
    expect(limiter.activeLeases.size).toBe(0);
  });

  it('reconciles reserved tokens back to 0 when provider call fails without usage', async () => {
    let fakeNow = 10_000;
    const limiter = new AiRateLimiter({
      maxConcurrent: 2,
      maxRequestsPerMinute: 10,
      maxTokensPerMinute: 1000,
      useMongoStore: false,
      nowFn: () => fakeNow
    });

    await expect(
      limiter.schedule(800, async () => {
        const err = new Error('Timed out');
        err.name = 'AbortError';
        throw err;
      })
    ).rejects.toThrow('Timed out');

    // Reserved 800 tokens were refunded on failure so a subsequent 800-token call succeeds
    const snap = limiter.getWindowSnapshot(fakeNow);
    expect(snap.requestsInWindow).toBe(1);
    expect(snap.tokensInWindow).toBe(0);

    const ok = await limiter.schedule(800, async () => ({ actualTotalTokens: 420 }));
    expect(ok.actualTotalTokens).toBe(420);
    expect(limiter.getWindowSnapshot(fakeNow).tokensInWindow).toBe(420);
  });

  it('cancels underlying provider requests on timeout for both OpenRouter and Gemini', async () => {
    let openrouterAborted = false;
    await expect(
      callOpenRouter('{"a":1}', 'scaledown/toolcall-fast:free', {
        maxOutputTokens: 200,
        timeoutMs: 25,
        fetchImpl: (_url, opts) =>
          new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => {
              openrouterAborted = true;
              const e = new Error('Aborted');
              e.name = 'AbortError';
              reject(e);
            });
          })
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(openrouterAborted).toBe(true);

    let geminiAborted = false;
    const mockGeminiClient = {
      models: {
        generateContent: ({ config }) =>
          new Promise((_resolve, reject) => {
            config.abortSignal.addEventListener('abort', () => {
              geminiAborted = true;
              const e = new Error('Aborted by signal');
              e.name = 'AbortError';
              reject(e);
            });
          })
      }
    };

    await expect(
      callGemini('{"a":1}', 'gemini-2.5-flash', {
        maxOutputTokens: 200,
        timeoutMs: 25,
        geminiClient: mockGeminiClient
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(geminiAborted).toBe(true);
  });

  it('counts tokens using provider-specific payload structure (tool schema vs systemInstruction)', async () => {
    const packetJson = JSON.stringify({ title: 'Test', change: 'Update JWT' });

    const toolModelCount = await countInputTokens({
      provider: 'openrouter',
      model: 'scaledown/toolcall-fast:free',
      systemInstruction: SYSTEM_INSTRUCTION,
      packetJson
    });

    const plainModelCount = await countInputTokens({
      provider: 'openrouter',
      model: 'openrouter/free',
      systemInstruction: SYSTEM_INSTRUCTION,
      packetJson
    });

    expect(toolModelCount.method).toBe('openrouter_payload_estimate');
    // Toolcall model includes full JSON tool schema, so token estimate is significantly higher
    expect(toolModelCount.tokens).toBeGreaterThan(plainModelCount.tokens + 100);

    let seenCountArgs = null;
    const geminiCount = await countInputTokens({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      systemInstruction: SYSTEM_INSTRUCTION,
      packetJson,
      geminiClient: {
        models: {
          countTokens: async (args) => {
            seenCountArgs = args;
            return { totalTokens: 321 };
          }
        }
      }
    });

    expect(geminiCount).toEqual({ tokens: 321, method: 'gemini_sdk' });
    expect(seenCountArgs.contents).toBe(`Analyze:\n${packetJson}`);
    expect(seenCountArgs.config.systemInstruction).toBe(SYSTEM_INSTRUCTION);
  });

  it('applies model-specific input/output budgets when falling back between models', async () => {
    env.openrouterFallbackModel = 'openrouter/free';
    const seenBudgets = [];

    const res = await runAiChangeAnalysis(makeContext(), {
      cache: new AiResultCache({ ttlSeconds: 0 }),
      limiter: new AiRateLimiter({ maxConcurrent: 2, maxRequestsPerMinute: 10, maxTokensPerMinute: 50000, useMongoStore: false }),
      maxRetries: 0,
      maxInputTokens: 3500,
      maxOutputTokens: 900,
      modelBudgets: {
        'openrouter:scaledown/toolcall-fast:free': { maxInputTokens: 3500, maxOutputTokens: 900 },
        'openrouter:openrouter/free': { maxInputTokens: 2100, maxOutputTokens: 650 }
      },
      providerCallOverride: async (_packet, opts) => {
        seenBudgets.push({ model: opts.model, maxInputTokens: opts.maxInputTokens, maxOutputTokens: opts.maxOutputTokens });
        if (opts.model === 'scaledown/toolcall-fast:free') {
          const err = new Error('Temporary 503');
          err.status = 503;
          throw err;
        }
        return { rawText: VALID_PAYLOAD, usage: { inputTokens: 120, outputTokens: 70 } };
      }
    });

    expect(res.status).toBe('completed');
    expect(seenBudgets).toEqual([
      { model: 'scaledown/toolcall-fast:free', maxInputTokens: 3500, maxOutputTokens: 900 },
      { model: 'openrouter/free', maxInputTokens: 2100, maxOutputTokens: 650 }
    ]);
    expect(getModelBudget('openrouter', 'openrouter/free')).toEqual({
      maxInputTokens: 2800,
      maxOutputTokens: 800
    });
  });

  it('does not retry or blindly fall back on auth errors, invalid requests, or same-provider quota exhaustion', async () => {
    env.openrouterFallbackModel = 'openrouter/free';

    // 1. Auth error (401): 0 retries, 0 fallback calls
    let authAttempts = 0;
    const authRes = await runAiChangeAnalysis(makeContext(), {
      cache: new AiResultCache({ ttlSeconds: 0 }),
      limiter: new AiRateLimiter({ useMongoStore: false }),
      maxRetries: 2,
      providerCallOverride: async () => {
        authAttempts += 1;
        const err = new Error('Invalid API key');
        err.status = 401;
        throw err;
      }
    });
    expect(authRes.status).toBe('failed');
    expect(authRes.metrics.errorCategory).toBe('auth_error');
    expect(authAttempts).toBe(1);

    // 2. Invalid request (400): 0 retries, 0 fallback calls
    let invalidAttempts = 0;
    const invalidRes = await runAiChangeAnalysis(makeContext(), {
      cache: new AiResultCache({ ttlSeconds: 0 }),
      limiter: new AiRateLimiter({ useMongoStore: false }),
      maxRetries: 2,
      providerCallOverride: async () => {
        invalidAttempts += 1;
        const err = new Error('Bad request schema');
        err.status = 400;
        throw err;
      }
    });
    expect(invalidRes.status).toBe('failed');
    expect(invalidRes.metrics.errorCategory).toBe('invalid_request');
    expect(invalidAttempts).toBe(1);

    // 3. OpenRouter quota exhaustion: does NOT retry AND does NOT fall back to another OpenRouter model
    const triedModels = [];
    const quotaRes = await runAiChangeAnalysis(makeContext(), {
      cache: new AiResultCache({ ttlSeconds: 0 }),
      limiter: new AiRateLimiter({ useMongoStore: false }),
      maxRetries: 2,
      providerCallOverride: async (_pkt, { model }) => {
        triedModels.push(model);
        const err = new Error('Insufficient_quota: credits exhausted');
        err.status = 429;
        throw err;
      }
    });
    expect(quotaRes.status).toBe('failed');
    expect(quotaRes.metrics.errorCategory).toBe('quota_exhausted');
    expect(triedModels).toEqual(['scaledown/toolcall-fast:free']);

    // 4. Cross-provider fallback IS allowed if a separate provider (Gemini) is configured
    env.geminiApiKey = ['AIza', 'SyTestCrossProviderKey1234567890'].join('');
    const crossModels = [];
    const crossRes = await runAiChangeAnalysis(makeContext(), {
      cache: new AiResultCache({ ttlSeconds: 0 }),
      limiter: new AiRateLimiter({ useMongoStore: false }),
      maxRetries: 2,
      providerCallOverride: async (_pkt, { provider, model }) => {
        crossModels.push(`${provider}:${model}`);
        if (provider === 'openrouter') {
          const err = new Error('Insufficient_quota: credits exhausted');
          err.status = 429;
          throw err;
        }
        return { rawText: VALID_PAYLOAD, usage: { inputTokens: 100, outputTokens: 50 } };
      }
    });
    expect(crossRes.status).toBe('completed');
    expect(crossModels).toEqual([
      'openrouter:scaledown/toolcall-fast:free',
      'gemini:gemini-2.5-flash'
    ]);
  });

  it('releases concurrency slot between retry backoffs and prevents duplicate concurrent calls under single-flight', async () => {
    const cache = new AiResultCache({ ttlSeconds: 60 });
    const limiter = new AiRateLimiter({
      maxConcurrent: 1,
      maxRequestsPerMinute: 10,
      maxTokensPerMinute: 50000,
      useMongoStore: false
    });

    let callCount = 0;
    const providerCall = async () => {
      callCount += 1;
      if (callCount === 1) {
        const err = new Error('Rate limit');
        err.status = 429;
        err.retryAfterMs = 20;
        throw err;
      }
      await new Promise((r) => setTimeout(r, 20));
      return { rawText: VALID_PAYLOAD, usage: { inputTokens: 90, outputTokens: 60 } };
    };

    const ctx = makeContext();
    const [r1, r2] = await Promise.all([
      runAiChangeAnalysis(ctx, { cache, limiter, providerCallOverride: providerCall, maxRetries: 2 }),
      runAiChangeAnalysis(ctx, { cache, limiter, providerCallOverride: providerCall, maxRetries: 2 })
    ]);

    expect(callCount).toBe(2); // 1 initial failed attempt + 1 retry across BOTH concurrent callers
    expect(r1.status).toBe('completed');
    expect(r2.status).toBe('completed');
    expect(limiter.activeLeases.size).toBe(0);
  });

  it('invalidates cache key on graph path, runbook version/title, or deterministic check changes', () => {
    const cache = new AiResultCache({ ttlSeconds: 60 });
    const base = makeContext();

    const baseArgs = {
      projectId: base.project._id,
      project: base.project,
      changedServiceId: base.changedService._id,
      changedService: base.changedService,
      title: base.title,
      changeDescription: base.changeDescription,
      inputSnapshot: base.inputSnapshot,
      impactResult: base.impactResult,
      deterministicChecks: base.deterministicChecks,
      provider: 'openrouter',
      model: 'scaledown/toolcall-fast:free',
      promptVersion: PROMPT_VERSION,
      schemaVersion: SCHEMA_VERSION
    };

    const kBase = cache.buildKey(baseArgs);

    // Graph indirect path change (same IDs & depth, different intermediate path)
    const kPathChanged = cache.buildKey({
      ...baseArgs,
      impactResult: {
        ...base.impactResult,
        indirectDependents: [
          {
            id: 'svc_web',
            name: 'Storefront',
            criticality: 'High',
            depth: 2,
            path: ['Storefront', 'API Gateway', 'Identity Service']
          }
        ]
      }
    });
    expect(kPathChanged).not.toBe(kBase);

    // Runbook updatedAt / version change
    const kRunbookVersionChanged = cache.buildKey({
      ...baseArgs,
      inputSnapshot: {
        ...base.inputSnapshot,
        runbookExcerpts: [
          {
            ...base.inputSnapshot.runbookExcerpts[0],
            updatedAt: new Date('2026-06-01T00:00:00Z')
          }
        ]
      }
    });
    expect(kRunbookVersionChanged).not.toBe(kBase);

    // Deterministic checks change
    const kDetChanged = cache.buildKey({
      ...baseArgs,
      deterministicChecks: {
        ...base.deterministicChecks,
        completenessScore: 86,
        missingEvidence: [{ key: 'integration_test_evidence', severity: 'medium', label: 'Missing' }]
      }
    });
    expect(kDetChanged).not.toBe(kBase);
  });

  it('supports full Groq provider parity (timeout abort, token counting, budgets, redaction, and OpenRouter 429 fallback to Groq)', async () => {
    env.groqApiKey = ['gsk_', 'testgroqkey1234567890abcd'].join('');
    env.groqModel = 'openai/gpt-oss-120b';
    env.groqFallbackModel = 'openai/gpt-oss-20b';
    env.geminiApiKey = ['AIza', 'SyStaleUnusedGeminiKey12345'].join('');

    // 1. Secret redaction masks gsk_ API keys cleanly
    const dummyGroqKey = ['gsk_', 'AbCdEfGhIjKlMnOpQrStUvWx12'].join('');
    expect(redactSecrets(`Authorization: ${dummyGroqKey}`)).toBe('Authorization: [REDACTED_API_KEY]');

    // 2. Provider selection prioritizes primary provider and orders fallbacks:
    //    openrouter/auto -> OpenRouter -> Groq -> Gemini; groq -> Groq -> OpenRouter -> Gemini
    env.aiProvider = 'openrouter';
    expect(getProviderCandidates()).toEqual([
      { provider: 'openrouter', model: 'scaledown/toolcall-fast:free' },
      { provider: 'groq', model: 'openai/gpt-oss-120b' },
      { provider: 'groq', model: 'openai/gpt-oss-20b' },
      { provider: 'gemini', model: env.geminiModel }
    ]);

    env.aiProvider = 'groq';
    expect(getProviderCandidates()).toEqual([
      { provider: 'groq', model: 'openai/gpt-oss-120b' },
      { provider: 'groq', model: 'openai/gpt-oss-20b' },
      { provider: 'openrouter', model: 'scaledown/toolcall-fast:free' },
      { provider: 'gemini', model: env.geminiModel }
    ]);

    // With GEMINI_API_KEY cleared (typical OpenRouter + Groq setup), candidates are strictly OpenRouter -> Groq
    env.geminiApiKey = '';
    env.aiProvider = 'openrouter';
    expect(getProviderCandidates()).toEqual([
      { provider: 'openrouter', model: 'scaledown/toolcall-fast:free' },
      { provider: 'groq', model: 'openai/gpt-oss-120b' },
      { provider: 'groq', model: 'openai/gpt-oss-20b' }
    ]);

    // 3. Groq token counting and model budgets mirror OpenAI-compatible payload structure
    const groqTokens = await countInputTokens({
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      systemInstruction: SYSTEM_INSTRUCTION,
      packetJson: JSON.stringify({ title: 'Groq test' })
    });
    expect(groqTokens.method).toBe('groq_payload_estimate');
    expect(groqTokens.tokens).toBeGreaterThan(20);
    expect(getModelBudget('groq', 'openai/gpt-oss-120b', { maxInputTokens: 9000, maxOutputTokens: 2000 })).toEqual({
      maxInputTokens: 6000,
      maxOutputTokens: 1200
    });

    // 4. callGroq cancels via AbortController on timeout and targets api.groq.com with response_format json_object
    let groqAborted = false;
    await expect(
      callGroq('{"a":1}', 'openai/gpt-oss-120b', {
        maxOutputTokens: 200,
        timeoutMs: 25,
        fetchImpl: (_url, opts) =>
          new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => {
              groqAborted = true;
              const e = new Error('Aborted');
              e.name = 'AbortError';
              reject(e);
            });
          })
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(groqAborted).toBe(true);

    let capturedGroqUrl = '';
    let capturedGroqBody = null;
    const groqDirect = await callGroq('{"a":1}', 'openai/gpt-oss-120b', {
      maxOutputTokens: 500,
      timeoutMs: 2000,
      fetchImpl: async (url, opts) => {
        capturedGroqUrl = String(url);
        capturedGroqBody = JSON.parse(opts.body);
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            choices: [{ message: { content: VALID_PAYLOAD } }],
            usage: { prompt_tokens: 180, completion_tokens: 95, total_tokens: 275 }
          })
        };
      }
    });
    expect(capturedGroqUrl).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(capturedGroqBody.response_format).toEqual({ type: 'json_object' });
    expect(capturedGroqBody.reasoning).toBeUndefined();
    expect(groqDirect.usage).toEqual({ inputTokens: 180, outputTokens: 95, totalTokens: 275 });

    // 5. OpenRouter 429 rate-limit automatically falls back to Groq cleanly with Groq budget
    env.aiProvider = 'openrouter';
    const attempts = [];
    const res = await runAiChangeAnalysis(makeContext(), {
      cache: new AiResultCache({ ttlSeconds: 60 }),
      limiter: new AiRateLimiter({ maxConcurrent: 2, maxRequestsPerMinute: 10, useMongoStore: false }),
      maxRetries: 1,
      baseRetryDelayMs: 1,
      maxRetryDelayMs: 2,
      providerCallOverride: async (_packet, meta) => {
        attempts.push(`${meta.provider}:${meta.model}:${meta.maxOutputTokens}`);
        if (meta.provider === 'openrouter') {
          const err = new Error('OpenRouter 429 rate limit exceeded');
          err.status = 429;
          throw err;
        }
        return {
          rawText: VALID_PAYLOAD,
          usage: { inputTokens: 210, outputTokens: 110, totalTokens: 320 }
        };
      }
    });

    expect(attempts).toEqual([
      'openrouter:scaledown/toolcall-fast:free:900',
      'openrouter:scaledown/toolcall-fast:free:900',
      'groq:openai/gpt-oss-120b:900'
    ]);
    expect(res.status).toBe('completed');
    expect(res.provider).toBe('groq');
    expect(res.model).toBe('openai/gpt-oss-120b');
    expect(res.metrics.fallbackUsed).toBe(true);
    expect(res.metrics.retryCount).toBe(1);
    expect(res.findings).toHaveLength(1);
  });
});
