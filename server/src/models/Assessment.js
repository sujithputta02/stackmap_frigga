import mongoose from 'mongoose';

const assessmentSchema = new mongoose.Schema(
  {
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true
    },
    changedServiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Service',
      required: true,
      index: true
    },
    title: {
      type: String,
      required: [true, 'Change title is required'],
      trim: true,
      maxlength: [150, 'Title cannot exceed 150 characters']
    },
    changeDescription: {
      type: String,
      required: [true, 'Change description is required'],
      maxlength: [5000, 'Change description cannot exceed 5000 characters']
    },
    inputSnapshot: {
      apiChangeNotes: { type: String, default: '' },
      selectedRunbookIds: { type: [String], default: [] },
      customRunbookExcerpt: { type: String, default: '' },
      runbookExcerpts: [
        {
          runbookId: String,
          title: String,
          excerpt: String,
          updatedAt: Date
        }
      ],
      testEvidence: { type: String, default: '' },
      deploymentNotes: { type: String, default: '' },
      rollbackNotes: { type: String, default: '' }
    },
    impactResult: {
      changedService: {
        id: String,
        name: String,
        criticality: String
      },
      directDependents: [
        {
          id: String,
          name: String,
          criticality: String,
          dependencyType: String,
          path: [String],
          reason: String
        }
      ],
      indirectDependents: [
        {
          id: String,
          name: String,
          criticality: String,
          depth: Number,
          path: [String],
          reason: String
        }
      ],
      totalAffectedCount: { type: Number, default: 0 },
      cycleDetected: { type: Boolean, default: false }
    },
    deterministicChecks: {
      completenessScore: { type: Number, default: 0 },
      missingEvidence: [
        {
          key: String,
          label: String,
          severity: String,
          reason: String
        }
      ],
      documentationWarnings: [
        {
          serviceId: String,
          serviceName: String,
          message: String
        }
      ],
      passedChecks: [String]
    },
    aiReport: {
      status: {
        type: String,
        enum: ['completed', 'unavailable', 'failed', 'skipped'],
        default: 'skipped'
      },
      provider: { type: String, default: '' },
      model: { type: String, default: '' },
      summary: { type: String, default: '' },
      overallRisk: {
        type: String,
        enum: ['low', 'medium', 'high', 'unknown'],
        default: 'unknown'
      },
      reviewChecklist: [String],
      limitations: [String],
      errorMessage: { type: String, default: '' },
      generatedAt: Date,
      cacheKey: { type: String, index: true },
      metrics: {
        promptVersion: String,
        schemaVersion: String,
        estimatedInputTokens: Number,
        inputTokens: Number,
        outputTokens: Number,
        durationMs: Number,
        cacheHit: Boolean,
        cacheLayer: String,
        retryCount: Number,
        fallbackUsed: Boolean,
        errorCategory: String,
        sourceAssessmentId: String
      }
    },
    analysisVersion: {
      type: Number,
      default: 1
    },
    reanalysisLock: {
      token: { type: String, default: null },
      targetVersion: { type: Number, default: null },
      expiresAt: { type: Date, default: null }
    },
    reanalysisSummary: {
      previousVersion: Number,
      preservedCount: { type: Number, default: 0 },
      reopenedCount: { type: Number, default: 0 },
      disappearedCount: { type: Number, default: 0 },
      reopenedFindings: [
        {
          title: String,
          previousStatus: String,
          reason: String
        }
      ],
      disappearedFindings: [
        {
          title: String,
          source: String,
          category: String,
          previousStatus: String,
          resolutionNote: String
        }
      ]
    },
    overallRisk: {
      type: String,
      enum: ['low', 'medium', 'high', 'unknown'],
      default: 'unknown'
    },
    status: {
      type: String,
      enum: ['draft', 'completed', 'partial'],
      default: 'completed'
    },
    isDemo: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

export const Assessment = mongoose.model('Assessment', assessmentSchema);
