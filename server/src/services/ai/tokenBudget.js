import { GoogleGenAI } from '@google/genai';
import { env } from '../../config/env.js';

export function buildAnalysisToolSchema() {
  return [
    {
      type: 'function',
      function: {
        name: 'submit_analysis_report',
        description: 'Submit the structured engineering change analysis report.',
        parameters: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            overallRisk: { type: 'string', enum: ['low', 'medium', 'high', 'unknown'] },
            findings: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  severity: { type: 'string', enum: ['low', 'medium', 'high'] },
                  category: {
                    type: 'string',
                    enum: ['dependency', 'documentation', 'testing', 'configuration', 'rollback', 'other']
                  },
                  explanation: { type: 'string' },
                  evidence: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        sourceType: {
                          type: 'string',
                          enum: [
                            'change_note',
                            'api_note',
                            'runbook',
                            'dependency_graph',
                            'test_evidence',
                            'deployment_note'
                          ]
                        },
                        sourceId: { type: 'string' },
                        excerpt: { type: 'string' }
                      },
                      required: ['sourceType', 'sourceId', 'excerpt']
                    }
                  },
                  recommendation: { type: 'string' }
                },
                required: ['title', 'severity', 'category', 'explanation', 'evidence', 'recommendation']
              }
            },
            reviewChecklist: { type: 'array', items: { type: 'string' } },
            limitations: { type: 'array', items: { type: 'string' } }
          },
          required: ['summary', 'overallRisk', 'findings', 'reviewChecklist', 'limitations']
        }
      }
    }
  ];
}

export function isToolCallModel(modelName = '') {
  return String(modelName).toLowerCase().includes('toolcall');
}

const MODEL_BUDGET_PROFILES = {
  'openrouter:scaledown/toolcall-fast:free': { maxInputTokens: 3500, maxOutputTokens: 900 },
  'openrouter:openrouter/free': { maxInputTokens: 2800, maxOutputTokens: 800 },
  'groq:openai/gpt-oss-120b': { maxInputTokens: 6000, maxOutputTokens: 1200 },
  'groq:openai/gpt-oss-20b': { maxInputTokens: 4000, maxOutputTokens: 1000 },
  'groq:qwen/qwen3.8-27b': { maxInputTokens: 5000, maxOutputTokens: 1000 },
  'groq:llama-3.3-70b-versatile': { maxInputTokens: 6000, maxOutputTokens: 1200 },
  'gemini:gemini-2.5-flash': { maxInputTokens: 6000, maxOutputTokens: 1200 },
  'gemini:gemini-2.5-flash-lite': { maxInputTokens: 4000, maxOutputTokens: 1000 },
  'gemini:gemini-2.0-flash': { maxInputTokens: 4000, maxOutputTokens: 1000 }
};

/**
 * Resolves model-specific input/output token budgets bounded by global/request limits.
 */
export function getModelBudget(
  provider,
  model,
  {
    maxInputTokens = env.aiMaxInputTokens,
    maxOutputTokens = env.aiMaxOutputTokens,
    modelBudgets = MODEL_BUDGET_PROFILES
  } = {}
) {
  const key = `${provider}:${model}`;
  const providerDefault =
    provider === 'gemini' || provider === 'groq'
      ? { maxInputTokens: 4000, maxOutputTokens: 1000 }
      : { maxInputTokens: 3500, maxOutputTokens: 900 };
  const profile = modelBudgets[key] || providerDefault;

  return {
    maxInputTokens: Math.max(50, Math.min(Number(maxInputTokens) || profile.maxInputTokens, profile.maxInputTokens)),
    maxOutputTokens: Math.max(100, Math.min(Number(maxOutputTokens) || profile.maxOutputTokens, profile.maxOutputTokens))
  };
}

/**
 * Conservative character-to-token estimator (~3.5 chars/token + framing overhead).
 * Used as a fast local estimator and fallback when provider token counting is unavailable.
 */
export function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  return Math.ceil(text.length / 3.5) + 4;
}

/**
 * Builds the exact user prompt string sent to providers.
 */
export function formatAnalysisPrompt(packetJson) {
  return `Analyze:\n${packetJson || ''}`;
}

/**
 * Counts input tokens using the actual provider request structure:
 * - Gemini: `contents` + `config.systemInstruction` via `ai.models.countTokens()`
 * - OpenRouter / Groq: `messages` array (`system` + `user`) + `tools`/`tool_choice` when toolcall model
 */
export async function countInputTokens({
  provider,
  model,
  systemInstruction,
  packetJson,
  geminiClient,
  abortSignal
}) {
  const userContent = formatAnalysisPrompt(packetJson);

  if (provider === 'gemini') {
    const fallbackText = `${systemInstruction || ''}\n${userContent}`;
    const fallbackEstimate = estimateTokens(fallbackText);

    if (geminiClient || env.geminiApiKey) {
      try {
        const ai = geminiClient || new GoogleGenAI({ apiKey: env.geminiApiKey });
        const res = await ai.models.countTokens({
          model: model || env.geminiModel,
          contents: userContent,
          config: {
            ...(systemInstruction ? { systemInstruction } : {}),
            ...(abortSignal ? { abortSignal } : {})
          }
        });
        if (typeof res?.totalTokens === 'number' && res.totalTokens > 0) {
          return { tokens: res.totalTokens, method: 'gemini_sdk' };
        }
      } catch {
        // Fall back to conservative local estimate
      }
    }

    return { tokens: fallbackEstimate, method: 'conservative_estimate' };
  }

  // OpenAI-compatible chat completions payload structure (OpenRouter & Groq)
  const messages = [
    { role: 'system', content: systemInstruction || '' },
    { role: 'user', content: userContent }
  ];

  let totalTokens = messages.reduce(
    (sum, m) => sum + estimateTokens(`${m.role}:${m.content}`),
    4
  );

  if (isToolCallModel(model)) {
    const tools = buildAnalysisToolSchema();
    const toolChoice = {
      type: 'function',
      function: { name: 'submit_analysis_report' }
    };
    totalTokens += estimateTokens(JSON.stringify({ tools, tool_choice: toolChoice }));
  }

  return {
    tokens: totalTokens,
    method: provider === 'groq' ? 'groq_payload_estimate' : 'openrouter_payload_estimate'
  };
}
