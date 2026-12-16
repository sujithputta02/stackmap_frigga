import { Deployment } from '../models/Deployment.js';
import { Service } from '../models/Service.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const listDeploymentsByProject = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const { serviceId, outcome } = req.query;
  const query = { projectId };
  if (serviceId) query.serviceId = serviceId;
  if (outcome) query.outcome = outcome;

  const deployments = await Deployment.find(query)
    .populate('serviceId', 'name criticality')
    .sort({ deployedAt: -1 })
    .lean();

  res.json({ success: true, data: deployments });
});

export const listDeploymentsByService = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const service = await Service.findById(serviceId).lean();
  if (!service) throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');

  const deployments = await Deployment.find({ serviceId }).sort({ deployedAt: -1 }).lean();
  res.json({ success: true, data: deployments });
});

export const createDeployment = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const service = await Service.findById(serviceId).lean();
  if (!service) throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');

  const deployment = await Deployment.create({
    ...req.body,
    serviceId,
    projectId: service.projectId,
    isManualRecord: true
  });
  res.status(201).json({ success: true, data: deployment });
});

export const deleteDeployment = asyncHandler(async (req, res) => {
  const deleted = await Deployment.findByIdAndDelete(req.params.deploymentId);
  if (!deleted) throw new AppError('Deployment record not found', 404, 'DEPLOYMENT_NOT_FOUND');
  res.json({ success: true, data: { deletedId: req.params.deploymentId } });
});
