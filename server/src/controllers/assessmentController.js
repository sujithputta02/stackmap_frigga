import mongoose from 'mongoose';
import { Project } from '../models/Project.js';
import { Service } from '../models/Service.js';
import { Dependency } from '../models/Dependency.js';
import { Runbook } from '../models/Runbook.js';
import { Assessment } from '../models/Assessment.js';
import { Finding } from '../models/Finding.js';
import { computeImpactAnalysis } from '../services/graph/impactAnalysis.js';
import { runDeterministicChecks } from '../services/analysis/deterministicChecks.js';
import { runAiChangeAnalysis } from '../services/ai/aiAnalysisService.js';
import { env } from '../config/env.js';
import { AppError, asyncHandler } from '../utils/errors.js';

async function findCachedAiReportInMongo(cacheKey) {
  if (!cacheKey || env.aiCacheTtl <= 0) return null;
  const cutoff = new Date(Date.now() - env.aiCacheTtl * 1000);
  const cachedAssessment = await Assessment.findOne({
    'aiReport.cacheKey': cacheKey,
    'aiReport.status': 'completed',
    createdAt: { $gte: cutoff }
  })
    .sort({ createdAt: -1 })
    .lean();

  if (!cachedAssessment) return null;

  const cachedFindings = await Finding.find({
    assessmentId: cachedAssessment._id,
    source: 'ai'
  }).lean();

  return {
    ...cachedAssessment.aiReport,
    findings: cachedFindings.map((f) => ({
      source: 'ai',
      title: f.title,
      severity: f.severity,
      category: f.category,
      explanation: f.explanation,
      evidence: f.evidence,
      recommendation: f.recommendation
    }))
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

export const listAssessmentsByProject = asyncHandler(async (req, res) => {
  const { projectId } = req.params;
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
    Project.findById(projectId).lean(),
    Service.findOne({ _id: changedServiceId, projectId }).lean()
  ]);

  if (!project) throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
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

  // Load selected runbook excerpts
  const validRunbookIds = (selectedRunbookIds || []).filter((id) => mongoose.Types.ObjectId.isValid(id));
  const selectedRunbooks = validRunbookIds.length
    ? await Runbook.find({ _id: { $in: validRunbookIds }, projectId }).lean()
    : serviceRunbooks;

  const runbookExcerpts = selectedRunbooks.map((rb) => ({
    runbookId: String(rb._id),
    title: rb.title,
    excerpt: rb.content.slice(0, 2500)
  }));

  if (customRunbookExcerpt) {
    runbookExcerpts.push({
      runbookId: 'custom_excerpt',
      title: 'Supplied Documentation Excerpt',
      excerpt: customRunbookExcerpt
    });
  }

  const directDependentIds = impactResult.directDependents.map((d) => d.id);
  const dependentRunbooksCount = directDependentIds.length
    ? await Runbook.countDocuments({ serviceId: { $in: directDependentIds } })
    : 0;

  const inputSnapshot = {
    apiChangeNotes: apiChangeNotes || '',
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
      { l2CacheLookup: findCachedAiReportInMongo }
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

  const assessment = await Assessment.create({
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
    overallRisk,
    status
  });

  const allFindings = [
    ...deterministicChecks.findings.map((f) => ({
      ...f,
      assessmentId: assessment._id,
      projectId,
      status: 'Open'
    })),
    ...aiFindings.map((f) => ({
      ...f,
      assessmentId: assessment._id,
      projectId,
      status: 'Open'
    }))
  ];

  const savedFindings = allFindings.length ? await Finding.insertMany(allFindings) : [];

  res.status(201).json({
    success: true,
    data: {
      assessment,
      findings: savedFindings
    }
  });
});

export const analyzeAssessment = asyncHandler(async (req, res) => {
  const assessment = await Assessment.findById(req.params.assessmentId);
  if (!assessment) {
    throw new AppError('Assessment not found', 404, 'ASSESSMENT_NOT_FOUND');
  }

  const [project, changedService, services, dependencies, serviceRunbooks] = await Promise.all([
    Project.findById(assessment.projectId).lean(),
    Service.findById(assessment.changedServiceId).lean(),
    Service.find({ projectId: assessment.projectId }).lean(),
    Dependency.find({ projectId: assessment.projectId }).lean(),
    Runbook.find({ serviceId: assessment.changedServiceId }).lean()
  ]);

  if (!project || !changedService) {
    throw new AppError('Associated project or service no longer exists', 404, 'MISSING_REFERENCE');
  }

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
    inputSnapshot: assessment.inputSnapshot,
    serviceRunbooks,
    dependentRunbooksCount
  });

  const aiResult = await runAiChangeAnalysis(
    {
      project,
      changedService,
      title: assessment.title,
      changeDescription: assessment.changeDescription,
      inputSnapshot: assessment.inputSnapshot,
      impactResult,
      deterministicChecks
    },
    { l2CacheLookup: findCachedAiReportInMongo }
  );

  assessment.impactResult = impactResult;
  assessment.deterministicChecks = {
    completenessScore: deterministicChecks.completenessScore,
    missingEvidence: deterministicChecks.missingEvidence,
    documentationWarnings: deterministicChecks.documentationWarnings,
    passedChecks: deterministicChecks.passedChecks
  };
  assessment.aiReport = {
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
  assessment.overallRisk = deriveOverallRisk({
    aiReport: assessment.aiReport,
    impactResult,
    deterministicChecks
  });
  assessment.status = aiResult.status === 'completed' ? 'completed' : 'partial';
  await assessment.save();

  // Replace previous findings with fresh deterministic + AI findings
  await Finding.deleteMany({ assessmentId: assessment._id });
  const newFindings = [
    ...deterministicChecks.findings.map((f) => ({
      ...f,
      assessmentId: assessment._id,
      projectId: assessment.projectId,
      status: 'Open'
    })),
    ...(aiResult.findings || []).map((f) => ({
      ...f,
      assessmentId: assessment._id,
      projectId: assessment.projectId,
      status: 'Open'
    }))
  ];
  const savedFindings = newFindings.length ? await Finding.insertMany(newFindings) : [];

  res.json({
    success: true,
    data: {
      assessment,
      findings: savedFindings
    }
  });
});

export const getAssessmentById = asyncHandler(async (req, res) => {
  const assessment = await Assessment.findById(req.params.assessmentId)
    .populate('changedServiceId', 'name criticality technology environment')
    .lean();

  if (!assessment) {
    throw new AppError('Assessment not found', 404, 'ASSESSMENT_NOT_FOUND');
  }

  const findings = await Finding.find({ assessmentId: assessment._id }).sort({ createdAt: 1 }).lean();

  res.json({
    success: true,
    data: {
      assessment,
      findings
    }
  });
});

export const updateFindingStatus = asyncHandler(async (req, res) => {
  const updated = await Finding.findByIdAndUpdate(
    req.params.findingId,
    {
      status: req.body.status,
      resolutionNote: req.body.resolutionNote ?? ''
    },
    { new: true, runValidators: true }
  );

  if (!updated) {
    throw new AppError('Finding not found', 404, 'FINDING_NOT_FOUND');
  }

  res.json({ success: true, data: updated });
});
