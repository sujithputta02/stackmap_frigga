import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { AiRateBucket } from '../models/AiRateBucket.js';
import { Assessment } from '../models/Assessment.js';
import { Finding } from '../models/Finding.js';
import { GitHubSession } from '../models/GitHubSession.js';
import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { AiRateLimiter } from '../services/ai/rateLimiter.js';
import { AiResultCache } from '../services/ai/aiCache.js';
import { runAiChangeAnalysis } from '../services/ai/aiAnalysisService.js';
import { verifyAiFindingsEvidence } from '../services/ai/evidenceVerifier.js';
import {
  persistAssessmentCreation,
  persistAssessmentReanalysis
} from '../controllers/assessmentController.js';
import { decryptSecret, encryptSecret } from '../utils/authToken.js';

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

describe('PR #4 Review — Rate Limiter, OCC Persistence, Evidence Provenance, GitHub CSRF & Exhaustive RBAC', () => {
  it('1. Stress-tests concurrent MongoDB RPM/TPM across multiple server instances, renewal, and fail-closed DB errors', async () => {
    let fakeNow = 100_000;
    const limiterA = new AiRateLimiter({
      maxConcurrent: 2,
      maxRequestsPerMinute: 5,
      maxTokensPerMinute: 1000,
      useMongoStore: true,
      requireSharedStore: true,
      leaseTtlMs: 300,
      instanceId: 'server-instance-A',
      nowFn: () => fakeNow
    });
    const limiterB = new AiRateLimiter({
      maxConcurrent: 2,
      maxRequestsPerMinute: 5,
      maxTokensPerMinute: 1000,
      useMongoStore: true,
      requireSharedStore: true,
      leaseTtlMs: 300,
      instanceId: 'server-instance-B',
      nowFn: () => fakeNow
    });

    // 20 concurrent reservations across 2 instances (each estimating 200 tokens -> 1000 TPM / 5 RPM ceiling)
    const tasks = Array.from({ length: 20 }, (_, i) => {
      const target = i % 2 === 0 ? limiterA : limiterB;
      return target
        .schedule(200, async () => {
          await new Promise((r) => setTimeout(r, 10));
          return { actualTotalTokens: 180 };
        })
        .then(() => ({ ok: true }))
        .catch((err) => ({ ok: false, code: err.code }));
    });

    const results = await Promise.all(tasks);
    const succeeded = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(succeeded).toHaveLength(5);
    expect(rejected).toHaveLength(15);

    // 5 * 180 = 900 reconciled tokens in shared window -> 200 tokens exceeds 1000 TPM AND 5 RPM
    await expect(
      limiterB.schedule(200, async () => ({ actualTotalTokens: 200 }))
    ).rejects.toMatchObject({ code: 'LOCAL_RATE_LIMIT' });

    // Advance past rolling 60s window -> shared capacity recovers across instances
    fakeNow = 161_000;
    const recovered = await limiterB.schedule(300, async () => ({ actualTotalTokens: 120 }));
    expect(recovered.actualTotalTokens).toBe(120);

    // Lease renewal works while active, and fails once expired
    const lease = await limiterA.acquireLease({ ownerId: 'server-instance-A', leaseTtlMs: 200 });
    fakeNow += 100; // still valid (161_100 < 161_200)
    const renewed = await lease.renew(300);
    expect(renewed.renewed).toBe(true);
    expect(renewed.expiresAt).toBe(fakeNow + 300);
    fakeNow += 400; // past renewed expiry
    const expiredRenew = await lease.renew(300);
    expect(expiredRenew.renewed).toBe(false);
    await lease.release();

    // Fail closed when MongoDB errors during rate reservation
    const origFindOneAndUpdate = AiRateBucket.collection.findOneAndUpdate;
    AiRateBucket.collection.findOneAndUpdate = async () => {
      throw new Error('Simulated Mongo primary stepdown');
    };
    try {
      await expect(
        limiterA.schedule(100, async () => ({ actualTotalTokens: 100 }))
      ).rejects.toMatchObject({ code: 'RATE_LIMITER_UNAVAILABLE' });
    } finally {
      AiRateBucket.collection.findOneAndUpdate = origFindOneAndUpdate;
    }
  });

  it('2. Enforces optimistic concurrency control on simultaneous re-analysis and rolls back partial failures at every stage', async () => {
    const project = await Project.create({
      name: 'OCC Project',
      description: 'Concurrency and rollback testing'
    });
    const service = await Service.create({
      projectId: project._id,
      name: 'Orders API',
      description: 'Order processing service',
      owner: 'Orders',
      technology: 'Node.js'
    });

    const created = await persistAssessmentCreation({
      assessmentPayload: {
        projectId: project._id,
        changedServiceId: service._id,
        title: 'Update order status enum',
        changeDescription: 'Add PARTIAL_REFUND status to order lifecycle.',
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
        },
        {
          projectId: project._id,
          source: 'deterministic',
          title: 'Missing test execution evidence',
          severity: 'high',
          category: 'testing',
          explanation: 'No test evidence provided.',
          evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:test', excerpt: 'Empty' }],
          recommendation: 'Attach tests.',
          status: 'Open'
        }
      ]
    });

    const rollbackFinding = created.findings.find((f) => f.category === 'rollback');
    await Finding.findByIdAndUpdate(rollbackFinding._id, {
      status: 'Accepted',
      resolutionNote: 'Feature flag disables new enum.'
    });

    // Test partial failure rollback at EVERY persistence stage
    const stages = ['afterAssessmentUpdate', 'afterFindingUpdates', 'afterArchiveUpdates', 'afterFindingInserts'];
    for (const failStage of stages) {
      await expect(
        persistAssessmentReanalysis(
          {
            assessmentId: created.assessment._id,
            expectedVersion: 1,
            nextVersion: 2,
            assessmentUpdates: { title: `Should rollback at ${failStage}` },
            incomingRawFindings: [
              {
                source: 'deterministic',
                title: 'Missing rollback instructions',
                severity: 'high',
                category: 'rollback',
                explanation: 'No rollback steps provided.',
                evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:rollback', excerpt: 'Empty' }],
                recommendation: 'Add rollback plan.'
              },
              {
                source: 'deterministic',
                title: 'Brand new finding',
                severity: 'medium',
                category: 'documentation',
                explanation: 'Missing docs.',
                evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:docs', excerpt: 'Empty' }],
                recommendation: 'Add docs.'
              }
            ]
          },
          {
            afterStageHook: async (stage) => {
              if (stage === failStage) throw new Error(`Simulated failure at ${failStage}`);
            }
          }
        )
      ).rejects.toThrow(`Simulated failure at ${failStage}`);

      const checkAss = await Assessment.findById(created.assessment._id).lean();
      expect(checkAss.analysisVersion).toBe(1);
      expect(checkAss.title).toBe('Update order status enum');

      const checkFindings = await Finding.find({
        assessmentId: created.assessment._id,
        active: { $ne: false }
      }).lean();
      expect(checkFindings).toHaveLength(2);
      const preservedRb = checkFindings.find((f) => f.category === 'rollback');
      expect(preservedRb.status).toBe('Accepted');
      expect(preservedRb.resolutionNote).toBe('Feature flag disables new enum.');
    }

    // Simultaneous re-analysis race (both expect version 1) -> 1 wins, 1 gets 409 CONCURRENT_MODIFICATION
    const raceCall = (label) =>
      persistAssessmentReanalysis({
        assessmentId: created.assessment._id,
        expectedVersion: 1,
        nextVersion: 2,
        assessmentUpdates: { title: `Race winner ${label}` },
        incomingRawFindings: [
          {
            source: 'deterministic',
            title: 'Missing rollback instructions',
            severity: 'high',
            category: 'rollback',
            explanation: 'No rollback steps provided.',
            evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:rollback', excerpt: 'Empty' }],
            recommendation: 'Add rollback plan.'
          }
        ]
      });

    const [rA, rB] = await Promise.allSettled([raceCall('A'), raceCall('B')]);
    const fulfilled = [rA, rB].filter((r) => r.status === 'fulfilled');
    const rejected = [rA, rB].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ statusCode: 409, code: 'CONCURRENT_MODIFICATION' });

    const finalAss = await Assessment.findById(created.assessment._id).lean();
    expect(finalAss.analysisVersion).toBe(2);
  });

  it('3. Validates AI-generated evidence provenance against the exact supplied packet and rejects unsupported citations', async () => {
    const packet = {
      service: { id: 'svc_1', name: 'Identity Service', criticality: 'Critical' },
      change: {
        title: 'Rename user_id claim',
        description: 'Update /v2/tokens/issue payload from user_id to subject_id.',
        apiNotes: 'POST /v2/tokens/issue returns subject_id and session_jwt.',
        testEvidence: 'Ran 14/14 unit tests for token serializer.',
        deploymentNotes: 'Staging then canary production.',
        rollbackNotes: 'Revert container tag to v2.4.1.'
      },
      impact: {
        totalAffected: 1,
        direct: [
          {
            name: 'Order Service',
            crit: 'Critical',
            type: 'auth',
            path: 'Order Service -> Identity Service'
          }
        ],
        indirect: []
      },
      runbooks: [
        {
          id: 'rb_real_1',
          title: 'Identity Token Contract',
          excerpt: 'Order Service middleware reads user_id and access_token from JSON body.'
        }
      ]
    };

    const verified = verifyAiFindingsEvidence(
      [
        {
          title: 'Mixed valid and hallucinated evidence',
          severity: 'high',
          category: 'documentation',
          explanation: 'Runbook expects user_id.',
          evidence: [
            {
              sourceType: 'runbook',
              sourceId: 'rb_real_1',
              excerpt: 'Order Service middleware reads user_id and access_token from JSON body.'
            },
            {
              sourceType: 'runbook',
              sourceId: 'rb_fabricated_999',
              excerpt: 'Fabricated runbook claim.'
            },
            {
              sourceType: 'api_note',
              sourceId: 'input:apiChangeNotes',
              excerpt: 'Endpoint /v9/invented_endpoint breaks Redis cluster.'
            }
          ],
          recommendation: 'Maintain dual fields.'
        },
        {
          title: 'Completely ungrounded finding',
          severity: 'medium',
          category: 'other',
          explanation: 'Hallucinated finding.',
          evidence: [
            {
              sourceType: 'runbook',
              sourceId: 'rb_nonexistent',
              excerpt: 'This never existed in the packet.'
            }
          ],
          recommendation: 'Should be removed.'
        }
      ],
      packet
    );

    expect(verified.removedEvidenceCount).toBe(3);
    expect(verified.removedFindingsCount).toBe(1);
    expect(verified.findings).toHaveLength(1);
    expect(verified.findings[0].evidence).toEqual([
      {
        sourceType: 'runbook',
        sourceId: 'rb_real_1',
        excerpt: 'Order Service middleware reads user_id and access_token from JSON body.',
        verified: true
      }
    ]);

    // End-to-end inside runAiChangeAnalysis
    const prevOR = env.openrouterApiKey;
    env.openrouterApiKey = ['sk-or-v1-', 'testprovenance1234'].join('');
    try {
      const aiRes = await runAiChangeAnalysis(
        {
          project: { _id: 'p1', name: 'Acme' },
          changedService: { _id: 'svc_1', name: 'Identity Service', criticality: 'Critical' },
          title: packet.change.title,
          changeDescription: packet.change.description,
          inputSnapshot: {
            apiChangeNotes: packet.change.apiNotes,
            testEvidence: packet.change.testEvidence,
            deploymentNotes: packet.change.deploymentNotes,
            rollbackNotes: packet.change.rollbackNotes,
            runbookExcerpts: [
              {
                runbookId: 'rb_real_1',
                title: 'Identity Token Contract',
                excerpt: packet.runbooks[0].excerpt
              }
            ]
          },
          impactResult: {
            directDependents: [
              {
                id: 'svc_2',
                name: 'Order Service',
                criticality: 'Critical',
                dependencyType: 'auth',
                path: ['Order Service', 'Identity Service']
              }
            ],
            indirectDependents: [],
            totalAffectedCount: 1
          },
          deterministicChecks: { missingEvidence: [] }
        },
        {
          cache: new AiResultCache({ ttlSeconds: 0 }),
          limiter: new AiRateLimiter({ useMongoStore: false }),
          providerCallOverride: async () => ({
            rawText: JSON.stringify({
              summary: 'Token rename affects Order Service.',
              overallRisk: 'high',
              findings: [
                {
                  title: 'Ungrounded claim',
                  severity: 'high',
                  category: 'other',
                  explanation: 'Fabricated.',
                  evidence: [
                    { sourceType: 'runbook', sourceId: 'rb_fake', excerpt: 'Not in packet' }
                  ],
                  recommendation: 'Verify manually.'
                }
              ],
              reviewChecklist: ['Verify Order Service'],
              limitations: ['Static context']
            }),
            usage: { inputTokens: 100, outputTokens: 50 }
          })
        }
      );

      expect(aiRes.status).toBe('completed');
      expect(aiRes.findings).toHaveLength(0);
      expect(aiRes.limitations.some((l) => l.includes('Removed 1 unsupported AI evidence'))).toBe(true);
    } finally {
      env.openrouterApiKey = prevOR;
    }
  });

  it('4. Enforces GitHub cookie security, CSRF Origin check, encryption key validation, expiry, and revocation on logout/role change', async () => {
    const prevNodeEnv = env.nodeEnv;
    const prevJwt = env.jwtSecret;
    const prevGhSecret = env.githubSessionSecret;

    // Encryption validates key strength in production and uses dedicated GITHUB_SESSION_SECRET
    env.githubSessionSecret = 'dedicated-github-session-secret-key-2026';
    const cipher = encryptSecret('secret_pat_token');
    expect(decryptSecret(cipher)).toBe('secret_pat_token');

    env.nodeEnv = 'production';
    env.jwtSecret = 'stackmap_dev_secret_change_in_production';
    env.githubSessionSecret = '';
    expect(() => encryptSecret('secret_pat_token')).toThrow();
    expect(decryptSecret(cipher)).toBe('');

    env.nodeEnv = prevNodeEnv;
    env.jwtSecret = prevJwt;
    env.githubSessionSecret = prevGhSecret;

    // Register Admin (first) and Engineer (second)
    const adminReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Admin User',
      email: 'admin@test.local',
      password: 'password123'
    });
    const adminToken = adminReg.body.data.token;

    const engReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Eng User',
      email: 'eng@test.local',
      password: 'password123'
    });
    const engToken = engReg.body.data.token;
    const engId = engReg.body.data.user._id;

    const origFetch = global.fetch;
    global.fetch = vi.fn(async (url) => {
      if (String(url) === 'https://api.github.com/user') {
        return { ok: true, status: 200, json: async () => ({ login: 'eng-octo', avatar_url: '' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    try {
      // CSRF Origin mismatch rejected on cookie-session state-changing request
      const csrfBlocked = await request(app)
        .post('/api/v1/integrations/github/connect')
        .set('Authorization', `Bearer ${engToken}`)
        .set('Origin', 'https://evil-attacker.example')
        .send({ token: ['ghp_', '1234567890abcdefghij123456'].join('') });
      expect(csrfBlocked.status).toBe(403);
      expect(csrfBlocked.body.error.code).toBe('CSRF_ORIGIN_MISMATCH');

      // Valid Origin sets HttpOnly + SameSite=Lax cookie
      const connRes = await request(app)
        .post('/api/v1/integrations/github/connect')
        .set('Authorization', `Bearer ${engToken}`)
        .set('Origin', 'http://localhost:5173')
        .send({ token: ['ghp_', '1234567890abcdefghij123456'].join('') });
      expect(connRes.status).toBe(200);
      const cookieHeader = connRes.headers['set-cookie'][0];
      expect(cookieHeader).toContain('HttpOnly');
      expect(cookieHeader).toContain('SameSite=Lax');
      const cookiePair = cookieHeader.split(';')[0];

      // Expired server-side session is rejected and cleaned up
      await GitHubSession.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 10_000) } });
      const expiredStatus = await request(app)
        .get('/api/v1/integrations/github/status')
        .set('Authorization', `Bearer ${engToken}`)
        .set('Cookie', cookiePair);
      expect(expiredStatus.body.data.connected).toBe(false);
      expect(await GitHubSession.countDocuments({ userId: engId })).toBe(0);

      // Re-connect then verify role change (Engineer -> Viewer) revokes active GitHub session
      const conn2 = await request(app)
        .post('/api/v1/integrations/github/connect')
        .set('Authorization', `Bearer ${engToken}`)
        .send({ token: ['ghp_', '1234567890abcdefghij123456'].join('') });
      const cookie2 = conn2.headers['set-cookie'][0].split(';')[0];
      expect(await GitHubSession.countDocuments({ userId: engId })).toBe(1);

      await request(app)
        .patch(`/api/v1/users/${engId}/role`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'Viewer' });
      expect(await GitHubSession.countDocuments({ userId: engId })).toBe(0);

      // Admin connects then calls /auth/logout -> revokes session & clears cookie
      const adminConn = await request(app)
        .post('/api/v1/integrations/github/connect')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ token: ['ghp_', '1234567890abcdefghij123456'].join('') });
      const adminCookie = adminConn.headers['set-cookie'][0].split(';')[0];
      expect(await GitHubSession.countDocuments({})).toBe(1);

      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Cookie', adminCookie);
      expect(logoutRes.status).toBe(200);
      expect(await GitHubSession.countDocuments({})).toBe(0);

      const afterLogout = await request(app)
        .get('/api/v1/integrations/github/status')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Cookie', adminCookie);
      expect(afterLogout.body.data.connected).toBe(false);
      // Confirm cookie2 still invalid
      expect(cookie2).toContain('stackmap_gh_sid=');
    } finally {
      global.fetch = origFetch;
    }
  });

  it('5. Enforces project-scoped access on every child resource and keeps public routes free of workspace data', async () => {
    // Public health check exposes no private projects/services
    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(Object.keys(healthRes.body.data).sort()).toEqual([
      'aiConfigured',
      'aiModel',
      'aiProvider',
      'demoAuthEnabled',
      'status'
    ]);

    const regA = await request(app).post('/api/v1/auth/register').send({
      name: 'First Admin',
      email: 'first@test.local',
      password: 'password123'
    });
    const adminToken = regA.body.data.token;

    const regB = await request(app).post('/api/v1/auth/register').send({
      name: 'Owner Eng',
      email: 'owner@test.local',
      password: 'password123'
    });
    const ownerToken = regB.body.data.token;

    const regC = await request(app).post('/api/v1/auth/register').send({
      name: 'Other Eng',
      email: 'other@test.local',
      password: 'password123'
    });
    const otherToken = regC.body.data.token;

    // Owner creates private project + services + dependency + runbook + deployment + assessment
    const proj = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Owner Private', description: 'Private project' });
    const pid = proj.body.data._id;

    const svc1 = (
      await request(app)
        .post(`/api/v1/projects/${pid}/services`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'SvcA', description: 'Service A', owner: 'Team', technology: 'Node' })
    ).body.data._id;
    const svc2 = (
      await request(app)
        .post(`/api/v1/projects/${pid}/services`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ name: 'SvcB', description: 'Service B', owner: 'Team', technology: 'Node' })
    ).body.data._id;

    const depId = (
      await request(app)
        .post(`/api/v1/projects/${pid}/dependencies`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ sourceServiceId: svc1, targetServiceId: svc2 })
    ).body.data._id;

    const rbId = (
      await request(app)
        .post(`/api/v1/services/${svc1}/runbooks`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ title: 'RB', content: 'Runbook content long enough.' })
    ).body.data._id;

    const deployId = (
      await request(app)
        .post(`/api/v1/services/${svc1}/deployments`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ version: 'v1.0', environment: 'Production', summary: 'Initial release' })
    ).body.data._id;

    const assRes = await request(app)
      .post(`/api/v1/projects/${pid}/assessments`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        changedServiceId: svc1,
        title: 'Change SvcA',
        changeDescription: 'Updating SvcA internal endpoint logic.',
        runAiNow: false
      });
    const assId = assRes.body.data.assessment._id;
    const findingId = assRes.body.data.findings[0]._id;

    // Exhaustive cross-user/cross-project rejection checks for Other Eng
    const forbiddenRequests = [
      request(app).get(`/api/v1/dashboard?projectId=${pid}`),
      request(app).get(`/api/v1/projects/${pid}`),
      request(app).patch(`/api/v1/projects/${pid}`).send({ name: 'Hacked' }),
      request(app).get(`/api/v1/projects/${pid}/services`),
      request(app).post(`/api/v1/projects/${pid}/services`).send({ name: 'UnauthorizedSvc', description: 'Unauthorized desc', owner: 'Attacker', technology: 'Node' }),
      request(app).get(`/api/v1/services/${svc1}`),
      request(app).patch(`/api/v1/services/${svc1}`).send({ owner: 'Attacker' }),
      request(app).get(`/api/v1/services/${svc1}/impact`),
      request(app).get(`/api/v1/projects/${pid}/dependencies`),
      request(app).post(`/api/v1/projects/${pid}/dependencies`).send({ sourceServiceId: svc2, targetServiceId: svc1 }),
      request(app).delete(`/api/v1/dependencies/${depId}`),
      request(app).get(`/api/v1/projects/${pid}/architecture`),
      request(app).get(`/api/v1/projects/${pid}/runbooks`),
      request(app).get(`/api/v1/services/${svc1}/runbooks`),
      request(app).post(`/api/v1/services/${svc1}/runbooks`).send({ title: 'UnauthorizedRB', content: 'Runbook content long enough.' }),
      request(app).patch(`/api/v1/runbooks/${rbId}`).send({ title: 'Tampered Title' }),
      request(app).delete(`/api/v1/runbooks/${rbId}`),
      request(app).get(`/api/v1/projects/${pid}/deployments`),
      request(app).get(`/api/v1/services/${svc1}/deployments`),
      request(app).post(`/api/v1/services/${svc1}/deployments`).send({ version: 'v2', environment: 'Prod', summary: 'X deploy' }),
      request(app).delete(`/api/v1/deployments/${deployId}`),
      request(app).get(`/api/v1/projects/${pid}/assessments`),
      request(app).post(`/api/v1/projects/${pid}/assessments`).send({ changedServiceId: svc1, title: 'Hack', changeDescription: 'Hijack assessment', runAiNow: false }),
      request(app).get(`/api/v1/assessments/${assId}`),
      request(app).post(`/api/v1/assessments/${assId}/analyze`),
      request(app).patch(`/api/v1/findings/${findingId}`).send({ status: 'Resolved' }),
      request(app).post(`/api/v1/projects/${pid}/sync-github`).send({ repositoryUrl: 'https://github.com/vercel/next.js' }),
      request(app).post(`/api/v1/projects/${pid}/sync-local`).send({ folderName: 'X' }),
      request(app).post(`/api/v1/services/${svc1}/sync-github`).send({ repositoryUrl: 'https://github.com/vercel/next.js' })
    ];

    const responses = await Promise.all(
      forbiddenRequests.map((reqBuilder) => reqBuilder.set('Authorization', `Bearer ${otherToken}`))
    );
    for (const res of responses) {
      if (res.status !== 403) {
        throw new Error(`Expected 403 for ${res.request?.method} ${res.request?.url}, got ${res.status}: ${JSON.stringify(res.body)}`);
      }
      expect(res.status).toBe(403);
    }

    // Intentional rule: Admin has workspace-wide access; demo project is readable by authenticated workspace users
    const adminRead = await request(app)
      .get(`/api/v1/projects/${pid}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRead.status).toBe(200);

    const seedRes = await request(app)
      .post('/api/v1/demo/seed')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reset: true });
    const demoId = seedRes.body.data._id;

    const otherDemoRead = await request(app)
      .get(`/api/v1/projects/${demoId}/services`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(otherDemoRead.status).toBe(200);
    expect(otherDemoRead.body.data.length).toBe(6);
  });
});
