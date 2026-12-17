function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/gi, ' ').replace(/```/g, ' '))
    .replace(/[`"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTrailingPunct(text) {
  return text
    .replace(/\.\.\.\[truncated\]$/i, '')
    .replace(/\.{3,}$/, '')
    .replace(/[.;:,!?]+$/, '')
    .trim();
}

const NEGATION_TOKENS = new Set([
  'not',
  'never',
  'no',
  'none',
  'nothing',
  'neither',
  'without',
  'absent',
  'missing',
  'removed',
  'zero',
  'disabled',
  'fails',
  'failed'
]);

/**
 * Extracts concrete factual claims: endpoints, paths, version numbers,
 * snake_case / CamelCase identifiers, and standalone numeric metrics.
 */
export function extractFactualClaims(text) {
  const raw = String(text || '');
  const norm = normalizeText(raw);

  const endpoints = norm.match(/(?:^|[\s(])(\/[a-z0-9_./:-]{2,})/g)?.map((s) => s.trim().replace(/^[(\s]+/, '').replace(/[.,;:)]+$/, '')) || [];
  const versions = norm.match(/\bv?\d+\.\d+(?:\.\d+)*\b/g) || [];
  const snakeIds = norm.match(/\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g) || [];
  const camelIds = raw.match(/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\b/g)?.map((s) => s.toLowerCase()) || [];
  const numbers = norm.match(/\b\d+(?:\.\d+)?%?\b/g) || [];

  // Dependency arrow pairs like "A -> B" or "A → B"
  const arrowPaths = [];
  const arrowRegex = /([a-z0-9_-]+(?:\s+[a-z0-9_-]+){0,2})\s*(?:->|→)\s*([a-z0-9_-]+(?:\s+[a-z0-9_-]+){0,2})/gi;
  let m;
  while ((m = arrowRegex.exec(norm)) !== null) {
    arrowPaths.push(`${m[1].trim()} -> ${m[2].trim()}`);
  }

  return {
    endpoints: [...new Set(endpoints)],
    versions: [...new Set(versions)],
    snakeIds: [...new Set(snakeIds)],
    camelIds: [...new Set(camelIds)],
    numbers: [...new Set(numbers)],
    arrowPaths: [...new Set(arrowPaths)]
  };
}

function findUnsupportedClaims(claimsText, referenceText) {
  const normRef = normalizeText(referenceText);
  if (!normRef) return ['empty reference source'];
  const claims = extractFactualClaims(claimsText);
  const unsupported = [];

  for (const ep of claims.endpoints) {
    if (!normRef.includes(ep)) unsupported.push(`endpoint:${ep}`);
  }
  for (const ver of claims.versions) {
    if (!normRef.includes(ver)) unsupported.push(`version:${ver}`);
  }
  for (const id of claims.snakeIds) {
    if (!normRef.includes(id)) unsupported.push(`identifier:${id}`);
  }
  for (const cid of claims.camelIds) {
    if (!normRef.includes(cid)) unsupported.push(`symbol:${cid}`);
  }
  for (const path of claims.arrowPaths) {
    if (!normRef.includes(path)) unsupported.push(`path:${path}`);
  }

  const refNums = new Set(normRef.match(/\b\d+(?:\.\d+)?%?\b/g) || []);
  for (const num of claims.numbers) {
    if (!refNums.has(num)) unsupported.push(`number:${num}`);
  }

  return unsupported;
}

function hasNegationMismatch(excerptNorm, sourceNorm) {
  const excerptWords = excerptNorm.match(/\b[a-z]+\b/g) || [];
  const sourceWords = new Set(sourceNorm.match(/\b[a-z]+\b/g) || []);
  for (const w of excerptWords) {
    if (NEGATION_TOKENS.has(w) && !sourceWords.has(w)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks excerpt provenance conservatively:
 * 1. Exact normalized substring match -> verified.
 * 2. Ordered ellipsis segment match -> each segment >= 8 chars must be an exact substring in order,
 *    with zero unsupported identifiers/endpoints/versions/numbers/paths and zero negation flips.
 * Never accepts arbitrary bag-of-words vocabulary overlap.
 */
function isExcerptSupported(excerpt, sourceText) {
  const normSource = normalizeText(sourceText);
  const normExcerpt = stripTrailingPunct(normalizeText(excerpt));

  if (!normExcerpt || !normSource) return false;

  if (normSource.includes(normExcerpt)) {
    return true;
  }

  // Reject any excerpt that introduces unsupported specific claims or flips negation
  if (findUnsupportedClaims(normExcerpt, normSource).length > 0) {
    return false;
  }
  if (hasNegationMismatch(normExcerpt, normSource)) {
    return false;
  }

  // Support ellipsis-trimmed quotes only if every segment appears in exact order in source
  const segments = normExcerpt
    .split(/\s*\.{3,}\s*/)
    .map((s) => stripTrailingPunct(s))
    .filter((s) => s.length >= 8);

  if (segments.length > 0) {
    let cursor = 0;
    let allOrdered = true;
    for (const seg of segments) {
      const idx = normSource.indexOf(seg, cursor);
      if (idx === -1) {
        allOrdered = false;
        break;
      }
      cursor = idx + seg.length;
    }
    if (allOrdered) return true;
  }

  return false;
}

function buildPacketCorpus(packet = {}) {
  const change = packet?.change || {};
  const service = packet?.service || {};
  const impact = packet?.impact || {};
  const runbooks = Array.isArray(packet?.runbooks) ? packet.runbooks : [];
  const gaps = Array.isArray(packet?.gaps) ? packet.gaps : [];

  return [
    packet.project || '',
    service.name || '',
    service.criticality || '',
    change.title || '',
    change.description || '',
    change.apiNotes || '',
    change.testEvidence || '',
    change.deploymentNotes || '',
    change.rollbackNotes || '',
    ...runbooks.map((r) => `${r.title || ''}\n${r.excerpt || ''}`),
    ...(impact.direct || []).map((d) => `${d.name} ${d.crit} ${d.type} ${d.path}`),
    ...(impact.indirect || []).map((d) => `${d.name} ${d.crit} depth ${d.depth} ${d.path}`),
    ...gaps.map((g) => `${g.key} ${g.sev} ${g.label}`),
    String(impact.totalAffected ?? '')
  ]
    .filter(Boolean)
    .join('\n');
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
      ...direct.map(
        (d) =>
          `direct ${d.name} ${d.crit} ${d.type} ${d.path} | ${d.name} directly depends on ${service.name || ''} (${d.type})`
      ),
      ...indirect.map(
        (d) =>
          `indirect depth ${d.depth} ${d.name} ${d.crit} ${d.path} | ${d.name} transitively depends on ${service.name || ''}`
      )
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
 * against the exact compact packet supplied to the model, and checks whether the
 * finding's explanation introduces factual claims (endpoints, identifiers, versions,
 * numbers, paths) unsupported by the verified evidence or supplied packet.
 */
export function verifyAiFindingsEvidence(findings = [], packet = {}) {
  const verifiedFindings = [];
  const packetCorpus = buildPacketCorpus(packet);
  let removedEvidenceCount = 0;
  let removedFindingsCount = 0;
  let flaggedForReviewCount = 0;

  for (const finding of findings) {
    const rawEvidence = Array.isArray(finding?.evidence) ? finding.evidence : [];
    const keptEvidence = [];
    const resolvedSourceTexts = [];

    for (const ev of rawEvidence) {
      const resolved = resolveSourceEntry(ev, packet);
      if (!resolved || !isExcerptSupported(ev.excerpt, resolved.sourceText)) {
        removedEvidenceCount += 1;
        continue;
      }
      resolvedSourceTexts.push(resolved.sourceText);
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

    const explanationText = `${finding.title || ''}\n${finding.explanation || ''}`;
    const unsupportedInPacket = findUnsupportedClaims(explanationText, packetCorpus);
    const citedOnlyCorpus = [...keptEvidence.map((e) => e.excerpt), ...resolvedSourceTexts].join('\n');
    const unsupportedInCited = findUnsupportedClaims(explanationText, citedOnlyCorpus);

    let needsHumanReview = false;
    let verificationNote = '';

    if (unsupportedInPacket.length > 0) {
      needsHumanReview = true;
      flaggedForReviewCount += 1;
      verificationNote = `Explanation introduces claims not present in supplied packet (${unsupportedInPacket.slice(0, 4).join(', ')}); human review required.`;
    } else if (unsupportedInCited.length > 0) {
      needsHumanReview = true;
      flaggedForReviewCount += 1;
      verificationNote = `Explanation references packet details outside its cited excerpt(s) (${unsupportedInCited.slice(0, 4).join(', ')}); verify full context.`;
    }

    verifiedFindings.push({
      ...finding,
      evidence: keptEvidence,
      needsHumanReview,
      verificationNote
    });
  }

  return {
    findings: verifiedFindings,
    removedEvidenceCount,
    removedFindingsCount,
    flaggedForReviewCount
  };
}
