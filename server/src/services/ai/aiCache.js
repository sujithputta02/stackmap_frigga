import crypto from 'crypto';

/**
 * Bounded TTL cache + single-flight in-flight request deduplication for AI reports.
 * Note: In-memory cache is scoped to a single Node.js process; multi-instance
 * deployments would require a shared store if cross-instance caching is needed.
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
    changedServiceId,
    title,
    changeDescription,
    inputSnapshot,
    impactResult,
    provider,
    model,
    promptVersion,
    schemaVersion
  }) {
    const normalizedPayload = {
      projectId: String(projectId || ''),
      changedServiceId: String(changedServiceId || ''),
      title: (title || '').trim(),
      changeDescription: (changeDescription || '').trim(),
      apiChangeNotes: (inputSnapshot?.apiChangeNotes || '').trim(),
      testEvidence: (inputSnapshot?.testEvidence || '').trim(),
      deploymentNotes: (inputSnapshot?.deploymentNotes || '').trim(),
      rollbackNotes: (inputSnapshot?.rollbackNotes || '').trim(),
      runbookExcerpts: (inputSnapshot?.runbookExcerpts || []).map((r) => ({
        id: String(r.runbookId || ''),
        excerpt: (r.excerpt || '').trim()
      })),
      directIds: (impactResult?.directDependents || []).map((d) => `${d.id}:${d.dependencyType || ''}`),
      indirectIds: (impactResult?.indirectDependents || []).map((d) => `${d.id}:${d.depth || ''}`),
      provider: provider || '',
      model: model || '',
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
    return hit.value;
  }

  set(key, value) {
    if (this.ttlMs <= 0 || value?.status !== 'completed') return;
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      this.entries.delete(oldestKey);
    }
    this.entries.set(key, {
      value,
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
      return this.inFlight.get(key);
    }
    const promise = Promise.resolve().then(fn).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }
}
