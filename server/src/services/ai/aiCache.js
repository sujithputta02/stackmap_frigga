import crypto from 'crypto';
import { buildNormalizedPacketData } from './contextBuilder.js';

function cloneReport(value) {
  if (!value || typeof value !== 'object') return value;
  const copy = {
    ...value,
    findings: Array.isArray(value.findings)
      ? value.findings.map((f) => ({
          ...f,
          evidence: Array.isArray(f.evidence) ? f.evidence.map((e) => ({ ...e })) : []
        }))
      : [],
    reviewChecklist: Array.isArray(value.reviewChecklist) ? [...value.reviewChecklist] : [],
    limitations: Array.isArray(value.limitations) ? [...value.limitations] : [],
    metrics: value.metrics ? { ...value.metrics } : {}
  };
  if (value.generatedAt) {
    copy.generatedAt = new Date(value.generatedAt);
  }
  return copy;
}

/**
 * Bounded TTL cache + single-flight in-flight request deduplication for AI reports.
 * Note: L1 in-memory cache is scoped to a single Node.js process; L2 MongoDB cache
 * provides cross-process/restart persistence via `Assessment.aiReport.cacheKey`.
 */
export class AiResultCache {
  constructor({ ttlSeconds = 3600, maxEntries = 200 } = {}) {
    this.ttlMs = Math.max(0, ttlSeconds) * 1000;
    this.maxEntries = maxEntries;
    this.entries = new Map();
    this.inFlight = new Map();
  }

  buildKey({
    projectId,
    project,
    changedServiceId,
    changedService,
    title,
    changeDescription,
    inputSnapshot,
    impactResult,
    deterministicChecks,
    provider,
    model,
    providerCandidates,
    maxInputTokens,
    maxOutputTokens,
    maxExcerptChars,
    promptVersion,
    schemaVersion
  }) {
    const normalizedPacket = buildNormalizedPacketData(
      {
        project: project || { name: '' },
        changedService: changedService || { _id: changedServiceId },
        title,
        changeDescription,
        inputSnapshot,
        impactResult,
        deterministicChecks
      },
      { maxExcerptChars: maxExcerptChars || 800 }
    );

    const directGraph = [...(impactResult?.directDependents || [])]
      .map((d) => ({
        id: String(d.id || ''),
        name: d.name || '',
        criticality: d.criticality || '',
        dependencyType: d.dependencyType || '',
        path: Array.isArray(d.path) ? d.path : []
      }))
      .sort((a, b) => a.id.localeCompare(b.id) || a.dependencyType.localeCompare(b.dependencyType));

    const indirectGraph = [...(impactResult?.indirectDependents || [])]
      .map((d) => ({
        id: String(d.id || ''),
        name: d.name || '',
        criticality: d.criticality || '',
        depth: Number(d.depth || 0),
        path: Array.isArray(d.path) ? d.path : []
      }))
      .sort((a, b) => a.id.localeCompare(b.id) || a.depth - b.depth);

    const evidenceVersions = [...(inputSnapshot?.runbookExcerpts || [])]
      .map((r) => ({
        id: String(r.runbookId || ''),
        title: (r.title || '').trim(),
        excerpt: (r.excerpt || '').trim(),
        updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : ''
      }))
      .sort((a, b) => a.id.localeCompare(b.id) || a.title.localeCompare(b.title));

    const normalizedPayload = {
      projectId: String(projectId || project?._id || project?.id || ''),
      changedServiceId: String(changedServiceId || changedService?._id || changedService?.id || ''),
      serviceMeta: {
        name: changedService?.name || '',
        criticality: changedService?.criticality || '',
        environment: changedService?.environment || '',
        technology: changedService?.technology || ''
      },
      normalizedPacket,
      rawEvidence: {
        title: (title || '').trim(),
        changeDescription: (changeDescription || '').trim(),
        apiChangeNotes: (inputSnapshot?.apiChangeNotes || '').trim(),
        testEvidence: (inputSnapshot?.testEvidence || '').trim(),
        deploymentNotes: (inputSnapshot?.deploymentNotes || '').trim(),
        rollbackNotes: (inputSnapshot?.rollbackNotes || '').trim(),
        runbookExcerpts: evidenceVersions
      },
      graph: {
        totalAffectedCount: Number(impactResult?.totalAffectedCount || 0),
        cycleDetected: Boolean(impactResult?.cycleDetected),
        directGraph,
        indirectGraph
      },
      deterministicChecks: {
        completenessScore: Number(deterministicChecks?.completenessScore ?? 0),
        missingEvidence: [...(deterministicChecks?.missingEvidence || [])]
          .map((m) => `${m.key || ''}:${m.severity || ''}:${m.label || ''}`)
          .sort(),
        documentationWarnings: [...(deterministicChecks?.documentationWarnings || [])]
          .map((w) => `${w.serviceId || ''}:${w.message || ''}`)
          .sort(),
        passedChecks: [...(deterministicChecks?.passedChecks || [])].sort()
      },
      provider: provider || '',
      model: model || '',
      providerCandidates: Array.isArray(providerCandidates)
        ? providerCandidates.map((c) => ({
            provider: c.provider || '',
            model: c.model || '',
            maxInputTokens: Number(c.maxInputTokens || 0),
            maxOutputTokens: Number(c.maxOutputTokens || 0)
          }))
        : [],
      budgets: {
        maxInputTokens: Number(maxInputTokens || 0),
        maxOutputTokens: Number(maxOutputTokens || 0),
        maxExcerptChars: Number(maxExcerptChars || 0)
      },
      promptVersion: promptVersion || '',
      schemaVersion: schemaVersion || ''
    };

    return crypto.createHash('sha256').update(JSON.stringify(normalizedPayload)).digest('hex');
  }

  get(key) {
    if (this.ttlMs <= 0) return null;
    const hit = this.entries.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, hit);
    return cloneReport(hit.value);
  }

  set(key, value) {
    if (this.ttlMs <= 0 || value?.status !== 'completed') return;
    if (typeof value.summary !== 'string' || !value.summary.trim()) return;
    if (!Array.isArray(value.findings)) return;

    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, {
      value: cloneReport(value),
      expiresAt: Date.now() + this.ttlMs
    });
  }

  clear() {
    this.entries.clear();
  }

  /**
   * Deduplicates simultaneous identical requests (single-flight).
   */
  async runSingleFlight(key, fn) {
    if (this.inFlight.has(key)) {
      const shared = await this.inFlight.get(key);
      return cloneReport(shared);
    }
    const promise = Promise.resolve()
      .then(fn)
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, promise);
    const result = await promise;
    return cloneReport(result);
  }
}
