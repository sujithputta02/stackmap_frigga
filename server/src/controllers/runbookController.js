import { Runbook } from '../models/Runbook.js';
import { Service } from '../models/Service.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const listRunbooksByProject = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const { category, serviceId } = req.query;
  const query = { projectId };
  if (category) query.category = category;
  if (serviceId) query.serviceId = serviceId;

  const runbooks = await Runbook.find(query)
    .populate('serviceId', 'name criticality')
    .sort({ updatedAt: -1 })
    .lean();

  res.json({ success: true, data: runbooks });
});

export const listRunbooksByService = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const service = await Service.findById(serviceId).lean();
  if (!service) throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');

  const runbooks = await Runbook.find({ serviceId }).sort({ updatedAt: -1 }).lean();
  res.json({ success: true, data: runbooks });
});

export const createRunbook = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const service = await Service.findById(serviceId).lean();
  if (!service) throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');

  const runbook = await Runbook.create({
    ...req.body,
    serviceId,
    projectId: service.projectId
  });
  res.status(201).json({ success: true, data: runbook });
});

export const updateRunbook = asyncHandler(async (req, res) => {
  const updated = await Runbook.findByIdAndUpdate(
    req.params.runbookId,
    { ...req.body, lastReviewedAt: req.body.lastReviewedAt || new Date() },
    { new: true, runValidators: true }
  );
  if (!updated) throw new AppError('Runbook not found', 404, 'RUNBOOK_NOT_FOUND');
  res.json({ success: true, data: updated });
});

export const deleteRunbook = asyncHandler(async (req, res) => {
  const deleted = await Runbook.findByIdAndDelete(req.params.runbookId);
  if (!deleted) throw new AppError('Runbook not found', 404, 'RUNBOOK_NOT_FOUND');
  res.json({ success: true, data: { deletedId: req.params.runbookId } });
});
