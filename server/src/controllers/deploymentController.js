import mongoose from 'mongoose';
import { Deployment } from '../models/Deployment.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import {
  assertDeploymentAccess,
  assertProjectAccess,
  assertServiceAccess
} from '../utils/projectAccess.js';

export const listDeploymentsByProject = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  await assertProjectAccess(req, projectId);

  const { serviceId, outcome } = req.query;
  const query = { projectId };
  if (serviceId) {
    if (!mongoose.Types.ObjectId.isValid(String(serviceId))) {
      throw new AppError('Invalid serviceId filter format', 400, 'INVALID_OBJECT_ID');
    }
    query.serviceId = String(serviceId);
  }
  if (outcome) query.outcome = String(outcome);

  const deployments = await Deployment.find(query)
    .populate('serviceId', 'name criticality')
    .sort({ deployedAt: -1 })
    .lean();

  res.json({ success: true, data: deployments });
});

export const listDeploymentsByService = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  await assertServiceAccess(req, serviceId);

  const deployments = await Deployment.find({ serviceId }).sort({ deployedAt: -1 }).lean();
  res.json({ success: true, data: deployments });
});

export const createDeployment = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const { service } = await assertServiceAccess(req, serviceId);

  const deployment = await Deployment.create({
    ...req.body,
    serviceId,
    projectId: service.projectId,
    isManualRecord: true
  });
  res.status(201).json({ success: true, data: deployment });
});

export const deleteDeployment = asyncHandler(async (req, res) => {
  await assertDeploymentAccess(req, req.params.deploymentId);
  await Deployment.findByIdAndDelete(req.params.deploymentId);
  res.json({ success: true, data: { deletedId: req.params.deploymentId } });
});
