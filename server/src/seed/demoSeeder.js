import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { Runbook } from '../models/Runbook.js';
import { Deployment } from '../models/Deployment.js';
import { Assessment } from '../models/Assessment.js';
import { Finding } from '../models/Finding.js';
import { computeImpactAnalysis } from '../services/graph/impactAnalysis.js';
import { runDeterministicChecks } from '../services/analysis/deterministicChecks.js';
import { computeFindingIdentity } from '../services/analysis/findingIdentity.js';

export const DEMO_PROJECT_NAME = 'Acme Commerce Demo';

export async function deleteProjectCascade(projectId) {
  await Promise.all([
    Finding.deleteMany({ projectId }),
    Assessment.deleteMany({ projectId }),
    Deployment.deleteMany({ projectId }),
    Runbook.deleteMany({ projectId }),
    Dependency.deleteMany({ projectId }),
    Service.deleteMany({ projectId }),
    Project.findByIdAndDelete(projectId)
  ]);
}

export async function loadDemoProject({ reset = true } = {}) {
  const existing = await Project.findOne({ name: DEMO_PROJECT_NAME, isDemo: true });
  if (existing && !reset) {
    return existing;
  }
  if (existing && reset) {
    await deleteProjectCascade(existing._id);
  }

  const project = await Project.create({
    name: DEMO_PROJECT_NAME,
    description:
      'Sample e-commerce microservices architecture demonstrating dependency mapping, deterministic impact traversal, runbooks, manual deployment records, and evidence-backed change analysis.',
    teamLabel: 'Core Commerce Platform (Demo)',
    isDemo: true
  });

  const projectId = project._id;

  const serviceDefs = [
    {
      name: 'Storefront',
      description: 'Customer-facing React web application handling product catalog, cart, and checkout UI.',
      owner: 'Web Experience Team',
      technology: 'React 19 / Next.js',
      environment: 'Production',
      criticality: 'High',
      repositoryUrl: 'https://github.com/acme-demo/storefront',
      tags: ['frontend', 'web', 'customer-facing'],
      position: { x: 80, y: 80 }
    },
    {
      name: 'Order Service',
      description: 'Orchestrates checkout workflows, order state transitions, and downstream fulfillment.',
      owner: 'Checkout & Orders Team',
      technology: 'Node.js / Express',
      environment: 'Production',
      criticality: 'Critical',
      repositoryUrl: 'https://github.com/acme-demo/order-service',
      tags: ['api', 'orders', 'core'],
      position: { x: 400, y: 80 }
    },
    {
      name: 'Payment Service',
      description: 'Processes payment intents, idempotency keys, and settlement webhooks.',
      owner: 'Payments Team',
      technology: 'Go / gRPC',
      environment: 'Production',
      criticality: 'Critical',
      repositoryUrl: 'https://github.com/acme-demo/payment-service',
      tags: ['payments', 'pci', 'core'],
      position: { x: 740, y: 40 }
    },
    {
      name: 'Identity Service',
      description: 'Issues JWT access tokens, validates sessions, and manages customer/service identities.',
      owner: 'Platform Security Team',
      technology: 'Node.js / TypeScript',
      environment: 'Production',
      criticality: 'Critical',
      repositoryUrl: 'https://github.com/acme-demo/identity-service',
      tags: ['auth', 'jwt', 'security'],
      position: { x: 400, y: 280 }
    },
    {
      name: 'Notification Service',
      description: 'Dispatches transactional emails, order confirmations, and security alerts.',
      owner: 'Messaging Team',
      technology: 'Python / FastAPI',
      environment: 'Production',
      criticality: 'Medium',
      repositoryUrl: 'https://github.com/acme-demo/notification-service',
      tags: ['async', 'email', 'alerts'],
      position: { x: 740, y: 220 }
    },
    {
      name: 'Commerce Database',
      description: 'Primary transactional cluster storing orders, payment ledgers, and user identities.',
      owner: 'Data Infrastructure Team',
      technology: 'PostgreSQL 16',
      environment: 'Production',
      criticality: 'Critical',
      tags: ['database', 'storage'],
      position: { x: 740, y: 380 }
    }
  ];

  const createdServices = await Service.insertMany(
    serviceDefs.map((s) => ({ ...s, projectId, isDemo: true }))
  );

  const byName = new Map(createdServices.map((s) => [s.name, s]));

  // Semantics: source depends on target (source -> target)
  const edgeDefs = [
    ['Storefront', 'Order Service', 'sync_api', 'REST checkout and order status calls'],
    ['Storefront', 'Identity Service', 'auth', 'Session validation and token refresh'],
    ['Order Service', 'Payment Service', 'sync_api', 'Payment authorization during checkout'],
    ['Order Service', 'Identity Service', 'auth', 'Verifies bearer token and extracts user_id'],
    ['Order Service', 'Notification Service', 'async_event', 'Publishes order.confirmed events'],
    ['Order Service', 'Commerce Database', 'database', 'Reads and writes order records'],
    ['Payment Service', 'Commerce Database', 'database', 'Persists payment ledger entries'],
    ['Identity Service', 'Commerce Database', 'database', 'Stores user credentials and refresh tokens'],
    ['Notification Service', 'Identity Service', 'auth', 'Fetches user contact profile via identity token']
  ];

  const createdDeps = await Dependency.insertMany(
    edgeDefs.map(([src, tgt, dependencyType, description]) => ({
      projectId,
      sourceServiceId: byName.get(src)._id,
      targetServiceId: byName.get(tgt)._id,
      dependencyType,
      description,
      isDemo: true
    }))
  );

  const identitySvc = byName.get('Identity Service');
  const orderSvc = byName.get('Order Service');
  const notifSvc = byName.get('Notification Service');
  const paymentSvc = byName.get('Payment Service');

  const staleDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
  const recentDate = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

  const identityRunbook = await Runbook.create({
    projectId,
    serviceId: identitySvc._id,
    title: 'Identity Token Contract & Auth Runbook',
    category: 'API',
    lastReviewedAt: recentDate,
    isDemo: true,
    content: `## POST /v2/tokens/issue Response Contract
Consumers (Storefront, Order Service, Notification Service) expect:
\`\`\`json
{
  "access_token": "eyJ...",
  "user_id": "usr_12345",
  "expires_in": 3600
}
\`\`\`
Note: Order Service middleware reads \`user_id\` and \`access_token\` directly from the JSON body.`
  });

  await Runbook.insertMany([
    {
      projectId,
      serviceId: orderSvc._id,
      title: 'Order Service Checkout & Auth Verification',
      category: 'Operations',
      lastReviewedAt: recentDate,
      isDemo: true,
      content: `Order Service validates incoming requests against Identity Service. If Identity Service alters token payload fields, update \`authMiddleware\` before rollout.`
    },
    {
      projectId,
      serviceId: paymentSvc._id,
      title: 'Payment Settlement & Idempotency Guide',
      category: 'Architecture',
      lastReviewedAt: recentDate,
      isDemo: true,
      content: `All payment mutations require an \`Idempotency-Key\` header and persist ledger state to Commerce Database.`
    },
    {
      projectId,
      serviceId: notifSvc._id,
      title: 'Notification Worker Operations',
      category: 'Troubleshooting',
      lastReviewedAt: staleDate,
      isDemo: true,
      content: `Processes async order events and queries Identity Service for recipient metadata.`
    }
  ]);

  await Deployment.insertMany([
    {
      projectId,
      serviceId: identitySvc._id,
      version: 'v2.4.1',
      environment: 'Production',
      deployedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
      summary: 'Patched refresh token rotation jitter window.',
      outcome: 'Success',
      isManualRecord: true,
      isDemo: true
    },
    {
      projectId,
      serviceId: orderSvc._id,
      version: 'v5.12.0',
      environment: 'Production',
      deployedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
      summary: 'Added retry backoff for Payment Service timeouts.',
      outcome: 'Success',
      isManualRecord: true,
      isDemo: true
    },
    {
      projectId,
      serviceId: paymentSvc._id,
      version: 'v3.8.2',
      environment: 'Staging',
      deployedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
      summary: 'Tested updated webhook signature validation.',
      outcome: 'Rolled Back',
      isManualRecord: true,
      isDemo: true
    }
  ]);

  // Seed demonstration assessment on Identity Service with intentional mismatch & incomplete test evidence
  const title = 'Update identity token response and authentication contract.';
  const changeDescription =
    'Rename response payload fields in POST /v2/tokens/issue from `user_id` to `subject_id` and `access_token` to `session_jwt` to align with internal OIDC claims.';

  const inputSnapshot = {
    apiChangeNotes:
      'POST /v2/tokens/issue now returns { "session_jwt": "...", "subject_id": "usr_12345", "expires_in": 3600 }.',
    selectedRunbookIds: [String(identityRunbook._id)],
    customRunbookExcerpt: '',
    runbookExcerpts: [
      {
        runbookId: String(identityRunbook._id),
        title: identityRunbook.title,
        excerpt: identityRunbook.content,
        updatedAt: identityRunbook.updatedAt
      }
    ],
    testEvidence: 'Ran unit tests for token serializer only; 14/14 unit tests passed.',
    deploymentNotes: 'Deploy Identity Service v2.5.0 to staging first, then production.',
    rollbackNotes: 'Revert Identity Service deployment to v2.4.1 and restore previous JWT payload serializer.'
  };

  const impactResult = computeImpactAnalysis({
    services: createdServices,
    dependencies: createdDeps,
    changedServiceId: identitySvc._id
  });

  const deterministicChecks = runDeterministicChecks({
    changedService: identitySvc,
    impactResult,
    inputSnapshot,
    serviceRunbooks: [identityRunbook],
    dependentRunbooksCount: 2
  });

  const assessment = await Assessment.create({
    projectId,
    changedServiceId: identitySvc._id,
    title,
    changeDescription,
    inputSnapshot,
    impactResult,
    deterministicChecks: {
      completenessScore: deterministicChecks.completenessScore,
      missingEvidence: deterministicChecks.missingEvidence,
      documentationWarnings: deterministicChecks.documentationWarnings,
      passedChecks: deterministicChecks.passedChecks
    },
    aiReport: {
      status: 'completed',
      provider: 'demo-seed',
      model: 'seeded-sample-report',
      summary:
        'Demo Assessment: Renaming `user_id` and `access_token` in Identity Service directly impacts Storefront, Order Service, and Notification Service. The supplied API change notes conflict with the existing Identity Token Contract runbook, and only unit test evidence was provided.',
      overallRisk: 'high',
      reviewChecklist: [
        'Update Identity Token Contract & Auth Runbook to reflect `subject_id` and `session_jwt` (or support dual fields during migration).',
        'Run contract/integration tests between Identity Service, Order Service, Storefront, and Notification Service.',
        'Verify Order Service `authMiddleware` handles the renamed fields before production rollout.'
      ],
      limitations: [
        'This is a seeded demonstration assessment. Click "Run / Refresh Analysis" to execute live analysis with your configured AI provider.',
        'Only unit test evidence was supplied; no integration or contract test results were provided.'
      ],
      generatedAt: new Date()
    },
    overallRisk: 'high',
    status: 'completed',
    isDemo: true
  });

  const rawSeededFindings = [
    ...deterministicChecks.findings.map((f) => ({
      ...f,
      assessmentId: assessment._id,
      projectId,
      status: 'Open'
    })),
    {
      assessmentId: assessment._id,
      projectId,
      source: 'ai',
      title: 'API change notes conflict with Identity Token Contract runbook',
      severity: 'high',
      category: 'documentation',
      explanation:
        'The proposed change renames `user_id` to `subject_id` and `access_token` to `session_jwt`, whereas the linked Identity Token Contract & Auth Runbook explicitly states that Order Service middleware reads `user_id` and `access_token` directly.',
      evidence: [
        {
          sourceType: 'api_note',
          sourceId: 'input:apiChangeNotes',
          excerpt: 'POST /v2/tokens/issue now returns { "session_jwt": "...", "subject_id": "usr_12345" }.'
        },
        {
          sourceType: 'runbook',
          sourceId: String(identityRunbook._id),
          excerpt: 'Order Service middleware reads `user_id` and `access_token` directly from the JSON body.'
        }
      ],
      recommendation:
        'Provide a backwards-compatible transition period returning both old and new fields, or coordinate synchronized updates across Storefront, Order Service, and Notification Service.',
      status: 'Open'
    }
  ];

  const seededFindings = rawSeededFindings.map((f) => ({
    ...f,
    ...computeFindingIdentity(f),
    analysisVersion: 1,
    active: true
  }));

  await Finding.insertMany(seededFindings);

  return project;
}
