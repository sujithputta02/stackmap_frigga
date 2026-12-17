import mongoose from 'mongoose';

const aiRateEventSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    ts: { type: Number, required: true },
    tokens: { type: Number, required: true, default: 0 }
  },
  { _id: false }
);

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
  events: {
    type: [aiRateEventSchema],
    default: []
  },
  leaseId: {
    type: String,
    default: null
  },
  ownerId: {
    type: String,
    default: ''
  },
  acquiredAt: {
    type: Date,
    default: null
  },
  expiresAt: {
    type: Date,
    required: true,
    index: { expires: 300 }
  }
});

export const AiRateBucket = mongoose.model('AiRateBucket', aiRateBucketSchema);
