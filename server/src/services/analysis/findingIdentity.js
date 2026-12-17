import crypto from 'crypto';

/**
 * Computes a stable finding identity (`findingKey`) from source, category, normalized title,
 * and sorted evidence references, plus a `contentHash` to detect material changes.
 */
export function computeFindingIdentity(finding) {
  const source = String(finding.source || 'deterministic');
  const category = String(finding.category || 'other');
  const normalizedTitle = String(finding.title || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

  const evidenceRefs = (Array.isArray(finding.evidence) ? finding.evidence : [])
    .map((ev) => `${String(ev.sourceType || '')}:${String(ev.sourceId || '').trim()}`)
    .sort();

  const findingKey = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        source,
        category,
        title: normalizedTitle,
        evidenceRefs
      })
    )
    .digest('hex');

  const normalizedEvidence = (Array.isArray(finding.evidence) ? finding.evidence : [])
    .map((ev) => ({
      sourceType: String(ev.sourceType || ''),
      sourceId: String(ev.sourceId || '').trim(),
      excerpt: String(ev.excerpt || '').trim()
    }))
    .sort((a, b) =>
      `${a.sourceType}:${a.sourceId}:${a.excerpt}`.localeCompare(
        `${b.sourceType}:${b.sourceId}:${b.excerpt}`
      )
    );

  const contentHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        severity: String(finding.severity || 'medium'),
        explanation: String(finding.explanation || '').trim(),
        recommendation: String(finding.recommendation || '').trim(),
        evidence: normalizedEvidence
      })
    )
    .digest('hex');

  return { findingKey, contentHash };
}
