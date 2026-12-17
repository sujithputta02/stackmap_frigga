import { redactSecrets } from '../../utils/secretRedactor.js';
import { estimateTokens } from './tokenBudget.js';

export const PROMPT_VERSION = 'v2.0';
export const SCHEMA_VERSION = 'v2.0';

const CRITICALITY_WEIGHT = { Critical: 4, High: 3, Medium: 2, Low: 1 };

function truncateExcerpt(text, maxChars) {
  const clean = redactSecrets((text || '').trim());
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 20) return clean.slice(0, maxChars);
  return `${clean.slice(0, Math.max(0, maxChars - 15)).trimEnd()} ...[truncated]`;
}

function extractKeywords(text) {
  return new Set(
    (text || '')
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((w) => w.length >= 3)
  );
}

function scoreRelevance(excerptObj, keywords, changedServiceName, directNames) {
  const hay = `${excerptObj.title || ''} ${excerptObj.excerpt || ''}`.toLowerCase();
  let score = 0;

  if (changedServiceName && hay.includes(changedServiceName.toLowerCase())) score += 5;
  for (const depName of directNames) {
    if (depName && hay.includes(depName.toLowerCase())) score += 3;
  }
  for (const kw of keywords) {
    if (hay.includes(kw)) score += 1;
  }
  return score;
}

/**
 * Deduplicates, ranks, and bounds runbook excerpts without rewriting or fabricating text.
 */
function prepareRunbookExcerpts({
  runbookExcerpts = [],
  changedServiceName,
  directDependentNames,
  keywords,
  maxExcerptChars,
  maxExcerpts = 4
}) {
  const seenNormalized = new Set();
  const deduped = [];

  for (const rb of runbookExcerpts) {
    const raw = redactSecrets((rb.excerpt || '').trim());
    if (!raw) continue;
    const normKey = raw.toLowerCase().replace(/\s+/g, ' ');
    if (seenNormalized.has(normKey)) continue;
    seenNormalized.add(normKey);

    const score = scoreRelevance(rb, keywords, changedServiceName, directDependentNames);
    deduped.push({
      id: String(rb.runbookId || 'runbook'),
      title: redactSecrets((rb.title || 'Runbook').trim()).slice(0, 100),
      excerpt: truncateExcerpt(raw, maxExcerptChars),
      _score: score
    });
  }

  // Keep highest-relevance excerpts; exclude completely irrelevant ones if we have > 1 and some match
  deduped.sort((a, b) => b._score - a._score || a.id.localeCompare(b.id));
  const hasPositiveMatch = deduped.some((d) => d._score > 0);
  const filtered = hasPositiveMatch
    ? deduped.filter((d) => d._score > 0 || d.id === 'custom_excerpt')
    : deduped;

  return filtered.slice(0, maxExcerpts).map(({ _score, ...rest }) => rest);
}

/**
 * Builds the canonical normalized analysis packet structure synchronously (without network calls)
 * so cache keys and token budgeting share an identical normalized representation.
 */
export function buildNormalizedPacketData(
  {
    project,
    changedService,
    title,
    changeDescription,
    inputSnapshot = {},
    impactResult = {},
    deterministicChecks = {}
  },
  { maxExcerptChars = 800 } = {}
) {
  const changedName = changedService?.name || '';
  const directDeps = [...(impactResult.directDependents || [])].sort(
    (a, b) =>
      (CRITICALITY_WEIGHT[b.criticality] || 0) - (CRITICALITY_WEIGHT[a.criticality] || 0) ||
      String(a.id || '').localeCompare(String(b.id || ''))
  );
  const indirectDeps = [...(impactResult.indirectDependents || [])].sort(
    (a, b) =>
      (a.depth || 2) - (b.depth || 2) ||
      (CRITICALITY_WEIGHT[b.criticality] || 0) - (CRITICALITY_WEIGHT[a.criticality] || 0) ||
      String(a.id || '').localeCompare(String(b.id || ''))
  );

  const keywords = extractKeywords(
    `${title} ${changeDescription} ${inputSnapshot.apiChangeNotes || ''} ${changedName}`
  );
  const directNames = directDeps.map((d) => d.name);

  return {
    project: project?.name || '',
    service: {
      id: String(changedService?._id || changedService?.id || ''),
      name: changedName,
      criticality: changedService?.criticality || 'Medium'
    },
    change: {
      title: truncateExcerpt(title, 160),
      description: truncateExcerpt(changeDescription, 1200),
      apiNotes: truncateExcerpt(inputSnapshot.apiChangeNotes || '', maxExcerptChars),
      testEvidence: truncateExcerpt(inputSnapshot.testEvidence || '', maxExcerptChars),
      deploymentNotes: truncateExcerpt(inputSnapshot.deploymentNotes || '', 500),
      rollbackNotes: truncateExcerpt(inputSnapshot.rollbackNotes || '', 500)
    },
    impact: {
      totalAffected: impactResult.totalAffectedCount ?? directDeps.length + indirectDeps.length,
      direct: directDeps.slice(0, 8).map((d) => ({
        name: d.name,
        crit: d.criticality,
        type: d.dependencyType,
        path: (d.path || []).join(' -> ')
      })),
      indirect: indirectDeps.slice(0, 6).map((d) => ({
        name: d.name,
        crit: d.criticality,
        depth: d.depth,
        path: (d.path || []).join(' -> ')
      }))
    },
    runbooks: prepareRunbookExcerpts({
      runbookExcerpts: inputSnapshot.runbookExcerpts || [],
      changedServiceName: changedName,
      directDependentNames: directNames,
      keywords,
      maxExcerptChars
    }),
    gaps: [...(deterministicChecks.missingEvidence || [])]
      .sort((a, b) => String(a.key || '').localeCompare(String(b.key || '')))
      .map((m) => ({
        key: m.key,
        sev: m.severity,
        label: m.label
      }))
  };
}

/**
 * Builds a compact, secret-redacted analysis packet and enforces `maxInputTokens`
 * by progressively trimming low-priority context while retaining essential evidence.
 */
export async function buildCompactContextPacket(
  context,
  {
    maxInputTokens = 3500,
    maxOutputTokens = 900,
    maxExcerptChars = 800,
    systemInstruction = '',
    countTokensFn
  } = {}
) {
  const packet = buildNormalizedPacketData(context, { maxExcerptChars });

  const measure = async (obj) => {
    const json = JSON.stringify(obj);
    if (countTokensFn) {
      const res = await countTokensFn(json);
      return { json, tokens: res.tokens, method: res.method };
    }
    return {
      json,
      tokens: estimateTokens(`${systemInstruction}\nAnalyze:\n${json}`),
      method: 'conservative_estimate'
    };
  };

  let measured = await measure(packet);

  // Progressive reduction of low-priority context if over budget
  if (measured.tokens > maxInputTokens) {
    packet.impact.indirect = packet.impact.indirect.slice(0, 2);
    measured = await measure(packet);
  }
  if (measured.tokens > maxInputTokens && packet.change.deploymentNotes) {
    packet.change.deploymentNotes = truncateExcerpt(packet.change.deploymentNotes, 150);
    measured = await measure(packet);
  }
  if (measured.tokens > maxInputTokens && packet.runbooks.length > 2) {
    packet.runbooks = packet.runbooks.slice(0, 2);
    measured = await measure(packet);
  }
  if (measured.tokens > maxInputTokens && packet.runbooks.length > 0) {
    packet.runbooks = packet.runbooks.map((rb) => ({
      ...rb,
      excerpt: truncateExcerpt(rb.excerpt, 300)
    }));
    measured = await measure(packet);
  }
  if (measured.tokens > maxInputTokens) {
    packet.impact.direct = packet.impact.direct.slice(0, 4);
    packet.impact.indirect = [];
    measured = await measure(packet);
  }
  if (measured.tokens > maxInputTokens) {
    packet.change.description = truncateExcerpt(packet.change.description, 500);
    packet.change.apiNotes = truncateExcerpt(packet.change.apiNotes, 350);
    packet.change.testEvidence = truncateExcerpt(packet.change.testEvidence, 350);
    measured = await measure(packet);
  }

  if (measured.tokens > maxInputTokens) {
    const err = new Error(
      `Essential change context (${measured.tokens} tokens) exceeds AI_MAX_INPUT_TOKENS (${maxInputTokens}). Shorten the change description or increase AI_MAX_INPUT_TOKENS.`
    );
    err.code = 'CONTEXT_BUDGET_EXCEEDED';
    throw err;
  }

  return {
    packet,
    packetJson: measured.json,
    estimatedInputTokens: measured.tokens,
    tokenCountMethod: measured.method,
    reservedOutputTokens: maxOutputTokens
  };
}
