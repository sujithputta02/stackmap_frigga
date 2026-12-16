import mongoose from 'mongoose';

export const DEPENDENCY_TYPES = ['sync_api', 'async_event', 'database', 'auth', 'library', 'other'];

const dependencySchema = new mongoose.Schema(
  {
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true
    },
    // Semantics: sourceServiceId depends on targetServiceId (A -> B means A depends on B)
    sourceServiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Service',
      required: true,
      index: true
    },
    targetServiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Service',
      required: true,
      index: true
    },
    dependencyType: {
      type: String,
      enum: DEPENDENCY_TYPES,
      default: 'sync_api'
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: [300, 'Dependency description cannot exceed 300 characters']
    },
    isDemo: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

dependencySchema.index(
  { projectId: 1, sourceServiceId: 1, targetServiceId: 1 },
  { unique: true }
);

export const Dependency = mongoose.model('Dependency', dependencySchema);
