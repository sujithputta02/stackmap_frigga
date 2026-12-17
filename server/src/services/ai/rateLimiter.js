import crypto from 'crypto';
import mongoose from 'mongoose';
import { AiRateBucket } from '../../models/AiRateBucket.js';

const ROLLING_WINDOW_KEY = 'ai_rolling_window';

/**
 * Concurrency lease + rolling-window RPM/TPM limiter for AI provider calls.
 * Supports shared MongoDB atomic state when connected, with an identical
 * rolling-window and lease-ownership model in memory when running without DB.
 */
export class AiRateLimiter {
  constructor({
    maxConcurrent = 2,
    maxRequestsPerMinute = 12,
    maxTokensPerMinute = 40000,
    useMongoStore = true,
    leaseTtlMs = 45_000,
    windowMs = 60_000,
    instanceId = crypto.randomUUID(),
    nowFn = () => Date.now()
  } = {}) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.maxRequestsPerMinute = Math.max(1, maxRequestsPerMinute);
    this.maxTokensPerMinute = Math.max(100, maxTokensPerMinute);
    this.useMongoStore = useMongoStore;
    this.leaseTtlMs = Math.max(100, leaseTtlMs);
    this.windowMs = Math.max(1000, windowMs);
    this.instanceId = instanceId;
    this.nowFn = nowFn;

    // In-memory state
    this.activeLeases = new Map(); // leaseId -> { leaseId, ownerId, acquiredAt, expiresAt }
    this.waitQueue = [];
    this.expiryWakeTimer = null;
    this.events = []; // [{ id, ts, tokens }]
  }

  _isMongoReady() {
    return this.useMongoStore && mongoose.connection.readyState === 1;
  }

  _pruneWindow(now = this.nowFn()) {
    const cutoff = now - this.windowMs;
    this.events = this.events.filter((ev) => ev.ts > cutoff);
  }

  _pruneExpiredLeases(now = this.nowFn()) {
    let removed = 0;
    for (const [id, lease] of this.activeLeases.entries()) {
      if (lease.expiresAt <= now) {
        this.activeLeases.delete(id);
        removed += 1;
      }
    }
    if (removed > 0) {
      this._drainWaitQueue();
    }
    return removed;
  }

  _scheduleNextExpiryWake() {
    if (this.expiryWakeTimer) {
      clearTimeout(this.expiryWakeTimer);
      this.expiryWakeTimer = null;
    }
    if (this.waitQueue.length === 0 || this.activeLeases.size === 0) return;

    const now = this.nowFn();
    let soonest = Infinity;
    for (const lease of this.activeLeases.values()) {
      if (lease.expiresAt < soonest) soonest = lease.expiresAt;
    }
    if (Number.isFinite(soonest)) {
      const delay = Math.max(1, soonest - now);
      this.expiryWakeTimer = setTimeout(() => {
        this.expiryWakeTimer = null;
        this._pruneExpiredLeases();
        this._scheduleNextExpiryWake();
      }, delay);
      if (typeof this.expiryWakeTimer.unref === 'function') {
        this.expiryWakeTimer.unref();
      }
    }
  }

  _drainWaitQueue() {
    const now = this.nowFn();
    while (this.activeLeases.size < this.maxConcurrent && this.waitQueue.length > 0) {
      const next = this.waitQueue.shift();
      next.grant(now);
    }
  }

  async _ensureMongoDoc(windowKey, defaults) {
    await AiRateBucket.collection
      .updateOne(
        { windowKey },
        { $setOnInsert: { windowKey, ...defaults } },
        { upsert: true }
      )
      .catch((err) => {
        if (err?.code !== 11000) throw err;
      });
  }

  /**
   * Acquires a bounded concurrency lease with explicit ownership and TTL expiry.
   */
  async acquireLease({
    waitTimeoutMs = 5000,
    leaseTtlMs = this.leaseTtlMs,
    ownerId = this.instanceId
  } = {}) {
    const effectiveTtlMs = Math.max(50, leaseTtlMs);
    const leaseId = crypto.randomUUID();

    if (this._isMongoReady()) {
      const wallDeadline = Date.now() + waitTimeoutMs;
      const slotKeys = Array.from(
        { length: this.maxConcurrent },
        (_, idx) => `ai_concurrency_slot_${idx}`
      );

      for (const slotKey of slotKeys) {
        await this._ensureMongoDoc(slotKey, {
          leaseId: null,
          ownerId: '',
          acquiredAt: null,
          expiresAt: new Date(0),
          events: [],
          requestCount: 0,
          tokenCount: 0
        });
      }

      while (true) {
        const now = this.nowFn();
        const nowDate = new Date(now);
        const expiresAt = new Date(now + effectiveTtlMs);

        for (const slotKey of slotKeys) {
          const claimed = await AiRateBucket.collection
            .findOneAndUpdate(
              {
                windowKey: slotKey,
                $or: [{ leaseId: null }, { expiresAt: { $lte: nowDate } }]
              },
              {
                $set: {
                  leaseId,
                  ownerId,
                  acquiredAt: nowDate,
                  expiresAt
                }
              },
              { returnDocument: 'after' }
            )
            .catch(() => null);

          if (claimed) {
            let released = false;
            return {
              leaseId,
              slotKey,
              ownerId,
              expiresAt: expiresAt.getTime(),
              release: async () => {
                if (released) return false;
                released = true;
                return this.releaseLease({ leaseId, ownerId, slotKey });
              }
            };
          }
        }

        if (Date.now() >= wallDeadline) break;
        await new Promise((r) => setTimeout(r, 50));
      }

      const err = new Error(
        `Shared AI concurrency limit (${this.maxConcurrent}) reached; please retry shortly.`
      );
      err.code = 'CONCURRENCY_LIMIT';
      throw err;
    }

    // In-memory lease acquisition
    const now = this.nowFn();
    this._pruneExpiredLeases(now);

    if (this.activeLeases.size < this.maxConcurrent) {
      const expiresAt = now + effectiveTtlMs;
      this.activeLeases.set(leaseId, { leaseId, ownerId, acquiredAt: now, expiresAt });
      let released = false;
      return {
        leaseId,
        slotKey: 'memory',
        ownerId,
        expiresAt,
        release: async () => {
          if (released) return false;
          released = true;
          return this.releaseLease({ leaseId, ownerId });
        }
      };
    }

    return new Promise((resolve, reject) => {
      const entry = {
        grant: (grantNow) => {
          clearTimeout(timer);
          const expiresAt = grantNow + effectiveTtlMs;
          this.activeLeases.set(leaseId, {
            leaseId,
            ownerId,
            acquiredAt: grantNow,
            expiresAt
          });
          let released = false;
          resolve({
            leaseId,
            slotKey: 'memory',
            ownerId,
            expiresAt,
            release: async () => {
              if (released) return false;
              released = true;
              return this.releaseLease({ leaseId, ownerId });
            }
          });
        }
      };

      const timer = setTimeout(() => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx !== -1) this.waitQueue.splice(idx, 1);
        const err = new Error(
          `AI concurrency limit (${this.maxConcurrent}) reached; please retry shortly.`
        );
        err.code = 'CONCURRENCY_LIMIT';
        reject(err);
      }, waitTimeoutMs);

      this.waitQueue.push(entry);
      this._scheduleNextExpiryWake();
    });
  }

  /**
   * Releases a concurrency lease only if `leaseId` and `ownerId` still match.
   * Prevents stale workers from releasing a slot already reclaimed after expiry.
   */
  async releaseLease({ leaseId, ownerId = this.instanceId, slotKey = 'memory' }) {
    if (!leaseId) return false;

    if (this._isMongoReady() && slotKey && slotKey !== 'memory') {
      const res = await AiRateBucket.collection
        .updateOne(
          { windowKey: slotKey, leaseId, ownerId },
          {
            $set: {
              leaseId: null,
              ownerId: '',
              acquiredAt: null,
              expiresAt: new Date(0)
            }
          }
        )
        .catch(() => ({ modifiedCount: 0 }));
      return (res?.modifiedCount || 0) > 0;
    }

    const existing = this.activeLeases.get(leaseId);
    if (!existing || existing.ownerId !== ownerId) {
      return false;
    }
    this.activeLeases.delete(leaseId);
    this._drainWaitQueue();
    this._scheduleNextExpiryWake();
    return true;
  }

  async _reserveRollingBudget(estimatedTotalTokens) {
    const est = Math.max(0, Math.round(Number(estimatedTotalTokens) || 0));
    const now = this.nowFn();
    const cutoff = now - this.windowMs;
    const eventId = crypto.randomUUID();

    if (est > this.maxTokensPerMinute) {
      const err = new Error(
        `Estimated request tokens (${est}) exceed per-minute TPM ceiling (${this.maxTokensPerMinute}).`
      );
      err.code = 'LOCAL_TOKEN_LIMIT';
      throw err;
    }

    if (this._isMongoReady()) {
      await this._ensureMongoDoc(ROLLING_WINDOW_KEY, {
        events: [],
        requestCount: 0,
        tokenCount: 0,
        expiresAt: new Date(now + this.windowMs * 2)
      });

      const recentExpr = {
        $filter: {
          input: { $ifNull: ['$events', []] },
          as: 'e',
          cond: { $gt: ['$$e.ts', cutoff] }
        }
      };

      const updated = await AiRateBucket.collection.findOneAndUpdate(
        {
          windowKey: ROLLING_WINDOW_KEY,
          $expr: {
            $and: [
              { $lt: [{ $size: recentExpr }, this.maxRequestsPerMinute] },
              {
                $lte: [
                  {
                    $add: [
                      {
                        $sum: {
                          $map: {
                            input: recentExpr,
                            as: 'e',
                            in: '$$e.tokens'
                          }
                        }
                      },
                      est
                    ]
                  },
                  this.maxTokensPerMinute
                ]
              }
            ]
          }
        },
        [
          {
            $set: {
              windowKey: ROLLING_WINDOW_KEY,
              expiresAt: new Date(now + this.windowMs * 2),
              events: {
                $concatArrays: [recentExpr, [{ id: eventId, ts: now, tokens: est }]]
              }
            }
          }
        ],
        { returnDocument: 'after' }
      );

      if (!updated) {
        const current = await AiRateBucket.collection.findOne({ windowKey: ROLLING_WINDOW_KEY });
        const activeEvents = (current?.events || []).filter((e) => e.ts > cutoff);
        if (activeEvents.length >= this.maxRequestsPerMinute) {
          const err = new Error(
            `Shared AI requests-per-minute ceiling (${this.maxRequestsPerMinute} RPM) reached. Please wait a moment and retry.`
          );
          err.code = 'LOCAL_RATE_LIMIT';
          throw err;
        }
        const err = new Error(
          `Shared AI tokens-per-minute ceiling (${this.maxTokensPerMinute} TPM) reached. Please wait a moment and retry.`
        );
        err.code = 'LOCAL_TOKEN_LIMIT';
        throw err;
      }

      return { eventId, estimatedTokens: est, store: 'mongodb' };
    }

    // In-memory rolling window
    this._pruneWindow(now);

    if (this.events.length >= this.maxRequestsPerMinute) {
      const err = new Error(
        `Local AI requests-per-minute ceiling (${this.maxRequestsPerMinute} RPM) reached. Please wait a moment and retry.`
      );
      err.code = 'LOCAL_RATE_LIMIT';
      throw err;
    }

    const usedTokens = this.events.reduce((sum, ev) => sum + ev.tokens, 0);
    if (usedTokens + est > this.maxTokensPerMinute) {
      const err = new Error(
        `Local AI tokens-per-minute ceiling (${this.maxTokensPerMinute} TPM) reached. Please wait a moment and retry.`
      );
      err.code = 'LOCAL_TOKEN_LIMIT';
      throw err;
    }

    this.events.push({ id: eventId, ts: now, tokens: est });
    return { eventId, estimatedTokens: est, store: 'memory' };
  }

  async _reconcileBudget(reservation, actualTokens, { remove = false } = {}) {
    if (!reservation) return;
    const { eventId, store } = reservation;

    if (store === 'mongodb' && this._isMongoReady()) {
      if (remove) {
        await AiRateBucket.collection
          .updateOne({ windowKey: ROLLING_WINDOW_KEY }, { $pull: { events: { id: eventId } } })
          .catch(() => {});
        return;
      }
      if (typeof actualTokens === 'number' && Number.isFinite(actualTokens) && actualTokens >= 0) {
        await AiRateBucket.collection
          .updateOne(
            { windowKey: ROLLING_WINDOW_KEY },
            { $set: { 'events.$[elem].tokens': Math.round(actualTokens) } },
            { arrayFilters: [{ 'elem.id': eventId }] }
          )
          .catch(() => {});
      }
      return;
    }

    if (remove) {
      this.events = this.events.filter((ev) => ev.id !== eventId);
      return;
    }
    if (typeof actualTokens === 'number' && Number.isFinite(actualTokens) && actualTokens >= 0) {
      const rec = this.events.find((ev) => ev.id === eventId);
      if (rec) rec.tokens = Math.round(actualTokens);
    }
  }

  getWindowSnapshot(now = this.nowFn()) {
    this._pruneWindow(now);
    this._pruneExpiredLeases(now);
    return {
      activeLeases: this.activeLeases.size,
      requestsInWindow: this.events.length,
      tokensInWindow: this.events.reduce((sum, ev) => sum + ev.tokens, 0)
    };
  }

  /**
   * Acquires a concurrency lease, reserves rolling-window RPM + estimated TPM,
   * executes `fn`, reconciles actual token usage (including 0-token failures),
   * and releases the owned lease in `finally`.
   */
  async schedule(estimatedTotalTokens, fn, { waitTimeoutMs = 5000, leaseTtlMs } = {}) {
    const lease = await this.acquireLease({ waitTimeoutMs, leaseTtlMs });
    let reservation = null;

    try {
      reservation = await this._reserveRollingBudget(estimatedTotalTokens);
      const result = await fn(lease);

      if (typeof result?.actualTotalTokens === 'number' && Number.isFinite(result.actualTotalTokens)) {
        await this._reconcileBudget(reservation, Math.max(0, result.actualTotalTokens));
      }

      return result;
    } catch (err) {
      if (reservation) {
        if (typeof err?.actualTotalTokens === 'number' && Number.isFinite(err.actualTotalTokens)) {
          await this._reconcileBudget(reservation, Math.max(0, err.actualTotalTokens));
        } else {
          // Request did not complete with token usage (e.g. 429/timeout/local abort): refund reserved tokens
          // while keeping the RPM attempt slot unless explicitly cancelled before dispatch.
          await this._reconcileBudget(reservation, 0, {
            remove: Boolean(err?.beforeProviderDispatch)
          });
        }
      }
      throw err;
    } finally {
      await lease.release();
    }
  }
}
