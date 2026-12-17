import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { validateBody, validateObjectId } from '../middleware/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  projectCreateSchema,
  projectUpdateSchema,
  serviceCreateSchema,
  serviceUpdateSchema,
  dependencyCreateSchema,
  runbookCreateSchema,
  runbookUpdateSchema,
  deploymentCreateSchema,
  assessmentCreateSchema,
  findingUpdateSchema,
  registerSchema,
  loginSchema,
  userRoleUpdateSchema,
  webhookDeploymentSchema,
  webhookKubernetesSchema,
  githubConnectSchema,
  githubSyncSchema,
  serviceGithubSyncSchema,
  localSyncSchema
} from '../validators/schemas.js';
import {
  register,
  login,
  demoLogin,
  getMe,
  logout,
  listUsers,
  updateUserRole
} from '../controllers/authController.js';
import {
  listProjects,
  createProject,
  getProjectById,
  updateProject,
  deleteProject,
  seedDemo,
  getDashboardStats
} from '../controllers/projectController.js';
import {
  listServicesByProject,
  createService,
  getServiceById,
  updateService,
  deleteService,
  getServiceImpact
} from '../controllers/serviceController.js';
import {
  listDependenciesByProject,
  createDependency,
  deleteDependency,
  getArchitectureGraph
} from '../controllers/dependencyController.js';
import {
  listRunbooksByProject,
  listRunbooksByService,
  createRunbook,
  updateRunbook,
  deleteRunbook
} from '../controllers/runbookController.js';
import {
  listDeploymentsByProject,
  listDeploymentsByService,
  createDeployment,
  deleteDeployment
} from '../controllers/deploymentController.js';
import {
  listAssessmentsByProject,
  createAssessment,
  analyzeAssessment,
  getAssessmentById,
  updateFindingStatus
} from '../controllers/assessmentController.js';
import {
  assertSameOriginForCookieMutation,
  connectGitHub,
  getGitHubStatus,
  disconnectGitHub,
  getGitHubRepos,
  getGitHubOAuthUrl,
  githubOAuthCallback,
  exchangeGitHubOAuthCode,
  syncProjectFromGitHub,
  syncProjectFromLocal,
  syncServiceFromGitHub,
  ingestCicdDeploymentWebhook,
  ingestKubernetesTelemetry
} from '../controllers/integrationController.js';
import { getActiveAiConfig } from '../services/ai/aiAnalysisService.js';
import { isDemoAuthAllowed } from '../config/env.js';

const router = Router();

const aiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many analysis requests. Please wait a minute and try again.'
    }
  }
});

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many authentication attempts. Please wait and try again.'
    }
  }
});

// Public Health & Auth routes
router.get('/health', (_req, res) => {
  const aiConfig = getActiveAiConfig();
  res.json({
    success: true,
    data: {
      status: 'ok',
      aiConfigured: aiConfig.configured,
      aiProvider: aiConfig.provider,
      aiModel: aiConfig.model,
      demoAuthEnabled: isDemoAuthAllowed()
    }
  });
});

router.post('/auth/register', authRateLimiter, validateBody(registerSchema), register);
router.post('/auth/login', authRateLimiter, validateBody(loginSchema), login);
router.post('/auth/demo', authRateLimiter, demoLogin);
router.get('/integrations/github/callback', githubOAuthCallback);
router.post(
  '/webhooks/deployments',
  validateBody(webhookDeploymentSchema),
  ingestCicdDeploymentWebhook
);
router.post(
  '/webhooks/kubernetes',
  validateBody(webhookKubernetesSchema),
  ingestKubernetesTelemetry
);

// All routes below require a valid JWT
router.use(requireAuth);

router.get('/auth/me', getMe);
router.post('/auth/logout', assertSameOriginForCookieMutation, logout);
router.get('/users', requireRole('Admin'), listUsers);
router.patch(
  '/users/:userId/role',
  requireRole('Admin'),
  validateObjectId('userId'),
  validateBody(userRoleUpdateSchema),
  updateUserRole
);

// Dashboard
router.get('/dashboard', getDashboardStats);

// Demo seed
router.post('/demo/seed', requireRole('Admin', 'Engineer'), seedDemo);

// Projects
router.get('/projects', listProjects);
router.post(
  '/projects',
  requireRole('Admin', 'Engineer'),
  validateBody(projectCreateSchema),
  createProject
);
router.get('/projects/:projectId', validateObjectId('projectId'), getProjectById);
router.patch(
  '/projects/:projectId',
  requireRole('Admin', 'Engineer'),
  validateObjectId('projectId'),
  validateBody(projectUpdateSchema),
  updateProject
);
router.delete(
  '/projects/:projectId',
  requireRole('Admin'),
  validateObjectId('projectId'),
  deleteProject
);

// Services
router.get('/projects/:projectId/services', validateObjectId('projectId'), listServicesByProject);
router.post(
  '/projects/:projectId/services',
  requireRole('Admin', 'Engineer'),
  validateObjectId('projectId'),
  validateBody(serviceCreateSchema),
  createService
);
router.get('/services/:serviceId', validateObjectId('serviceId'), getServiceById);
router.patch(
  '/services/:serviceId',
  requireRole('Admin', 'Engineer'),
  validateObjectId('serviceId'),
  validateBody(serviceUpdateSchema),
  updateService
);
router.delete(
  '/services/:serviceId',
  requireRole('Admin', 'Engineer'),
  validateObjectId('serviceId'),
  deleteService
);
router.get('/services/:serviceId/impact', validateObjectId('serviceId'), getServiceImpact);

// Dependencies & Architecture Graph
router.get(
  '/projects/:projectId/dependencies',
  validateObjectId('projectId'),
  listDependenciesByProject
);
router.post(
  '/projects/:projectId/dependencies',
  requireRole('Admin', 'Engineer'),
  validateObjectId('projectId'),
  validateBody(dependencyCreateSchema),
  createDependency
);
router.delete(
  '/dependencies/:dependencyId',
  requireRole('Admin', 'Engineer'),
  validateObjectId('dependencyId'),
  deleteDependency
);
router.get(
  '/projects/:projectId/architecture',
  validateObjectId('projectId'),
  getArchitectureGraph
);

// Runbooks
router.get('/projects/:projectId/runbooks', validateObjectId('projectId'), listRunbooksByProject);
router.get('/services/:serviceId/runbooks', validateObjectId('serviceId'), listRunbooksByService);
router.post(
  '/services/:serviceId/runbooks',
  requireRole('Admin', 'Engineer'),
  validateObjectId('serviceId'),
  validateBody(runbookCreateSchema),
  createRunbook
);
router.patch(
  '/runbooks/:runbookId',
  requireRole('Admin', 'Engineer'),
  validateObjectId('runbookId'),
  validateBody(runbookUpdateSchema),
  updateRunbook
);
router.delete(
  '/runbooks/:runbookId',
  requireRole('Admin', 'Engineer'),
  validateObjectId('runbookId'),
  deleteRunbook
);

// Deployments (Manual records)
router.get(
  '/projects/:projectId/deployments',
  validateObjectId('projectId'),
  listDeploymentsByProject
);
router.get(
  '/services/:serviceId/deployments',
  validateObjectId('serviceId'),
  listDeploymentsByService
);
router.post(
  '/services/:serviceId/deployments',
  requireRole('Admin', 'Engineer'),
  validateObjectId('serviceId'),
  validateBody(deploymentCreateSchema),
  createDeployment
);
router.delete(
  '/deployments/:deploymentId',
  requireRole('Admin', 'Engineer'),
  validateObjectId('deploymentId'),
  deleteDeployment
);
router.get('/integrations/github/status', getGitHubStatus);
router.get('/integrations/github/oauth/url', getGitHubOAuthUrl);
router.post(
  '/integrations/github/oauth/exchange',
  assertSameOriginForCookieMutation,
  exchangeGitHubOAuthCode
);
router.post(
  '/integrations/github/connect',
  assertSameOriginForCookieMutation,
  requireRole('Admin', 'Engineer'),
  validateBody(githubConnectSchema),
  connectGitHub
);
router.delete(
  '/integrations/github/disconnect',
  assertSameOriginForCookieMutation,
  disconnectGitHub
);
router.get('/integrations/github/repos', getGitHubRepos);

router.post(
  '/projects/:projectId/sync-github',
  assertSameOriginForCookieMutation,
  requireRole('Admin', 'Engineer'),
  validateObjectId('projectId'),
  validateBody(githubSyncSchema),
  syncProjectFromGitHub
);
router.post(
  '/projects/:projectId/sync-local',
  requireRole('Admin', 'Engineer'),
  validateObjectId('projectId'),
  validateBody(localSyncSchema),
  syncProjectFromLocal
);
router.post(
  '/services/:serviceId/sync-github',
  assertSameOriginForCookieMutation,
  requireRole('Admin', 'Engineer'),
  validateObjectId('serviceId'),
  validateBody(serviceGithubSyncSchema),
  syncServiceFromGitHub
);

// Assessments & Findings
router.get(
  '/projects/:projectId/assessments',
  validateObjectId('projectId'),
  listAssessmentsByProject
);
router.post(
  '/projects/:projectId/assessments',
  requireRole('Admin', 'Engineer'),
  aiRateLimiter,
  validateObjectId('projectId'),
  validateBody(assessmentCreateSchema),
  createAssessment
);
router.post(
  '/assessments/:assessmentId/analyze',
  requireRole('Admin', 'Engineer'),
  aiRateLimiter,
  validateObjectId('assessmentId'),
  analyzeAssessment
);
router.get('/assessments/:assessmentId', validateObjectId('assessmentId'), getAssessmentById);
router.patch(
  '/findings/:findingId',
  requireRole('Admin', 'Engineer'),
  validateObjectId('findingId'),
  validateBody(findingUpdateSchema),
  updateFindingStatus
);

export default router;
