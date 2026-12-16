import mongoose from 'mongoose';

export const DEPLOYMENT_OUTCOMES = ['Success', 'Failed', 'Rolled Back', 'Unknown'];

const deploymentSchema = new mongoose.Schema(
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
    version: {
      type: String,
      required: [true, 'Release/version identifier is required'],
      trim: true,
      maxlength: [80, 'Version cannot exceed 80 characters']
    },
    environment: {
      type: String,
      required: [true, 'Environment is required'],
      trim: true,
      maxlength: [60, 'Environment cannot exceed 60 characters']
    },
    deployedAt: {
      type: Date,
      required: true,
      default: Date.now
    },
    summary: {
      type: String,
      required: [true, 'Deployment summary is required'],
      trim: true,
      maxlength: [1000, 'Summary cannot exceed 1000 characters']
    },
    outcome: {
      type: String,
      required: true,
      enum: DEPLOYMENT_OUTCOMES,
      default: 'Success'
    },
    referenceUrl: {
      type: String,
      trim: true,
      default: ''
    },
    isManualRecord: {
      type: Boolean,
      default: true
    },
    source: {
      type: String,
      enum: ['manual', 'github_release', 'github_commit', 'cicd_webhook', 'k8s_telemetry'],
      default: 'manual'
    },
    isDemo: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

deploymentSchema.index({ projectId: 1, deployedAt: -1 });
deploymentSchema.index({ serviceId: 1, deployedAt: -1 });

export const Deployment = mongoose.model('Deployment', deploymentSchema);
