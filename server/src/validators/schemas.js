import { z } from 'zod';
import { CRITICALITY_VALUES, ENVIRONMENT_VALUES } from '../models/Service.js';
import { DEPENDENCY_TYPES } from '../models/Dependency.js';
import { RUNBOOK_CATEGORIES } from '../models/Runbook.js';
import { DEPLOYMENT_OUTCOMES } from '../models/Deployment.js';
import { FINDING_STATUSES } from '../models/Finding.js';
import { USER_ROLES } from '../models/User.js';

const optionalUrl = z
  .string()
  .trim()
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Must be a valid http:// or https:// URL' }
  )
  .optional()
  .default('');

export const projectCreateSchema = z.object({
  name: z.string().trim().min(2, 'Project name must be at least 2 characters').max(100),
  description: z.string().trim().min(5, 'Description must be at least 5 characters').max(1000),
  teamLabel: z.string().trim().max(100).optional().default('')
});

export const projectUpdateSchema = projectCreateSchema.partial();

export const serviceCreateSchema = z.object({
  name: z.string().trim().min(2, 'Service name must be at least 2 characters').max(100),
  description: z.string().trim().min(5, 'Description must be at least 5 characters').max(1000),
  owner: z.string().trim().min(2, 'Owner/team is required').max(100),
  technology: z.string().trim().min(1, 'Technology/runtime is required').max(100),
  environment: z.enum(ENVIRONMENT_VALUES).default('Production'),
  criticality: z.enum(CRITICALITY_VALUES).default('Medium'),
  repositoryUrl: optionalUrl,
  documentationUrl: optionalUrl,
  tags: z.array(z.string().trim().min(1).max(40)).max(15).optional().default([]),
  position: z
    .object({
      x: z.number(),
      y: z.number()
    })
    .optional()
});

export const serviceUpdateSchema = serviceCreateSchema.partial();

export const dependencyCreateSchema = z.object({
  sourceServiceId: z.string().trim().min(1, 'sourceServiceId is required'),
  targetServiceId: z.string().trim().min(1, 'targetServiceId is required'),
  dependencyType: z.enum(DEPENDENCY_TYPES).optional().default('sync_api'),
  description: z.string().trim().max(300).optional().default('')
});

export const runbookCreateSchema = z.object({
  title: z.string().trim().min(2, 'Runbook title is required').max(150),
  content: z.string().trim().min(10, 'Runbook content must be at least 10 characters').max(20000),
  category: z.enum(RUNBOOK_CATEGORIES).default('Operations'),
  lastReviewedAt: z.coerce.date().optional()
});

export const runbookUpdateSchema = runbookCreateSchema.partial();

export const deploymentCreateSchema = z.object({
  version: z.string().trim().min(1, 'Version is required').max(80),
  environment: z.string().trim().min(1, 'Environment is required').max(60),
  deployedAt: z.coerce.date().optional(),
  summary: z.string().trim().min(3, 'Summary is required').max(1000),
  outcome: z.enum(DEPLOYMENT_OUTCOMES).default('Success'),
  referenceUrl: optionalUrl
});

export const assessmentCreateSchema = z.object({
  changedServiceId: z.string().trim().min(1, 'changedServiceId is required'),
  title: z.string().trim().min(3, 'Change title must be at least 3 characters').max(150),
  changeDescription: z.string().trim().min(10, 'Change description must be at least 10 characters').max(5000),
  apiChangeNotes: z.string().trim().max(5000).optional().default(''),
  selectedRunbookIds: z.array(z.string().trim()).optional().default([]),
  customRunbookExcerpt: z.string().trim().max(5000).optional().default(''),
  testEvidence: z.string().trim().max(5000).optional().default(''),
  deploymentNotes: z.string().trim().max(5000).optional().default(''),
  rollbackNotes: z.string().trim().max(5000).optional().default(''),
  runAiNow: z.boolean().optional().default(true)
});

export const findingUpdateSchema = z.object({
  status: z.enum(FINDING_STATUSES),
  resolutionNote: z.string().trim().max(1000).optional().default('')
});

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128)
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required')
});

export const userRoleUpdateSchema = z.object({
  role: z.enum(USER_ROLES)
});

export const webhookDeploymentSchema = z.object({
  projectId: z.string().trim().regex(/^[a-fA-F0-9]{24}$/, 'Invalid projectId format'),
  serviceName: z.string().trim().min(1, 'serviceName is required').max(100),
  version: z.string().trim().min(1, 'version is required').max(80),
  environment: z.string().trim().min(1).max(60).optional().default('Production'),
  outcome: z.enum(DEPLOYMENT_OUTCOMES).optional().default('Success'),
  summary: z.string().trim().min(1, 'summary is required').max(1000),
  referenceUrl: optionalUrl
});

export const webhookKubernetesSchema = z.object({
  projectId: z.string().trim().regex(/^[a-fA-F0-9]{24}$/, 'Invalid projectId format'),
  serviceName: z.string().trim().min(1, 'serviceName is required').max(100),
  namespace: z
    .string()
    .trim()
    .min(1)
    .max(63)
    .regex(/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/i, 'Invalid Kubernetes namespace')
    .optional()
    .default('default'),
  imageTag: z.string().trim().min(1, 'imageTag is required').max(120),
  readyReplicas: z.coerce.number().int().min(0).max(10000).optional().default(0),
  desiredReplicas: z.coerce.number().int().min(0).max(10000).optional().default(1),
  status: z.enum(['Healthy', 'Degraded', 'Progressing', 'Unknown']).optional().default('Healthy')
});

export const githubConnectSchema = z.object({
  token: z.string().trim().min(10, 'GitHub token is required').max(300)
});

export const githubSyncSchema = z.object({
  repositoryUrl: z.string().trim().min(1, 'GitHub repositoryUrl is required').max(500)
});

export const serviceGithubSyncSchema = z.object({
  repositoryUrl: z.string().trim().max(500).optional().default('')
});

export const localSyncSchema = z.object({
  folderName: z.string().trim().max(100).optional().default(''),
  filePaths: z.array(z.string().trim().max(300)).max(500).optional().default([]),
  manifests: z
    .array(
      z.object({
        path: z.string().trim().max(300),
        content: z.string().max(10000).optional().default('')
      })
    )
    .max(15)
    .optional()
    .default([]),
  readmeContent: z.string().max(20000).optional().default('')
});
