import mongoose from 'mongoose';

const projectSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Project name is required'],
      trim: true,
      maxlength: [100, 'Project name cannot exceed 100 characters']
    },
    description: {
      type: String,
      required: [true, 'Project description is required'],
      trim: true,
      maxlength: [1000, 'Project description cannot exceed 1000 characters']
    },
    teamLabel: {
      type: String,
      trim: true,
      default: '',
      maxlength: [100, 'Team label cannot exceed 100 characters']
    },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    memberIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      default: []
    },
    isDemo: {
      type: Boolean,
      default: false
    }
  },
  { timestamps: true }
);

export const Project = mongoose.model('Project', projectSchema);
