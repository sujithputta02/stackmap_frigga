import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { Deployment } from '../models/Deployment.js';
import { Runbook } from '../models/Runbook.js';
import { User } from '../models/User.js';
import {
  fetchGitHubRepoData,
  listUserGitHubRepos,
  verifyGitHubToken
} from '../services/integrations/githubIntegration.js';
import { wouldCreateCycle } from '../services/graph/impactAnalysis.js';
import { env } from '../config/env.js';
import { AppError, asyncHandler } from '../utils/errors.js';

async function getUserGitHubToken(userId) {
  if (!userId) return env.githubToken || '';
  const u = await User.findById(userId).select('+githubToken').lean();
  return u?.githubToken || env.githubToken || '';
}

export const connectGitHub = asyncHandler(async (req, res) => {
  const token = (req.body?.token || '').trim();
  if (!token) {
    throw new AppError('GitHub Personal Access Token is required', 400, 'VALIDATION_ERROR');
  }

  let ghUser;
  try {
    ghUser = await verifyGitHubToken(token);
  } catch (err) {
    throw new AppError(err.message, 400, 'GITHUB_AUTH_FAILED');
  }

  await User.findByIdAndUpdate(req.user._id, {
    githubToken: token,
    githubUsername: ghUser.username
  });

  res.json({
    success: true,
    data: {
      connected: true,
      username: ghUser.username
    }
  });
});

export const getGitHubStatus = asyncHandler(async (req, res) => {
  const u = await User.findById(req.user._id).select('+githubToken').lean();
  const hasToken = Boolean(u?.githubToken || env.githubToken);
  res.json({
    success: true,
    data: {
      connected: hasToken,
      username: u?.githubUsername || (env.githubToken ? 'server-configured' : '')
    }
  });
});

export const disconnectGitHub = asyncHandler(async (req, res) => {
  await User.findByIdAndUpdate(req.user._id, {
    githubToken: '',
    githubUsername: ''
  });
  res.json({ success: true, data: { connected: false, username: '' } });
});

export const getGitHubRepos = asyncHandler(async (req, res) => {
  const token = await getUserGitHubToken(req.user._id);
  if (!token) {
    throw new AppError('Connect your GitHub token first to list repositories.', 400, 'GITHUB_NOT_CONNECTED');
  }
  try {
    const repos = await listUserGitHubRepos(token);
    res.json({ success: true, data: repos });
  } catch (err) {
    throw new AppError(err.message, 400, 'GITHUB_SYNC_FAILED');
  }
});

async function importGitHubHistoryAndDocs(primaryService, ghData) {
  let importedReleases = 0;

  if (ghData.releases.length > 0) {
    for (const rel of ghData.releases) {
      const version = rel.tag_name || rel.name || 'untagged';
      const exists = await Deployment.findOne({ serviceId: primaryService._id, version }).lean();
      if (!exists) {
        await Deployment.create({
          projectId: primaryService.projectId,
          serviceId: primaryService._id,
          version,
          environment: rel.prerelease ? 'Staging' : 'Production',
          deployedAt: rel.published_at ? new Date(rel.published_at) : new Date(),
          summary: (rel.name || rel.body || `GitHub Release ${version}`).slice(0, 900),
          outcome: 'Success',
          referenceUrl: rel.html_url || primaryService.repositoryUrl,
          isManualRecord: false,
          source: 'github_release'
        });
        importedReleases += 1;
      }
    }
  } else if (ghData.commits.length > 0) {
    for (const c of ghData.commits) {
      const version = c.sha ? c.sha.slice(0, 7) : 'commit';
      const exists = await Deployment.findOne({ serviceId: primaryService._id, version }).lean();
      if (!exists) {
        await Deployment.create({
          projectId: primaryService.projectId,
          serviceId: primaryService._id,
          version,
          environment: 'Main Branch',
          deployedAt: c.commit?.author?.date ? new Date(c.commit.author.date) : new Date(),
          summary: (c.commit?.message || `Commit ${version}`).split('\n')[0].slice(0, 900),
          outcome: 'Success',
          referenceUrl: c.html_url || primaryService.repositoryUrl,
          isManualRecord: false,
          source: 'github_commit'
        });
        importedReleases += 1;
      }
    }
  }

  let readmeSynced = false;
  if (ghData.readmeContent) {
    await Runbook.findOneAndUpdate(
      { serviceId: primaryService._id, title: 'GitHub README.md (Synced)' },
      {
        projectId: primaryService.projectId,
        serviceId: primaryService._id,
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
    const token = await getUserGitHubToken(req.user?._id);
    ghData = await fetchGitHubRepoData(repoUrl, { token });
  } catch (err) {
    throw new AppError(err.message, 400, 'GITHUB_SYNC_FAILED');
  }

  const serviceByName = new Map();
  let createdServices = 0;

  for (const def of ghData.detectedServices) {
    let svc = await Service.findOne({
      projectId,
      name: { $regex: `^${def.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
    });
    if (!svc) {
      svc = await Service.create({
        projectId,
        name: def.name,
        description: def.description,
        owner: ghData.owner,
        technology: def.technology,
        environment: 'Production',
        criticality: def.criticality,
        repositoryUrl: ghData.repoMeta?.html_url || repoUrl,
        tags: Array.isArray(ghData.repoMeta?.topics) ? ghData.repoMeta.topics.slice(0, 10) : [],
        position: def.position
      });
      createdServices += 1;
    }
    serviceByName.set(def.name, svc);
  }

  let createdDependencies = 0;
  const existingDeps = await Dependency.find({ projectId }).lean();
  for (const edge of ghData.detectedEdges) {
    const src = serviceByName.get(edge.sourceName);
    const tgt = serviceByName.get(edge.targetName);
    if (!src || !tgt) continue;
    const dup = existingDeps.some(
      (d) =>
        String(d.sourceServiceId) === String(src._id) &&
        String(d.targetServiceId) === String(tgt._id)
    );
    if (!dup && !wouldCreateCycle(existingDeps, src._id, tgt._id)) {
      const created = await Dependency.create({
        projectId,
        sourceServiceId: src._id,
        targetServiceId: tgt._id,
        dependencyType: edge.dependencyType,
        description: edge.description
      });
      existingDeps.push(created);
      createdDependencies += 1;
    }
  }

  const primaryService = Array.from(serviceByName.values())[0];
  const { importedReleases, readmeSynced } = primaryService
    ? await importGitHubHistoryAndDocs(primaryService, ghData)
    : { importedReleases: 0, readmeSynced: false };

  res.status(201).json({
    success: true,
    data: {
      serviceName: primaryService?.name || ghData.repo,
      repository: `${ghData.owner}/${ghData.repo}`,
      createdServices,
      createdDependencies,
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
    const token = await getUserGitHubToken(req.user?._id);
    ghData = await fetchGitHubRepoData(repoUrl, { token });
  } catch (err) {
    throw new AppError(err.message, 400, 'GITHUB_SYNC_FAILED');
  }

  if (req.body?.repositoryUrl && req.body.repositoryUrl.trim() !== service.repositoryUrl) {
    service.repositoryUrl = req.body.repositoryUrl.trim();
    await service.save();
  }

  const { importedReleases, readmeSynced } = await importGitHubHistoryAndDocs(service, ghData);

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
