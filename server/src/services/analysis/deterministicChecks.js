const STALE_RUNBOOK_DAYS = 90;

/**
 * Deterministic evidence completeness and documentation checks.
 * Runs independently of any AI provider.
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

  const totalChecks = 5;
  let passedCount = 0;

  // 1. Test evidence check
  const testText = (inputSnapshot.testEvidence || '').trim();
  if (!testText || testText.length < 15) {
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
    passedCount += 1;
    passedChecks.push('Test evidence supplied');

    // Check if integration/contract tests are missing when dependents exist
    const hasDependents = impactResult.totalAffectedCount > 0;
    const mentionsIntegration = /integration|contract|e2e|end-to-end|consumer/i.test(testText);
    if (hasDependents && !mentionsIntegration) {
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
    }
  }

  // 2. Rollback notes check
  const rollbackText = (inputSnapshot.rollbackNotes || '').trim();
  const isHighCriticality = ['High', 'Critical'].includes(changedService.criticality);
  if (!rollbackText || rollbackText.length < 10) {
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
    passedCount += 1;
    passedChecks.push('Rollback instructions supplied');
  }

  // 3. API / contract change notes when dependents exist
  const apiText = (inputSnapshot.apiChangeNotes || '').trim();
  if (impactResult.directDependents.length > 0 && !apiText) {
    missingEvidence.push({
      key: 'api_change_notes',
      label: 'API / contract impact notes missing',
      severity: 'medium',
      reason: `${impactResult.directDependents.length} direct dependent(s) exist, but no API/contract change notes were provided.`
    });
  } else {
    passedCount += 1;
    passedChecks.push(
      apiText ? 'API/contract change notes supplied' : 'No direct dependents requiring API contract notes'
    );
  }

  // 4. Deployment notes check
  const deployText = (inputSnapshot.deploymentNotes || '').trim();
  if (!deployText || deployText.length < 10) {
    missingEvidence.push({
      key: 'deployment_notes',
      label: 'Deployment notes missing',
      severity: 'low',
      reason: 'No deployment sequence or environment rollout notes were provided.'
    });
  } else {
    passedCount += 1;
    passedChecks.push('Deployment notes supplied');
  }

  // 5. Runbook availability and freshness
  if (serviceRunbooks.length === 0) {
    documentationWarnings.push({
      serviceId: String(changedService._id || changedService.id),
      serviceName: changedService.name,
      message: `${changedService.name} has no linked runbooks in the Knowledge Hub.`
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
    passedCount += 1;
    passedChecks.push(`${serviceRunbooks.length} runbook(s) linked to ${changedService.name}`);

    const now = Date.now();
    const staleThreshold = STALE_RUNBOOK_DAYS * 24 * 60 * 60 * 1000;
    for (const rb of serviceRunbooks) {
      const reviewedAt = rb.lastReviewedAt ? new Date(rb.lastReviewedAt).getTime() : 0;
      if (!reviewedAt || now - reviewedAt > staleThreshold) {
        documentationWarnings.push({
          serviceId: String(changedService._id || changedService.id),
          serviceName: changedService.name,
          message: `Runbook "${rb.title}" has not been reviewed in over ${STALE_RUNBOOK_DAYS} days.`
        });
      }
    }
  }

  if (impactResult.directDependents.length > 0 && dependentRunbooksCount === 0) {
    documentationWarnings.push({
      serviceId: String(changedService._id || changedService.id),
      serviceName: changedService.name,
      message: 'None of the direct dependent services have linked runbooks.'
    });
  }

  const completenessScore = Math.round((passedCount / totalChecks) * 100);

  return {
    completenessScore,
    missingEvidence,
    documentationWarnings,
    passedChecks,
    findings
  };
}
