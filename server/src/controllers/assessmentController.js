import mongoose from 'mongoose';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { Runbook } from '../models/Runbook.js';
import { Assessment } from '../models/Assessment.js';
import { Finding } from '../models/Finding.js';
import { computeImpactAnalysis } from '../services/graph/impactAnalysis.js';
import { runDeterministicChecks } from '../services/analysis/deterministicChecks.js';
import { computeFindingIdentity } from '../services/analysis/findingIdentity.js';
import { aiOutputSchema, runAiChangeAnalysis } from '../services/ai/aiAnalysisService.js';
import { env } from '../config/env.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { withOptionalTransaction } from '../utils/dbTransaction.js';
import {
  assertAssessmentAccess,
  assertFindingAccess,
  assertProjectAccess
} from '../utils/projectAccess.js';

export async function findCachedAiReportInMongo(cacheKey, projectId) {
  if (!cacheKey || env.aiCacheTtl <= 0) return null;
  const cutoff = new Date(Date.now() - env.aiCacheTtl * 1000);
  const query = {
    ...(projectId ? { projectId } : {}),
    'aiReport.cacheKey': cacheKey,
    'aiReport.status': 'completed',
    $or: [
      { 'aiReport.generatedAt': { $gte: cutoff } },
      { 'aiReport.generatedAt': { $exists: false }, updatedAt: { $gte: cutoff } }
    ]
  };

  const cachedAssessment = await Assessment.findOne(query)
    .sort({ 'aiReport.generatedAt': -1, updatedAt: -1 })
    .lean();

  if (!cachedAssessment) return null;

  const cachedFindings = await Finding.find({
    assessmentId: cachedAssessment._id,
    source: 'ai',
    active: { $ne: false }
  }).lean();

  const mappedFindings = cachedFindings.map((f) => ({
    source: 'ai',
    title: f.title,
    severity: f.severity,
    category: f.category,
    explanation: f.explanation,
    evidence: f.evidence,
    recommendation: f.recommendation
  }));

  const validated = aiOutputSchema.safeParse({
    summary: cachedAssessment.aiReport?.summary,
    overallRisk: cachedAssessment.aiReport?.overallRisk,
    findings: mappedFindings,
    reviewChecklist: cachedAssessment.aiReport?.reviewChecklist || [],
    limitations: cachedAssessment.aiReport?.limitations || []
  });

  if (!validated.success) return null;

  return {
    ...cachedAssessment.aiReport,
    metrics: {
      ...(cachedAssessment.aiReport?.metrics || {}),
      sourceAssessmentId: String(cachedAssessment._id)
    },
    findings: mappedFindings
  };
}

function deriveOverallRisk({ aiReport, impactResult, deterministicChecks }) {
  if (aiReport?.status === 'completed' && aiReport.overallRisk !== 'unknown') {
    return aiReport.overallRisk;
  }
  const hasHighMissing = deterministicChecks.missingEvidence.some((m) => m.severity === 'high');
  if (hasHighMissing && impactResult.totalAffectedCount > 0) return 'high';
  if (impactResult.totalAffectedCount >= 2 || hasHighMissing) return 'medium';
  return 'low';
}

function buildRunbookSnapshot({ selectedRunbooks, customRunbookExcerpt }) {
  const runbookExcerpts = selectedRunbooks.map((rb) => ({
    runbookId: String(rb._id),
    title: rb.title,
    excerpt: rb.content.slice(0, 2500),
    updatedAt: rb.updatedAt || rb.createdAt || new Date()
  }));

  if (customRunbookExcerpt) {
    runbookExcerpts.push({
      runbookId: 'custom_excerpt',
      title: 'Supplied Documentation Excerpt',
      excerpt: customRunbookExcerpt,
      updatedAt: null
    });
  }

  return runbookExcerpts;
}

export async function persistAssessmentCreation(
  { assessmentPayload, rawFindings },
  { afterAssessmentInsertHook = null, forceTransactionFallback = false } = {}
) {
  const preparedFindings = rawFindings.map((f) => ({
    ...f,
    ...computeFindingIdentity(f),
    analysisVersion: 1,
    active: true
  }));

  // Validate findings in-memory before writing Assessment
  for (const item of preparedFindings) {
    const doc = new Finding({ ...item, assessmentId: new mongoose.Types.ObjectId() });
    await doc.validate();
  }

  const { data } = await withOptionalTransaction(
    async (session) => {
      const createdDocs = await Assessment.create([assessmentPayload], session ? { session } : {});
      const assessment = createdDocs[0];

      try {
        if (afterAssessmentInsertHook) {
          await afterAssessmentInsertHook(assessment);
        }

        const findingDocs = preparedFindings.map((f) => ({
          ...f,
          assessmentId: assessment._id
        }));

        const savedFindings = findingDocs.length
          ? await Finding.insertMany(findingDocs, session ? { session } : {})
          : [];

        return { assessment, findings: savedFindings };
      } catch (err) {
        // Compensating rollback when running without multi-doc transaction
        if (!session) {
          await Finding.deleteMany({ assessmentId: assessment._id }).catch(() => {});
          await Assessment.findByIdAndDelete(assessment._id).catch(() => {});
        }
        throw err;
      }
    },
    { forceFallback: forceTransactionFallback }
  );

  return data;
}

export function reconcileFindingsForReanalysis({
  existingFindings,
  incomingRawFindings,
  assessmentId,
  projectId,
  nextVersion
}) {
  const existingPool = existingFindings.map((doc) => ({
    doc: typeof doc.toObject === 'function' ? doc.toObject() : { ...doc },
    matched: false
  }));

  const updates = [];
  const inserts = [];
  const reopenedFindings = [];
  const disappearedFindings = [];
  let preservedCount = 0;

  for (const raw of incomingRawFindings) {
    const { findingKey, contentHash } = computeFindingIdentity(raw);
    const matchEntry = existingPool.find((item) => {
      if (item.matched) return false;
      const existingKey = item.doc.findingKey || computeFindingIdentity(item.doc).findingKey;
      return existingKey === findingKey;
    });

    if (matchEntry) {
      matchEntry.matched = true;
      const prev = matchEntry.doc;
      const prevHash = prev.contentHash || computeFindingIdentity(prev).contentHash;
      const materiallyChanged = prevHash !== contentHash;
      const hadDecision = prev.status === 'Accepted' || prev.status === 'Resolved';

      let nextStatus = prev.status || 'Open';
      let reopenedFromStatus = '';
      let changeNotice = '';

      if (materiallyChanged && hadDecision) {
        nextStatus = 'Open';
        reopenedFromStatus = prev.status;
        changeNotice = `Reopened from ${prev.status} because finding details or evidence materially changed in analysis v${nextVersion}.`;
        reopenedFindings.push({
          title: raw.title,
          previousStatus: prev.status,
          reason: changeNotice
        });
      } else if (hadDecision) {
        preservedCount += 1;
      }

      updates.push({
        _id: prev._id,
        update: {
          source: raw.source,
          title: raw.title,
          severity: raw.severity,
          category: raw.category,
          explanation: raw.explanation,
          evidence: raw.evidence,
          recommendation: raw.recommendation,
          status: nextStatus,
          resolutionNote: prev.resolutionNote || '',
          findingKey,
          contentHash,
          analysisVersion: nextVersion,
          active: true,
          supersededAtVersion: null,
          reopenedFromStatus,
          changeNotice
        }
      });
    } else {
      inserts.push({
        ...raw,
        assessmentId,
        projectId,
        status: 'Open',
        resolutionNote: '',
        findingKey,
        contentHash,
        analysisVersion: nextVersion,
        active: true,
        supersededAtVersion: null,
        reopenedFromStatus: '',
        changeNotice: ''
      });
    }
  }

  const archiveUpdates = [];
  for (const item of existingPool) {
    if (item.matched) continue;
    const prev = item.doc;
    disappearedFindings.push({
      title: prev.title,
      source: prev.source,
      category: prev.category,
      previousStatus: prev.status,
      resolutionNote: prev.resolutionNote || ''
    });
    archiveUpdates.push({
      _id: prev._id,
      update: {
        active: false,
        supersededAtVersion: nextVersion,
        changeNotice: `No longer detected in analysis v${nextVersion}.`
      }
    });
  }

  return {
    updates,
    inserts,
    archiveUpdates,
    reanalysisSummary: {
      previousVersion: Math.max(1, nextVersion - 1),
      preservedCount,
      reopenedCount: reopenedFindings.length,
      disappearedCount: disappearedFindings.length,
      reopenedFindings,
      disappearedFindings
    }
  };
}

export async function persistAssessmentReanalysis(
  { assessmentId, assessmentUpdates, incomingRawFindings, nextVersion, expectedVersion },
  {
    afterAssessmentSaveHook = null,
    afterStageHook = null,
    forceTransactionFallback = false
  } = {}
) {
  const previousAssessment = await Assessment.findById(assessmentId).lean();
  if (!previousAssessment) {
    throw new AppError('Assessment not found', 404, 'ASSESSMENT_NOT_FOUND');
  }

  const targetExpectedVersion = expectedVersion ?? (previousAssessment.analysisVersion || 1);
  if ((previousAssessment.analysisVersion || 1) !== targetExpectedVersion) {
    throw new AppError(
      'Concurrent re-analysis detected: assessment was already updated to a newer version.',
      409,
      'CONCURRENT_MODIFICATION'
    );
  }

  const previousFindings = await Finding.find({
    assessmentId,
    active: { $ne: false }
  }).lean();

  const plan = reconcileFindingsForReanalysis({
    existingFindings: previousFindings,
    incomingRawFindings,
    assessmentId,
    projectId: previousAssessment.projectId,
    nextVersion
  });

  // Pre-validate all finding inserts & updates before mutating DB
  for (const ins of plan.inserts) {
    await new Finding(ins).validate();
  }
  for (const upd of plan.updates) {
    await new Finding({ ...upd.update, assessmentId, projectId: previousAssessment.projectId }).validate();
  }

  const { data } = await withOptionalTransaction(
    async (session) => {
      const sessionOpt = session ? { session } : {};
      const fullAssessmentUpdate = {
        ...assessmentUpdates,
        analysisVersion: nextVersion,
        reanalysisSummary: plan.reanalysisSummary
      };

      const savedAssessment = await Assessment.findOneAndUpdate(
        {
          _id: assessmentId,
          $or: [
            { analysisVersion: targetExpectedVersion },
            ...(targetExpectedVersion === 1 ? [{ analysisVersion: { $exists: false } }] : [])
          ]
        },
        { $set: fullAssessmentUpdate },
        { returnDocument: 'after', runValidators: true, ...sessionOpt }
      );

      if (!savedAssessment) {
        throw new AppError(
          'Concurrent re-analysis detected: assessment was already updated to a newer version.',
          409,
          'CONCURRENT_MODIFICATION'
        );
      }

      try {
        if (afterAssessmentSaveHook) {
          await afterAssessmentSaveHook(savedAssessment);
        }
        if (afterStageHook) await afterStageHook('afterAssessmentUpdate');

        for (const upd of plan.updates) {
          await Finding.updateOne({ _id: upd._id }, { $set: upd.update }, sessionOpt);
        }
        if (afterStageHook) await afterStageHook('afterFindingUpdates');

        for (const arch of plan.archiveUpdates) {
          await Finding.updateOne({ _id: arch._id }, { $set: arch.update }, sessionOpt);
        }
        if (afterStageHook) await afterStageHook('afterArchiveUpdates');

        if (plan.inserts.length > 0) {
          await Finding.insertMany(plan.inserts, sessionOpt);
        }
        if (afterStageHook) await afterStageHook('afterFindingInserts');

        const activeFindings = await Finding.find(
          {
            assessmentId,
            active: { $ne: false },
            analysisVersion: nextVersion
          },
          null,
          sessionOpt
        )
          .sort({ createdAt: 1 })
          .lean();

        return { assessment: savedAssessment, findings: activeFindings };
      } catch (err) {
        if (!session) {
          // Restore previous assessment ONLY if this call still holds nextVersion
          await Assessment.replaceOne(
            { _id: assessmentId, analysisVersion: nextVersion },
            previousAssessment
          ).catch(() => {});
          await Finding.deleteMany({
            assessmentId,
            analysisVersion: nextVersion,
            _id: { $nin: previousFindings.map((f) => f._id) }
          }).catch(() => {});
          for (const prevFinding of previousFindings) {
            await Finding.replaceOne({ _id: prevFinding._id }, prevFinding, { upsert: true }).catch(
              () => {}
            );
          }
        }
        throw err;
      }
    },
    { forceFallback: forceTransactionFallback }
  );

  return data;
}

export const listAssessmentsByProject = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  await assertProjectAccess(req, projectId);

  const assessments = await Assessment.find({ projectId })
    .populate('changedServiceId', 'name criticality')
    .sort({ createdAt: -1 })
    .lean();

  res.json({ success: true, data: assessments });
});

export const createAssessment = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
  const {
    changedServiceId,
    title,
    changeDescription,
    apiChangeNotes,
    selectedRunbookIds,
    customRunbookExcerpt,
    testEvidence,
    deploymentNotes,
    rollbackNotes,
    runAiNow
  } = req.body;

  if (!mongoose.Types.ObjectId.isValid(changedServiceId)) {
    throw new AppError('Invalid changedServiceId format', 400, 'INVALID_OBJECT_ID');
  }

  const [project, changedService] = await Promise.all([
    assertProjectAccess(req, projectId),
    Service.findOne({ _id: changedServiceId, projectId }).lean()
  ]);

  if (!changedService) {
    throw new AppError('Selected service does not belong to this project', 400, 'INVALID_SERVICE_REFERENCE');
  }

  const [services, dependencies, serviceRunbooks] = await Promise.all([
    Service.find({ projectId }).lean(),
    Dependency.find({ projectId }).lean(),
    Runbook.find({ serviceId: changedServiceId }).lean()
  ]);

  const impactResult = computeImpactAnalysis({
    services,
    dependencies,
    changedServiceId
  });

  const requestedIds = (selectedRunbookIds || []).filter(Boolean);
  for (const id of requestedIds) {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError('Invalid selectedRunbookIds format', 400, 'INVALID_OBJECT_ID');
    }
  }

  let selectedRunbooks = serviceRunbooks;
  if (requestedIds.length > 0) {
    selectedRunbooks = await Runbook.find({ _id: { $in: requestedIds }, projectId }).lean();
    if (selectedRunbooks.length !== new Set(requestedIds).size) {
      throw new AppError(
        'One or more selected runbooks do not belong to this project',
        403,
        'FORBIDDEN'
      );
    }
  }

  const runbookExcerpts = buildRunbookSnapshot({ selectedRunbooks, customRunbookExcerpt });

  const directDependentIds = impactResult.directDependents.map((d) => d.id);
  const dependentRunbooksCount = directDependentIds.length
    ? await Runbook.countDocuments({ serviceId: { $in: directDependentIds } })
    : 0;

  const inputSnapshot = {
    apiChangeNotes: apiChangeNotes || '',
    selectedRunbookIds: requestedIds,
    customRunbookExcerpt: customRunbookExcerpt || '',
    runbookExcerpts,
    testEvidence: testEvidence || '',
    deploymentNotes: deploymentNotes || '',
    rollbackNotes: rollbackNotes || ''
  };

  const deterministicChecks = runDeterministicChecks({
    changedService,
    impactResult,
    inputSnapshot,
    serviceRunbooks,
    dependentRunbooksCount
  });

  let aiReport = {
    status: 'skipped',
    provider: '',
    model: '',
    summary: '',
    overallRisk: 'unknown',
    reviewChecklist: [],
    limitations: [],
    errorMessage: ''
  };
  let aiFindings = [];

  if (runAiNow !== false) {
    const aiResult = await runAiChangeAnalysis(
      {
        project,
        changedService,
        title,
        changeDescription,
        inputSnapshot,
        impactResult,
        deterministicChecks
      },
      {
        l2CacheLookup: (cacheKey) => findCachedAiReportInMongo(cacheKey, projectId)
      }
    );

    aiFindings = aiResult.findings || [];
    aiReport = {
      status: aiResult.status,
      provider: aiResult.provider,
      model: aiResult.model,
      summary: aiResult.summary,
      overallRisk: aiResult.overallRisk,
      reviewChecklist: aiResult.reviewChecklist,
      limitations: aiResult.limitations,
      errorMessage: aiResult.errorMessage,
      generatedAt: aiResult.generatedAt,
      cacheKey: aiResult.cacheKey,
      metrics: aiResult.metrics
    };
  }

  const overallRisk = deriveOverallRisk({ aiReport, impactResult, deterministicChecks });
  const status = aiReport.status === 'completed' || !runAiNow ? 'completed' : 'partial';

  const assessmentPayload = {
    projectId,
    changedServiceId,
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
    aiReport,
    analysisVersion: 1,
    overallRisk,
    status
  };

  const rawFindings = [
    ...deterministicChecks.findings.map((f) => ({
      ...f,
      projectId,
      status: 'Open'
    })),
    ...aiFindings.map((f) => ({
      ...f,
      projectId,
      status: 'Open'
    }))
  ];

  const { assessment, findings } = await persistAssessmentCreation({
    assessmentPayload,
    rawFindings
  });

  res.status(201).json({
    success: true,
    data: {
      assessment,
      findings
    }
  });
});

export const analyzeAssessment = asyncHandler(async (req, res) => {
  const { assessment, project } = await assertAssessmentAccess(req, req.params.assessmentId);

  const [changedService, services, dependencies, serviceRunbooks] = await Promise.all([
    Service.findOne({ _id: assessment.changedServiceId, projectId: assessment.projectId }).lean(),
    Service.find({ projectId: assessment.projectId }).lean(),
    Dependency.find({ projectId: assessment.projectId }).lean(),
    Runbook.find({ serviceId: assessment.changedServiceId }).lean()
  ]);

  if (!project || !changedService) {
    throw new AppError('Associated project or service no longer exists', 404, 'MISSING_REFERENCE');
  }

  // Refresh linked DB runbooks so edits to Knowledge Hub docs invalidate stale cache
  const storedSelectedIds = (assessment.inputSnapshot?.selectedRunbookIds || []).filter((id) =>
    mongoose.Types.ObjectId.isValid(id)
  );
  const refreshedRunbooks = storedSelectedIds.length
    ? await Runbook.find({ _id: { $in: storedSelectedIds }, projectId: assessment.projectId }).lean()
    : serviceRunbooks;

  const existingCustomExcerpt =
    assessment.inputSnapshot?.customRunbookExcerpt ||
    assessment.inputSnapshot?.runbookExcerpts?.find((r) => r.runbookId === 'custom_excerpt')?.excerpt ||
    '';

  const refreshedSnapshot = {
    ...(typeof assessment.inputSnapshot?.toObject === 'function'
      ? assessment.inputSnapshot.toObject()
      : assessment.inputSnapshot),
    selectedRunbookIds: storedSelectedIds,
    customRunbookExcerpt: existingCustomExcerpt,
    runbookExcerpts: buildRunbookSnapshot({
      selectedRunbooks: refreshedRunbooks,
      customRunbookExcerpt: existingCustomExcerpt
    })
  };

  const impactResult = computeImpactAnalysis({
    services,
    dependencies,
    changedServiceId: changedService._id
  });

  const directDependentIds = impactResult.directDependents.map((d) => d.id);
  const dependentRunbooksCount = directDependentIds.length
    ? await Runbook.countDocuments({ serviceId: { $in: directDependentIds } })
    : 0;

  const deterministicChecks = runDeterministicChecks({
    changedService,
    impactResult,
    inputSnapshot: refreshedSnapshot,
    serviceRunbooks,
    dependentRunbooksCount
  });

  const aiResult = await runAiChangeAnalysis(
    {
      project,
      changedService,
      title: assessment.title,
      changeDescription: assessment.changeDescription,
      inputSnapshot: refreshedSnapshot,
      impactResult,
      deterministicChecks
    },
    {
      l2CacheLookup: (cacheKey) => findCachedAiReportInMongo(cacheKey, assessment.projectId)
    }
  );

  const aiReport = {
    status: aiResult.status,
    provider: aiResult.provider,
    model: aiResult.model,
    summary: aiResult.summary,
    overallRisk: aiResult.overallRisk,
    reviewChecklist: aiResult.reviewChecklist,
    limitations: aiResult.limitations,
    errorMessage: aiResult.errorMessage,
    generatedAt: aiResult.generatedAt,
    cacheKey: aiResult.cacheKey,
    metrics: aiResult.metrics
  };

  const overallRisk = deriveOverallRisk({
    aiReport,
    impactResult,
    deterministicChecks
  });
  const status = aiResult.status === 'completed' ? 'completed' : 'partial';
  const expectedVersion = assessment.analysisVersion || 1;
  const nextVersion = expectedVersion + 1;

  const incomingRawFindings = [
    ...deterministicChecks.findings,
    ...(aiResult.findings || [])
  ];

  const { assessment: updatedAssessment, findings } = await persistAssessmentReanalysis({
    assessmentId: assessment._id,
    expectedVersion,
    nextVersion,
    assessmentUpdates: {
      inputSnapshot: refreshedSnapshot,
      impactResult,
      deterministicChecks: {
        completenessScore: deterministicChecks.completenessScore,
        missingEvidence: deterministicChecks.missingEvidence,
        documentationWarnings: deterministicChecks.documentationWarnings,
        passedChecks: deterministicChecks.passedChecks
      },
      aiReport,
      overallRisk,
      status
    },
    incomingRawFindings
  });

  res.json({
    success: true,
    data: {
      assessment: updatedAssessment,
      findings
    }
  });
});

export const getAssessmentById = asyncHandler(async (req, res) => {
  await assertAssessmentAccess(req, req.params.assessmentId);

  const assessment = await Assessment.findById(req.params.assessmentId)
    .populate('changedServiceId', 'name criticality technology environment')
    .lean();

  const currentVersion = assessment.analysisVersion || 1;
  const findings = await Finding.find({
    assessmentId: assessment._id,
    active: { $ne: false },
    $or: [{ analysisVersion: currentVersion }, { analysisVersion: { $exists: false } }]
  })
    .sort({ createdAt: 1 })
    .lean();

  res.json({
    success: true,
    data: {
      assessment,
      findings
    }
  });
});

export const updateFindingStatus = asyncHandler(async (req, res) => {
  const { finding } = await assertFindingAccess(req, req.params.findingId);
  if (finding.active === false) {
    throw new AppError(
      'Cannot update a superseded finding from an older analysis version.',
      409,
      'STALE_FINDING'
    );
  }

  const updated = await Finding.findOneAndUpdate(
    { _id: req.params.findingId, active: { $ne: false } },
    {
      status: req.body.status,
      resolutionNote: req.body.resolutionNote ?? ''
    },
    { returnDocument: 'after', runValidators: true }
  );

  if (!updated) {
    throw new AppError('Finding was superseded by a newer analysis.', 409, 'STALE_FINDING');
  }

  res.json({ success: true, data: updated });
});
