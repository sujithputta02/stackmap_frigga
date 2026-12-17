import mongoose from 'mongoose';

export const FINDING_SEVERITIES = ['low', 'medium', 'high'];
export const FINDING_CATEGORIES = [
  'dependency',
  'documentation',
  'testing',
  'configuration',
  'rollback',
  'other'
];
export const FINDING_STATUSES = ['Open', 'Accepted', 'Resolved'];

const findingSchema = new mongoose.Schema(
  {
    assessmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Assessment',
      required: true,
      index: true
    },
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true
    },
    source: {
      type: String,
      enum: ['deterministic', 'ai'],
      required: true
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: [200, 'Finding title cannot exceed 200 characters']
    },
    severity: {
      type: String,
      enum: FINDING_SEVERITIES,
      required: true
    },
    category: {
      type: String,
      enum: FINDING_CATEGORIES,
      default: 'other'
    },
    explanation: {
      type: String,
      required: true,
      maxlength: [3000, 'Explanation cannot exceed 3000 characters']
    },
    evidence: [
      {
        sourceType: {
          type: String,
          enum: [
            'change_note',
            'api_note',
            'runbook',
            'dependency_graph',
            'test_evidence',
            'deployment_note',
            'deterministic_rule'
          ]
        },
        sourceId: { type: String, default: '' },
        excerpt: { type: String, default: '' },
        verified: { type: Boolean, default: true }
      }
    ],
    recommendation: {
      type: String,
      required: true,
      maxlength: [1500, 'Recommendation cannot exceed 1500 characters']
    },
    status: {
      type: String,
      enum: FINDING_STATUSES,
      default: 'Open'
    },
    resolutionNote: {
      type: String,
      default: '',
      maxlength: [1000, 'Resolution note cannot exceed 1000 characters']
    },
    findingKey: {
      type: String,
      default: '',
      index: true
    },
    contentHash: {
      type: String,
      default: ''
    },
    analysisVersion: {
      type: Number,
      default: 1,
      index: true
    },
    active: {
      type: Boolean,
      default: true,
      index: true
    },
    supersededAtVersion: {
      type: Number,
      default: null
    },
    reopenedFromStatus: {
      type: String,
      enum: ['', ...FINDING_STATUSES],
      default: ''
    },
    changeNotice: {
      type: String,
      default: ''
    },
    needsHumanReview: {
      type: Boolean,
      default: false
    },
    verificationNote: {
      type: String,
      default: ''
    }
  },
  { timestamps: true }
);

export const Finding = mongoose.model('Finding', findingSchema);
