import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Sparkles,
  ArrowLeft,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Download,
  FileText,
  GitFork,
  ChevronDown,
  ChevronRight,
  Upload,
  ExternalLink
} from 'lucide-react';
import { api } from '../../lib/api.js';
import { usePageEntrance, useReportReveal, useStaggerCards } from '../../hooks/useMotion.js';
import { FindingStatusBadge, SeverityBadge } from '../../components/ui/Badges.jsx';
import { EmptyState, ErrorBanner, LoadingState } from '../../components/ui/StateViews.jsx';

export function AnalysisPage({ activeProjectId }) {
  const { assessmentId } = useParams();
  if (assessmentId) {
    return <AssessmentReportView assessmentId={assessmentId} />;
  }
  return <AnalysisWorkspace activeProjectId={activeProjectId} />;
}

function AnalysisWorkspace({ activeProjectId }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedServiceId = searchParams.get('serviceId') || '';

  const [assessments, setAssessments] = useState([]);
  const [services, setServices] = useState([]);
  const [runbooks, setRunbooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [changedServiceId, setChangedServiceId] = useState(requestedServiceId);
  const [title, setTitle] = useState('');
  const [changeDescription, setChangeDescription] = useState('');
  const [apiChangeNotes, setApiChangeNotes] = useState('');
  const [selectedRunbookIds, setSelectedRunbookIds] = useState([]);
  const [testEvidence, setTestEvidence] = useState('');
  const [deploymentNotes, setDeploymentNotes] = useState('');
  const [rollbackNotes, setRollbackNotes] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const pageRef = usePageEntrance([activeProjectId]);

  const loadAll = useCallback(async () => {
    if (!activeProjectId) {
      setAssessments([]);
      setServices([]);
      setRunbooks([]);
      setChangedServiceId('');
      setSelectedRunbookIds([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [assList, svcList, rbList] = await Promise.all([
        api.listAssessments(activeProjectId),
        api.listServices(activeProjectId),
        api.listRunbooksByProject(activeProjectId)
      ]);
      setAssessments(assList);
      setServices(svcList);
      setRunbooks(rbList);
      setChangedServiceId((prev) => {
        if (requestedServiceId && svcList.some((s) => s._id === requestedServiceId)) {
          return requestedServiceId;
        }
        if (prev && svcList.some((s) => s._id === prev)) {
          return prev;
        }
        return svcList[0]?._id || '';
      });
      setSelectedRunbookIds([]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, requestedServiceId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const serviceRunbooks = runbooks.filter(
    (rb) => (rb.serviceId?._id || rb.serviceId) === changedServiceId
  );

  const toggleRunbook = (id) => {
    setSelectedRunbookIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleEvidenceFile = async (e) => {
    const file = e.target.files?.[0];
    setUploadNotice('');
    if (!file) return;
    const allowed = /\.(txt|md|json)$/i.test(file.name);
    if (!allowed) {
      setError('Unsupported file type. Upload .txt, .md, or .json files only.');
      return;
    }
    if (file.size > 100 * 1024) {
      setError('File too large. Maximum supported evidence file size is 100 KB.');
      return;
    }
    const text = await file.text();
    setTestEvidence((prev) => (prev ? `${prev}\n\n--- ${file.name} ---\n${text}` : text).slice(0, 4800));
    setUploadNotice(`Loaded ${file.name} (${Math.ceil(file.size / 1024)} KB) into Test Evidence.`);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await api.createAssessment(activeProjectId, {
        changedServiceId,
        title,
        changeDescription,
        apiChangeNotes,
        selectedRunbookIds,
        testEvidence,
        deploymentNotes,
        rollbackNotes,
        runAiNow: true
      });
      navigate(`/analysis/${res.assessment._id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (!activeProjectId) {
    return (
      <EmptyState
        icon={Sparkles}
        title="No Project Selected"
        description="Select or create a project to run engineering change assessments."
      />
    );
  }

  if (loading) return <LoadingState label="Loading change intelligence workspace..." />;

  return (
    <div ref={pageRef} className="mx-auto max-w-6xl space-y-5">
      <div className="border-b border-[var(--border-subtle)] pb-3">
        <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
          Change Analysis
        </h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Structured, evidence-backed impact assessment combining deterministic graph traversal with
          AI documentation review.
        </p>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      <div className="grid gap-6 xl:grid-cols-[1.35fr_1fr]">
        {/* Structured Engineering Form */}
        <section className="rounded-md border border-[var(--border)] bg-[var(--surface)] p-5">
          {services.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              Register at least one service before running a change assessment.
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {/* 1 & 2: Service & Assessment Info */}
              <div className="space-y-3">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  1. Assessment & Target Service
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                      Changed Service *
                    </label>
                    <select
                      required
                      value={changedServiceId}
                      onChange={(e) => {
                        setChangedServiceId(e.target.value);
                        setSelectedRunbookIds([]);
                      }}
                      className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                    >
                      {services.map((s) => (
                        <option key={s._id} value={s._id}>
                          {s.name} ({s.criticality})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                      Change Title *
                    </label>
                    <input
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g., Update identity token response contract"
                      className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              </div>

              {/* 3: Change Description & API Notes */}
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  2. Change Description & API Notes
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    Change Description *
                  </label>
                  <textarea
                    required
                    rows={3}
                    value={changeDescription}
                    onChange={(e) => setChangeDescription(e.target.value)}
                    placeholder="Describe what is changing, why, and any behavioral differences..."
                    className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)]">
                    API / Endpoint Change Notes
                  </label>
                  <textarea
                    rows={2}
                    value={apiChangeNotes}
                    onChange={(e) => setApiChangeNotes(e.target.value)}
                    placeholder="Modified endpoints, request/response fields, or schema changes..."
                    className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                  />
                </div>
              </div>

              {/* 4: Supporting Documentation */}
              {serviceRunbooks.length > 0 && (
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                  <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    3. Supporting Runbooks
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {serviceRunbooks.map((rb) => {
                      const active = selectedRunbookIds.includes(rb._id);
                      return (
                        <button
                          key={rb._id}
                          type="button"
                          onClick={() => toggleRunbook(rb._id)}
                          className={`rounded border px-2.5 py-1 text-xs transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                              : 'border-[var(--border)] bg-[var(--background)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                          }`}
                        >
                          {rb.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 5: Test Evidence + Upload Zone */}
              <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    4. Test Evidence
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]">
                    <Upload className="h-3 w-3" />
                    <span>Import .txt / .md / .json (max 100KB)</span>
                    <input
                      type="file"
                      accept=".txt,.md,.json"
                      onChange={handleEvidenceFile}
                      className="sr-only"
                    />
                  </label>
                </div>
                {uploadNotice && (
                  <div className="font-mono text-[11px] text-[var(--success)]">{uploadNotice}</div>
                )}
                <textarea
                  rows={2}
                  value={testEvidence}
                  onChange={(e) => setTestEvidence(e.target.value)}
                  placeholder="Unit, integration, or contract test results..."
                  className="w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </div>

              {/* 6: Deployment & Rollback */}
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  5. Deployment & Rollback Context
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                      Deployment Notes
                    </label>
                    <textarea
                      rows={2}
                      value={deploymentNotes}
                      onChange={(e) => setDeploymentNotes(e.target.value)}
                      placeholder="Rollout order, feature flags..."
                      className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-secondary)]">
                      Rollback Instructions
                    </label>
                    <textarea
                      rows={2}
                      value={rollbackNotes}
                      onChange={(e) => setRollbackNotes(e.target.value)}
                      placeholder="How to safely revert if issues occur..."
                      className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{submitting ? 'Running Graph & AI Analysis...' : 'Run Change Analysis'}</span>
              </button>
            </form>
          )}
        </section>

        {/* Saved Assessments List */}
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-[var(--text-primary)]">
            Saved Assessments ({assessments.length})
          </h2>
          {assessments.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              No assessments yet. Submit the form to generate an evidence-backed impact report.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border)] bg-[var(--surface)]">
              {assessments.map((a) => (
                <Link
                  key={a._id}
                  to={`/analysis/${a._id}`}
                  className="block p-3.5 transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-medium text-[var(--text-primary)]">{a.title}</div>
                    <SeverityBadge severity={a.overallRisk} />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--text-muted)]">
                    <span>{a.changedServiceId?.name || 'Service'}</span>
                    <span>·</span>
                    <span>{a.impactResult?.totalAffectedCount ?? 0} affected</span>
                    <span>·</span>
                    <span>{new Date(a.createdAt).toLocaleDateString()}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function resolveEvidenceLink(ev, changedServiceId) {
  const id = String(ev?.sourceId || '').trim();
  if (ev?.sourceType === 'runbook' && /^[a-fA-F0-9]{24}$/.test(id)) {
    return { to: `/knowledge?runbookId=${encodeURIComponent(id)}`, label: 'Open Runbook' };
  }
  if (ev?.sourceType === 'dependency_graph') {
    return { to: '/architecture', label: 'Open Architecture' };
  }
  if (changedServiceId && /^[a-fA-F0-9]{24}$/.test(String(changedServiceId))) {
    return { to: `/services/${changedServiceId}`, label: 'View Service' };
  }
  return null;
}

function ExpandableEvidence({ evidence, changedServiceId }) {
  const [open, setOpen] = useState(true);
  if (!evidence?.length) return null;
  return (
    <div className="rounded border border-[var(--border-subtle)] bg-[var(--background)]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-3 py-1.5 text-left font-mono text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <span>Supporting Evidence ({evidence.length})</span>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <div className="space-y-1.5 border-t border-[var(--border-subtle)] px-3 py-2">
          {evidence.map((ev, idx) => {
            const nav = resolveEvidenceLink(ev, changedServiceId);
            return (
              <div key={idx} className="space-y-0.5 text-xs text-[var(--text-secondary)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] text-[var(--accent)]">
                      [{ev.sourceType}]
                    </span>
                    {ev.sourceId && (
                      <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        ref: {ev.sourceId}
                      </span>
                    )}
                    {ev.verified === true && (
                      <span className="rounded border border-[#78b99a]/35 bg-[#78b99a]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#78b99a]">
                        verified
                      </span>
                    )}
                  </div>
                  {nav && (
                    <Link
                      to={nav.to}
                      className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--accent)] hover:underline"
                    >
                      <span>{nav.label}</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </Link>
                  )}
                </div>
                <div className="break-words text-[var(--text-primary)]/90">{ev.excerpt}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AssessmentReportView({ assessmentId }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [rerunning, setRerunning] = useState(false);
  const [error, setError] = useState('');
  const [savingFindingId, setSavingFindingId] = useState(null);
  const [noteDrafts, setNoteDrafts] = useState({});

  const pageRef = useReportReveal([assessmentId, report?.assessment?._id]);
  const cardsRef = useStaggerCards('[data-animate="finding"]', [report?.findings?.length]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getAssessment(assessmentId);
      setReport(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [assessmentId]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const handleRerun = async () => {
    setRerunning(true);
    setError('');
    try {
      const data = await api.reanalyzeAssessment(assessmentId);
      setReport(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setRerunning(false);
    }
  };

  const handleFindingStatus = async (findingId, status, resolutionNote = '') => {
    setSavingFindingId(findingId);
    try {
      const updated = await api.updateFinding(findingId, { status, resolutionNote });
      setReport((prev) => ({
        ...prev,
        findings: prev.findings.map((f) => (f._id === findingId ? updated : f))
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingFindingId(null);
    }
  };

  const handleExportJson = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stackmap-assessment-${assessmentId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) return <LoadingState label="Loading investigation report..." />;
  if (error && !report) return <ErrorBanner message={error} />;
  if (!report) return null;

  const { assessment, findings } = report;
  const { impactResult, deterministicChecks, aiReport, reanalysisSummary } = assessment;
  const serviceIdForLinks = assessment.changedServiceId?._id || assessment.changedServiceId;

  return (
    <div ref={pageRef} className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
        <div className="flex items-start gap-3">
          <Link
            to="/analysis"
            aria-label="Back to assessments"
            className="mt-0.5 rounded border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-medium text-[var(--text-primary)]">{assessment.title}</h1>
              <SeverityBadge severity={assessment.overallRisk} />
              <span className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                Analysis v{assessment.analysisVersion || 1}
              </span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
              Service: {impactResult?.changedService?.name || assessment.changedServiceId?.name} ·{' '}
              {new Date(assessment.createdAt).toLocaleString()}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            onClick={handleRerun}
            disabled={rerunning}
            className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${rerunning ? 'animate-spin' : ''}`} />
            <span>{rerunning ? 'Analyzing...' : 'Re-run Analysis'}</span>
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {reanalysisSummary &&
        (reanalysisSummary.preservedCount > 0 ||
          reanalysisSummary.reopenedCount > 0 ||
          reanalysisSummary.disappearedCount > 0) && (
          <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-xs text-[var(--text-secondary)]">
            <div className="font-mono text-[11px] font-medium text-[var(--accent)]">
              RE-ANALYSIS DECISION SUMMARY (v{reanalysisSummary.previousVersion} → v
              {assessment.analysisVersion || 1})
            </div>
            <div className="mt-1 flex flex-wrap gap-4">
              <span>
                Preserved decisions:{' '}
                <strong className="font-mono text-[var(--text-primary)]">
                  {reanalysisSummary.preservedCount}
                </strong>
              </span>
              <span>
                Reopened (materially changed):{' '}
                <strong className="font-mono text-[#d5ae72]">
                  {reanalysisSummary.reopenedCount}
                </strong>
              </span>
              <span>
                Resolved / no longer detected:{' '}
                <strong className="font-mono text-[#78b99a]">
                  {reanalysisSummary.disappearedCount}
                </strong>
              </span>
            </div>
          </div>
        )}

      {/* Summary */}
      <section
        data-animate="report-section"
        className="space-y-2.5 rounded-md border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
            <Sparkles className="h-4 w-4 text-[var(--accent)]" />
            <span>Investigation Summary</span>
          </h2>
          <span
            className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
              aiReport?.status === 'completed'
                ? 'border-[var(--accent)]/40 bg-[var(--accent)]/10 text-[var(--accent)]'
                : 'border-[#d5ae72]/40 bg-[#d5ae72]/10 text-[#d5ae72]'
            }`}
          >
            {aiReport?.status === 'completed'
              ? `AI Suggestions (${aiReport.provider || 'provider'}: ${aiReport.model || 'model'}${
                  aiReport.metrics?.cacheHit
                    ? ` · cached:${aiReport.metrics.cacheLayer || 'hit'}`
                    : ''
                })`
              : `AI ${aiReport?.status || 'unavailable'} · Deterministic Checks Active`}
          </span>
        </div>

        {aiReport?.status === 'completed' ? (
          <p className="text-xs leading-relaxed text-[var(--text-primary)]">{aiReport.summary}</p>
        ) : (
          <div className="rounded border border-[#d5ae72]/35 bg-[#d5ae72]/10 p-2.5 text-xs text-[#e4e7eb]">
            {aiReport?.errorMessage ||
              'AI provider was unavailable for this run. Deterministic dependency impact and evidence completeness checks remain active below.'}
          </div>
        )}

        {aiReport?.limitations?.length > 0 && (
          <div className="rounded border border-[var(--border-subtle)] bg-[var(--background)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
            <span className="font-mono uppercase text-[var(--text-muted)]">Limitations: </span>
            {aiReport.limitations.join(' · ')}
          </div>
        )}

        <div className="text-xs text-[var(--text-secondary)]">
          <strong className="font-medium text-[var(--text-primary)]">Proposed Change:</strong>{' '}
          {assessment.changeDescription}
        </div>
      </section>

      {/* Graph Impact & Completeness */}
      <div data-animate="report-section" className="grid gap-5 lg:grid-cols-2">
        <section className="space-y-3 rounded-md border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
              <GitFork className="h-4 w-4 text-[var(--accent)]" />
              <span>Potentially Affected Services (Graph)</span>
            </h2>
            <span className="font-mono text-xs text-[var(--accent)]">
              {impactResult?.totalAffectedCount ?? 0} total
            </span>
          </div>

          {!impactResult?.totalAffectedCount ? (
            <p className="text-xs text-[var(--text-muted)]">
              No downstream services depend on this service in the saved architecture graph.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded border border-[var(--border-subtle)] bg-[var(--background)]">
              {impactResult.directDependents.map((d) => (
                <div key={d.id} className="p-2.5 text-xs">
                  <div className="font-medium text-[#d47e83]">
                    Direct · {d.name} ({d.criticality})
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                    {d.path.join(' → ')}
                  </div>
                </div>
              ))}
              {impactResult.indirectDependents.map((d) => (
                <div key={d.id} className="p-2.5 text-xs">
                  <div className="font-medium text-[#d5ae72]">
                    Indirect (Depth {d.depth}) · {d.name}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                    {d.path.join(' → ')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-3 rounded-md border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
              <FileText className="h-4 w-4 text-[var(--accent)]" />
              <span>Evidence Completeness</span>
            </h2>
            <span className="font-mono text-sm font-semibold tabular-nums text-[var(--accent)]">
              {deterministicChecks?.completenessScore ?? 0}%
            </span>
          </div>

          {deterministicChecks?.missingEvidence?.length > 0 && (
            <div className="space-y-1.5">
              {deterministicChecks.missingEvidence.map((m) => (
                <div
                  key={m.key}
                  className="flex items-start gap-2 rounded border border-[#d5ae72]/35 bg-[#d5ae72]/8 px-2.5 py-2 text-xs"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#d5ae72]" />
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{m.label}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{m.reason}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {deterministicChecks?.documentationWarnings?.length > 0 && (
            <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2.5">
              <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Documentation Warnings
              </div>
              {deterministicChecks.documentationWarnings.map((w, idx) => (
                <div key={idx} className="text-xs text-[#d5ae72]">
                  • {w.message}
                </div>
              ))}
            </div>
          )}

          {aiReport?.reviewChecklist?.length > 0 && (
            <div className="border-t border-[var(--border-subtle)] pt-3">
              <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Suggested Review Checklist
              </div>
              <ul className="mt-2 space-y-1.5">
                {aiReport.reviewChecklist.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-xs text-[var(--text-secondary)]">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {/* Findings */}
      <section data-animate="report-section" className="space-y-3">
        <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
          <ShieldAlert className="h-4 w-4 text-[var(--accent)]" />
          <span>Findings & Evidence ({findings.length})</span>
        </h2>

        {findings.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="No findings raised"
            description="No deterministic gaps or AI risks were flagged for this change."
          />
        ) : (
          <div ref={cardsRef} className="space-y-3">
            {findings.map((f) => (
              <div
                key={f._id}
                data-animate="finding"
                className="space-y-3 rounded-md border border-[var(--border)] bg-[var(--surface)] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                          f.source === 'deterministic'
                            ? 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
                            : 'border-[var(--accent)]/40 bg-[var(--accent)]/10 text-[var(--accent)]'
                        }`}
                      >
                        {f.source === 'deterministic' ? 'Deterministic Rule' : 'AI Suggestion'}
                      </span>
                      <SeverityBadge severity={f.severity} />
                      <span className="rounded border border-[var(--border-subtle)] bg-[var(--background)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                        {f.category}
                      </span>
                      {f.needsHumanReview && (
                        <span className="rounded border border-[#d5ae72]/40 bg-[#d5ae72]/12 px-1.5 py-0.5 font-mono text-[10px] text-[#d5ae72]">
                          Human Review Required
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-medium text-[var(--text-primary)]">{f.title}</h3>
                  </div>
                  <FindingStatusBadge status={f.status} />
                </div>

                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {f.explanation}
                </p>

                {f.verificationNote && (
                  <div className="rounded border border-[#d5ae72]/35 bg-[#d5ae72]/10 px-3 py-1.5 text-[11px] text-[#d5ae72]">
                    {f.verificationNote}
                  </div>
                )}

                {f.changeNotice && (
                  <div className="rounded border border-[#d5ae72]/35 bg-[#d5ae72]/10 px-3 py-1.5 text-[11px] text-[#d5ae72]">
                    {f.changeNotice}
                  </div>
                )}

                <ExpandableEvidence evidence={f.evidence} changedServiceId={serviceIdForLinks} />

                <div className="text-xs text-[var(--text-secondary)]">
                  <strong className="font-medium text-[var(--text-primary)]">Recommendation:</strong>{' '}
                  {f.recommendation}
                </div>

                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[11px] text-[var(--text-muted)]">Status:</span>
                    {['Open', 'Accepted', 'Resolved'].map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={savingFindingId === f._id || f.status === st}
                        onClick={() =>
                          handleFindingStatus(
                            f._id,
                            st,
                            noteDrafts[f._id] !== undefined ? noteDrafts[f._id] : f.resolutionNote || ''
                          )
                        }
                        className={`rounded border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          f.status === st
                            ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                            : 'border-[var(--border)] bg-[var(--background)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label={`Resolution note for ${f.title}`}
                      value={
                        noteDrafts[f._id] !== undefined ? noteDrafts[f._id] : f.resolutionNote || ''
                      }
                      onChange={(e) =>
                        setNoteDrafts((prev) => ({ ...prev, [f._id]: e.target.value }))
                      }
                      placeholder="Optional reviewer/resolution note..."
                      className="min-w-[200px] flex-1 rounded border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                    {noteDrafts[f._id] !== undefined &&
                      noteDrafts[f._id] !== (f.resolutionNote || '') && (
                        <button
                          type="button"
                          disabled={savingFindingId === f._id}
                          onClick={() =>
                            handleFindingStatus(f._id, f.status, noteDrafts[f._id])
                          }
                          className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                        >
                          Save Note
                        </button>
                      )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
