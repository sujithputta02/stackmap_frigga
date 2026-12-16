import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { Deployment } from '../models/Deployment.js';
import { Runbook } from '../models/Runbook.js';
import { fetchGitHubRepoData } from '../services/integrations/githubIntegration.js';
import { env } from '../config/env.js';
import { AppError, asyncHandler } from '../utils/errors.js';

async function importGitHubIntoService(service, ghData) {
  let importedReleases = 0;
  for (const rel of ghData.releases) {
    const version = rel.tag_name || rel.name || 'untagged';
    const exists = await Deployment.findOne({ serviceId: service._id, version }).lean();
    if (!exists) {
      await Deployment.create({
        projectId: service.projectId,
        serviceId: service._id,
        version,
        environment: rel.prerelease ? 'Staging' : 'Production',
        deployedAt: rel.published_at ? new Date(rel.published_at) : new Date(),
        summary: (rel.name || rel.body || `GitHub Release ${version}`).slice(0, 900),
        outcome: 'Success',
        referenceUrl: rel.html_url || service.repositoryUrl,
        isManualRecord: false,
        source: 'github_release'
      });
      importedReleases += 1;
    }
  }

  let readmeSynced = false;
  if (ghData.readmeContent) {
    await Runbook.findOneAndUpdate(
      { serviceId: service._id, title: 'GitHub README.md (Synced)' },
      {
        projectId: service.projectId,
        serviceId: service._id,
        title: 'GitHub README.md (Synced)',
        category: 'Setup',
        content: ghData.readmeContent,
        lastReviewedAt: new Date()
      },
      { upsert: true, returnDocument: 'after' }
    );
    readmeSynced = true;
  }

  return { importedReleases, readmeSynced };
}

export const syncProjectFromGitHub = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const repoUrl = (req.body?.repositoryUrl || '').trim();
  if (!repoUrl) {
    throw new AppError('GitHub repositoryUrl is required', 400, 'MISSING_REPOSITORY_URL');
  }

  const project = await Project.findById(projectId).lean();
  if (!project) {
    throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
  }

  let ghData;
  try {
    ghData = await fetchGitHubRepoData(repoUrl);
  } catch (err) {
    throw new AppError(err.message, 400, 'GITHUB_SYNC_FAILED');
  }

  const svcName = ghData.repoMeta?.name || ghData.repo;
  let service = await Service.findOne({
    projectId,
    name: { $regex: `^${svcName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
  });

  if (!service) {
    service = await Service.create({
      projectId,
      name: svcName,
      description:
        (ghData.repoMeta?.description || `Synced from GitHub (${ghData.owner}/${ghData.repo})`).slice(
          0,
          900
        ),
      owner: ghData.owner,
      technology: ghData.repoMeta?.language || 'Unknown',
      environment: 'Production',
      criticality: 'Medium',
      repositoryUrl: ghData.repoMeta?.html_url || repoUrl,
      tags: Array.isArray(ghData.repoMeta?.topics) ? ghData.repoMeta.topics.slice(0, 10) : []
    });
  } else if (repoUrl !== service.repositoryUrl) {
    service.repositoryUrl = repoUrl;
    await service.save();
  }

  const { importedReleases, readmeSynced } = await importGitHubIntoService(service, ghData);

  res.status(201).json({
    success: true,
    data: {
      serviceName: service.name,
      repository: `${ghData.owner}/${ghData.repo}`,
      importedReleases,
      readmeSynced
    }
  });
});

export const syncServiceFromGitHub = asyncHandler(async (req, res) => {
  const service = await Service.findById(req.params.serviceId);
  if (!service) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }

  const repoUrl = (req.body?.repositoryUrl || service.repositoryUrl || '').trim();
  if (!repoUrl) {
    throw new AppError(
      'Service does not have a GitHub repositoryUrl configured.',
      400,
      'MISSING_REPOSITORY_URL'
    );
  }

  let ghData;
  try {
    ghData = await fetchGitHubRepoData(repoUrl);
  } catch (err) {
    throw new AppError(err.message, 400, 'GITHUB_SYNC_FAILED');
  }

  if (req.body?.repositoryUrl && req.body.repositoryUrl.trim() !== service.repositoryUrl) {
    service.repositoryUrl = req.body.repositoryUrl.trim();
    await service.save();
  }

  const { importedReleases, readmeSynced } = await importGitHubIntoService(service, ghData);

  res.json({
    success: true,
    data: {
      serviceName: service.name,
      repository: `${ghData.owner}/${ghData.repo}`,
      importedReleases,
      readmeSynced
    }
  });
});

export const ingestCicdDeploymentWebhook = asyncHandler(async (req, res) => {
  const secret = req.headers['x-stackmap-webhook-secret'];
  if (!secret || secret !== env.webhookSecret) {
    throw new AppError('Invalid webhook secret', 401, 'INVALID_WEBHOOK_SECRET');
  }

  const { projectId, serviceName, version, environment, outcome, summary, referenceUrl } = req.body;
  if (!projectId || !serviceName || !version || !summary) {
    throw new AppError(
      'projectId, serviceName, version, and summary are required',
      400,
      'VALIDATION_ERROR'
    );
  }

  const service = await Service.findOne({
    projectId,
    name: { $regex: `^${serviceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
  }).lean();

  if (!service) {
    throw new AppError(`Service "${serviceName}" not found in project`, 404, 'SERVICE_NOT_FOUND');
  }

  const deployment = await Deployment.create({
    projectId: service.projectId,
    serviceId: service._id,
    version,
    environment: environment || 'Production',
    deployedAt: new Date(),
    summary,
    outcome: ['Success', 'Failed', 'Rolled Back', 'Unknown'].includes(outcome)
      ? outcome
      : 'Success',
    referenceUrl: referenceUrl || '',
    isManualRecord: false,
    source: 'cicd_webhook'
  });

  res.status(201).json({ success: true, data: deployment });
});

export const ingestKubernetesTelemetry = asyncHandler(async (req, res) => {
  const secret = req.headers['x-stackmap-webhook-secret'];
  if (!secret || secret !== env.webhookSecret) {
    throw new AppError('Invalid webhook secret', 401, 'INVALID_WEBHOOK_SECRET');
  }

  const {
    projectId,
    serviceName,
    namespace = 'default',
    imageTag,
    readyReplicas = 0,
    desiredReplicas = 1,
    status = 'Healthy'
  } = req.body;

  if (!projectId || !serviceName || !imageTag) {
    throw new AppError('projectId, serviceName, and imageTag are required', 400, 'VALIDATION_ERROR');
  }

  const service = await Service.findOne({
    projectId,
    name: { $regex: `^${serviceName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
  }).lean();

  if (!service) {
    throw new AppError(`Service "${serviceName}" not found in project`, 404, 'SERVICE_NOT_FOUND');
  }

  const outcome =
    readyReplicas >= desiredReplicas && status !== 'Degraded' ? 'Success' : 'Failed';

  const deployment = await Deployment.create({
    projectId: service.projectId,
    serviceId: service._id,
    version: imageTag,
    environment: `k8s/${namespace}`,
    deployedAt: new Date(),
    summary: `Kubernetes telemetry (${namespace}): ${readyReplicas}/${desiredReplicas} replicas ready (${status}).`,
    outcome,
    referenceUrl: '',
    isManualRecord: false,
    source: 'k8s_telemetry'
  });

  res.status(201).json({ success: true, data: deployment });
});
