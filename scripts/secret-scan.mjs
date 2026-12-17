import { execSync } from 'child_process';
import fs from 'fs';

const PATTERNS = [
  { name: 'Private Key', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'Bearer JWT/Token', regex: /\bBearer\s+(?!\$\{)[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{3,}/ },
  { name: 'Google API Key', regex: /\bAIza[0-9A-Za-z\-_]{20,}/ },
  { name: 'OpenRouter / OpenAI Key', regex: /\bsk-(?:or-v1-)?[A-Za-z0-9]{16,}/ },
  { name: 'Groq API Key', regex: /\bgsk_[A-Za-z0-9]{20,}/ },
  { name: 'GitHub PAT', regex: /\bghp_[A-Za-z0-9]{20,}/ },
  { name: 'DB Connection URI w/ Password', regex: /\bmongodb(?:\+srv)?:\/\/[^:\s]+:[^@\s]+@/i }
];

const files = execSync('git ls-files', { encoding: 'utf8' })
  .split('\n')
  .map((f) => f.trim())
  .filter(Boolean);

const issues = [];

for (const file of files) {
  if (file === '.env' || file.endsWith('/.env')) {
    issues.push({ file, line: 1, type: 'Committed .env file' });
    continue;
  }
  if (file.endsWith('.png') || file.endsWith('.jpg') || file.endsWith('.pdf') || file === 'scripts/secret-scan.mjs') {
    continue;
  }
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split('\n');
  lines.forEach((lineText, idx) => {
    for (const p of PATTERNS) {
      if (p.regex.test(lineText)) {
        issues.push({ file, line: idx + 1, type: p.name });
      }
    }
  });
}

if (issues.length > 0) {
  console.error('❌ Secret scan failed! Potential secrets detected before push:');
  for (const issue of issues) {
    console.error(`  - ${issue.file}:${issue.line} (${issue.type})`);
  }
  process.exit(1);
}

console.log(`✅ Secret scan passed across ${files.length} tracked files.`);
