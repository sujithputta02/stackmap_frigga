import mongoose from 'mongoose';
import { Runbook } from '../models/Runbook.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import {
  assertProjectAccess,
  assertRunbookAccess,
  assertServiceAccess
} from '../utils/projectAccess.js';

export const listRunbooksByProject = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  await assertProjectAccess(req, projectId);

  const { category, serviceId } = req.query;
  const query = { projectId };
  if (category) query.category = String(category);
  if (serviceId) {
    if (!mongoose.Types.ObjectId.isValid(String(serviceId))) {
      throw new AppError('Invalid serviceId filter format', 400, 'INVALID_OBJECT_ID');
    }
    query.serviceId = String(serviceId);
  }

  const runbooks = await Runbook.find(query)
    .populate('serviceId', 'name criticality')
    .sort({ updatedAt: -1 })
    .lean();

  res.json({ success: true, data: runbooks });
});

export const listRunbooksByService = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  await assertServiceAccess(req, serviceId);

  const runbooks = await Runbook.find({ serviceId }).sort({ updatedAt: -1 }).lean();
  res.json({ success: true, data: runbooks });
});

export const createRunbook = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const { service } = await assertServiceAccess(req, serviceId);

  const runbook = await Runbook.create({
    ...req.body,
    serviceId,
    projectId: service.projectId
  });
  res.status(201).json({ success: true, data: runbook });
});

export const updateRunbook = asyncHandler(async (req, res) => {
  await assertRunbookAccess(req, req.params.runbookId);
  const updated = await Runbook.findByIdAndUpdate(
    req.params.runbookId,
    { ...req.body, lastReviewedAt: req.body.lastReviewedAt || new Date() },
    { returnDocument: 'after', runValidators: true }
  );
  res.json({ success: true, data: updated });
});

export const deleteRunbook = asyncHandler(async (req, res) => {
  await assertRunbookAccess(req, req.params.runbookId);
  await Runbook.findByIdAndDelete(req.params.runbookId);
  res.json({ success: true, data: { deletedId: req.params.runbookId } });
});
