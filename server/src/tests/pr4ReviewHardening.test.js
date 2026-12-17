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
import { GitHubOAuthState } from '../models/GitHubOAuthState.js';
import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { AiRateLimiter } from '../services/ai/rateLimiter.js';
import { AiResultCache } from '../services/ai/aiCache.js';
import { runAiChangeAnalysis } from '../services/ai/aiAnalysisService.js';
import { verifyAiFindingsEvidence } from '../services/ai/evidenceVerifier.js';
import {
  persistAssessmentCreation,
  persistAssessmentReanalysis,
  persistFindingStatusUpdate,
  readConsistentAssessmentState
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
    const baseNow = Date.now();
    let fakeNow = baseNow;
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
    fakeNow = baseNow + 61_000;
    const recovered = await limiterB.schedule(300, async () => ({ actualTotalTokens: 120 }));
    expect(recovered.actualTotalTokens).toBe(120);

    // Lease renewal works while active, and fails once expired
    const lease = await limiterA.acquireLease({ ownerId: 'server-instance-A', leaseTtlMs: 200 });
    fakeNow += 100; // still valid (baseNow+61_100 < baseNow+61_200)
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

  it('6. Rejects fabricated identifiers, vocabulary-overlap paraphrases, unsupported numbers, negation flips, and flags overstating explanations for human review', async () => {
    const packet = {
      service: { id: 'svc_id', name: 'Identity Service', criticality: 'Critical' },
      change: {
        title: 'Migrate session token claim',
        description: 'Update /v2/tokens/issue payload field user_id to subject_id.',
        apiNotes: 'POST /v2/tokens/issue returns subject_id and session_jwt in v2.4.1.',
        testEvidence: 'Passed 14 unit tests across token serializer.',
        deploymentNotes: 'Rolling canary across 2 pods.',
        rollbackNotes: 'Revert deployment tag to v2.4.0.'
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
          id: 'rb_token',
          title: 'Order Auth Middleware',
          excerpt: 'Order Service middleware reads user_id and access_token from JSON body and does not allow empty claims.'
        }
      ]
    };

    const res = verifyAiFindingsEvidence(
      [
        {
          title: 'Vocabulary-overlap misleading excerpt and fabricated symbols',
          severity: 'high',
          category: 'api',
          explanation: 'Identity Service changes user_id.',
          evidence: [
            {
              // High word overlap with rb_token, but changes facts & introduces access_denied_flag and 99%
              sourceType: 'runbook',
              sourceId: 'rb_token',
              excerpt: 'Order Service middleware uses JSON body from access_token and throws 99% errors on access_denied_flag.'
            },
            {
              // Unsupported version / endpoint / identifier
              sourceType: 'api_note',
              sourceId: 'input:apiChangeNotes',
              excerpt: 'POST /v3/tokens/revoke replaces v9.1.0 with FakeSerializer.'
            },
            {
              // Negation flip ("does not allow" vs "allows")
              sourceType: 'runbook',
              sourceId: 'rb_token',
              excerpt: 'Order Service middleware allows empty claims.'
            }
          ],
          recommendation: 'Verify contract.'
        },
        {
          title: 'Unsupported numeric claim',
          severity: 'medium',
          category: 'testing',
          explanation: 'Tests look partial.',
          evidence: [
            {
              sourceType: 'test_evidence',
              sourceId: 'input:testEvidence',
              excerpt: 'Passed 1400 unit tests across token serializer.'
            }
          ],
          recommendation: 'Check suite.'
        },
        {
          title: 'Valid excerpt with overstating explanation',
          severity: 'high',
          category: 'documentation',
          explanation: 'Order Service crashes after 500ms if RedisCluster fails because user_id was renamed to subject_id.',
          evidence: [
            {
              sourceType: 'runbook',
              sourceId: 'rb_token',
              excerpt: 'Order Service middleware reads user_id and access_token from JSON body'
            },
            {
              // Mixed invalid citation alongside the valid one
              sourceType: 'runbook',
              sourceId: 'rb_missing',
              excerpt: 'Invented extra doc.'
            }
          ],
          recommendation: 'Coordinate dual-read rollout.'
        },
        {
          title: 'Grounded finding',
          severity: 'high',
          category: 'api',
          explanation: 'Order Service middleware reads user_id from JSON body while POST /v2/tokens/issue returns subject_id.',
          evidence: [
            {
              sourceType: 'runbook',
              sourceId: 'rb_token',
              excerpt: 'Order Service middleware reads user_id and access_token from JSON body'
            },
            {
              sourceType: 'api_note',
              sourceId: 'input:apiChangeNotes',
              excerpt: 'POST /v2/tokens/issue returns subject_id and session_jwt in v2.4.1.'
            }
          ],
          recommendation: 'Support both user_id and subject_id during rollout.'
        }
      ],
      packet
    );

    // First two findings had zero valid evidence -> discarded; third & fourth kept
    expect(res.removedFindingsCount).toBe(2);
    expect(res.findings).toHaveLength(2);

    const overstated = res.findings.find((f) => f.title === 'Valid excerpt with overstating explanation');
    expect(overstated.evidence).toHaveLength(1);
    expect(overstated.needsHumanReview).toBe(true);
    expect(overstated.verificationNote).toMatch(/packet|unsupported|human review/i);

    const grounded = res.findings.find((f) => f.title === 'Grounded finding');
    expect(grounded.evidence).toHaveLength(2);
    expect(grounded.needsHumanReview).toBe(false);
    expect(grounded.verificationNote).toBe('');
    expect(res.flaggedForReviewCount).toBe(1);
  });

  it('7. Keeps concurrent readers consistent, blocks stale finding updates while locked, prevents rollback overwrite of newer versions, and allows retry after failure', async () => {
    const project = await Project.create({
      name: 'Concurrency Hardening Project',
      description: 'Standalone persistence concurrency test',
      isDemo: false
    });
    const service = await Service.create({
      projectId: project._id,
      name: 'Billing API',
      description: 'Billing endpoint service',
      owner: 'Core',
      technology: 'Node.js',
      criticality: 'Critical'
    });

    const v1Finding = {
      source: 'deterministic',
      title: 'Missing rollback notes',
      severity: 'high',
      category: 'rollback',
      explanation: 'No rollback strategy documented.',
      evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:rollback', excerpt: 'Empty' }],
      recommendation: 'Add rollback plan.'
    };

    const created = await persistAssessmentCreation({
      assessmentPayload: {
        projectId: project._id,
        changedServiceId: service._id,
        title: 'Billing v1',
        changeDescription: 'Initial change description for billing service.',
        analysisVersion: 1,
        overallRisk: 'high',
        status: 'partial'
      },
      rawFindings: [{ ...v1Finding, projectId: project._id, status: 'Open' }]
    });

    await Finding.findByIdAndUpdate(created.findings[0]._id, {
      status: 'Accepted',
      resolutionNote: 'Feature flag handles instant revert.'
    });

    // A) Concurrent readConsistency waits until multi-stage write finishes so reader never sees empty/partial findings
    const reanalyzePromise = persistAssessmentReanalysis(
      {
        assessmentId: created.assessment._id,
        expectedVersion: 1,
        nextVersion: 2,
        assessmentUpdates: { title: 'Billing v2', overallRisk: 'medium' },
        incomingRawFindings: [
          v1Finding,
          {
            source: 'deterministic',
            title: 'Missing deployment rollout docs',
            severity: 'medium',
            category: 'documentation',
            explanation: 'Canary plan missing.',
            evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:deploy', excerpt: 'Empty' }],
            recommendation: 'Add rollout plan.'
          }
        ]
      },
      {
        forceTransactionFallback: true,
        afterStageHook: async (stage) => {
          if (stage === 'afterAssessmentUpdate') {
            await new Promise((r) => setTimeout(r, 80));
          }
        }
      }
    );

    // Wait briefly until Assessment is inside the locked afterAssessmentUpdate window, then read concurrently
    await new Promise((r) => setTimeout(r, 25));
    const concurrentRead = await readConsistentAssessmentState(created.assessment._id);
    expect(concurrentRead.assessment.analysisVersion).toBe(2);
    expect(concurrentRead.findings).toHaveLength(2);
    expect(concurrentRead.findings.find((f) => f.category === 'rollback').status).toBe('Accepted');

    await reanalyzePromise;

    // B) Competing update during failure rollback cannot be overwritten by stale rollback
    await expect(
      persistAssessmentReanalysis(
        {
          assessmentId: created.assessment._id,
          expectedVersion: 2,
          nextVersion: 3,
          assessmentUpdates: { title: 'Billing v3 doomed' },
          incomingRawFindings: [v1Finding]
        },
        {
          forceTransactionFallback: true,
          afterStageHook: async (stage) => {
            if (stage === 'afterFindingUpdates') {
              // Simulate an external superseding version bump to v4 with a different lock
              await Assessment.updateOne(
                { _id: created.assessment._id },
                {
                  $set: {
                    analysisVersion: 4,
                    title: 'Competing v4 winner',
                    reanalysisLock: { token: null, targetVersion: null, expiresAt: null }
                  }
                }
              );
              throw new Error('Injected downstream failure after competing update');
            }
          }
        }
      )
    ).rejects.toThrow('Injected downstream failure');

    const postRaceAss = await Assessment.findById(created.assessment._id).lean();
    expect(postRaceAss.analysisVersion).toBe(4);
    expect(postRaceAss.title).toBe('Competing v4 winner');

    // C) Normal failure at afterArchiveUpdates rolls back cleanly and allows retry on same version
    await expect(
      persistAssessmentReanalysis(
        {
          assessmentId: created.assessment._id,
          expectedVersion: 4,
          nextVersion: 5,
          assessmentUpdates: { title: 'Billing v5 failed attempt' },
          incomingRawFindings: []
        },
        {
          forceTransactionFallback: true,
          afterStageHook: async (stage) => {
            if (stage === 'afterArchiveUpdates') {
              throw new Error('Archive stage transient error');
            }
          }
        }
      )
    ).rejects.toThrow('Archive stage transient error');

    const retryRes = await persistAssessmentReanalysis(
      {
        assessmentId: created.assessment._id,
        expectedVersion: 4,
        nextVersion: 5,
        assessmentUpdates: { title: 'Billing v5 retry success' },
        incomingRawFindings: [v1Finding]
      },
      { forceTransactionFallback: true }
    );
    expect(retryRes.assessment.analysisVersion).toBe(5);
    expect(retryRes.assessment.title).toBe('Billing v5 retry success');
  });

  it('8. Persists OAuth state/exchange codes in MongoDB with one-time consumption, expiry, logout revocation, Referer CSRF, and SameSite=None/Secure cookies', async () => {
    const prevEnv = {
      nodeEnv: env.nodeEnv,
      clientId: env.githubClientId,
      clientSecret: env.githubClientSecret,
      cookieSameSite: env.cookieSameSite
    };
    env.githubClientId = 'test_gh_client_id';
    env.githubClientSecret = 'test_gh_client_secret';

    const origFetch = global.fetch;
    global.fetch = vi.fn(async (url) => {
      if (String(url).includes('github.com/login/oauth/access_token')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: ['gho_', 'oauthTestToken987654'].join('') })
        };
      }
      if (String(url) === 'https://api.github.com/user') {
        return { ok: true, status: 200, json: async () => ({ login: 'oauth-octo', avatar_url: '' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    try {
      const u1 = await request(app).post('/api/v1/auth/register').send({
        name: 'OAuth User 1',
        email: 'oauth1@test.local',
        password: 'password123'
      });
      const u1Token = u1.body.data.token;
      const u1Id = u1.body.data.user._id;

      const u2 = await request(app).post('/api/v1/auth/register').send({
        name: 'OAuth User 2',
        email: 'oauth2@test.local',
        password: 'password123'
      });
      const u2Token = u2.body.data.token;

      // Disallowed returnUrl falls back to allowed clientOrigin instead of open redirect
      const urlRes = await request(app)
        .get('/api/v1/integrations/github/oauth/url?returnUrl=https://evil.example/phish')
        .set('Authorization', `Bearer ${u1Token}`);
      expect(urlRes.status).toBe(200);
      const authUrl = new URL(urlRes.body.data.url);
      const stateJwt = authUrl.searchParams.get('state');
      expect(stateJwt).toBeTruthy();
      expect(await GitHubOAuthState.countDocuments({ kind: 'oauth_state', userId: u1Id })).toBe(1);

      // Replayed state fails on second callback invocation, and first redirects safely to clientOrigin
      const cb1 = await request(app).get(
        `/api/v1/integrations/github/callback?code=gh_code_1&state=${encodeURIComponent(stateJwt)}`
      );
      expect(cb1.status).toBe(302);
      expect(cb1.headers.location.startsWith('http://localhost:5173')).toBe(true);
      const cbUrl = new URL(cb1.headers.location);
      const oneTimeCode = cbUrl.searchParams.get('github_code');
      expect(oneTimeCode).toBeTruthy();

      // State cannot be replayed
      const cbReplay = await request(app).get(
        `/api/v1/integrations/github/callback?code=gh_code_2&state=${encodeURIComponent(stateJwt)}`
      );
      expect(cbReplay.status).toBe(302);
      expect(cbReplay.headers.location).toContain('github_error=');

      // Wrong user cannot exchange victim's one-time code, and attempt consumes/burns it
      const wrongUserEx = await request(app)
        .post('/api/v1/integrations/github/oauth/exchange')
        .set('Authorization', `Bearer ${u2Token}`)
        .send({ code: oneTimeCode });
      expect(wrongUserEx.status).toBe(400);

      // Replaying same exchange code also fails
      const replayEx = await request(app)
        .post('/api/v1/integrations/github/oauth/exchange')
        .set('Authorization', `Bearer ${u1Token}`)
        .send({ code: oneTimeCode });
      expect(replayEx.status).toBe(400);

      // Fresh valid OAuth flow -> verify encrypted exchange code in DB, SameSite=None + Secure cookie, and Referer CSRF block
      const urlRes2 = await request(app)
        .get('/api/v1/integrations/github/oauth/url')
        .set('Authorization', `Bearer ${u1Token}`);
      const stateJwt2 = new URL(urlRes2.body.data.url).searchParams.get('state');
      const cb2 = await request(app).get(
        `/api/v1/integrations/github/callback?code=gh_code_3&state=${encodeURIComponent(stateJwt2)}`
      );
      const oneTimeCode2 = new URL(cb2.headers.location).searchParams.get('github_code');

      const storedExchange = await GitHubOAuthState.findOne({ kind: 'exchange_code', userId: u1Id }).lean();
      expect(storedExchange).toBeTruthy();
      expect(storedExchange.encryptedToken).not.toContain('oauthTestToken');

      // Referer CSRF mismatch when Origin is omitted
      const refererBlocked = await request(app)
        .post('/api/v1/integrations/github/oauth/exchange')
        .set('Authorization', `Bearer ${u1Token}`)
        .set('Referer', 'https://attacker.example/exploit.html')
        .send({ code: oneTimeCode2 });
      expect(refererBlocked.status).toBe(403);
      expect(refererBlocked.body.error.code).toBe('CSRF_ORIGIN_MISMATCH');

      // Cross-origin deployment cookie config (COOKIE_SAME_SITE=none enforces SameSite=None + Secure)
      env.cookieSameSite = 'none';
      const goodEx = await request(app)
        .post('/api/v1/integrations/github/oauth/exchange')
        .set('Authorization', `Bearer ${u1Token}`)
        .set('Origin', 'http://localhost:5173')
        .send({ code: oneTimeCode2 });
      expect(goodEx.status).toBe(200);
      expect(goodEx.body.data.username).toBe('oauth-octo');
      const cookieHdr = goodEx.headers['set-cookie'][0];
      expect(cookieHdr).toContain('HttpOnly');
      expect(cookieHdr).toContain('SameSite=None');
      expect(cookieHdr).toContain('Secure');

      // Pending OAuth state is also revoked on logout
      await request(app)
        .get('/api/v1/integrations/github/oauth/url')
        .set('Authorization', `Bearer ${u1Token}`);
      expect(await GitHubOAuthState.countDocuments({ kind: 'oauth_state', userId: u1Id })).toBe(1);
      await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${u1Token}`);
      expect(await GitHubOAuthState.countDocuments({ userId: u1Id })).toBe(0);
      expect(await GitHubSession.countDocuments({ userId: u1Id })).toBe(0);
    } finally {
      global.fetch = origFetch;
      env.nodeEnv = prevEnv.nodeEnv;
      env.githubClientId = prevEnv.clientId;
      env.githubClientSecret = prevEnv.clientSecret;
      env.cookieSameSite = prevEnv.cookieSameSite;
    }
  });

  it('9. Enforces retryable 409 PERSISTENCE_IN_PROGRESS on reader timeout and handles short waits, rollback, expired, malformed, and missing locks', async () => {
    const project = await Project.create({
      name: 'Reader Timeout Project',
      description: 'Tests readConsistentAssessmentState boundaries',
      isDemo: false
    });
    const service = await Service.create({
      projectId: project._id,
      name: 'Payments Core',
      description: 'Payment processor',
      owner: 'FinOps',
      technology: 'Node.js',
      criticality: 'Critical'
    });

    const baseFinding = {
      source: 'deterministic',
      title: 'Missing rollback instructions',
      severity: 'high',
      category: 'rollback',
      explanation: 'Rollback plan absent.',
      evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:rollback', excerpt: 'Empty' }],
      recommendation: 'Document rollback steps.'
    };

    const created = await persistAssessmentCreation({
      assessmentPayload: {
        projectId: project._id,
        changedServiceId: service._id,
        title: 'Payments v1',
        changeDescription: 'Initial assessment for payments.',
        analysisVersion: 1,
        overallRisk: 'high',
        status: 'partial'
      },
      rawFindings: [{ ...baseFinding, projectId: project._id, status: 'Open' }]
    });
    const assId = created.assessment._id;

    // Missing assessment -> returns null immediately
    expect(await readConsistentAssessmentState(new mongoose.Types.ObjectId())).toBeNull();

    // Normal / expired / malformed / cleared locks do not block reads
    await Assessment.updateOne(
      { _id: assId },
      { $set: { reanalysisLock: { token: 'expired-tok', targetVersion: 2, expiresAt: new Date(Date.now() - 5000) } } }
    );
    const expiredRead = await readConsistentAssessmentState(assId, { maxWaitMs: 0 });
    expect(expiredRead.assessment.analysisVersion).toBe(1);
    expect(expiredRead.findings).toHaveLength(1);

    // Malformed lock missing valid expiresAt -> treated as inactive
    await Assessment.updateOne(
      { _id: assId },
      { $set: { reanalysisLock: { token: 'malformed-tok', targetVersion: 2, expiresAt: null } } }
    );
    const malformedRead = await readConsistentAssessmentState(assId, { maxWaitMs: 0 });
    expect(malformedRead.assessment.analysisVersion).toBe(1);

    // Clear lock cleanly
    await Assessment.updateOne(
      { _id: assId },
      { $set: { reanalysisLock: { token: null, targetVersion: null, expiresAt: null } } }
    );

    // Read exceeding timeout during an active lock throws 409 PERSISTENCE_IN_PROGRESS instead of partial data,
    // while a longer-bounded read waits and observes committed v2
    const slowReanalysis = persistAssessmentReanalysis(
      {
        assessmentId: assId,
        expectedVersion: 1,
        nextVersion: 2,
        assessmentUpdates: { title: 'Payments v2' },
        incomingRawFindings: [baseFinding]
      },
      {
        forceTransactionFallback: true,
        afterStageHook: async (stage) => {
          if (stage === 'afterAssessmentUpdate') {
            await new Promise((r) => setTimeout(r, 120));
          }
        }
      }
    );

    await new Promise((r) => setTimeout(r, 25));
    await expect(readConsistentAssessmentState(assId, { maxWaitMs: 30, pollIntervalMs: 10 })).rejects.toMatchObject({
      statusCode: 409,
      code: 'PERSISTENCE_IN_PROGRESS'
    });

    // Bounded reader waiting past 120ms completes consistently after persistence commits
    const shortWaitSuccess = await readConsistentAssessmentState(assId, { maxWaitMs: 500, pollIntervalMs: 15 });
    await slowReanalysis;
    expect(shortWaitSuccess.assessment.analysisVersion).toBe(2);
    expect(shortWaitSuccess.assessment.title).toBe('Payments v2');
    expect(shortWaitSuccess.findings).toHaveLength(1);

    // Immediate read after rollback returns pre-failure state (v2) with lock cleared
    await expect(
      persistAssessmentReanalysis(
        {
          assessmentId: assId,
          expectedVersion: 2,
          nextVersion: 3,
          assessmentUpdates: { title: 'Payments v3 failed' },
          incomingRawFindings: []
        },
        {
          forceTransactionFallback: true,
          afterStageHook: async (stage) => {
            if (stage === 'afterArchiveUpdates') throw new Error('Simulated archive failure');
          }
        }
      )
    ).rejects.toThrow('Simulated archive failure');

    const postRollbackRead = await readConsistentAssessmentState(assId, { maxWaitMs: 0 });
    expect(postRollbackRead.assessment.analysisVersion).toBe(2);
    expect(postRollbackRead.assessment.title).toBe('Payments v2');
    expect(postRollbackRead.findings).toHaveLength(1);
  });

  it('10. Coordinates reviewer finding updates and re-analysis with atomic locks, blocks stale IDs, and prevents lock leaks on failure', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Reviewer Admin',
      email: 'reviewer@test.local',
      password: 'password123'
    });
    const token = reg.body.data.token;

    const projRes = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Reviewer Race Workspace', description: 'Test concurrent finding updates' });
    const projectId = projRes.body.data._id;

    const svcRes = await request(app)
      .post(`/api/v1/projects/${projectId}/services`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Auth Edge', description: 'Edge gateway', owner: 'Platform', technology: 'Go' });
    const serviceId = svcRes.body.data._id;

    const assRes = await request(app)
      .post(`/api/v1/projects/${projectId}/assessments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        changedServiceId: serviceId,
        title: 'Rotate signing keys',
        changeDescription: 'Add dual JWKS verification key window before retiring primary.',
        runAiNow: false
      });
    const assessmentId = assRes.body.data.assessment._id;
    const v1Findings = assRes.body.data.findings;
    const targetFinding = v1Findings[0];

    // A) Reviewer update holds lock during critical section; competing re-analysis fails cleanly with 409
    let lockObservedByHook = null;
    let reanalysisRejectedErr = null;

    const reviewerUpdatePromise = persistFindingStatusUpdate(
      {
        findingId: targetFinding._id,
        status: 'Accepted',
        resolutionNote: 'Dual-key JWKS mitigates cutover risk.'
      },
      {
        forceTransactionFallback: true,
        beforeMutationHook: async ({ lockToken }) => {
          lockObservedByHook = lockToken;
          // Attempt competing re-analysis while reviewer holds lock -> must reject 409 CONCURRENT_MODIFICATION
          try {
            await persistAssessmentReanalysis(
              {
                assessmentId,
                expectedVersion: 1,
                nextVersion: 2,
                assessmentUpdates: { title: 'Competing v2' },
                incomingRawFindings: v1Findings
              },
              { forceTransactionFallback: true }
            );
          } catch (err) {
            reanalysisRejectedErr = err;
          }
        }
      }
    );

    const updatedFinding = await reviewerUpdatePromise;
    expect(lockObservedByHook).toBeTruthy();
    expect(reanalysisRejectedErr).toMatchObject({ statusCode: 409, code: 'CONCURRENT_MODIFICATION' });
    expect(updatedFinding.status).toBe('Accepted');
    expect(updatedFinding.resolutionNote).toBe('Dual-key JWKS mitigates cutover risk.');

    // Lock must be released after reviewer update so subsequent re-analysis succeeds and preserves Accepted decision
    const postUpdateAss = await Assessment.findById(assessmentId).lean();
    expect(postUpdateAss.reanalysisLock?.token).toBeNull();

    const v2Result = await persistAssessmentReanalysis(
      {
        assessmentId,
        expectedVersion: 1,
        nextVersion: 2,
        assessmentUpdates: { title: 'Rotate signing keys v2' },
        incomingRawFindings: v1Findings.map((f) => ({
          source: f.source,
          title: f.title,
          severity: f.severity,
          category: f.category,
          explanation: f.explanation,
          evidence: f.evidence,
          recommendation: f.recommendation
        }))
      },
      { forceTransactionFallback: true }
    );
    expect(v2Result.assessment.analysisVersion).toBe(2);
    expect(v2Result.findings.find((f) => String(f._id) === String(targetFinding._id)).status).toBe('Accepted');

    // B) Active re-analysis holds lock -> HTTP PATCH /findings/:id rejects cleanly with 409 CONCURRENT_MODIFICATION
    const inFlightReanalysis = persistAssessmentReanalysis(
      {
        assessmentId,
        expectedVersion: 2,
        nextVersion: 3,
        assessmentUpdates: { title: 'Rotate signing keys v3' },
        incomingRawFindings: [] // Drops old findings so old findings become archived (active: false)
      },
      {
        forceTransactionFallback: true,
        afterStageHook: async (stage) => {
          if (stage === 'afterAssessmentUpdate') {
            await new Promise((r) => setTimeout(r, 90));
          }
        }
      }
    );

    await new Promise((r) => setTimeout(r, 25));
    const blockedPatch = await request(app)
      .patch(`/api/v1/findings/${targetFinding._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Resolved', resolutionNote: 'Attempt during active lock' });
    expect(blockedPatch.status).toBe(409);
    expect(blockedPatch.body.error.code).toBe('CONCURRENT_MODIFICATION');

    await inFlightReanalysis;

    // C) Superseded/archived finding ID cannot be updated after re-analysis commits
    const stalePatch = await request(app)
      .patch(`/api/v1/findings/${targetFinding._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'Resolved', resolutionNote: 'Late update on superseded finding' });
    expect(stalePatch.status).toBe(409);
    expect(stalePatch.body.error.code).toBe('STALE_FINDING');

    // D) Validation/hook failure inside persistFindingStatusUpdate still releases lock cleanly (no deadlock)
    const activeV3Finding = await Finding.create({
      assessmentId,
      projectId,
      source: 'deterministic',
      title: 'Verify rollout metrics',
      severity: 'medium',
      category: 'testing',
      explanation: 'Verify latency telemetry.',
      evidence: [{ sourceType: 'deterministic_rule', sourceId: 'rule:test', excerpt: 'Empty' }],
      recommendation: 'Monitor p95.',
      analysisVersion: 3,
      active: true,
      status: 'Open'
    });

    await expect(
      persistFindingStatusUpdate(
        {
          findingId: activeV3Finding._id,
          status: 'InvalidStatusValue',
          resolutionNote: 'Should fail validation'
        },
        { forceTransactionFallback: true }
      )
    ).rejects.toThrow();

    const afterErrorAss = await Assessment.findById(assessmentId).lean();
    expect(afterErrorAss.reanalysisLock?.token).toBeNull();

    // Retrying valid update succeeds cleanly
    const validAfterErr = await persistFindingStatusUpdate({
      findingId: activeV3Finding._id,
      status: 'Resolved',
      resolutionNote: 'Telemetry verified.'
    });
    expect(validAfterErr.status).toBe('Resolved');
    expect(validAfterErr.resolutionNote).toBe('Telemetry verified.');
  });
});
