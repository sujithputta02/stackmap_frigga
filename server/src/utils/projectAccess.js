import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { Runbook } from '../models/Runbook.js';
import { Deployment } from '../models/Deployment.js';
import { Assessment } from '../models/Assessment.js';
import { Finding } from '../models/Finding.js';
import { AppError } from './errors.js';

export function canAccessProject(user, project) {
  if (!user || !project) return false;
  if (user.role === 'Admin') return true;
  if (project.isDemo === true) return true;
  const userId = String(user._id);
  if (project.ownerId && String(project.ownerId) === userId) return true;
  if (Array.isArray(project.memberIds) && project.memberIds.some((id) => String(id) === userId)) {
    return true;
  }
  return false;
}

export function getAuthorizedProjectFilter(user) {
  if (!user) return { _id: null };
  if (user.role === 'Admin') return {};
  return {
    $or: [{ ownerId: user._id }, { memberIds: user._id }, { isDemo: true }]
  };
}

export async function assertProjectAccess(req, projectId) {
  const project = await Project.findById(projectId).lean();
  if (!project) {
    throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  }
  if (!canAccessProject(req.user, project)) {
    throw new AppError('Access denied for this project', 403, 'FORBIDDEN');
  }
  return project;
}

export async function assertServiceAccess(req, serviceId) {
  const service = await Service.findById(serviceId);
  if (!service) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }
  const project = await assertProjectAccess(req, service.projectId);
  return { service, project };
}

export async function assertDependencyAccess(req, dependencyId) {
  const dependency = await Dependency.findById(dependencyId);
  if (!dependency) {
    throw new AppError('Dependency not found', 404, 'DEPENDENCY_NOT_FOUND');
  }
  const project = await assertProjectAccess(req, dependency.projectId);
  return { dependency, project };
}

export async function assertRunbookAccess(req, runbookId) {
  const runbook = await Runbook.findById(runbookId);
  if (!runbook) {
    throw new AppError('Runbook not found', 404, 'RUNBOOK_NOT_FOUND');
  }
  const project = await assertProjectAccess(req, runbook.projectId);
  return { runbook, project };
}

export async function assertDeploymentAccess(req, deploymentId) {
  const deployment = await Deployment.findById(deploymentId);
  if (!deployment) {
    throw new AppError('Deployment record not found', 404, 'DEPLOYMENT_NOT_FOUND');
  }
  const project = await assertProjectAccess(req, deployment.projectId);
  return { deployment, project };
}

export async function assertAssessmentAccess(req, assessmentId) {
  const assessment = await Assessment.findById(assessmentId);
  if (!assessment) {
    throw new AppError('Assessment not found', 404, 'ASSESSMENT_NOT_FOUND');
  }
  const project = await assertProjectAccess(req, assessment.projectId);
  return { assessment, project };
}

export async function assertFindingAccess(req, findingId) {
  const finding = await Finding.findById(findingId);
  if (!finding) {
    throw new AppError('Finding not found', 404, 'FINDING_NOT_FOUND');
  }
  const project = await assertProjectAccess(req, finding.projectId);
  return { finding, project };
}
