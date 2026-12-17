const SECRET_PATTERNS = [
  // Private keys
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  // Bearer / Basic auth headers
  /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi,
  // Common API key prefixes (Google, OpenAI/OpenRouter, Groq, GitHub classic/fine-grained, AWS, Slack, Stripe)
  /\b(AIza[0-9A-Za-z\-_]{20,}|sk-(?:or-v1-|ant-|live_|test_)?[A-Za-z0-9\-_]{16,}|gsk_[0-9A-Za-z\-_]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  // MongoDB / Postgres connection strings with credentials
  /\b(mongodb(\+srv)?|postgres(ql)?|mysql|redis):\/\/[^:\s]+:[^@\s]+@[^\s]+/gi,
  // .env-style key=value pairs for sensitive keys
  /\b([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASS|PWD|CREDENTIAL|AUTH)[A-Z0-9_]*)\s*=\s*([^\s\n'"]+|'[^']*'|"[^"]*")/gi
];

export function redactSecrets(text) {
  if (typeof text !== 'string' || !text) return '';
  let sanitized = text;
  sanitized = sanitized.replace(SECRET_PATTERNS[0], '[REDACTED_PRIVATE_KEY]');
  sanitized = sanitized.replace(SECRET_PATTERNS[1], '$1 [REDACTED_TOKEN]');
  sanitized = sanitized.replace(SECRET_PATTERNS[2], '[REDACTED_API_KEY]');
  sanitized = sanitized.replace(SECRET_PATTERNS[3], '$1://[REDACTED_CREDENTIALS]');
  sanitized = sanitized.replace(SECRET_PATTERNS[4], '$1=[REDACTED]');
  return sanitized;
}
