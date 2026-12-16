import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { Runbook } from '../models/Runbook.js';
import { Deployment } from '../models/Deployment.js';
import { computeImpactAnalysis } from '../services/graph/impactAnalysis.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const listServicesByProject = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const { search, criticality, environment } = req.query;

  const project = await Project.findById(projectId).lean();
  if (!project) {
    throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  }

  const query = { projectId };
  if (criticality) query.criticality = criticality;
  if (environment) query.environment = environment;
  if (search) {
    const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    query.$or = [{ name: regex }, { description: regex }, { owner: regex }, { technology: regex }];
  }

  const services = await Service.find(query).sort({ name: 1 }).lean();
  res.json({ success: true, data: services });
});

export const createService = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const project = await Project.findById(projectId).lean();
  if (!project) {
    throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  }

  const duplicate = await Service.findOne({
    projectId,
    name: { $regex: `^${req.body.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
  }).lean();
  if (duplicate) {
    throw new AppError(
      `A service named "${req.body.name}" already exists in this project`,
      409,
      'DUPLICATE_SERVICE_NAME'
    );
  }

  const service = await Service.create({ ...req.body, projectId });
  res.status(201).json({ success: true, data: service });
});

export const getServiceById = asyncHandler(async (req, res) => {
  const service = await Service.findById(req.params.serviceId).lean();
  if (!service) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }

  const [outboundDeps, inboundDeps, runbooks, deployments] = await Promise.all([
    Dependency.find({ sourceServiceId: service._id })
      .populate('targetServiceId', 'name criticality technology environment')
      .lean(),
    Dependency.find({ targetServiceId: service._id })
      .populate('sourceServiceId', 'name criticality technology environment')
      .lean(),
    Runbook.find({ serviceId: service._id }).sort({ updatedAt: -1 }).lean(),
    Deployment.find({ serviceId: service._id }).sort({ deployedAt: -1 }).lean()
  ]);

  res.json({
    success: true,
    data: {
      ...service,
      dependencies: outboundDeps,
      dependents: inboundDeps,
      runbooks,
      deployments
    }
  });
});

export const updateService = asyncHandler(async (req, res) => {
  const existing = await Service.findById(req.params.serviceId);
  if (!existing) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }

  if (req.body.name && req.body.name.toLowerCase() !== existing.name.toLowerCase()) {
    const duplicate = await Service.findOne({
      projectId: existing.projectId,
      _id: { $ne: existing._id },
      name: { $regex: `^${req.body.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
    }).lean();
    if (duplicate) {
      throw new AppError(
        `A service named "${req.body.name}" already exists in this project`,
        409,
        'DUPLICATE_SERVICE_NAME'
      );
    }
  }

  const updated = await Service.findByIdAndUpdate(req.params.serviceId, req.body, {
    new: true,
    runValidators: true
  });
  res.json({ success: true, data: updated });
});

export const deleteService = asyncHandler(async (req, res) => {
  const service = await Service.findById(req.params.serviceId);
  if (!service) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }

  await Promise.all([
    Dependency.deleteMany({
      $or: [{ sourceServiceId: service._id }, { targetServiceId: service._id }]
    }),
    Runbook.deleteMany({ serviceId: service._id }),
    Deployment.deleteMany({ serviceId: service._id }),
    Service.findByIdAndDelete(service._id)
  ]);

  res.json({ success: true, data: { deletedId: req.params.serviceId } });
});

export const getServiceImpact = asyncHandler(async (req, res) => {
  const service = await Service.findById(req.params.serviceId).lean();
  if (!service) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }

  const [services, dependencies] = await Promise.all([
    Service.find({ projectId: service.projectId }).lean(),
    Dependency.find({ projectId: service.projectId }).lean()
  ]);

  const impact = computeImpactAnalysis({
    services,
    dependencies,
    changedServiceId: service._id
  });

  res.json({ success: true, data: impact });
});
