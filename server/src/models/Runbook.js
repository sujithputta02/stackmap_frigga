import mongoose from 'mongoose';

export const RUNBOOK_CATEGORIES = ['Setup', 'API', 'Operations', 'Troubleshooting', 'Architecture', 'Other'];

const runbookSchema = new mongoose.Schema(
  {
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true
    },
    serviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Service',
      required: true,
      index: true
    },
    title: {
      type: String,
      required: [true, 'Runbook title is required'],
      trim: true,
      maxlength: [150, 'Title cannot exceed 150 characters']
    },
    content: {
      type: String,
      required: [true, 'Runbook content is required'],
      maxlength: [20000, 'Content cannot exceed 20000 characters']
    },
    category: {
      type: String,
      required: true,
      enum: RUNBOOK_CATEGORIES,
      default: 'Operations'
    },
    lastReviewedAt: {
      type: Date,
      default: Date.now
    },
    isDemo: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

export const Runbook = mongoose.model('Runbook', runbookSchema);
