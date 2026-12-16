import { User, USER_ROLES } from '../models/User.js';
import { hashPassword, signToken, verifyPassword } from '../utils/authToken.js';
import { AppError, asyncHandler } from '../utils/errors.js';

function formatUser(user) {
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt
  };
}

export const register = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await User.findOne({ email: normalizedEmail }).lean();
  if (existing) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
  }

  // First user registered in an empty workspace becomes Admin automatically
  const userCount = await User.countDocuments();
  const role = userCount === 0 ? 'Admin' : 'Engineer';

  const user = await User.create({
    name: name.trim(),
    email: normalizedEmail,
    passwordHash: hashPassword(password),
    role
  });

  const token = signToken({ sub: String(user._id), role: user.role });

  res.status(201).json({
    success: true,
    data: {
      token,
      user: formatUser(user)
    }
  });
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const normalizedEmail = email.trim().toLowerCase();

  const user = await User.findOne({ email: normalizedEmail });
  if (!user || !verifyPassword(password, user.passwordHash)) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const token = signToken({ sub: String(user._id), role: user.role });

  res.json({
    success: true,
    data: {
      token,
      user: formatUser(user)
    }
  });
});

export const demoLogin = asyncHandler(async (_req, res) => {
  const demoEmail = 'admin@stackmap.local';
  let user = await User.findOne({ email: demoEmail });

  if (!user) {
    user = await User.create({
      name: 'Demo Platform Admin',
      email: demoEmail,
      passwordHash: hashPassword('StackMapDemo123!'),
      role: 'Admin'
    });
  }

  const token = signToken({ sub: String(user._id), role: user.role });

  res.json({
    success: true,
    data: {
      token,
      user: formatUser(user)
    }
  });
});

export const getMe = asyncHandler(async (req, res) => {
  res.json({ success: true, data: req.user });
});

export const listUsers = asyncHandler(async (_req, res) => {
  const users = await User.find().select('-passwordHash').sort({ createdAt: 1 }).lean();
  res.json({ success: true, data: users });
});

export const updateUserRole = asyncHandler(async (req, res) => {
  const { role } = req.body;
  if (!USER_ROLES.includes(role)) {
    throw new AppError(`Invalid role. Must be one of: ${USER_ROLES.join(', ')}`, 400, 'INVALID_ROLE');
  }

  const updated = await User.findByIdAndUpdate(
    req.params.userId,
    { role },
    { new: true, runValidators: true }
  ).select('-passwordHash');

  if (!updated) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  res.json({ success: true, data: updated });
});
