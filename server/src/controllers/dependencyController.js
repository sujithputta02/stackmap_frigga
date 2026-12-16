import mongoose from 'mongoose';
import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { wouldCreateCycle } from '../services/graph/impactAnalysis.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const listDependenciesByProject = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const deps = await Dependency.find({ projectId })
    .populate('sourceServiceId', 'name criticality')
    .populate('targetServiceId', 'name criticality')
    .sort({ createdAt: -1 })
    .lean();

  res.json({ success: true, data: deps });
});

export const createDependency = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const { sourceServiceId, targetServiceId, dependencyType, description } = req.body;

  if (
    !mongoose.Types.ObjectId.isValid(sourceServiceId) ||
    !mongoose.Types.ObjectId.isValid(targetServiceId)
  ) {
    throw new AppError('Invalid service ID format', 400, 'INVALID_OBJECT_ID');
  }

  if (sourceServiceId === targetServiceId) {
    throw new AppError('A service cannot depend on itself', 400, 'SELF_DEPENDENCY_NOT_ALLOWED');
  }

  const [project, sourceSvc, targetSvc] = await Promise.all([
    Project.findById(projectId).lean(),
    Service.findOne({ _id: sourceServiceId, projectId }).lean(),
    Service.findOne({ _id: targetServiceId, projectId }).lean()
  ]);

  if (!project) throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  if (!sourceSvc || !targetSvc) {
    throw new AppError(
      'Both source and target services must exist in the selected project',
      400,
      'INVALID_SERVICE_REFERENCE'
    );
  }

  const duplicate = await Dependency.findOne({
    projectId,
    sourceServiceId,
    targetServiceId
  }).lean();

  if (duplicate) {
    throw new AppError(
      `${sourceSvc.name} already depends on ${targetSvc.name}`,
      409,
      'DUPLICATE_DEPENDENCY'
    );
  }

  const existingDeps = await Dependency.find({ projectId }).lean();
  if (wouldCreateCycle(existingDeps, sourceServiceId, targetServiceId)) {
    throw new AppError(
      `Adding ${sourceSvc.name} -> ${targetSvc.name} would create a dependency cycle`,
      400,
      'DEPENDENCY_CYCLE_DETECTED'
    );
  }

  const created = await Dependency.create({
    projectId,
    sourceServiceId,
    targetServiceId,
    dependencyType,
    description
  });

  const populated = await Dependency.findById(created._id)
    .populate('sourceServiceId', 'name criticality')
    .populate('targetServiceId', 'name criticality')
    .lean();

  res.status(201).json({ success: true, data: populated });
});

export const deleteDependency = asyncHandler(async (req, res) => {
  const deleted = await Dependency.findByIdAndDelete(req.params.dependencyId);
  if (!deleted) {
    throw new AppError('Dependency not found', 404, 'DEPENDENCY_NOT_FOUND');
  }
  res.json({ success: true, data: { deletedId: req.params.dependencyId } });
});

export const getArchitectureGraph = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const project = await Project.findById(projectId).lean();
  if (!project) {
    throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  }

  const [services, dependencies] = await Promise.all([
    Service.find({ projectId }).sort({ name: 1 }).lean(),
    Dependency.find({ projectId }).lean()
  ]);

  res.json({
    success: true,
    data: {
      project,
      services,
      dependencies
    }
  });
});
