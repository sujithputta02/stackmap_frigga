import crypto from 'crypto';
import mongoose from 'mongoose';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { Deployment } from '../models/Deployment.js';
import { Runbook } from '../models/Runbook.js';
import { GitHubSession } from '../models/GitHubSession.js';
import { GitHubOAuthState } from '../models/GitHubOAuthState.js';
import {
  fetchGitHubRepoData,
  listUserGitHubRepos,
  verifyGitHubToken
} from '../services/integrations/githubIntegration.js';
import { wouldCreateCycle } from '../services/graph/impactAnalysis.js';
import { env, isWeakWebhookSecret } from '../config/env.js';
import { decryptSecret, encryptSecret, signToken, verifyToken } from '../utils/authToken.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { assertProjectAccess, assertServiceAccess } from '../utils/projectAccess.js';
import { redactSecrets } from '../utils/secretRedactor.js';

const GH_COOKIE_NAME = 'stackmap_gh_sid';
const GH_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_EXCHANGE_TTL_MS = 2 * 60 * 1000;

// In-memory fallbacks used ONLY when Mongoose is disconnected (no-DB unit tests)
const pendingOAuthMemory = new Map();
const memoryGitHubSessions = new Map();

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function resolveGitHubCookieOptions() {
  const rawSameSite = String(env.cookieSameSite || 'lax').toLowerCase();
  const sameSite = ['lax', 'strict', 'none'].includes(rawSameSite) ? rawSameSite : 'lax';
  // Browsers reject SameSite=None without Secure
  const secure = env.nodeEnv === 'production' || sameSite === 'none';
  return {
    httpOnly: true,
    sameSite,
    secure,
    path: '/',
    ...(env.cookieDomain ? { domain: env.cookieDomain } : {})
  };
}

function setGitHubSessionCookie(res, sessionId) {
  res.cookie(GH_COOKIE_NAME, sessionId, {
    ...resolveGitHubCookieOptions(),
    maxAge: GH_SESSION_TTL_MS
  });
}

function clearGitHubSessionCookie(res) {
  res.clearCookie(GH_COOKIE_NAME, resolveGitHubCookieOptions());
}

async function storeOAuthRecord(kind, rawSecret, payload, ttlMs) {
  const keyHash = sha256Hex(rawSecret);
  const expiresAt = new Date(Date.now() + ttlMs);

  if (mongoose.connection.readyState === 1) {
    await GitHubOAuthState.create({
      kind,
      keyHash,
      ...payload,
      expiresAt
    });
    return;
  }

  pendingOAuthMemory.set(keyHash, {
    kind,
    keyHash,
    ...payload,
    expiresAt
  });
}

async function consumeOAuthRecord(kind, rawSecret, extraFilter = {}) {
  if (!rawSecret || typeof rawSecret !== 'string') return null;
  const keyHash = sha256Hex(rawSecret);

  if (mongoose.connection.readyState === 1) {
    const doc = await GitHubOAuthState.findOneAndDelete({
      kind,
      keyHash,
      ...extraFilter
    }).lean();
    if (!doc) return null;
    if (new Date(doc.expiresAt).getTime() <= Date.now()) {
      return null;
    }
    return doc;
  }

  const memDoc = pendingOAuthMemory.get(keyHash);
  if (!memDoc || memDoc.kind !== kind) return null;
  for (const [k, v] of Object.entries(extraFilter)) {
    if (memDoc[k] !== v) return null;
  }
  pendingOAuthMemory.delete(keyHash);
  if (new Date(memDoc.expiresAt).getTime() <= Date.now()) {
    return null;
  }
  return memDoc;
}

function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const map = {};
  if (!header) return map;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      map[key] = decodeURIComponent(val);
    } catch {
      map[key] = val;
    }
  }
  return map;
}

async function createServerGitHubSession(userId, username, token) {
  const sessionId = crypto.randomBytes(24).toString('hex');
  const encryptedToken = encryptSecret(token);
  const expiresAt = new Date(Date.now() + GH_SESSION_TTL_MS);

  if (mongoose.connection.readyState === 1) {
    await GitHubSession.create({
      sessionId,
      userId,
      username,
      encryptedToken,
      expiresAt
    });
  } else {
    memoryGitHubSessions.set(sessionId, {
      sessionId,
      userId: String(userId),
      username,
      encryptedToken,
      expiresAt: expiresAt.getTime()
    });
  }

  return sessionId;
}

async function loadServerGitHubSession(req) {
  const cookies = parseCookies(req);
  const sessionId = cookies[GH_COOKIE_NAME];
  if (!sessionId || !req.user?._id) return null;
  if (req.user.role === 'Viewer') return null;

  if (mongoose.connection.readyState === 1) {
    const doc = await GitHubSession.findOne({ sessionId }).lean();
    if (!doc || String(doc.userId) !== String(req.user._id)) return null;
    if (!doc.expiresAt || new Date(doc.expiresAt).getTime() <= Date.now()) {
      await GitHubSession.deleteOne({ sessionId }).catch(() => {});
      return null;
    }
    const token = decryptSecret(doc.encryptedToken);
    if (!token) return null;
    return { sessionId, username: doc.username, token };
  }

  const entry = memoryGitHubSessions.get(sessionId);
  if (!entry || entry.userId !== String(req.user._id) || entry.expiresAt <= Date.now()) {
    memoryGitHubSessions.delete(sessionId);
    return null;
  }
  const token = decryptSecret(entry.encryptedToken);
  if (!token) return null;
  return { sessionId, username: entry.username, token };
}

async function removeServerGitHubSession(req) {
  const cookies = parseCookies(req);
  const sessionId = cookies[GH_COOKIE_NAME];
  if (!sessionId) return;

  if (mongoose.connection.readyState === 1 && req.user?._id) {
    await GitHubSession.deleteOne({ sessionId, userId: req.user._id }).catch(() => {});
  }
  memoryGitHubSessions.delete(sessionId);
}

function assertOriginAllowed(candidateOrigin, req) {
  let originUrl = '';
  try {
    originUrl = new URL(String(candidateOrigin)).origin;
  } catch {
    return false;
  }
  const allowed = new Set(getAllowedClientOrigins());
  const host = req.get('host');
  if (host) {
    allowed.add(`${req.protocol}://${host}`);
  }
  return allowed.has(originUrl);
}

export async function revokeUserGitHubSessions(userId) {
  if (!userId) return;
  const uid = String(userId);
  if (mongoose.connection.readyState === 1) {
    await Promise.all([
      GitHubSession.deleteMany({ userId }).catch(() => {}),
      GitHubOAuthState.deleteMany({ userId: uid }).catch(() => {})
    ]);
  }
  for (const [sid, entry] of memoryGitHubSessions.entries()) {
    if (entry.userId === uid) {
      memoryGitHubSessions.delete(sid);
    }
  }
  for (const [keyHash, entry] of pendingOAuthMemory.entries()) {
    if (entry.userId === uid) {
      pendingOAuthMemory.delete(keyHash);
    }
  }
}

export function clearGitHubCookie(res) {
  clearGitHubSessionCookie(res);
}

export function assertSameOriginForCookieMutation(req, _res, next) {
  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;
  if (originHeader) {
    if (!assertOriginAllowed(originHeader, req)) {
      return next(
        new AppError(
          'Cross-origin state-changing request rejected by CSRF origin check',
          403,
          'CSRF_ORIGIN_MISMATCH'
        )
      );
    }
  } else if (refererHeader && !assertOriginAllowed(refererHeader, req)) {
    return next(
      new AppError(
        'Cross-origin state-changing request rejected by CSRF referer check',
        403,
        'CSRF_ORIGIN_MISMATCH'
      )
    );
  }
  return next();
}

function getAllowedClientOrigins() {
  return env.clientOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .map((o) => {
      try {
        return new URL(o).origin;
      } catch {
        return '';
      }
    })
    .filter(Boolean);
}

function resolveSafeReturnUrl(candidate) {
  const allowedOrigins = getAllowedClientOrigins();
  const fallback = env.clientOrigin.split(',')[0].trim() || 'http://localhost:5173';
  if (!candidate || typeof candidate !== 'string') return fallback;

  try {
    const parsed = new URL(candidate);
    if (!['http:', 'https:'].includes(parsed.protocol)) return fallback;
    if (allowedOrigins.includes(parsed.origin)) {
      return parsed.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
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
    throw new AppError(redactSecrets(err.message), 400, 'GITHUB_AUTH_FAILED');
  }

  await removeServerGitHubSession(req);
  const sessionId = await createServerGitHubSession(req.user._id, ghUser.username, token);
  setGitHubSessionCookie(res, sessionId);

  res.json({
    success: true,
    data: {
      connected: true,
      username: ghUser.username
    }
  });
});

export const getGitHubStatus = asyncHandler(async (req, res) => {
  const session = await loadServerGitHubSession(req);
  if (!session?.token) {
    return res.json({
      success: true,
      data: { connected: false, username: '' }
    });
  }
  try {
    const ghUser = await verifyGitHubToken(session.token);
    res.json({
      success: true,
      data: { connected: true, username: ghUser.username }
    });
  } catch {
    res.json({
      success: true,
      data: { connected: false, username: '' }
    });
  }
});

export const disconnectGitHub = asyncHandler(async (req, res) => {
  await removeServerGitHubSession(req);
  clearGitHubSessionCookie(res);
  res.json({ success: true, data: { connected: false, username: '' } });
});

function resolveCallbackUrl(req) {
  if (env.githubCallbackUrl) return env.githubCallbackUrl;
  const proto = req.protocol || 'http';
  const host = req.get('host');
  return `${proto}://${host}/api/v1/integrations/github/callback`;
}

export const getGitHubOAuthUrl = asyncHandler(async (req, res) => {
  if (!env.githubClientId || !env.githubClientSecret) {
    return res.json({
      success: true,
      data: {
        configured: false,
        url: '',
        callbackUrl: resolveCallbackUrl(req)
      }
    });
  }

  const returnUrl = resolveSafeReturnUrl(req.query?.returnUrl);
  const stateNonce = crypto.randomBytes(24).toString('hex');

  await storeOAuthRecord(
    'oauth_state',
    stateNonce,
    {
      userId: String(req.user._id),
      returnUrl
    },
    OAUTH_STATE_TTL_MS
  );

  const state = signToken(
    {
      sub: String(req.user._id),
      purpose: 'github_oauth',
      jti: stateNonce,
      returnUrl
    },
    Math.floor(OAUTH_STATE_TTL_MS / 1000)
  );

  const redirectUri = resolveCallbackUrl(req);
  const params = new URLSearchParams({
    client_id: env.githubClientId,
    redirect_uri: redirectUri,
    scope: 'repo read:user',
    state
  });

  res.json({
    success: true,
    data: {
      configured: true,
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
      callbackUrl: redirectUri
    }
  });
});

export const githubOAuthCallback = asyncHandler(async (req, res) => {
  const { code, state, error: oauthError } = req.query;

  let decodedState = null;
  if (state) {
    try {
      decodedState = verifyToken(String(state));
    } catch {
      decodedState = null;
    }
  }

  const returnUrl = resolveSafeReturnUrl(decodedState?.returnUrl);

  const redirectWithParam = (key, value) => {
    const sep = returnUrl.includes('?') ? '&' : '?';
    return res.redirect(`${returnUrl}${sep}${key}=${encodeURIComponent(value)}`);
  };

  if (oauthError) {
    if (decodedState?.jti && decodedState?.sub) {
      await consumeOAuthRecord('oauth_state', decodedState.jti, {
        userId: String(decodedState.sub)
      }).catch(() => {});
    }
    return redirectWithParam('github_error', String(oauthError));
  }

  if (
    !code ||
    !decodedState ||
    decodedState.purpose !== 'github_oauth' ||
    !decodedState.sub ||
    !decodedState.jti
  ) {
    return redirectWithParam('github_error', 'Invalid or expired GitHub OAuth state.');
  }

  const consumedState = await consumeOAuthRecord('oauth_state', decodedState.jti, {
    userId: String(decodedState.sub)
  });
  if (!consumedState) {
    return redirectWithParam('github_error', 'Invalid, expired, or already used GitHub OAuth state.');
  }

  if (!env.githubClientId || !env.githubClientSecret) {
    return redirectWithParam('github_error', 'GitHub OAuth is not configured on the server.');
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let tokenRes;
    try {
      tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          client_id: env.githubClientId,
          client_secret: env.githubClientSecret,
          code: String(code),
          redirect_uri: resolveCallbackUrl(req)
        })
      });
    } finally {
      clearTimeout(timer);
    }

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      return redirectWithParam(
        'github_error',
        tokenData.error_description || tokenData.error || 'Failed to exchange GitHub OAuth code.'
      );
    }

    const ghUser = await verifyGitHubToken(tokenData.access_token);
    const oneTimeCode = crypto.randomBytes(24).toString('hex');
    await storeOAuthRecord(
      'exchange_code',
      oneTimeCode,
      {
        userId: String(decodedState.sub),
        username: ghUser.username,
        encryptedToken: encryptSecret(tokenData.access_token)
      },
      OAUTH_EXCHANGE_TTL_MS
    );

    return redirectWithParam('github_code', oneTimeCode);
  } catch (err) {
    return redirectWithParam('github_error', redactSecrets(err.message) || 'GitHub OAuth failed.');
  }
});

export const exchangeGitHubOAuthCode = asyncHandler(async (req, res) => {
  const code = String(req.body?.code || '').trim();
  const entry = await consumeOAuthRecord('exchange_code', code);

  if (!entry || String(entry.userId) !== String(req.user._id)) {
    throw new AppError('GitHub OAuth session expired or invalid.', 400, 'GITHUB_AUTH_FAILED');
  }

  const accessToken = decryptSecret(entry.encryptedToken);
  if (!accessToken) {
    throw new AppError('GitHub OAuth session could not be decrypted.', 400, 'GITHUB_AUTH_FAILED');
  }

  await removeServerGitHubSession(req);
  const sessionId = await createServerGitHubSession(req.user._id, entry.username, accessToken);
  setGitHubSessionCookie(res, sessionId);

  res.json({
    success: true,
    data: {
      connected: true,
      username: entry.username
    }
  });
});

export const getGitHubRepos = asyncHandler(async (req, res) => {
  const session = await loadServerGitHubSession(req);
  if (!session?.token) {
    throw new AppError('Connect your GitHub account first to list repositories.', 400, 'GITHUB_NOT_CONNECTED');
  }
  try {
    const repos = await listUserGitHubRepos(session.token);
    res.json({ success: true, data: repos });
  } catch (err) {
    throw new AppError(redactSecrets(err.message), 400, 'GITHUB_SYNC_FAILED');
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

  await assertProjectAccess(req, projectId);

  let ghData;
  try {
    const session = await loadServerGitHubSession(req);
    ghData = await fetchGitHubRepoData(repoUrl, { token: session?.token || '' });
  } catch (err) {
    throw new AppError(redactSecrets(err.message), 400, 'GITHUB_SYNC_FAILED');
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

function detectTechFromManifests(manifests = [], filePaths = []) {
  const joined = manifests.map((m) => `${m.path}\n${m.content}`).join('\n').toLowerCase();
  const pathsLower = filePaths.map((p) => p.toLowerCase());
  const techs = [];
  if (joined.includes('react') || joined.includes('vite')) techs.push('React / Vite');
  if (joined.includes('next')) techs.push('Next.js');
  if (joined.includes('express')) techs.push('Node.js / Express');
  if (joined.includes('fastapi')) techs.push('Python / FastAPI');
  if (joined.includes('django')) techs.push('Python / Django');
  if (pathsLower.some((p) => p.endsWith('go.mod'))) techs.push('Go');
  if (joined.includes('mongoose') || joined.includes('mongodb')) techs.push('MongoDB');
  if (joined.includes('pg') || joined.includes('postgres') || joined.includes('prisma')) {
    techs.push('PostgreSQL');
  }
  if (joined.includes('redis')) techs.push('Redis');
  if (pathsLower.some((p) => p.includes('dockerfile'))) techs.push('Docker');
  return techs.length ? techs.slice(0, 4).join(', ') : 'Local Workspace';
}

export const syncProjectFromLocal = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const project = await assertProjectAccess(req, projectId);

  const folderName = (req.body?.folderName || project.name || 'Local Project').trim();
  const filePaths = Array.isArray(req.body?.filePaths) ? req.body.filePaths.slice(0, 500) : [];
  const manifests = Array.isArray(req.body?.manifests) ? req.body.manifests.slice(0, 15) : [];
  const readmeContent = typeof req.body?.readmeContent === 'string' ? req.body.readmeContent : '';

  const pathsLower = filePaths.map((p) => p.toLowerCase());
  const manifestsText = manifests.map((m) => m.content || '').join('\n').toLowerCase();

  const hasFrontend =
    pathsLower.some((p) => /^(client|frontend|web|ui)\//.test(p)) ||
    manifestsText.includes('"react"') ||
    manifestsText.includes('"vite"') ||
    manifestsText.includes('"next"');
  const hasBackend =
    pathsLower.some((p) => /^(server|backend|api)\//.test(p)) ||
    manifestsText.includes('"express"') ||
    manifestsText.includes('"fastify"') ||
    manifestsText.includes('fastapi') ||
    pathsLower.some((p) => p.endsWith('go.mod'));
  const hasDb =
    manifestsText.includes('mongoose') ||
    manifestsText.includes('mongodb') ||
    manifestsText.includes('postgres') ||
    manifestsText.includes('prisma') ||
    manifestsText.includes('redis');

  const detectedServices = [];
  const detectedEdges = [];

  if (hasFrontend && hasBackend) {
    detectedServices.push({
      name: `${folderName} Frontend`,
      description: `Client web application detected from local folder (${folderName}).`,
      technology: manifestsText.includes('"next"') ? 'Next.js / React' : 'React / Vite',
      criticality: 'High',
      position: { x: 80, y: 120 }
    });
    detectedServices.push({
      name: `${folderName} API`,
      description: `Backend API service detected from local folder (${folderName}).`,
      technology: manifestsText.includes('fastapi') ? 'Python / FastAPI' : 'Node.js / Express',
      criticality: 'Critical',
      position: { x: 420, y: 120 }
    });
    detectedEdges.push({
      sourceName: `${folderName} Frontend`,
      targetName: `${folderName} API`,
      dependencyType: 'sync_api',
      description: 'Frontend calls Backend API endpoints'
    });
    if (hasDb) {
      const dbTech = manifestsText.includes('postgres') ? 'PostgreSQL' : 'MongoDB';
      detectedServices.push({
        name: `${folderName} Database`,
        description: `Primary data store (${dbTech}) detected in project manifests.`,
        technology: dbTech,
        criticality: 'Critical',
        position: { x: 760, y: 120 }
      });
      detectedEdges.push({
        sourceName: `${folderName} API`,
        targetName: `${folderName} Database`,
        dependencyType: 'database',
        description: 'Backend API persists data to primary database'
      });
    }
  } else {
    detectedServices.push({
      name: folderName,
      description: `Service imported from local folder (${filePaths.length} files scanned).`,
      technology: detectTechFromManifests(manifests, filePaths),
      criticality: 'Medium',
      position: { x: 160, y: 140 }
    });
    if (hasDb) {
      const dbTech = manifestsText.includes('postgres') ? 'PostgreSQL' : 'MongoDB';
      detectedServices.push({
        name: `${folderName} Database`,
        description: `Primary data store (${dbTech}) detected in project manifests.`,
        technology: dbTech,
        criticality: 'Critical',
        position: { x: 520, y: 140 }
      });
      detectedEdges.push({
        sourceName: folderName,
        targetName: `${folderName} Database`,
        dependencyType: 'database',
        description: 'Service connects to primary database'
      });
    }
  }

  const serviceByName = new Map();
  let createdServices = 0;

  for (const def of detectedServices) {
    let svc = await Service.findOne({
      projectId,
      name: { $regex: `^${def.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
    });
    if (!svc) {
      svc = await Service.create({
        projectId,
        name: def.name,
        description: def.description,
        owner: req.user?.name || 'Local Workspace',
        technology: def.technology,
        environment: 'Development',
        criticality: def.criticality,
        tags: ['local-import'],
        position: def.position
      });
      createdServices += 1;
    }
    serviceByName.set(def.name, svc);
  }

  let createdDependencies = 0;
  const existingDeps = await Dependency.find({ projectId }).lean();
  for (const edge of detectedEdges) {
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

  let readmeSynced = false;
  const primaryService = Array.from(serviceByName.values())[0];
  if (primaryService && readmeContent.trim()) {
    const title = `${primaryService.name} — Local README`;
    const existingDoc = await Runbook.findOne({ serviceId: primaryService._id, title });
    if (!existingDoc) {
      await Runbook.create({
        projectId: primaryService.projectId,
        serviceId: primaryService._id,
        title,
        category: 'Architecture',
        content: readmeContent.slice(0, 15000),
        lastReviewedAt: new Date()
      });
    } else {
      existingDoc.content = readmeContent.slice(0, 15000);
      existingDoc.lastReviewedAt = new Date();
      await existingDoc.save();
    }
    readmeSynced = true;
  }

  res.status(201).json({
    success: true,
    data: {
      folderName,
      createdServices,
      createdDependencies,
      readmeSynced
    }
  });
});

export const syncServiceFromGitHub = asyncHandler(async (req, res) => {
  const { service } = await assertServiceAccess(req, req.params.serviceId);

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
    const session = await loadServerGitHubSession(req);
    ghData = await fetchGitHubRepoData(repoUrl, { token: session?.token || '' });
  } catch (err) {
    throw new AppError(redactSecrets(err.message), 400, 'GITHUB_SYNC_FAILED');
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

function assertWebhookSecret(req) {
  if (env.nodeEnv === 'production' && isWeakWebhookSecret(env.webhookSecret)) {
    throw new AppError(
      'Webhooks are disabled in production until a non-default WEBHOOK_SECRET (>= 12 chars) is configured.',
      503,
      'WEBHOOK_NOT_CONFIGURED'
    );
  }

  const provided = String(req.headers['x-stackmap-webhook-secret'] || '');
  const expected = String(env.webhookSecret || '');
  if (!provided || !expected) {
    throw new AppError('Invalid webhook secret', 401, 'INVALID_WEBHOOK_SECRET');
  }

  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  if (!crypto.timingSafeEqual(providedDigest, expectedDigest)) {
    throw new AppError('Invalid webhook secret', 401, 'INVALID_WEBHOOK_SECRET');
  }
}

export const ingestCicdDeploymentWebhook = asyncHandler(async (req, res) => {
  assertWebhookSecret(req);

  const { projectId, serviceName, version, environment, outcome, summary, referenceUrl } = req.body;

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
    outcome,
    referenceUrl: referenceUrl || '',
    isManualRecord: false,
    source: 'cicd_webhook'
  });

  res.status(201).json({ success: true, data: deployment });
});

export const ingestKubernetesTelemetry = asyncHandler(async (req, res) => {
  assertWebhookSecret(req);

  const {
    projectId,
    serviceName,
    namespace = 'default',
    imageTag,
    readyReplicas = 0,
    desiredReplicas = 1,
    status = 'Healthy'
  } = req.body;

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
