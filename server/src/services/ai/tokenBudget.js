import { GoogleGenAI } from '@google/genai';
import { env } from '../../config/env.js';

/**
 * Conservative character-to-token estimator (~3.5 chars/token + framing overhead).
 * Used as a fast local estimator and fallback when provider token counting is unavailable.
 */
export function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  return Math.ceil(text.length / 3.5) + 4;
}

/**
 * Counts input tokens using provider-native counting when available (Gemini SDK),
 * falling back to conservative estimation for OpenRouter or offline environments.
 */
export async function countInputTokens({
  provider,
  model,
  systemInstruction,
  packetJson,
  geminiClient
}) {
  const combined = `${systemInstruction || ''}\n${packetJson || ''}`;
  const fallbackEstimate = estimateTokens(combined);

  if (provider === 'gemini' && env.geminiApiKey) {
    try {
      const ai = geminiClient || new GoogleGenAI({ apiKey: env.geminiApiKey });
      const res = await ai.models.countTokens({
        model: model || env.geminiModel,
        contents: combined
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
