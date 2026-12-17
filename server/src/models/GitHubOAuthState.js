import mongoose from 'mongoose';

const githubOAuthStateSchema = new mongoose.Schema(
  {
    kind: {
      type: String,
      enum: ['oauth_state', 'exchange_code'],
      required: true,
      index: true
    },
    keyHash: {
      type: String,
      required: true,
      unique: true
    },
    userId: {
      type: String,
      required: true,
      index: true
    },
    returnUrl: {
      type: String,
      default: ''
    },
    username: {
      type: String,
      default: ''
    },
    encryptedToken: {
      type: String,
      default: ''
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  { timestamps: true }
);

githubOAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const GitHubOAuthState = mongoose.model('GitHubOAuthState', githubOAuthStateSchema);
