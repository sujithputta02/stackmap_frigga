import mongoose from 'mongoose';

export const USER_ROLES = ['Admin', 'Engineer', 'Viewer'];

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      maxlength: [80, 'Name cannot exceed 80 characters']
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    passwordHash: {
      type: String,
      required: true
    },
    role: {
      type: String,
      enum: USER_ROLES,
      default: 'Engineer'
    },
    githubToken: {
      type: String,
      default: '',
      select: false
    },
    githubUsername: {
      type: String,
      default: ''
    }
  },
  { timestamps: true }
);

export const User = mongoose.model('User', userSchema);
