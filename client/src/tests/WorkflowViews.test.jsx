import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthPage } from '../features/auth/AuthPage.jsx';
import { AnalysisPage } from '../features/change-analysis/AnalysisPage.jsx';
import { ModalDialog } from '../components/ui/StateViews.jsx';
import { api } from '../lib/api.js';

describe('StackMap UI Workflow & Security Views', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('hides demo login when demoAuthEnabled is false and omits Admin signup option', () => {
    const { rerender } = render(
      <AuthPage onAuthenticated={() => {}} health={{ demoAuthEnabled: false }} />
    );
    expect(screen.queryByText(/Quick Demo Sign In/i)).not.toBeInTheDocument();

    rerender(<AuthPage onAuthenticated={() => {}} health={{ demoAuthEnabled: true }} />);
    expect(screen.getByText(/Quick Demo Sign In/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
    expect(screen.queryByText(/Workspace Role/i)).not.toBeInTheDocument();
  });

  it('closes ModalDialog when pressing Escape', () => {
    const onClose = vi.fn();
    render(
      <ModalDialog open title="Test Dialog" onClose={onClose}>
        <div>Body</div>
      </ModalDialog>
    );
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders assessment report with AI vs deterministic labels, evidence refs, resolution notes, and re-analysis summary', async () => {
    const mockAssessment = {
      _id: 'ass_1',
      title: 'Update Identity JWT Claims',
      changeDescription: 'Rename user_id to subject_id.',
      overallRisk: 'high',
      analysisVersion: 2,
      createdAt: '2026-12-16T10:00:00.000Z',
      changedServiceId: { _id: 'svc_1', name: 'Identity Service' },
      impactResult: {
        changedService: { id: 'svc_1', name: 'Identity Service', criticality: 'Critical' },
        directDependents: [
          {
            id: 'svc_2',
            name: 'Order Service',
            criticality: 'Critical',
            path: ['Order Service', 'Identity Service']
          }
        ],
        indirectDependents: [],
        totalAffectedCount: 1
      },
      deterministicChecks: {
        completenessScore: 86,
        missingEvidence: [
          {
            key: 'integration_test_evidence',
            label: 'Integration or contract test evidence not mentioned',
            severity: 'medium',
            reason: '1 downstream service depends on Identity Service.'
          }
        ],
        documentationWarnings: []
      },
      aiReport: {
        status: 'completed',
        provider: 'openrouter',
        model: 'scaledown/toolcall-fast:free',
        summary: 'Order Service reads user_id directly.',
        reviewChecklist: ['Update runbook'],
        limitations: ['Unit tests only'],
        metrics: { cacheHit: true, cacheLayer: 'mongodb' }
      },
      reanalysisSummary: {
        previousVersion: 1,
        preservedCount: 1,
        reopenedCount: 0,
        disappearedCount: 0
      }
    };

    const mockFindings = [
      {
        _id: 'find_1',
        source: 'deterministic',
        title: 'No integration or contract test evidence for dependent services',
        severity: 'medium',
        category: 'testing',
        explanation: 'Order Service depends on Identity Service.',
        evidence: [
          {
            sourceType: 'runbook',
            sourceId: '507f1f77bcf86cd799439011',
            excerpt: 'Order Service reads user_id.'
          }
        ],
        recommendation: 'Run integration tests.',
        status: 'Accepted',
        resolutionNote: 'Scheduled in staging'
      }
    ];

    vi.spyOn(api, 'getAssessment').mockResolvedValue({
      assessment: mockAssessment,
      findings: mockFindings
    });
    const updateSpy = vi.spyOn(api, 'updateFinding').mockResolvedValue({
      ...mockFindings[0],
      status: 'Resolved',
      resolutionNote: 'Contract suite passed'
    });

    render(
      <MemoryRouter initialEntries={['/analysis/ass_1']}>
        <Routes>
          <Route path="/analysis/:assessmentId" element={<AnalysisPage activeProjectId="proj_1" />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Update Identity JWT Claims')).toBeInTheDocument();
    });

    expect(screen.getByText('Analysis v2')).toBeInTheDocument();
    expect(screen.getByText(/RE-ANALYSIS DECISION SUMMARY/i)).toBeInTheDocument();
    expect(screen.getByText(/AI Suggestions \(openrouter: scaledown\/toolcall-fast:free · cached:mongodb\)/i)).toBeInTheDocument();
    expect(screen.getByText('Deterministic Rule')).toBeInTheDocument();
    expect(screen.getByText('86%')).toBeInTheDocument();
    expect(screen.getByText(/ref: 507f1f77bcf86cd799439011/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Runbook/i })).toHaveAttribute(
      'href',
      '/knowledge?runbookId=507f1f77bcf86cd799439011'
    );

    const noteInput = screen.getByLabelText(/Resolution note for No integration/i);
    fireEvent.change(noteInput, { target: { value: 'Contract suite passed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Resolved' }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith('find_1', {
        status: 'Resolved',
        resolutionNote: 'Contract suite passed'
      });
    });
  });
});
