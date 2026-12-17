import mongoose from 'mongoose';

function isTransactionUnsupportedError(err) {
  const msg = String(err?.message || '');
  return (
    err?.code === 20 ||
    err?.code === 263 ||
    err?.codeName === 'IllegalOperation' ||
    /transaction numbers are only allowed on a replica set|transactions are not supported|replica set|does not support retryable writes|retryWrites=false/i.test(
      msg
    )
  );
}

/**
 * Runs `workFn(session)` inside a MongoDB multi-document transaction when supported
 * by the connected topology (replica set / Atlas / mongos).
 *
 * When running against standalone MongoDB (or default single-node mongodb-memory-server),
 * falls back to `workFn(null)` so callers can apply compensating rollback logic.
 */
export async function withOptionalTransaction(workFn, { forceFallback = false } = {}) {
  if (forceFallback || mongoose.connection.readyState !== 1) {
    const data = await workFn(null);
    return { data, mode: 'compensating' };
  }

  let session;
  try {
    session = await mongoose.startSession();
  } catch {
    const data = await workFn(null);
    return { data, mode: 'compensating' };
  }

  try {
    let result;
    await session.withTransaction(async () => {
      result = await workFn(session);
    });
    return { data: result, mode: 'transaction' };
  } catch (err) {
    if (isTransactionUnsupportedError(err)) {
      const data = await workFn(null);
      return { data, mode: 'compensating' };
    }
    throw err;
  } finally {
    await session.endSession().catch(() => {});
  }
}
