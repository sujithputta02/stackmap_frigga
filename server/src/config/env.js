import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const env = {
  port: Number(process.env.PORT) || 5001,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/stackmap',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  useInMemoryDb: process.env.USE_IN_MEMORY_DB === 'true',
  aiProvider: process.env.AI_PROVIDER || 'auto',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'scaledown/toolcall-fast:free',
  openrouterFallbackModel: process.env.OPENROUTER_FALLBACK_MODEL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  // AI token budget, rate-limit, retry, and caching configuration
  aiMaxInputTokens: Number(process.env.AI_MAX_INPUT_TOKENS) || 3500,
  aiMaxOutputTokens: Number(process.env.AI_MAX_OUTPUT_TOKENS) || 900,
  aiMaxRequestsPerMinute: Number(process.env.AI_MAX_REQUESTS_PER_MINUTE) || 12,
  aiMaxTokensPerMinute: Number(process.env.AI_MAX_TOKENS_PER_MINUTE) || 40000,
  aiMaxConcurrentRequests: Number(process.env.AI_MAX_CONCURRENT_REQUESTS) || 2,
  aiMaxRetries: Number.isFinite(Number(process.env.AI_MAX_RETRIES))
    ? Number(process.env.AI_MAX_RETRIES)
    : 2,
  aiCacheTtl: Number(process.env.AI_CACHE_TTL) || 3600,
  aiMaxExcerptChars: Number(process.env.AI_MAX_EXCERPT_CHARS) || 800,
  jwtSecret: process.env.JWT_SECRET || 'stackmap_dev_secret_change_in_production',
  githubToken: (process.env.GITHUB_TOKEN || '').trim(),
  githubClientId: (process.env.GITHUB_CLIENT_ID || '').trim(),
  githubClientSecret: (process.env.GITHUB_CLIENT_SECRET || '').trim(),
  githubCallbackUrl: (process.env.GITHUB_CALLBACK_URL || '').trim(),
  webhookSecret: process.env.WEBHOOK_SECRET || 'stackmap_webhook_secret'
};
