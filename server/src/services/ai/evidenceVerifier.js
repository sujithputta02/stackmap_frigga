function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/gi, ' ').replace(/```/g, ' '))
    .replace(/[`"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTokens(normText) {
  return normText.match(/[a-z0-9_./:-]{2,}/g) || [];
}

function extractSpecificIdentifiers(normText) {
  return normText.match(/(?:\/[a-z0-9_./-]+|[a-z]+_[a-z0-9_]+|[a-z]+\d+[a-z0-9]*)/g) || [];
}

function isExcerptSupported(excerpt, sourceText) {
  const normSource = normalizeText(sourceText);
  const rawNormExcerpt = normalizeText(excerpt)
    .replace(/\.\.\.\[truncated\]$/i, '')
    .replace(/\.{3,}$/, '')
    .replace(/[.;:,!?]+$/, '')
    .trim();

  if (!rawNormExcerpt || !normSource) return false;

  if (normSource.includes(rawNormExcerpt)) {
    return true;
  }

  // Reject if excerpt introduces specific endpoints, snake_case identifiers, or versioned names not in source
  const specificIds = extractSpecificIdentifiers(rawNormExcerpt);
  for (const ident of specificIds) {
    if (!normSource.includes(ident)) {
      return false;
    }
  }

  const excerptTokens = extractTokens(rawNormExcerpt).filter((t) => t.length >= 3);
  if (excerptTokens.length === 0) return false;

  const sourceTokens = new Set(extractTokens(normSource));
  let matched = 0;
  for (const tok of excerptTokens) {
    if (sourceTokens.has(tok)) matched += 1;
  }
  const overlapRatio = matched / excerptTokens.length;
  if (overlapRatio < 0.7) return false;

  if (excerptTokens.length >= 2) {
    let hasBigram = false;
    for (let i = 0; i < excerptTokens.length - 1; i++) {
      const bigram = `${excerptTokens[i]} ${excerptTokens[i + 1]}`;
      if (normSource.includes(bigram)) {
        hasBigram = true;
        break;
      }
    }
    if (!hasBigram) return false;
  }

  return true;
}

function resolveSourceEntry(ev, packet) {
  const sourceType = String(ev?.sourceType || '');
  const sourceId = String(ev?.sourceId || '').trim();
  const change = packet?.change || {};
  const service = packet?.service || {};
  const impact = packet?.impact || {};
  const runbooks = Array.isArray(packet?.runbooks) ? packet.runbooks : [];

  if (sourceType === 'runbook') {
    const matched =
      runbooks.find((r) => String(r.id) === sourceId) ||
      runbooks.find(
        (r) =>
          sourceId &&
          String(r.title || '').toLowerCase() === sourceId.toLowerCase()
      );
    if (!matched) return null;
    return {
      canonicalSourceId: String(matched.id),
      sourceText: `${matched.title || ''}\n${matched.excerpt || ''}`
    };
  }

  if (sourceType === 'api_note') {
    if (!change.apiNotes) return null;
    const allowed = new Set(['input:apiChangeNotes', 'apiChangeNotes', 'api_note', 'supplied_context', '']);
    if (!allowed.has(sourceId)) return null;
    return {
      canonicalSourceId: sourceId || 'input:apiChangeNotes',
      sourceText: change.apiNotes
    };
  }

  if (sourceType === 'test_evidence') {
    if (!change.testEvidence) return null;
    const allowed = new Set(['input:testEvidence', 'testEvidence', 'test_evidence', 'supplied_context', '']);
    if (!allowed.has(sourceId)) return null;
    return {
      canonicalSourceId: sourceId || 'input:testEvidence',
      sourceText: change.testEvidence
    };
  }

  if (sourceType === 'deployment_note') {
    const combined = [change.deploymentNotes, change.rollbackNotes].filter(Boolean).join('\n');
    if (!combined) return null;
    const allowed = new Set([
      'input:deploymentNotes',
      'input:rollbackNotes',
      'deploymentNotes',
      'rollbackNotes',
      'deployment_note',
      'supplied_context',
      ''
    ]);
    if (!allowed.has(sourceId)) return null;
    return {
      canonicalSourceId: sourceId || 'input:deploymentNotes',
      sourceText: combined
    };
  }

  if (sourceType === 'change_note') {
    const combined = [change.title, change.description, change.rollbackNotes]
      .filter(Boolean)
      .join('\n');
    if (!combined) return null;
    const allowed = new Set([
      'input:changeDescription',
      'input:title',
      'input:rollbackNotes',
      'changeDescription',
      'change_note',
      'supplied_context',
      ''
    ]);
    if (!allowed.has(sourceId)) return null;
    return {
      canonicalSourceId: sourceId || 'input:changeDescription',
      sourceText: combined
    };
  }

  if (sourceType === 'dependency_graph') {
    const direct = Array.isArray(impact.direct) ? impact.direct : [];
    const indirect = Array.isArray(impact.indirect) ? impact.indirect : [];
    const depNames = new Set([
      service.name,
      ...direct.map((d) => d.name),
      ...indirect.map((d) => d.name)
    ].filter(Boolean));
    const allowed = new Set([
      `graph:${service.id || ''}`,
      String(service.id || ''),
      'graph:impact',
      'dependency_graph',
      'supplied_context',
      ''
    ]);
    if (!allowed.has(sourceId) && !depNames.has(sourceId)) return null;

    const lines = [
      `service ${service.name || ''} (${service.criticality || ''}) totalAffected ${impact.totalAffected ?? direct.length + indirect.length}`,
      ...direct.map((d) => `direct ${d.name} ${d.crit} ${d.type} ${d.path}`),
      ...indirect.map((d) => `indirect depth ${d.depth} ${d.name} ${d.crit} ${d.path}`)
    ];
    return {
      canonicalSourceId: sourceId || `graph:${service.id || 'impact'}`,
      sourceText: lines.join('\n')
    };
  }

  return null;
}

/**
 * Validates every AI-generated evidence citation (`sourceType`, `sourceId`, `excerpt`)
 * against the exact compact packet supplied to the model.
 * Strips unsupported citations and rejects findings left with zero verified evidence.
 */
export function verifyAiFindingsEvidence(findings = [], packet = {}) {
  const verifiedFindings = [];
  let removedEvidenceCount = 0;
  let removedFindingsCount = 0;

  for (const finding of findings) {
    const rawEvidence = Array.isArray(finding?.evidence) ? finding.evidence : [];
    const keptEvidence = [];

    for (const ev of rawEvidence) {
      const resolved = resolveSourceEntry(ev, packet);
      if (!resolved || !isExcerptSupported(ev.excerpt, resolved.sourceText)) {
        removedEvidenceCount += 1;
        continue;
      }
      keptEvidence.push({
        sourceType: ev.sourceType,
        sourceId: resolved.canonicalSourceId,
        excerpt: ev.excerpt,
        verified: true
      });
    }

    if (keptEvidence.length === 0) {
      removedFindingsCount += 1;
      continue;
    }

    verifiedFindings.push({
      ...finding,
      evidence: keptEvidence
    });
  }

  return {
    findings: verifiedFindings,
    removedEvidenceCount,
    removedFindingsCount
  };
}
