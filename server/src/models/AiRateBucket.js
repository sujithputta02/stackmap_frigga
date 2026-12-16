import mongoose from 'mongoose';

const aiRateBucketSchema = new mongoose.Schema({
  windowKey: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  requestCount: {
    type: Number,
    default: 0
  },
  tokenCount: {
    type: Number,
    default: 0
  },
  expiresAt: {
    type: Date,
    required: true,
    index: { expires: 120 }
  }
});

export const AiRateBucket = mongoose.model('AiRateBucket', aiRateBucketSchema);
