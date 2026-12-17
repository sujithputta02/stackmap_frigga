import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { Project } from '../models/Project.js';
import { Assessment } from '../models/Assessment.js';
import { Finding } from '../models/Finding.js';
import { Runbook } from '../models/Runbook.js';
import { Service } from '../models/Service.js';
import { AiRateLimiter } from '../services/ai/rateLimiter.js';
import { runDeterministicChecks } from '../services/analysis/deterministicChecks.js';
import {
  persistAssessmentCreation,
  persistAssessmentReanalysis
} from '../controllers/assessmentController.js';
import { parseGitHubRepo } from '../services/integrations/githubIntegration.js';

let mongod;
let app;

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
});

describe('Phase 4 & 5 — Assessment Consistency, Mongo Rate Limiter & Security', () => {
  it('enforces MongoDB rolling-window limits and concurrency lease expiry/ownership', async () => {
    const minuteBoundary = Math.ceil(Date.now() / 60_000) * 60_000;
    let fakeNow = minuteBoundary - 500;
    const limiter = new AiRateLimiter({
      maxConcurrent: 1,
      maxRequestsPerMinute: 2,
      maxTokensPerMinute: 1000,
      useMongoStore: true,
      leaseTtlMs: 200,
      nowFn: () => fakeNow
    });

    // Lease expiry & ownership in MongoDB
    const lease1 = await limiter.acquireLease({ ownerId: 'proc-1', leaseTtlMs: 200 });
    fakeNow = minuteBoundary - 200; // past lease1 expiry (+300ms)
    const lease2 = await limiter.acquireLease({ ownerId: 'proc-2', leaseTtlMs: 500 });
    expect(lease2.ownerId).toBe('proc-2');

    // Stale proc-1 release must NOT clear proc-2 lease
    const staleRes = await lease1.release();
    expect(staleRes).toBe(false);
    await expect(
      limiter.acquireLease({ ownerId: 'proc-3', waitTimeoutMs: 120 })
    ).rejects.toMatchObject({ code: 'CONCURRENCY_LIMIT' });
    expect(await lease2.release()).toBe(true);

    // Rolling window in MongoDB across minute boundary (500ms before -> 200ms after)
    await limiter.schedule(300, async () => ({ actualTotalTokens: 300 }));
    fakeNow = minuteBoundary + 200;
    await limiter.schedule(300, async () => ({ actualTotalTokens: 300 }));

    await expect(
      limiter.schedule(200, async () => ({ actualTotalTokens: 200 }))
    ).rejects.toMatchObject({ code: 'LOCAL_RATE_LIMIT' });
  });

  it('computes completenessScore consistently across all required deterministic checks', () => {
    const changedService = { _id: 'svc_1', name: 'Identity Service', criticality: 'Critical' };
    const impactWithDeps = {
      directDependents: [{ id: 'svc_2', name: 'Order Service' }],
      indirectDependents: [],
      totalAffectedCount: 1
    };

    // Unit tests only (no integration keyword) with dependents -> NOT 100%
    const unitOnly = runDeterministicChecks({
      changedService,
      impactResult: impactWithDeps,
      inputSnapshot: {
        apiChangeNotes: 'Updated /tokens response fields.',
        testEvidence: 'Ran 14/14 unit tests successfully.',
        deploymentNotes: 'Deploy to staging then production.',
        rollbackNotes: 'Revert container tag to v2.4.1.'
      },
      serviceRunbooks: [{ title: 'Auth Runbook', lastReviewedAt: new Date() }],
      dependentRunbooksCount: 1
    });
    expect(unitOnly.missingEvidence.some((m) => m.key === 'integration_test_evidence')).toBe(true);
    expect(unitOnly.completenessScore).toBe(Math.round((6 / 7) * 100));

    // Integration tests included + fresh runbook -> 100%
    const withIntegration = runDeterministicChecks({
      changedService,
      impactResult: impactWithDeps,
      inputSnapshot: {
        apiChangeNotes: 'Updated /tokens response fields.',
        testEvidence: 'Ran unit and integration contract tests against Order Service.',
        deploymentNotes: 'Deploy to staging then production.',
        rollbackNotes: 'Revert container tag to v2.4.1.'
      },
      serviceRunbooks: [{ title: 'Auth Runbook', lastReviewedAt: new Date() }],
      dependentRunbooksCount: 1
    });
    expect(withIntegration.missingEvidence).toEqual([]);
    expect(withIntegration.completenessScore).toBe(100);

    // Overdue runbook (>90 days) reduces completenessScore
    const staleRunbook = runDeterministicChecks({
      changedService,
      impactResult: impactWithDeps,
      inputSnapshot: {
        apiChangeNotes: 'Updated /tokens response fields.',
        testEvidence: 'Ran unit and integration contract tests against Order Service.',
        deploymentNotes: 'Deploy to staging then production.',
        rollbackNotes: 'Revert container tag to v2.4.1.'
      },
      serviceRunbooks: [
        { title: 'Auth Runbook', lastReviewedAt: new Date(Date.now() - 120 * 86_400_000) }
      ],
      dependentRunbooksCount: 1
    });
    expect(staleRunbook.missingEvidence.some((m) => m.key === 'runbook_freshness')).toBe(true);
    expect(staleRunbook.completenessScore).toBeLessThan(100);
  });

  it('recovers cleanly from partial writes during assessment creation and re-analysis', async () => {
    const project = await Project.create({
      name: 'Tx Test Project',
      description: 'Testing rollback recovery'
    });
    const service = await Service.create({
      projectId: project._id,
      name: 'Billing Service',
      description: 'Handles invoices',
      owner: 'Core',
      technology: 'Node.js'
    });

    // 1. Simulated failure after Assessment insert during creation -> Assessment must be rolled back
    await expect(
      persistAssessmentCreation(
        {
          assessmentPayload: {
            projectId: project._id,
            changedServiceId: service._id,
            title: 'Update invoice format',
            changeDescription: 'Change invoice numbering format to ISO-8601 prefix.',
            analysisVersion: 1
          },
          rawFindings: [
            {
              projectId: project._id,
              source: 'deterministic',
              title: 'Missing rollback instructions',
              severity: 'high',
              category: 'rollback',
              explanation: 'No rollback steps provided.',
              evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:rollback', excerpt: 'Empty' }],
              recommendation: 'Add rollback plan.',
              status: 'Open'
            }
          ]
        },
        {
          afterAssessmentInsertHook: async () => {
            throw new Error('Simulated partial write failure');
          }
        }
      )
    ).rejects.toThrow('Simulated partial write failure');

    expect(await Assessment.countDocuments({ projectId: project._id })).toBe(0);
    expect(await Finding.countDocuments({ projectId: project._id })).toBe(0);

    // 2. Create a valid assessment, mark finding Resolved, then simulate failure mid-reanalysis
    const created = await persistAssessmentCreation({
      assessmentPayload: {
        projectId: project._id,
        changedServiceId: service._id,
        title: 'Update invoice format',
        changeDescription: 'Change invoice numbering format to ISO-8601 prefix.',
        analysisVersion: 1
      },
      rawFindings: [
        {
          projectId: project._id,
          source: 'deterministic',
          title: 'Missing rollback instructions',
          severity: 'high',
          category: 'rollback',
          explanation: 'No rollback steps provided.',
          evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:rollback', excerpt: 'Empty' }],
          recommendation: 'Add rollback plan.',
          status: 'Open'
        }
      ]
    });

    await Finding.findByIdAndUpdate(created.findings[0]._id, {
      status: 'Resolved',
      resolutionNote: 'Rollback documented in PR.'
    });

    await expect(
      persistAssessmentReanalysis(
        {
          assessmentId: created.assessment._id,
          nextVersion: 2,
          assessmentUpdates: { title: 'Mutated Title During Failed Reanalysis' },
          incomingRawFindings: [
            {
              source: 'deterministic',
              title: 'New Finding',
              severity: 'medium',
              category: 'testing',
              explanation: 'Needs testing.',
              evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:test', excerpt: 'Empty' }],
              recommendation: 'Run tests.'
            }
          ]
        },
        {
          afterAssessmentSaveHook: async () => {
            throw new Error('Simulated reanalysis crash');
          }
        }
      )
    ).rejects.toThrow('Simulated reanalysis crash');

    // Original v1 assessment and Resolved finding remain intact!
    const restoredAssessment = await Assessment.findById(created.assessment._id).lean();
    expect(restoredAssessment.title).toBe('Update invoice format');
    expect(restoredAssessment.analysisVersion).toBe(1);
    const restoredFindings = await Finding.find({
      assessmentId: created.assessment._id,
      active: { $ne: false }
    }).lean();
    expect(restoredFindings).toHaveLength(1);
    expect(restoredFindings[0].status).toBe('Resolved');
    expect(restoredFindings[0].resolutionNote).toBe('Rollback documented in PR.');
  });

  it('preserves Accepted/Resolved finding decisions across re-analysis and handles disappeared/materially-changed findings', async () => {
    const prevOR = env.openrouterApiKey;
    const prevGroq = env.groqApiKey;
    const prevGem = env.geminiApiKey;
    env.openrouterApiKey = '';
    env.groqApiKey = '';
    env.geminiApiKey = '';

    try {
      const demoRes = await request(app).post('/api/auth/demo').send({ role: 'Admin' });
      const token = demoRes.body.data.token;

      const projRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Reanalysis Project', description: 'Preserve finding decisions' });
      const projectId = projRes.body.data._id;

      const svcRes = await request(app)
        .post(`/api/projects/${projectId}/services`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'Auth API',
          description: 'Issues session tokens',
          owner: 'Security',
          technology: 'Node.js',
          criticality: 'High'
        });
      const serviceId = svcRes.body.data._id;

      // Create assessment missing test evidence & rollback & runbook (3 deterministic findings)
      const assRes = await request(app)
        .post(`/api/projects/${projectId}/assessments`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          changedServiceId: serviceId,
          title: 'Rotate token signing secret',
          changeDescription: 'Support dual-key rotation in Auth API.',
          testEvidence: '',
          rollbackNotes: ''
        });
      expect(assRes.status).toBe(201);
      const assessmentId = assRes.body.data.assessment._id;
      const findings = assRes.body.data.findings;
      expect(findings.length).toBe(3);

      const testFinding = findings.find((f) => f.category === 'testing');
      const rollbackFinding = findings.find((f) => f.category === 'rollback');
      const docFinding = findings.find((f) => f.category === 'documentation');

      // Reviewer marks testing finding Accepted and documentation finding Resolved
      await request(app)
        .patch(`/api/findings/${testFinding._id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'Accepted', resolutionNote: 'Verified manually in staging.' });

      await request(app)
        .patch(`/api/findings/${docFinding._id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'Resolved', resolutionNote: 'Adding runbook next.' });

      // Add a runbook so the documentation finding disappears on re-analysis!
      await Runbook.create({
        projectId,
        serviceId,
        title: 'Auth API Runbook',
        content: 'Step 1: Verify signing key rotation.',
        category: 'Operations'
      });

      // Re-analyze assessment
      const rerunRes = await request(app)
        .post(`/api/assessments/${assessmentId}/analyze`)
        .set('Authorization', `Bearer ${token}`);
      expect(rerunRes.status).toBe(200);

      const { assessment: v2Assessment, findings: v2Findings } = rerunRes.body.data;
      expect(v2Assessment.analysisVersion).toBe(2);
      expect(v2Findings.length).toBe(2); // documentation finding disappeared

      // Testing finding stayed Accepted with its resolutionNote preserved!
      const v2Test = v2Findings.find((f) => f.category === 'testing');
      expect(v2Test.status).toBe('Accepted');
      expect(v2Test.resolutionNote).toBe('Verified manually in staging.');
      expect(v2Test.analysisVersion).toBe(2);

      // Rollback finding remained Open
      const v2Rollback = v2Findings.find((f) => f.category === 'rollback');
      expect(v2Rollback.status).toBe('Open');

      // Summary accurately tracks preserved and disappeared findings
      expect(v2Assessment.reanalysisSummary.preservedCount).toBe(1);
      expect(v2Assessment.reanalysisSummary.disappearedCount).toBe(1);
      expect(v2Assessment.reanalysisSummary.disappearedFindings[0].previousStatus).toBe('Resolved');

      // Materially change testFinding contentHash and test reopening behavior
      await Finding.updateOne({ _id: v2Test._id }, { $set: { contentHash: 'old_stale_hash' } });
      const rerunV3 = await request(app)
        .post(`/api/assessments/${assessmentId}/analyze`)
        .set('Authorization', `Bearer ${token}`);
      expect(rerunV3.status).toBe(200);
      const v3Test = rerunV3.body.data.findings.find((f) => f.category === 'testing');
      expect(v3Test.status).toBe('Open');
      expect(v3Test.reopenedFromStatus).toBe('Accepted');
      expect(v3Test.changeNotice).toContain('Reopened from Accepted');

      // Dashboard counts only active v3 findings (2, not 3+2+2=7)
      const dashRes = await request(app)
        .get(`/api/dashboard?projectId=${projectId}`)
        .set('Authorization', `Bearer ${token}`);
      const totalDashFindings =
        dashRes.body.data.findingsByStatus.Open +
        dashRes.body.data.findingsByStatus.Accepted +
        dashRes.body.data.findingsByStatus.Resolved;
      expect(totalDashFindings).toBe(2);
    } finally {
      env.openrouterApiKey = prevOR;
      env.groqApiKey = prevGroq;
      env.geminiApiKey = prevGem;
    }
  });

  it('prevents cross-project access and registration privilege escalation', async () => {
    // User A registers first -> becomes Admin
    const regA = await request(app).post('/api/auth/register').send({
      name: 'Alice Admin',
      email: 'alice@example.com',
      password: 'password123'
    });
    expect(regA.body.data.user.role).toBe('Admin');

    // User B tries to escalate via role: 'Admin' -> forced to 'Engineer'
    const regB = await request(app).post('/api/auth/register').send({
      name: 'Bob Engineer',
      email: 'bob@example.com',
      password: 'password123',
      role: 'Admin'
    });
    expect(regB.status).toBe(201);
    expect(regB.body.data.user.role).toBe('Engineer');

    // User C registers -> also Engineer
    const regC = await request(app).post('/api/auth/register').send({
      name: 'Charlie Engineer',
      email: 'charlie@example.com',
      password: 'password123'
    });
    const bobToken = regB.body.data.token;
    const charlieToken = regC.body.data.token;

    // Bob creates a private project, service, runbook, deployment, and assessment
    const projB = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ name: 'Bob Private Project', description: 'Private services' });
    const projectBId = projB.body.data._id;

    const svcB = await request(app)
      .post(`/api/projects/${projectBId}/services`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({
        name: 'Bob Secret Service',
        description: 'Internal API',
        owner: 'Bob',
        technology: 'Go'
      });
    const svcBId = svcB.body.data._id;

    const rbB = await request(app)
      .post(`/api/services/${svcBId}/runbooks`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({ title: 'Secret Runbook', content: 'Internal recovery steps for Bob service.' });

    const assB = await request(app)
      .post(`/api/projects/${projectBId}/assessments`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({
        changedServiceId: svcBId,
        title: 'Internal change',
        changeDescription: 'Update internal DB index on Bob Secret Service.',
        runAiNow: false
      });
    const assBId = assB.body.data.assessment._id;
    const findingBId = assB.body.data.findings[0]._id;

    // Charlie MUST NOT see Bob's project or access any child resource (403 Forbidden)
    const charlieList = await request(app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${charlieToken}`);
    expect(charlieList.body.data.some((p) => p._id === projectBId)).toBe(false);

    expect(
      (await request(app).get(`/api/projects/${projectBId}`).set('Authorization', `Bearer ${charlieToken}`)).status
    ).toBe(403);
    expect(
      (await request(app).get(`/api/services/${svcBId}`).set('Authorization', `Bearer ${charlieToken}`)).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/runbooks/${rbB.body.data._id}`)
          .set('Authorization', `Bearer ${charlieToken}`)
          .send({ title: 'Tampered' })
      ).status
    ).toBe(403);
    expect(
      (await request(app).get(`/api/assessments/${assBId}`).set('Authorization', `Bearer ${charlieToken}`)).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/findings/${findingBId}`)
          .set('Authorization', `Bearer ${charlieToken}`)
          .send({ status: 'Resolved' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/projects/${projectBId}/sync-local`)
          .set('Authorization', `Bearer ${charlieToken}`)
          .send({ folderName: 'Hijack' })
      ).status
    ).toBe(403);
  });

  it('enforces production restrictions on demo auth, webhook secrets, SSRF URLs, and GitHub sessions', async () => {
    const prevNodeEnv = env.nodeEnv;
    const prevDemo = env.enableDemoAuth;
    const prevWebhook = env.webhookSecret;
    const prevJwt = env.jwtSecret;

    try {
      // Production restrictions
      env.nodeEnv = 'production';
      env.enableDemoAuth = false;
      env.jwtSecret = 'a-very-strong-production-jwt-secret-12345';
      env.webhookSecret = 'stackmap_webhook_secret';

      const demoDenied = await request(app).post('/api/auth/demo').send({ role: 'Admin' });
      expect(demoDenied.status).toBe(403);
      expect(demoDenied.body.error.code).toBe('DEMO_AUTH_DISABLED');

      const webhookDefaultDenied = await request(app)
        .post('/api/webhooks/deployments')
        .set('x-stackmap-webhook-secret', 'stackmap_webhook_secret')
        .send({
          projectId: new mongoose.Types.ObjectId().toString(),
          serviceName: 'Svc',
          version: 'v1.0.0',
          summary: 'Deploy'
        });
      expect(webhookDefaultDenied.status).toBe(503);
      expect(webhookDefaultDenied.body.error.code).toBe('WEBHOOK_NOT_CONFIGURED');

      // With strong webhook secret, invalid referenceUrl (javascript: XSS) is rejected by Zod
      env.webhookSecret = 'strong-prod-webhook-secret-9999';
      const xssHook = await request(app)
        .post('/api/webhooks/deployments')
        .set('x-stackmap-webhook-secret', env.webhookSecret)
        .send({
          projectId: new mongoose.Types.ObjectId().toString(),
          serviceName: 'Svc',
          version: 'v1.0.0',
          summary: 'Deploy',
          referenceUrl: 'javascript:alert(1)'
        });
      expect(xssHook.status).toBe(400);
    } finally {
      env.nodeEnv = prevNodeEnv;
      env.enableDemoAuth = prevDemo;
      env.webhookSecret = prevWebhook;
      env.jwtSecret = prevJwt;
    }

    // Strict GitHub URL validation blocks spoofed hosts & path traversal
    expect(parseGitHubRepo('https://github.com/vercel/next.js')).toEqual({
      owner: 'vercel',
      repo: 'next.js'
    });
    expect(parseGitHubRepo('https://evil.com/github.com/vercel/next.js')).toBeNull();
    expect(parseGitHubRepo('http://github.com/vercel/next.js')).toBeNull();
    expect(parseGitHubRepo('https://user:pass@github.com/vercel/next.js')).toBeNull();
    expect(parseGitHubRepo('https://github.com/../admin')).toBeNull();

    // OAuth URL blocks open-redirect returnUrl outside CLIENT_ORIGIN
    const demoRes = await request(app).post('/api/auth/demo').send({ role: 'Admin' });
    const token = demoRes.body.data.token;
    const prevCid = env.githubClientId;
    const prevCsec = env.githubClientSecret;
    env.githubClientId = 'test-client-id';
    env.githubClientSecret = 'test-client-secret';
    try {
      const oauthRes = await request(app)
        .get('/api/integrations/github/oauth/url?returnUrl=https://evil-phisher.example/steal')
        .set('Authorization', `Bearer ${token}`);
      expect(oauthRes.status).toBe(200);
      const urlObj = new URL(oauthRes.body.data.url);
      const stateJwt = urlObj.searchParams.get('state');
      const payload = JSON.parse(Buffer.from(stateJwt.split('.')[1], 'base64url').toString('utf8'));
      expect(payload.returnUrl).toBe('http://localhost:5173');
    } finally {
      env.githubClientId = prevCid;
      env.githubClientSecret = prevCsec;
    }

    // Server-side HttpOnly GitHub session stores token off-client and never exposes raw token in JSON
    const origFetch = global.fetch;
    global.fetch = vi.fn(async (url) => {
      if (String(url) === 'https://api.github.com/user') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ login: 'octocat', avatar_url: '' })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    try {
      const connRes = await request(app)
        .post('/api/integrations/github/connect')
        .set('Authorization', `Bearer ${token}`)
        .send({ token: ['ghp_', '1234567890abcdefghij123456'].join('') });

      expect(connRes.status).toBe(200);
      expect(connRes.body.data.connected).toBe(true);
      expect(connRes.body.data.username).toBe('octocat');
      expect(connRes.body.data.token).toBeUndefined();

      const setCookie = connRes.headers['set-cookie'] || [];
      const ghCookie = setCookie.find((c) => c.startsWith('stackmap_gh_sid='));
      expect(ghCookie).toBeTruthy();
      expect(ghCookie).toContain('HttpOnly');

      const statusRes = await request(app)
        .get('/api/integrations/github/status')
        .set('Authorization', `Bearer ${token}`)
        .set('Cookie', ghCookie.split(';')[0]);
      expect(statusRes.status).toBe(200);
      expect(statusRes.body.data).toEqual({ connected: true, username: 'octocat' });

      const discRes = await request(app)
        .delete('/api/integrations/github/disconnect')
        .set('Authorization', `Bearer ${token}`)
        .set('Cookie', ghCookie.split(';')[0]);
      expect(discRes.status).toBe(200);

      const afterDisc = await request(app)
        .get('/api/integrations/github/status')
        .set('Authorization', `Bearer ${token}`)
        .set('Cookie', ghCookie.split(';')[0]);
      expect(afterDisc.body.data.connected).toBe(false);
    } finally {
      global.fetch = origFetch;
    }
  });
});
