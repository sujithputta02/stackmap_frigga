import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const DEFAULT_JWT_SECRETS = new Set([
  '',
  'stackmap_dev_secret_change_in_production',
  'replace_with_a_long_random_secret'
]);

const DEFAULT_WEBHOOK_SECRETS = new Set([
  '',
  'stackmap_webhook_secret',
  'replace_with_webhook_secret'
]);

function normalizeCookieSameSite(value) {
  const normalized = String(value || 'lax')
    .trim()
    .toLowerCase();
  if (normalized === 'strict' || normalized === 'none' || normalized === 'lax') {
    return normalized;
  }
  return 'lax';
}

export const env = {
  port: Number(process.env.PORT) || 5001,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/stackmap',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  useInMemoryDb: process.env.USE_IN_MEMORY_DB === 'true',
  enableDemoAuth:
    process.env.ENABLE_DEMO_AUTH === 'true' ||
    (process.env.NODE_ENV || 'development') !== 'production',
  aiProvider: process.env.AI_PROVIDER || 'auto',
  openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openrouterModel: process.env.OPENROUTER_MODEL || 'scaledown/toolcall-fast:free',
  openrouterFallbackModel: process.env.OPENROUTER_FALLBACK_MODEL || '',
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
  groqFallbackModel: process.env.GROQ_FALLBACK_MODEL || '',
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
  githubSessionSecret: (process.env.GITHUB_SESSION_SECRET || '').trim(),
  cookieSameSite: normalizeCookieSameSite(process.env.COOKIE_SAME_SITE),
  cookieDomain: (process.env.COOKIE_DOMAIN || '').trim(),
  githubToken: (process.env.GITHUB_TOKEN || '').trim(),
  githubClientId: (process.env.GITHUB_CLIENT_ID || '').trim(),
  githubClientSecret: (process.env.GITHUB_CLIENT_SECRET || '').trim(),
  githubCallbackUrl: (process.env.GITHUB_CALLBACK_URL || '').trim(),
  webhookSecret: (process.env.WEBHOOK_SECRET ?? 'stackmap_webhook_secret').trim()
};

export function isWeakJwtSecret(secret = env.jwtSecret) {
  const s = String(secret || '').trim();
  return DEFAULT_JWT_SECRETS.has(s) || s.length < 16;
}

export function isWeakSessionEncryptionSecret() {
  const raw = env.githubSessionSecret || env.jwtSecret;
  return isWeakJwtSecret(raw);
}

export function isWeakWebhookSecret(secret = env.webhookSecret) {
  const s = String(secret || '').trim();
  return DEFAULT_WEBHOOK_SECRETS.has(s) || s.length < 12;
}

export function isDemoAuthAllowed() {
  if (env.nodeEnv === 'production') {
    return env.enableDemoAuth === true && process.env.ENABLE_DEMO_AUTH === 'true';
  }
  return env.enableDemoAuth !== false;
}
