import mongoose from 'mongoose';
import { AiRateBucket } from '../../models/AiRateBucket.js';

/**
 * Concurrency, RPM, and TPM limiter for AI provider calls.
 * Supports shared MongoDB minute-bucket accounting when MongoDB is connected
 * (so RPM/TPM ceilings hold across restarts and multiple server instances),
 * with automatic in-memory fallback when running without a DB connection.
 */
export class AiRateLimiter {
  constructor({
    maxConcurrent = 2,
    maxRequestsPerMinute = 12,
    maxTokensPerMinute = 40000,
    useMongoStore = true
  } = {}) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.maxRequestsPerMinute = Math.max(1, maxRequestsPerMinute);
    this.maxTokensPerMinute = Math.max(100, maxTokensPerMinute);
    this.useMongoStore = useMongoStore;
    this.activeCount = 0;
    this.waitQueue = [];
    this.requestTimestamps = [];
    this.tokenRecords = []; // { timestamp, tokens }
  }

  _pruneWindow(now = Date.now()) {
    const cutoff = now - 60_000;
    this.requestTimestamps = this.requestTimestamps.filter((ts) => ts > cutoff);
    this.tokenRecords = this.tokenRecords.filter((rec) => rec.timestamp > cutoff);
  }

  _currentTokensInWindow() {
    this._pruneWindow();
    return this.tokenRecords.reduce((sum, rec) => sum + rec.tokens, 0);
  }

  async _acquireSlot(waitTimeoutMs = 5000) {
    const canUseMongo = this.useMongoStore && mongoose.connection.readyState === 1;
    if (canUseMongo) {
      const deadline = Date.now() + waitTimeoutMs;
      const lockKey = 'ai_concurrency_global';
      while (Date.now() < deadline) {
        const doc = await AiRateBucket.findOneAndUpdate(
          {
            windowKey: lockKey,
            $or: [{ requestCount: { $lt: this.maxConcurrent } }, { requestCount: { $exists: false } }]
          },
          {
            $setOnInsert: { windowKey: lockKey },
            $set: { expiresAt: new Date(Date.now() + 120_000) },
            $inc: { requestCount: 1 }
          },
          { upsert: true, new: true }
        ).catch(() => null);

        if (doc) {
          return () =>
            AiRateBucket.updateOne(
              { windowKey: lockKey, requestCount: { $gt: 0 } },
              { $inc: { requestCount: -1 } }
            ).catch(() => {});
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      const err = new Error(
        `Shared AI concurrency limit (${this.maxConcurrent}) reached; please retry shortly.`
      );
      err.code = 'CONCURRENCY_LIMIT';
      throw err;
    }

    if (this.activeCount < this.maxConcurrent) {
      this.activeCount += 1;
      return () => this._releaseSlot();
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx !== -1) this.waitQueue.splice(idx, 1);
        const err = new Error(
          `AI concurrency limit (${this.maxConcurrent}) reached; please retry shortly.`
        );
        err.code = 'CONCURRENCY_LIMIT';
        reject(err);
      }, waitTimeoutMs);

      const entry = {
        resolve: () => {
          clearTimeout(timer);
          this.activeCount += 1;
          resolve(() => this._releaseSlot());
        }
      };
      this.waitQueue.push(entry);
    });
  }

  _releaseSlot() {
    this.activeCount = Math.max(0, this.activeCount - 1);
    const next = this.waitQueue.shift();
    if (next) next.resolve();
  }

  async _reserveMongoBucket(estimatedTotalTokens) {
    const bucketMinute = Math.floor(Date.now() / 60_000);
    const windowKey = `ai_bucket_${bucketMinute}`;
    const expiresAt = new Date((bucketMinute + 2) * 60_000);

    const bucket = await AiRateBucket.findOneAndUpdate(
      { windowKey },
      {
        $setOnInsert: { windowKey, expiresAt },
        $inc: { requestCount: 1, tokenCount: estimatedTotalTokens }
      },
      { upsert: true, new: true }
    );

    if (bucket.requestCount > this.maxRequestsPerMinute) {
      await AiRateBucket.updateOne(
        { windowKey },
        { $inc: { requestCount: -1, tokenCount: -estimatedTotalTokens } }
      );
      const err = new Error(
        `Shared AI requests-per-minute ceiling (${this.maxRequestsPerMinute} RPM) reached. Please wait a moment and retry.`
      );
      err.code = 'LOCAL_RATE_LIMIT';
      throw err;
    }

    if (bucket.tokenCount > this.maxTokensPerMinute) {
      await AiRateBucket.updateOne(
        { windowKey },
        { $inc: { requestCount: -1, tokenCount: -estimatedTotalTokens } }
      );
      const err = new Error(
        `Shared AI tokens-per-minute ceiling (${this.maxTokensPerMinute} TPM) reached. Please wait a moment and retry.`
      );
      err.code = 'LOCAL_TOKEN_LIMIT';
      throw err;
    }

    return windowKey;
  }

  async _reconcileMongoBucket(windowKey, estimatedTotalTokens, actualTotalTokens) {
    const delta = actualTotalTokens - estimatedTotalTokens;
    if (delta === 0) return;
    await AiRateBucket.updateOne({ windowKey }, { $inc: { tokenCount: delta } }).catch(() => {});
  }

  /**
   * Reserves concurrency + RPM + estimated TPM before executing `fn`.
   * Uses MongoDB minute buckets when connected; falls back to in-memory window otherwise.
   */
  async schedule(estimatedTotalTokens, fn, { waitTimeoutMs = 5000 } = {}) {
    const releaseSlot = await this._acquireSlot(waitTimeoutMs);
    let tokenRecord = null;
    let mongoWindowKey = null;

    try {
      const canUseMongo = this.useMongoStore && mongoose.connection.readyState === 1;

      if (canUseMongo) {
        mongoWindowKey = await this._reserveMongoBucket(estimatedTotalTokens);
      } else {
        const now = Date.now();
        this._pruneWindow(now);

        if (this.requestTimestamps.length >= this.maxRequestsPerMinute) {
          const err = new Error(
            `Local AI requests-per-minute ceiling (${this.maxRequestsPerMinute} RPM) reached. Please wait a moment and retry.`
          );
          err.code = 'LOCAL_RATE_LIMIT';
          throw err;
        }

        const usedTokens = this._currentTokensInWindow();
        if (usedTokens + estimatedTotalTokens > this.maxTokensPerMinute) {
          const err = new Error(
            `Local AI tokens-per-minute ceiling (${this.maxTokensPerMinute} TPM) reached. Please wait a moment and retry.`
          );
          err.code = 'LOCAL_TOKEN_LIMIT';
          throw err;
        }

        this.requestTimestamps.push(now);
        tokenRecord = { timestamp: now, tokens: estimatedTotalTokens };
        this.tokenRecords.push(tokenRecord);
      }

      const result = await fn();

      if (typeof result?.actualTotalTokens === 'number' && result.actualTotalTokens > 0) {
        if (mongoWindowKey) {
          await this._reconcileMongoBucket(
            mongoWindowKey,
            estimatedTotalTokens,
            result.actualTotalTokens
          );
        } else if (tokenRecord) {
          tokenRecord.tokens = result.actualTotalTokens;
        }
      }

      return result;
    } finally {
      await releaseSlot();
    }
  }
}
