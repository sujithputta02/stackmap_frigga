import mongoose from 'mongoose';

export const CRITICALITY_VALUES = ['Low', 'Medium', 'High', 'Critical'];
export const ENVIRONMENT_VALUES = ['Production', 'Staging', 'Development', 'Shared', 'Other'];

const serviceSchema = new mongoose.Schema(
  {
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true
    },
    name: {
      type: String,
      required: [true, 'Service name is required'],
      trim: true,
      maxlength: [100, 'Service name cannot exceed 100 characters']
    },
    description: {
      type: String,
      required: [true, 'Service description is required'],
      trim: true,
      maxlength: [1000, 'Service description cannot exceed 1000 characters']
    },
    owner: {
      type: String,
      required: [true, 'Service owner/team is required'],
      trim: true,
      maxlength: [100, 'Owner cannot exceed 100 characters']
    },
    technology: {
      type: String,
      required: [true, 'Technology/runtime is required'],
      trim: true,
      maxlength: [100, 'Technology cannot exceed 100 characters']
    },
    environment: {
      type: String,
      required: true,
      enum: ENVIRONMENT_VALUES,
      default: 'Production'
    },
    criticality: {
      type: String,
      required: true,
      enum: CRITICALITY_VALUES,
      default: 'Medium'
    },
    repositoryUrl: {
      type: String,
      trim: true,
      default: ''
    },
    documentationUrl: {
      type: String,
      trim: true,
      default: ''
    },
    tags: {
      type: [String],
      default: []
    },
    position: {
      x: { type: Number, default: 0 },
      y: { type: Number, default: 0 }
    },
    isDemo: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

serviceSchema.index({ projectId: 1, name: 1 }, { unique: true });

export const Service = mongoose.model('Service', serviceSchema);
