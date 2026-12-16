import mongoose from 'mongoose';
import { AppError } from '../utils/errors.js';

export function validateBody(schema) {
  return (req, _res, next) => {
    const parsed = schema.parse(req.body);
    req.body = parsed;
    next();
  };
}

export function validateObjectId(...paramNames) {
  return (req, _res, next) => {
    for (const param of paramNames) {
      const value = req.params[param];
      if (!mongoose.Types.ObjectId.isValid(value)) {
        return next(new AppError(`Invalid ${param} format`, 400, 'INVALID_OBJECT_ID'));
      }
    }
    next();
  };
}
