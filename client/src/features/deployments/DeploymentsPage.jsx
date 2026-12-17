import React, { useCallback, useEffect, useState } from 'react';
import { History, Plus, Trash2, Info, ExternalLink, GitBranch, CheckCircle2 } from 'lucide-react';
import { api } from '../../lib/api.js';
import { usePageEntrance } from '../../hooks/useMotion.js';
import { OutcomeBadge } from '../../components/ui/Badges.jsx';
import { EmptyState, ErrorBanner, LoadingState, ModalDialog } from '../../components/ui/StateViews.jsx';

export function DeploymentsPage({ activeProjectId }) {
  const [deployments, setDeployments] = useState([]);
  const [services, setServices] = useState([]);
  const [outcomeFilter, setOutcomeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [serviceId, setServiceId] = useState('');
  const [version, setVersion] = useState('');
  const [environment, setEnvironment] = useState('Production');
  const [outcome, setOutcome] = useState('Success');
  const [summary, setSummary] = useState('');
  const [referenceUrl, setReferenceUrl] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncServiceId, setSyncServiceId] = useState('');
  const [syncRepoUrl, setSyncRepoUrl] = useState('');
  const [syncFormError, setSyncFormError] = useState('');

  const pageRef = usePageEntrance([activeProjectId]);

  const loadAll = useCallback(async () => {
    if (!activeProjectId) {
      setDeployments([]);
      setServices([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [deps, svcs] = await Promise.all([
        api.listDeploymentsByProject(activeProjectId, { outcome: outcomeFilter }),
        api.listServices(activeProjectId)
      ]);
      setDeployments(deps);
      setServices(svcs);
      setServiceId((prev) =>
        svcs.some((s) => s._id === prev) ? prev : svcs[0]?._id || ''
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, outcomeFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      await api.createDeployment(serviceId, {
        version,
        environment,
        outcome,
        summary,
        referenceUrl
      });
      setModalOpen(false);
      setVersion('');
      setSummary('');
      setReferenceUrl('');
      await loadAll();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (dep) => {
    if (!window.confirm(`Delete deployment record ${dep.version}?`)) return;
    try {
      await api.deleteDeployment(dep._id);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const openSyncModal = () => {
    const defaultSvc = services.find((s) => s.repositoryUrl) || services[0];
    setSyncServiceId(defaultSvc ? defaultSvc._id : '__new__');
    const rawUrl = defaultSvc?.repositoryUrl || '';
    setSyncRepoUrl(
      rawUrl.includes('github.com/acme-demo/') ? 'https://github.com/expressjs/express' : rawUrl
    );
    setSyncFormError('');
    setSyncModalOpen(true);
  };

  const handleGitHubSync = async (e) => {
    e.preventDefault();
    if (!syncRepoUrl.trim()) {
      setSyncFormError('Enter a valid public GitHub repository URL.');
      return;
    }
    setSyncing(true);
    setSyncFormError('');
    setSyncMessage('');
    try {
      const res =
        syncServiceId === '__new__' || !syncServiceId
          ? await api.syncProjectFromGitHub(activeProjectId, syncRepoUrl.trim())
          : await api.syncServiceFromGitHub(syncServiceId, syncRepoUrl.trim());
      setSyncModalOpen(false);
      setSyncMessage(
        `Synced ${res.repository} (${res.serviceName}): imported ${res.importedReleases} release(s)${
          res.readmeSynced ? ' and README.md into Knowledge Hub' : ''
        }.`
      );
      await loadAll();
    } catch (err) {
      setSyncFormError(err.message);
    } finally {
      setSyncing(false);
    }
  };

  if (!activeProjectId) {
    return (
      <EmptyState
        icon={History}
        title="No Project Selected"
        description="Select or create a project to view and record manual deployment history."
      />
    );
  }

  return (
    <div ref={pageRef} className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
            Deployment History
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Chronological log of manually recorded service releases and changes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filter deployments by outcome"
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value)}
            className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value="">All Outcomes</option>
            <option value="Success">Success</option>
            <option value="Failed">Failed</option>
            <option value="Rolled Back">Rolled Back</option>
            <option value="Unknown">Unknown</option>
          </select>
          <button
            type="button"
            onClick={openSyncModal}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            <GitBranch className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Sync GitHub</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFormError('');
              setServiceId(services[0]?._id || '');
              setModalOpen(true);
            }}
            disabled={services.length === 0}
            className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Record Deployment</span>
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2 rounded border border-[var(--border-subtle)] bg-[var(--surface)] px-3.5 py-2 text-xs text-[var(--text-secondary)]">
        <Info className="h-3.5 w-3.5 shrink-0 text-[var(--info)]" />
        <span>
          <strong className="font-medium text-[var(--text-primary)]">
            Manual, GitHub & CI/CD Webhook Log:
          </strong>{' '}
          Supports manual records, GitHub Release/README sync, and CI/CD webhook ingestion.
        </span>
      </div>

      {syncMessage && (
        <div className="flex items-center gap-2 rounded border border-[#78b99a]/35 bg-[#78b99a]/10 px-3.5 py-2 text-xs text-[var(--text-primary)]">
          <CheckCircle2 className="h-4 w-4 text-[#78b99a]" />
          <span>{syncMessage}</span>
        </div>
      )}

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {loading ? (
        <LoadingState label="Loading deployment timeline..." />
      ) : deployments.length === 0 ? (
        <EmptyState
          icon={History}
          title="No deployment records yet"
          description="Record a release or deployment event to track service change history."
        />
      ) : (
        /* Clean Engineering Event Timeline */
        <div className="relative ml-3 space-y-4 border-l border-[var(--border)] pl-6">
          {deployments.map((dep) => (
            <div
              key={dep._id}
              className="relative rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--border)]"
            >
              <span className="absolute -left-[29px] top-5 h-2.5 w-2.5 rounded-full border-2 border-[var(--background)] bg-[var(--accent)]" />
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-[var(--text-primary)]">
                    {dep.serviceId?.name || 'Unknown'}
                  </span>
                  <span className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--accent)]">
                    {dep.version}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {dep.environment}
                  </span>
                  <OutcomeBadge outcome={dep.outcome} />
                  <span className="rounded border border-[var(--border-subtle)] bg-[var(--background)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                    {dep.source === 'github_release'
                      ? 'GitHub Release'
                      : dep.source === 'github_commit'
                        ? 'GitHub Commit'
                        : dep.source === 'cicd_webhook'
                          ? 'CI/CD Webhook'
                          : dep.source === 'k8s_telemetry'
                            ? 'K8s Telemetry'
                            : 'Manual'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {new Date(dep.deployedAt).toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDelete(dep)}
                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[#d47e83]"
                    title="Delete record"
                    aria-label={`Delete deployment ${dep.version}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <p className="mt-2 text-xs text-[var(--text-secondary)]">{dep.summary}</p>
              {dep.referenceUrl && (
                <a
                  href={dep.referenceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1 font-mono text-[11px] text-[var(--accent)] hover:underline"
                >
                  <span>Reference</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          ))}
        </div>
      )}

      <ModalDialog
        open={modalOpen}
        title="Record Manual Deployment"
        description="Log a release or configuration change for auditability."
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <ErrorBanner message={formError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Service *
              </label>
              <select
                required
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
              >
                {services.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Release / Version *
              </label>
              <input
                required
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="v2.5.0"
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Environment *
              </label>
              <input
                required
                value={environment}
                onChange={(e) => setEnvironment(e.target.value)}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Outcome *
              </label>
              <select
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
              >
                <option value="Success">Success</option>
                <option value="Failed">Failed</option>
                <option value="Rolled Back">Rolled Back</option>
                <option value="Unknown">Unknown</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Summary *
            </label>
            <textarea
              required
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What was deployed or changed..."
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Reference URL (Optional)
            </label>
            <input
              type="url"
              value={referenceUrl}
              onChange={(e) => setReferenceUrl(e.target.value)}
              placeholder="https://github.com/..."
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="rounded border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Record Deployment'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={syncModalOpen}
        title="Sync Releases & README from GitHub"
        description="Import the latest GitHub Releases into Deployment History and README.md into Knowledge Hub."
        onClose={() => setSyncModalOpen(false)}
      >
        <form onSubmit={handleGitHubSync} className="space-y-3.5">
          <ErrorBanner message={syncFormError} />
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Target Service *
            </label>
            <select
              required
              value={syncServiceId}
              onChange={(e) => {
                const svc = services.find((s) => s._id === e.target.value);
                setSyncServiceId(e.target.value);
                const rawUrl = svc?.repositoryUrl || '';
                if (rawUrl && !rawUrl.includes('github.com/acme-demo/')) {
                  setSyncRepoUrl(rawUrl);
                }
              }}
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
            >
              {services.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name}
                </option>
              ))}
              <option value="__new__">+ Create new service from GitHub repo</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              GitHub Repository URL *
            </label>
            <input
              required
              type="url"
              value={syncRepoUrl}
              onChange={(e) => setSyncRepoUrl(e.target.value)}
              placeholder="https://github.com/expressjs/express"
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
            />
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Demo placeholder URLs (`acme-demo/*`) are pre-filled with a real public repo so you
              can test live sync immediately.
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSyncModalOpen(false)}
              className="rounded border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              <GitBranch className="h-3.5 w-3.5" />
              <span>{syncing ? 'Syncing...' : 'Sync from GitHub'}</span>
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
