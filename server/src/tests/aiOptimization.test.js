import { describe, it, expect, beforeEach } from 'vitest';
import { buildCompactContextPacket, PROMPT_VERSION, SCHEMA_VERSION } from '../services/ai/contextBuilder.js';
import { AiResultCache } from '../services/ai/aiCache.js';
import { AiRateLimiter } from '../services/ai/rateLimiter.js';
import {
  aiOutputSchema,
  parseRetryAfterMs,
  runAiChangeAnalysis,
  SYSTEM_INSTRUCTION
} from '../services/ai/aiAnalysisService.js';
import { estimateTokens } from '../services/ai/tokenBudget.js';
import { env } from '../config/env.js';

function makeSampleContext(overrides = {}) {
  return {
    project: { _id: 'proj_1', name: 'Acme Commerce Demo', teamLabel: 'Core' },
    changedService: {
      _id: 'svc_id',
      name: 'Identity Service',
      criticality: 'Critical',
      technology: 'Node.js',
      environment: 'Production'
    },
    title: 'Update identity token response contract',
    changeDescription: 'Rename user_id to subject_id and access_token to session_jwt.',
    inputSnapshot: {
      apiChangeNotes: 'POST /v2/tokens/issue returns { "session_jwt": "...", "subject_id": "usr_1" }',
      runbookExcerpts: [
        {
          runbookId: 'rb_1',
          title: 'Identity Token Contract',
          excerpt: 'Order Service middleware reads user_id and access_token directly from the JSON body.'
        },
        {
          runbookId: 'rb_1_dup',
          title: 'Identity Token Contract Duplicate',
          excerpt: 'Order Service middleware reads   user_id and access_token directly from the JSON body.'
        },
        {
          runbookId: 'rb_irrelevant',
          title: 'Legacy Printer Driver Setup',
          excerpt: 'Install CUPS printer daemon on warehouse thermal label printers.'
        }
      ],
      testEvidence: 'Ran unit tests for token serializer; 14/14 passed.',
      deploymentNotes: 'Deploy to staging first, then canary production.',
      rollbackNotes: 'Revert Identity Service deployment to v2.4.1.'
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
      totalAffectedCount: 2
    },
    deterministicChecks: {
      missingEvidence: [
        {
          key: 'integration_test_evidence',
          label: 'Integration or contract test evidence not mentioned',
          severity: 'medium'
        }
      ]
    },
    ...overrides
  };
}

const VALID_AI_PAYLOAD = JSON.stringify({
  summary: 'Renaming token fields creates a breaking contract mismatch with Order Service.',
  overallRisk: 'high',
  findings: [
    {
      title: 'Token response mismatch with Order Service runbook',
      severity: 'high',
      category: 'documentation',
      explanation: 'Order Service reads user_id and access_token, which are being renamed.',
      evidence: [
        {
          sourceType: 'runbook',
          sourceId: 'rb_1',
          excerpt: 'Order Service middleware reads user_id and access_token directly.'
        }
      ],
      recommendation: 'Support dual fields during migration and run contract tests.'
    }
  ],
  reviewChecklist: ['Update Identity Token Contract runbook', 'Run Order Service contract tests'],
  limitations: ['Only unit test evidence was supplied.']
});

describe('StackMap AI Token & Rate-Limit Optimization', () => {
  beforeEach(() => {
    env.openrouterApiKey = 'sk-or-test-key';
    env.openrouterModel = 'scaledown/toolcall-fast:free';
    env.openrouterFallbackModel = '';
    env.groqApiKey = '';
    env.groqFallbackModel = '';
    env.geminiApiKey = '';
    env.aiProvider = 'openrouter';
  });

  it('1-2. Removes duplicate evidence and excludes irrelevant runbooks before prompt construction', async () => {
    const ctx = makeSampleContext();
    const { packet } = await buildCompactContextPacket(ctx, {
      systemInstruction: SYSTEM_INSTRUCTION
    });

    // Duplicate runbook removed, irrelevant printer runbook excluded
    expect(packet.runbooks.length).toBe(1);
    expect(packet.runbooks[0].id).toBe('rb_1');
  });

  it('3-4. Enforces input token budget while retaining essential evidence during context reduction', async () => {
    const longDesc = 'Update identity token response. '.repeat(20);
    const ctx = makeSampleContext({
      changeDescription: longDesc,
      inputSnapshot: {
        ...makeSampleContext().inputSnapshot,
        deploymentNotes: 'Long deployment steps '.repeat(25),
        runbookExcerpts: [
          {
            runbookId: 'rb_1',
            title: 'Identity Token Contract',
            excerpt: 'Identity Service Order Service token contract '.repeat(20)
          },
          {
            runbookId: 'rb_2',
            title: 'Identity Secondary Notes',
            excerpt: 'Identity Service secondary notes '.repeat(20)
          },
          {
            runbookId: 'rb_3',
            title: 'Identity Tertiary Notes',
            excerpt: 'Identity Service tertiary notes '.repeat(20)
          }
        ]
      }
    });

    // Tight budget forces reduction of deploymentNotes / indirect / runbook excerpt length
    const { packet, estimatedInputTokens } = await buildCompactContextPacket(ctx, {
      maxInputTokens: 900,
      systemInstruction: SYSTEM_INSTRUCTION
    });

    expect(estimatedInputTokens).toBeLessThanOrEqual(900);
    expect(packet.change.title).toContain('Update identity token');
    expect(packet.runbooks.length).toBeGreaterThan(0);

    // Impossible budget rejects cleanly with CONTEXT_BUDGET_EXCEEDED
    await expect(
      buildCompactContextPacket(ctx, {
        maxInputTokens: 50,
        systemInstruction: SYSTEM_INSTRUCTION
      })
    ).rejects.toMatchObject({ code: 'CONTEXT_BUDGET_EXCEEDED' });
  });

  it('5. Enforces compact output schema limits', () => {
    const parsed = aiOutputSchema.parse(JSON.parse(VALID_AI_PAYLOAD));
    expect(parsed.findings.length).toBeLessThanOrEqual(5);
    expect(parsed.reviewChecklist.length).toBeLessThanOrEqual(5);

    const tooManyFindings = {
      ...parsed,
      findings: Array.from({ length: 6 }, () => parsed.findings[0])
    };
    expect(() => aiOutputSchema.parse(tooManyFindings)).toThrow();
  });

  it('6-7. Reuses cached result for unchanged inputs and invalidates cache when evidence changes', async () => {
    const cache = new AiResultCache({ ttlSeconds: 60 });
    const limiter = new AiRateLimiter({ maxConcurrent: 2, maxRequestsPerMinute: 10, maxTokensPerMinute: 50000 });
    let calls = 0;

    const providerCall = async () => {
      calls += 1;
      return { rawText: VALID_AI_PAYLOAD, usage: { inputTokens: 120, outputTokens: 80 } };
    };

    const ctx = makeSampleContext();
    const first = await runAiChangeAnalysis(ctx, { cache, limiter, providerCallOverride: providerCall });
    expect(first.status).toBe('completed');
    expect(first.metrics.cacheHit).toBe(false);
    expect(calls).toBe(1);

    // Identical request hits cache
    const second = await runAiChangeAnalysis(ctx, { cache, limiter, providerCallOverride: providerCall });
    expect(second.status).toBe('completed');
    expect(second.metrics.cacheHit).toBe(true);
    expect(calls).toBe(1);

    // Changed evidence invalidates cache
    const modifiedCtx = makeSampleContext({
      inputSnapshot: {
        ...ctx.inputSnapshot,
        testEvidence: 'Added integration tests; all 20 passed.'
      }
    });
    const third = await runAiChangeAnalysis(modifiedCtx, { cache, limiter, providerCallOverride: providerCall });
    expect(third.metrics.cacheHit).toBe(false);
    expect(calls).toBe(2);
  });

  it('8. Deduplicates simultaneous identical requests into a single provider call (single-flight)', async () => {
    const cache = new AiResultCache({ ttlSeconds: 60 });
    const limiter = new AiRateLimiter({ maxConcurrent: 4, maxRequestsPerMinute: 20, maxTokensPerMinute: 50000 });
    let calls = 0;

    const slowProvider = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 40));
      return { rawText: VALID_AI_PAYLOAD, usage: { inputTokens: 100, outputTokens: 60 } };
    };

    const ctx = makeSampleContext();
    const [r1, r2, r3] = await Promise.all([
      runAiChangeAnalysis(ctx, { cache, limiter, providerCallOverride: slowProvider }),
      runAiChangeAnalysis(ctx, { cache, limiter, providerCallOverride: slowProvider }),
      runAiChangeAnalysis(ctx, { cache, limiter, providerCallOverride: slowProvider })
    ]);

    expect(calls).toBe(1);
    expect(r1.status).toBe('completed');
    expect(r2.status).toBe('completed');
    expect(r3.status).toBe('completed');
  });

  it('9. Enforces concurrency, RPM, and TPM limits', async () => {
    const limiter = new AiRateLimiter({
      maxConcurrent: 1,
      maxRequestsPerMinute: 2,
      maxTokensPerMinute: 500
    });

    let active = 0;
    let maxObservedConcurrent = 0;

    const task = () =>
      limiter.schedule(200, async () => {
        active += 1;
        maxObservedConcurrent = Math.max(maxObservedConcurrent, active);
        await new Promise((r) => setTimeout(r, 25));
        active -= 1;
        return { actualTotalTokens: 180 };
      });

    await Promise.all([task(), task()]);
    expect(maxObservedConcurrent).toBe(1);

    // 3rd request in same minute hits RPM limit
    await expect(task()).rejects.toMatchObject({ code: 'LOCAL_RATE_LIMIT' });
  });

  it('10. Honors HTTP 429 Retry-After and respects AI_MAX_RETRIES', async () => {
    expect(parseRetryAfterMs('1')).toBe(1000);

    const cache = new AiResultCache({ ttlSeconds: 60 });
    const limiter = new AiRateLimiter({ maxConcurrent: 2, maxRequestsPerMinute: 10, maxTokensPerMinute: 50000 });
    let attempts = 0;

    const mockFetch429ThenOk = async () => {
      attempts += 1;
      if (attempts === 1) {
        return {
          ok: false,
          status: 429,
          headers: new Headers({ 'retry-after': '0' }),
          json: async () => ({ error: { message: 'Rate limit exceeded' } })
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          choices: [{ message: { content: VALID_AI_PAYLOAD } }],
          usage: { prompt_tokens: 150, completion_tokens: 90, total_tokens: 240 }
        })
      };
    };

    const res = await runAiChangeAnalysis(makeSampleContext(), {
      cache,
      limiter,
      fetchImpl: mockFetch429ThenOk,
      maxRetries: 2,
      baseRetryDelayMs: 10
    });

    expect(res.status).toBe('completed');
    expect(res.metrics.retryCount).toBe(1);
    expect(attempts).toBe(2);

    // Exhausting retry budget returns clean rate_limit failure
    const always429 = async () => ({
      ok: false,
      status: 429,
      headers: new Headers({ 'retry-after': '0' }),
      json: async () => ({ error: { message: 'Too many requests' } })
    });

    const failed = await runAiChangeAnalysis(makeSampleContext(), {
      cache: new AiResultCache({ ttlSeconds: 0 }),
      limiter,
      fetchImpl: always429,
      maxRetries: 1,
      baseRetryDelayMs: 5
    });

    expect(failed.status).toBe('failed');
    expect(failed.metrics.errorCategory).toBe('rate_limit');
    expect(failed.metrics.retryCount).toBe(1);
  });

  it('11-12. Handles 5xx/timeouts and rejects invalid model JSON safely', async () => {
    const cache = new AiResultCache({ ttlSeconds: 0 });
    const limiter = new AiRateLimiter({ maxConcurrent: 2, maxRequestsPerMinute: 10, maxTokensPerMinute: 50000 });

    const badJsonRes = await runAiChangeAnalysis(makeSampleContext(), {
      cache,
      limiter,
      providerCallOverride: async () => ({ rawText: '{invalid json', usage: {} }),
      maxRetries: 1
    });
    expect(badJsonRes.status).toBe('failed');
    expect(badJsonRes.metrics.errorCategory).toBe('invalid_output');
    expect(badJsonRes.metrics.retryCount).toBe(0); // Never retries malformed output

    const timeoutRes = await runAiChangeAnalysis(makeSampleContext(), {
      cache,
      limiter,
      providerCallOverride: async () => {
        const err = new Error('Request timed out');
        err.name = 'AbortError';
        throw err;
      },
      maxRetries: 1,
      baseRetryDelayMs: 5
    });
    expect(timeoutRes.status).toBe('failed');
    expect(timeoutRes.metrics.errorCategory).toBe('timeout');
    expect(timeoutRes.metrics.retryCount).toBe(1);
  });

  it('13-14. Redacts secrets before submission and measures token reduction vs raw JSON', async () => {
    const dummyKey = ['AIza', 'SyDummySecret12345678901234567'].join('');
    const dummyBearer = ['Bearer ', 'secret', '.jwt.token'].join('');
    const ctx = makeSampleContext({
      changeDescription: `Connect using GEMINI_API_KEY=${dummyKey} and ${dummyBearer}`
    });

    const rawVerboseTokens = estimateTokens(JSON.stringify(ctx, null, 2));
    const { packetJson, estimatedInputTokens } = await buildCompactContextPacket(ctx, {
      systemInstruction: SYSTEM_INSTRUCTION
    });

    expect(packetJson).not.toContain('DummySecret123');
    expect(packetJson).not.toContain('secret.jwt.token');
    expect(estimatedInputTokens).toBeLessThan(rawVerboseTokens + estimateTokens(SYSTEM_INSTRUCTION));
    expect(PROMPT_VERSION).toBe('v2.0');
    expect(SCHEMA_VERSION).toBe('v2.0');
  });

  it('15. Reuses L2 persistent MongoDB cache across fresh in-memory cache instances', async () => {
    const freshL1Cache = new AiResultCache({ ttlSeconds: 60 });
    const limiter = new AiRateLimiter({ maxConcurrent: 2, maxRequestsPerMinute: 10, maxTokensPerMinute: 50000 });
    let providerCalls = 0;

    const l2Lookup = async (key) => ({
      status: 'completed',
      provider: 'openrouter',
      model: 'scaledown/toolcall-fast:free',
      summary: 'Reused from MongoDB L2 cache.',
      overallRisk: 'medium',
      findings: [],
      reviewChecklist: ['Verify contract'],
      limitations: [],
      errorMessage: '',
      generatedAt: new Date(),
      cacheKey: key,
      metrics: {
        promptVersion: PROMPT_VERSION,
        schemaVersion: SCHEMA_VERSION,
        estimatedInputTokens: 200,
        inputTokens: 180,
        outputTokens: 60,
        durationMs: 12,
        cacheHit: false,
        cacheLayer: '',
        retryCount: 0,
        fallbackUsed: false,
        errorCategory: ''
      }
    });

    const res = await runAiChangeAnalysis(makeSampleContext(), {
      cache: freshL1Cache,
      limiter,
      l2CacheLookup: l2Lookup,
      providerCallOverride: async () => {
        providerCalls += 1;
        return { rawText: VALID_AI_PAYLOAD, usage: {} };
      }
    });

    expect(providerCalls).toBe(0);
    expect(res.status).toBe('completed');
    expect(res.metrics.cacheHit).toBe(true);
    expect(res.metrics.cacheLayer).toBe('mongodb');
  });

  it('16. Falls back to secondary model/provider when primary hits rate limit or quota exhaustion', async () => {
    env.openrouterFallbackModel = 'openrouter/free';
    const cache = new AiResultCache({ ttlSeconds: 0 });
    const limiter = new AiRateLimiter({ maxConcurrent: 2, maxRequestsPerMinute: 10, maxTokensPerMinute: 50000 });
    const triedModels = [];

    const res = await runAiChangeAnalysis(makeSampleContext(), {
      cache,
      limiter,
      maxRetries: 0,
      providerCallOverride: async (_packet, { model }) => {
        triedModels.push(model);
        if (model === 'scaledown/toolcall-fast:free') {
          const err = new Error('Rate limit exceeded');
          err.status = 429;
          throw err;
        }
        return {
          rawText: VALID_AI_PAYLOAD,
          usage: { inputTokens: 150, outputTokens: 80 }
        };
      }
    });

    expect(triedModels).toEqual(['scaledown/toolcall-fast:free', 'openrouter/free']);
    expect(res.status).toBe('completed');
    expect(res.model).toBe('openrouter/free');
    expect(res.metrics.fallbackUsed).toBe(true);
  });
});
