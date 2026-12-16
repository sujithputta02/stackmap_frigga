import { verifyToken } from '../utils/authToken.js';
import { User } from '../models/User.js';
import { AppError } from '../utils/errors.js';

export async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const decoded = verifyToken(token);

    if (!decoded?.sub) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }

    const user = await User.findById(decoded.sub).select('-passwordHash').lean();
    if (!user) {
      return next(new AppError('User account not found', 401, 'UNAUTHORIZED'));
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          `Access denied. Required role: ${allowedRoles.join(' or ')}`,
          403,
          'FORBIDDEN'
        )
      );
    }
    next();
  };
}
