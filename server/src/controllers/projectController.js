import mongoose from 'mongoose';
import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { Runbook } from '../models/Runbook.js';
import { Deployment } from '../models/Deployment.js';
import { Assessment } from '../models/Assessment.js';
import { Finding } from '../models/Finding.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { assertProjectAccess, getAuthorizedProjectFilter } from '../utils/projectAccess.js';
import { deleteProjectCascade, loadDemoProject } from '../seed/demoSeeder.js';

export const listProjects = asyncHandler(async (req, res) => {
  const projects = await Project.find(getAuthorizedProjectFilter(req.user))
    .sort({ updatedAt: -1 })
    .lean();
  const projectIds = projects.map((p) => p._id);

  const [serviceCounts, depCounts, assessmentCounts] = await Promise.all([
    Service.aggregate([
      { $match: { projectId: { $in: projectIds } } },
      { $group: { _id: '$projectId', count: { $sum: 1 } } }
    ]),
    Dependency.aggregate([
      { $match: { projectId: { $in: projectIds } } },
      { $group: { _id: '$projectId', count: { $sum: 1 } } }
    ]),
    Assessment.aggregate([
      { $match: { projectId: { $in: projectIds } } },
      { $group: { _id: '$projectId', count: { $sum: 1 } } }
    ])
  ]);

  const svcMap = new Map(serviceCounts.map((c) => [String(c._id), c.count]));
  const depMap = new Map(depCounts.map((c) => [String(c._id), c.count]));
  const assMap = new Map(assessmentCounts.map((c) => [String(c._id), c.count]));

  const enriched = projects.map((p) => ({
    ...p,
    stats: {
      services: svcMap.get(String(p._id)) || 0,
      dependencies: depMap.get(String(p._id)) || 0,
      assessments: assMap.get(String(p._id)) || 0
    }
  }));

  res.json({ success: true, data: enriched });
});

export const createProject = asyncHandler(async (req, res) => {
  const project = await Project.create({
    ...req.body,
    ownerId: req.user._id,
    memberIds: [req.user._id]
  });
  res.status(201).json({ success: true, data: project });
});

export const getProjectById = asyncHandler(async (req, res) => {
  const project = await assertProjectAccess(req, req.params.projectId);
  res.json({ success: true, data: project });
});

export const updateProject = asyncHandler(async (req, res) => {
  await assertProjectAccess(req, req.params.projectId);
  const project = await Project.findByIdAndUpdate(req.params.projectId, req.body, {
    returnDocument: 'after',
    runValidators: true
  });
  res.json({ success: true, data: project });
});

export const deleteProject = asyncHandler(async (req, res) => {
  const project = await assertProjectAccess(req, req.params.projectId);
  await deleteProjectCascade(project._id);
  res.json({ success: true, data: { deletedId: req.params.projectId } });
});

export const seedDemo = asyncHandler(async (req, res) => {
  const reset = req.body?.reset !== false;
  const project = await loadDemoProject({ reset });
  res.status(201).json({ success: true, data: project });
});

export const getDashboardStats = asyncHandler(async (req, res) => {
  const { projectId } = req.query;
  let scopedProjectIds = [];

  if (projectId) {
    if (!mongoose.Types.ObjectId.isValid(String(projectId))) {
      throw new AppError('Invalid projectId format', 400, 'INVALID_OBJECT_ID');
    }
    const project = await assertProjectAccess(req, String(projectId));
    scopedProjectIds = [project._id];
  } else {
    const authorizedProjects = await Project.find(getAuthorizedProjectFilter(req.user))
      .select('_id')
      .lean();
    scopedProjectIds = authorizedProjects.map((p) => p._id);
  }

  const filter = { projectId: { $in: scopedProjectIds } };

  const [
    totalProjects,
    totalServices,
    totalDependencies,
    totalAssessments,
    recentAssessments,
    findingsBySeverityAgg,
    findingsByStatusAgg,
    recentDeployments,
    services,
    runbooks
  ] = await Promise.all([
    Project.countDocuments(getAuthorizedProjectFilter(req.user)),
    Service.countDocuments(filter),
    Dependency.countDocuments(filter),
    Assessment.countDocuments(filter),
    Assessment.find(filter)
      .sort({ createdAt: -1 })
      .limit(5)
      .populate('changedServiceId', 'name criticality')
      .lean(),
    Finding.aggregate([
      { $match: { projectId: { $in: scopedProjectIds }, active: { $ne: false } } },
      { $group: { _id: '$severity', count: { $sum: 1 } } }
    ]),
    Finding.aggregate([
      { $match: { projectId: { $in: scopedProjectIds }, active: { $ne: false } } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ]),
    Deployment.find(filter)
      .sort({ deployedAt: -1 })
      .limit(6)
      .populate('serviceId', 'name')
      .lean(),
    Service.find(filter).select('name criticality projectId').lean(),
    Runbook.find(filter).select('serviceId lastReviewedAt title').lean()
  ]);

  const staleThreshold = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const runbooksByService = new Map();
  for (const rb of runbooks) {
    const key = String(rb.serviceId);
    if (!runbooksByService.has(key)) runbooksByService.set(key, []);
    runbooksByService.get(key).push(rb);
  }

  const servicesWithIncompleteDocs = [];
  for (const svc of services) {
    const list = runbooksByService.get(String(svc._id)) || [];
    if (list.length === 0) {
      servicesWithIncompleteDocs.push({
        serviceId: svc._id,
        name: svc.name,
        criticality: svc.criticality,
        issue: 'Missing runbook'
      });
    } else {
      const hasOverdue = list.some(
        (rb) => !rb.lastReviewedAt || new Date(rb.lastReviewedAt).getTime() < staleThreshold
      );
      if (hasOverdue) {
        servicesWithIncompleteDocs.push({
          serviceId: svc._id,
          name: svc.name,
          criticality: svc.criticality,
          issue: 'Runbook review overdue (>90d)'
        });
      }
    }
  }

  const findingsBySeverity = { high: 0, medium: 0, low: 0 };
  for (const item of findingsBySeverityAgg) {
    if (item._id in findingsBySeverity) findingsBySeverity[item._id] = item.count;
  }

  const findingsByStatus = { Open: 0, Accepted: 0, Resolved: 0 };
  for (const item of findingsByStatusAgg) {
    if (item._id in findingsByStatus) findingsByStatus[item._id] = item.count;
  }

  res.json({
    success: true,
    data: {
      totals: {
        projects: totalProjects,
        services: totalServices,
        dependencies: totalDependencies,
        assessments: totalAssessments
      },
      findingsBySeverity,
      findingsByStatus,
      servicesWithIncompleteDocs,
      recentAssessments,
      recentDeployments
    }
  });
});
