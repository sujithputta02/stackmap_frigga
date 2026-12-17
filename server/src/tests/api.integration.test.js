import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { redactSecrets } from '../utils/secretRedactor.js';
import { aiOutputSchema } from '../services/ai/aiAnalysisService.js';
import { parseGitHubRepo } from '../services/integrations/githubIntegration.js';

let mongod;
let app;
let adminToken;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  app = createApp();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  for (const col of collections) {
    await col.deleteMany({});
  }
  const authRes = await request(app).post('/api/auth/demo').send({});
  adminToken = authRes.body.data.token;
});

function authReq(method, url) {
  return request(app)[method](url).set('Authorization', `Bearer ${adminToken}`);
}

describe('StackMap API & Persistence Integration Tests', () => {
  it('0. Enforces JWT authentication and RBAC (Admin, Engineer, Viewer)', async () => {
    // Unauthenticated request rejected
    const unauth = await request(app).get('/api/projects');
    expect(unauth.status).toBe(401);

    // Register Engineer (since demo Admin already exists from beforeEach)
    const regEng = await request(app).post('/api/auth/register').send({
      name: 'Sam Engineer',
      email: 'sam@stackmap.local',
      password: 'password123'
    });
    expect(regEng.status).toBe(201);
    expect(regEng.body.data.user.role).toBe('Engineer');
    const engToken = regEng.body.data.token;
    const engId = regEng.body.data.user._id;

    // Engineer can create a project, but cannot delete it (Admin only)
    const engCreate = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${engToken}`)
      .send({ name: 'RBAC Test Project', description: 'Testing role permissions' });
    expect(engCreate.status).toBe(201);

    const engDel = await request(app)
      .delete(`/api/projects/${engCreate.body.data._id}`)
      .set('Authorization', `Bearer ${engToken}`);
    expect(engDel.status).toBe(403);

    // Admin demotes Sam to Viewer
    const rolePatch = await authReq('patch', `/api/users/${engId}/role`).send({ role: 'Viewer' });
    expect(rolePatch.status).toBe(200);
    expect(rolePatch.body.data.role).toBe('Viewer');

    // Viewer can read, but cannot write
    const viewerRead = await request(app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${engToken}`);
    expect(viewerRead.status).toBe(200);

    const viewerWrite = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${engToken}`)
      .send({ name: 'Blocked', description: 'Should fail' });
    expect(viewerWrite.status).toBe(403);
  });

  it('1-2. Creates a project, adds services, updates, and rejects invalid service data', async () => {
    const projRes = await authReq('post', '/api/projects')
      .send({ name: 'Core Platform', description: 'Main backend services', teamLabel: 'Platform' });
    expect(projRes.status).toBe(201);
    const projectId = projRes.body.data._id;

    // Invalid service (missing required fields)
    const badSvc = await authReq('post', `/api/projects/${projectId}/services`)
      .send({ name: 'X' });
    expect(badSvc.status).toBe(400);
    expect(badSvc.body.success).toBe(false);

    // Valid service
    const svcRes = await authReq('post', `/api/projects/${projectId}/services`)
      .send({
        name: 'Auth Service',
        description: 'Handles OAuth2 and JWT verification',
        owner: 'Security Team',
        technology: 'Node.js',
        environment: 'Production',
        criticality: 'Critical'
      });
    expect(svcRes.status).toBe(201);
    const serviceId = svcRes.body.data._id;

    // Update service
    const patchRes = await authReq('patch', `/api/services/${serviceId}`)
      .send({ technology: 'Node.js 22' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.technology).toBe('Node.js 22');
  });

  it('3-8. Manages dependencies, rejects self/duplicate/cyclic edges, and computes direct + indirect impact', async () => {
    const { body: projBody } = await authReq('post', '/api/projects')
      .send({ name: 'Checkout System', description: 'E-commerce flow' });
    const projectId = projBody.data._id;

    const createSvc = async (name) => {
      const res = await authReq('post', `/api/projects/${projectId}/services`).send({
        name,
        description: `${name} description`,
        owner: 'Core Team',
        technology: 'Node.js',
        environment: 'Production',
        criticality: 'High'
      });
      return res.body.data._id;
    };

    const aId = await createSvc('Web App');
    const bId = await createSvc('Order API');
    const cId = await createSvc('Identity Service');

    // A -> B
    const dep1 = await authReq('post', `/api/projects/${projectId}/dependencies`)
      .send({ sourceServiceId: aId, targetServiceId: bId, dependencyType: 'sync_api' });
    expect(dep1.status).toBe(201);

    // B -> C
    const dep2 = await authReq('post', `/api/projects/${projectId}/dependencies`)
      .send({ sourceServiceId: bId, targetServiceId: cId, dependencyType: 'auth' });
    expect(dep2.status).toBe(201);

    // Self-dependency rejected
    const selfDep = await authReq('post', `/api/projects/${projectId}/dependencies`)
      .send({ sourceServiceId: aId, targetServiceId: aId });
    expect(selfDep.status).toBe(400);
    expect(selfDep.body.error.code).toBe('SELF_DEPENDENCY_NOT_ALLOWED');

    // Duplicate dependency rejected
    const dupDep = await authReq('post', `/api/projects/${projectId}/dependencies`)
      .send({ sourceServiceId: aId, targetServiceId: bId });
    expect(dupDep.status).toBe(409);

    // Cycle C -> A rejected
    const cycDep = await authReq('post', `/api/projects/${projectId}/dependencies`)
      .send({ sourceServiceId: cId, targetServiceId: aId });
    expect(cycDep.status).toBe(400);
    expect(cycDep.body.error.code).toBe('DEPENDENCY_CYCLE_DETECTED');

    // Impact analysis for C
    const impactRes = await authReq('get', `/api/services/${cId}/impact`);
    expect(impactRes.status).toBe(200);
    expect(impactRes.body.data.directDependents.map((d) => d.name)).toEqual(['Order API']);
    expect(impactRes.body.data.indirectDependents.map((d) => d.name)).toEqual(['Web App']);
    expect(impactRes.body.data.indirectDependents[0].path).toEqual([
      'Web App',
      'Order API',
      'Identity Service'
    ]);
  });

  it('9-10. Manages runbooks and manual deployment records', async () => {
    const { body: projBody } = await authReq('post', '/api/projects')
      .send({ name: 'Docs Project', description: 'Runbook and deploy tests' });
    const projectId = projBody.data._id;

    const { body: svcBody } = await authReq('post', `/api/projects/${projectId}/services`)
      .send({
        name: 'Billing API',
        description: 'Handles invoices',
        owner: 'Billing',
        technology: 'Go',
        environment: 'Production',
        criticality: 'High'
      });
    const serviceId = svcBody.data._id;

    const rbRes = await authReq('post', `/api/services/${serviceId}/runbooks`)
      .send({
        title: 'Billing Failover',
        content: 'Step 1: Verify database primary status.',
        category: 'Operations'
      });
    expect(rbRes.status).toBe(201);

    const depRes = await authReq('post', `/api/services/${serviceId}/deployments`)
      .send({
        version: 'v1.4.0',
        environment: 'Production',
        summary: 'Enabled invoice PDF caching',
        outcome: 'Success'
      });
    expect(depRes.status).toBe(201);
    expect(depRes.body.data.isManualRecord).toBe(true);
  });

  it('11-16. Creates assessment, detects missing evidence without AI key, updates findings, and reflects dashboard totals', async () => {
    const prevOpenRouter = env.openrouterApiKey;
    const prevGroq = env.groqApiKey;
    const prevGemini = env.geminiApiKey;
    env.openrouterApiKey = '';
    env.groqApiKey = '';
    env.geminiApiKey = '';

    try {
      const seedRes = await authReq('post', '/api/demo/seed').send({ reset: true });
      expect(seedRes.status).toBe(201);
      const demoProjectId = seedRes.body.data._id;

      const servicesRes = await authReq('get', `/api/projects/${demoProjectId}/services`);
      const identitySvc = servicesRes.body.data.find((s) => s.name === 'Identity Service');
      expect(identitySvc).toBeTruthy();

      // Create assessment with missing test evidence & no AI key configured
      const assRes = await authReq('post', `/api/projects/${demoProjectId}/assessments`)
        .send({
          changedServiceId: identitySvc._id,
          title: 'Rotate signing key header',
          changeDescription: 'Change kid header format in JWT tokens issued by Identity Service.',
          testEvidence: '',
          rollbackNotes: ''
        });

      expect(assRes.status).toBe(201);
      const { assessment, findings } = assRes.body.data;

      // Deterministic checks still ran and flagged missing test evidence & rollback
      expect(assessment.impactResult.totalAffectedCount).toBe(3);
      expect(assessment.deterministicChecks.missingEvidence.some((m) => m.key === 'test_evidence')).toBe(
        true
      );
      expect(assessment.aiReport.status).toBe('unavailable');
      expect(findings.length).toBeGreaterThan(0);

      // Update finding status
      const firstFinding = findings[0];
      const patchFinding = await authReq('patch', `/api/findings/${firstFinding._id}`)
        .send({ status: 'Resolved', resolutionNote: 'Added integration test suite.' });
      expect(patchFinding.status).toBe(200);
      expect(patchFinding.body.data.status).toBe('Resolved');

      // Dashboard stats match DB
      const dashRes = await authReq('get', `/api/dashboard?projectId=${demoProjectId}`);
      expect(dashRes.status).toBe(200);
      expect(dashRes.body.data.totals.services).toBe(6);
      expect(dashRes.body.data.totals.dependencies).toBe(9);
    } finally {
      env.openrouterApiKey = prevOpenRouter;
      env.groqApiKey = prevGroq;
      env.geminiApiKey = prevGemini;
    }
  });

  it('Validates AI structured output schema and redacts secrets', () => {
    const dummyKey = ['AIza', 'SyDummySecretValue1234567890123'].join('');
    const dummyJwt = ['eyJhbGciOiJIUzI1NiJ9', 'abc', 'def'].join('.');
    const raw = `GEMINI_API_KEY=${dummyKey} Bearer ${dummyJwt}`;
    const redacted = redactSecrets(raw);
    expect(redacted).not.toContain('DummySecretValue');
    expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');

    const validAi = {
      summary: 'Renaming token fields may break downstream consumers.',
      overallRisk: 'high',
      findings: [
        {
          title: 'Runbook mismatch',
          severity: 'high',
          category: 'documentation',
          explanation: 'Runbook still documents access_token.',
          evidence: [
            {
              sourceType: 'runbook',
              sourceId: 'rb_1',
              excerpt: 'expects access_token'
            }
          ],
          recommendation: 'Update runbook and notify consumers.'
        }
      ],
      reviewChecklist: ['Verify Order Service'],
      limitations: ['No integration test results supplied']
    };

    expect(() => aiOutputSchema.parse(validAi)).not.toThrow();
    expect(() => aiOutputSchema.parse({ summary: 'bad' })).toThrow();
  });

  it('Ingests CI/CD deployment webhook and parses GitHub repository URLs', async () => {
    expect(parseGitHubRepo('https://github.com/vercel/next.js')).toEqual({
      owner: 'vercel',
      repo: 'next.js'
    });
    expect(parseGitHubRepo('https://gitlab.com/org/repo')).toBeNull();

    const { body: projBody } = await authReq('post', '/api/projects')
      .send({ name: 'Webhook Project', description: 'CI/CD integration test' });
    const projectId = projBody.data._id;

    await authReq('post', `/api/projects/${projectId}/services`).send({
      name: 'Checkout API',
      description: 'Processes orders',
      owner: 'Core',
      technology: 'Node.js',
      environment: 'Production',
      criticality: 'High'
    });

    // Invalid secret rejected
    const badHook = await request(app)
      .post('/api/webhooks/deployments')
      .set('x-stackmap-webhook-secret', 'wrong-secret')
      .send({ projectId, serviceName: 'Checkout API', version: 'v2.0.0', summary: 'CI deploy' });
    expect(badHook.status).toBe(401);

    // Valid secret ingests deployment
    const okHook = await request(app)
      .post('/api/webhooks/deployments')
      .set('x-stackmap-webhook-secret', env.webhookSecret)
      .send({
        projectId,
        serviceName: 'Checkout API',
        version: 'v2.0.0',
        environment: 'Production',
        outcome: 'Success',
        summary: 'Deployed via GitHub Actions'
      });
    expect(okHook.status).toBe(201);
    expect(okHook.body.data.isManualRecord).toBe(false);
    expect(okHook.body.data.source).toBe('cicd_webhook');

    // Kubernetes telemetry webhook
    const k8sHook = await request(app)
      .post('/api/webhooks/kubernetes')
      .set('x-stackmap-webhook-secret', env.webhookSecret)
      .send({
        projectId,
        serviceName: 'Checkout API',
        namespace: 'prod',
        imageTag: 'v2.0.1',
        readyReplicas: 3,
        desiredReplicas: 3,
        status: 'Healthy'
      });
    expect(k8sHook.status).toBe(201);
    expect(k8sHook.body.data.source).toBe('k8s_telemetry');
    expect(k8sHook.body.data.environment).toBe('k8s/prod');
  });
});
