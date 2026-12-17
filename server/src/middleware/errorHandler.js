import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { redactSecrets } from '../utils/secretRedactor.js';

export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details: (err.issues || err.errors || []).map((e) => ({
          path: (e.path || []).join('.'),
          message: e.message
        }))
      }
    });
  }

  if (err instanceof mongoose.Error.CastError) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'INVALID_ID',
        message: `Invalid identifier for ${err.path}`
      }
    });
  }

  if (err instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'DATABASE_VALIDATION_ERROR',
        message: 'Database validation failed',
        details: Object.values(err.errors).map((e) => ({
          path: e.path,
          message: e.message
        }))
      }
    });
  }

  if (err?.code === 11000) {
    return res.status(409).json({
      success: false,
      error: {
        code: 'DUPLICATE_RECORD',
        message: 'A record with those unique fields already exists'
      }
    });
  }

  const statusCode = err.statusCode || 500;
  const code = err.code || 'INTERNAL_ERROR';
  const safeMsg = redactSecrets(err.message || 'An unexpected error occurred');
  const message =
    statusCode >= 500 && env.nodeEnv === 'production'
      ? 'An unexpected server error occurred'
      : safeMsg;

  if (statusCode >= 500) {
    console.error(`[Error ${statusCode}]`, safeMsg);
  }

  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(err.details ? { details: err.details } : {})
    }
  });
}
