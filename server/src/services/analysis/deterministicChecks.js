const STALE_RUNBOOK_DAYS = 90;

/**
 * Deterministic evidence completeness and documentation checks.
 * Runs independently of any AI provider and counts every required check consistently.
 */
export function runDeterministicChecks({
  changedService,
  impactResult,
  inputSnapshot,
  serviceRunbooks = [],
  dependentRunbooksCount = 0
}) {
  const missingEvidence = [];
  const documentationWarnings = [];
  const passedChecks = [];
  const findings = [];
  const checks = [];

  const recordCheck = (key, required, passed) => {
    if (!required) return;
    checks.push({ key, passed: Boolean(passed) });
  };

  // 1. Base test evidence check (always required)
  const testText = (inputSnapshot.testEvidence || '').trim();
  const hasBaseTestEvidence = testText.length >= 15;
  recordCheck('test_evidence', true, hasBaseTestEvidence);

  if (!hasBaseTestEvidence) {
    missingEvidence.push({
      key: 'test_evidence',
      label: 'Test evidence is missing or insufficient',
      severity: 'high',
      reason: 'No substantive test evidence was supplied for this change.'
    });
    findings.push({
      source: 'deterministic',
      title: 'Missing test execution evidence',
      severity: 'high',
      category: 'testing',
      explanation:
        'No substantive test evidence was provided. Deterministic policy requires test coverage notes before approving service changes.',
      evidence: [
        {
          sourceType: 'deterministic_rule',
          sourceId: 'rule:test_evidence_required',
          excerpt: testText ? `Supplied test note too brief: "${testText}"` : 'testEvidence field was empty.'
        }
      ],
      recommendation: 'Attach unit, integration, or contract test results relevant to the modified service.'
    });
  } else {
    passedChecks.push('Test evidence supplied');
  }

  // 2. Integration/contract test evidence (required when dependents exist)
  const hasDependents = impactResult.totalAffectedCount > 0;
  const mentionsIntegration = /integration|contract|e2e|end-to-end|consumer/i.test(testText);
  const integrationTestsPassed = hasBaseTestEvidence && mentionsIntegration;
  recordCheck('integration_test_evidence', hasDependents, integrationTestsPassed);

  if (hasDependents) {
    if (integrationTestsPassed) {
      passedChecks.push('Integration or contract test evidence supplied for dependents');
    } else if (hasBaseTestEvidence) {
      missingEvidence.push({
        key: 'integration_test_evidence',
        label: 'Integration or contract test evidence not mentioned',
        severity: 'medium',
        reason: `${impactResult.totalAffectedCount} downstream service(s) depend on ${changedService.name}, but supplied test evidence does not mention integration or contract tests.`
      });
      findings.push({
        source: 'deterministic',
        title: 'No integration or contract test evidence for dependent services',
        severity: 'medium',
        category: 'testing',
        explanation: `${changedService.name} has ${impactResult.totalAffectedCount} potentially affected dependent service(s), yet the supplied test evidence does not reference integration or contract testing.`,
        evidence: [
          {
            sourceType: 'test_evidence',
            sourceId: 'input:testEvidence',
            excerpt: testText.slice(0, 240)
          },
          {
            sourceType: 'dependency_graph',
            sourceId: `graph:${changedService._id || changedService.id}`,
            excerpt: `${impactResult.directDependents.length} direct and ${impactResult.indirectDependents.length} indirect dependent(s) found.`
          }
        ],
        recommendation:
          'Run contract or integration tests covering direct dependents before deploying this change.'
      });
    } else {
      missingEvidence.push({
        key: 'integration_test_evidence',
        label: 'Integration or contract test evidence missing',
        severity: 'medium',
        reason: `${impactResult.totalAffectedCount} downstream service(s) depend on ${changedService.name}, requiring integration or contract test evidence.`
      });
    }
  }

  // 3. Rollback notes check (always required)
  const rollbackText = (inputSnapshot.rollbackNotes || '').trim();
  const isHighCriticality = ['High', 'Critical'].includes(changedService.criticality);
  const hasRollback = rollbackText.length >= 10;
  recordCheck('rollback_notes', true, hasRollback);

  if (!hasRollback) {
    const severity = isHighCriticality || impactResult.totalAffectedCount > 0 ? 'high' : 'medium';
    missingEvidence.push({
      key: 'rollback_notes',
      label: 'Rollback plan is missing',
      severity,
      reason: 'No rollback instructions were supplied for this change.'
    });
    findings.push({
      source: 'deterministic',
      title: 'Missing rollback instructions',
      severity,
      category: 'rollback',
      explanation: `Rollback notes were not supplied for ${changedService.name} (Criticality: ${changedService.criticality}).`,
      evidence: [
        {
          sourceType: 'deterministic_rule',
          sourceId: 'rule:rollback_required',
          excerpt: 'rollbackNotes field was empty or insufficient.'
        }
      ],
      recommendation: 'Document explicit rollback steps, feature-flag toggles, or schema compatibility notes.'
    });
  } else {
    passedChecks.push('Rollback instructions supplied');
  }

  // 4. API / contract change notes (required when direct dependents exist)
  const apiText = (inputSnapshot.apiChangeNotes || '').trim();
  const hasDirectDependents = impactResult.directDependents.length > 0;
  const hasApiNotes = apiText.length > 0;
  recordCheck('api_change_notes', hasDirectDependents, hasApiNotes);

  if (hasDirectDependents && !hasApiNotes) {
    missingEvidence.push({
      key: 'api_change_notes',
      label: 'API / contract impact notes missing',
      severity: 'medium',
      reason: `${impactResult.directDependents.length} direct dependent(s) exist, but no API/contract change notes were provided.`
    });
  } else if (hasApiNotes) {
    passedChecks.push('API/contract change notes supplied');
  } else {
    passedChecks.push('No direct dependents requiring API contract notes');
  }

  // 5. Deployment notes check (always required)
  const deployText = (inputSnapshot.deploymentNotes || '').trim();
  const hasDeploymentNotes = deployText.length >= 10;
  recordCheck('deployment_notes', true, hasDeploymentNotes);

  if (!hasDeploymentNotes) {
    missingEvidence.push({
      key: 'deployment_notes',
      label: 'Deployment notes missing',
      severity: 'low',
      reason: 'No deployment sequence or environment rollout notes were provided.'
    });
  } else {
    passedChecks.push('Deployment notes supplied');
  }

  // 6 & 7. Runbook availability and freshness
  const hasRunbooks = serviceRunbooks.length > 0;
  recordCheck('runbook_coverage', true, hasRunbooks);

  if (!hasRunbooks) {
    documentationWarnings.push({
      serviceId: String(changedService._id || changedService.id),
      serviceName: changedService.name,
      message: `${changedService.name} has no linked runbooks in the Knowledge Hub.`
    });
    missingEvidence.push({
      key: 'runbook_coverage',
      label: 'No service runbooks linked',
      severity: 'medium',
      reason: `${changedService.name} has no linked runbook in the Knowledge Hub.`
    });
    findings.push({
      source: 'deterministic',
      title: `No runbooks linked to ${changedService.name}`,
      severity: 'medium',
      category: 'documentation',
      explanation: `${changedService.name} has zero runbooks in StackMap, limiting operational and API verification.`,
      evidence: [
        {
          sourceType: 'deterministic_rule',
          sourceId: 'rule:runbook_coverage',
          excerpt: `0 runbooks found for service ${changedService.name}.`
        }
      ],
      recommendation: `Create an Operations or API runbook for ${changedService.name} in the Knowledge Hub.`
    });
  } else {
    passedChecks.push(`${serviceRunbooks.length} runbook(s) linked to ${changedService.name}`);

    const now = Date.now();
    const staleThreshold = STALE_RUNBOOK_DAYS * 24 * 60 * 60 * 1000;
    const overdueRunbooks = [];
    for (const rb of serviceRunbooks) {
      const reviewedAt = rb.lastReviewedAt ? new Date(rb.lastReviewedAt).getTime() : 0;
      if (!reviewedAt || now - reviewedAt > staleThreshold) {
        overdueRunbooks.push(rb);
        documentationWarnings.push({
          serviceId: String(changedService._id || changedService.id),
          serviceName: changedService.name,
          message: `Runbook "${rb.title}" has not been reviewed in over ${STALE_RUNBOOK_DAYS} days.`
        });
      }
    }

    const allRunbooksFresh = overdueRunbooks.length === 0;
    recordCheck('runbook_freshness', true, allRunbooksFresh);
    if (allRunbooksFresh) {
      passedChecks.push(`All linked runbook(s) reviewed within ${STALE_RUNBOOK_DAYS} days`);
    } else {
      missingEvidence.push({
        key: 'runbook_freshness',
        label: 'Runbook review overdue (>90 days)',
        severity: 'low',
        reason: `${overdueRunbooks.length} linked runbook(s) for ${changedService.name} have not been reviewed in over ${STALE_RUNBOOK_DAYS} days.`
      });
    }
  }

  if (hasDirectDependents && dependentRunbooksCount === 0) {
    documentationWarnings.push({
      serviceId: String(changedService._id || changedService.id),
      serviceName: changedService.name,
      message: 'None of the direct dependent services have linked runbooks.'
    });
  }

  const totalChecks = checks.length;
  const passedCount = checks.filter((c) => c.passed).length;
  const completenessScore = totalChecks > 0 ? Math.round((passedCount / totalChecks) * 100) : 0;

  return {
    completenessScore,
    passedCount,
    totalChecks,
    missingEvidence,
    documentationWarnings,
    passedChecks,
    findings
  };
}
