import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Boxes,
  Plus,
  Search,
  Pencil,
  Trash2,
  ArrowLeft,
  ExternalLink,
  BookOpen,
  History
} from 'lucide-react';
import { api } from '../../lib/api.js';
import { usePageEntrance } from '../../hooks/useMotion.js';
import { CriticalityBadge, OutcomeBadge } from '../../components/ui/Badges.jsx';
import { EmptyState, ErrorBanner, LoadingState, ModalDialog } from '../../components/ui/StateViews.jsx';

const EMPTY_FORM = {
  name: '',
  description: '',
  owner: '',
  technology: '',
  environment: 'Production',
  criticality: 'Medium',
  repositoryUrl: '',
  documentationUrl: '',
  tags: ''
};

export function ServicesPage({ activeProjectId }) {
  const { serviceId } = useParams();
  if (serviceId) {
    return <ServiceDetailView serviceId={serviceId} />;
  }
  return <ServiceListView activeProjectId={activeProjectId} />;
}

function ServiceListView({ activeProjectId }) {
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [criticality, setCriticality] = useState('');
  const [environment, setEnvironment] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const pageRef = usePageEntrance([activeProjectId]);

  const loadServices = useCallback(
    async (signal) => {
      if (!activeProjectId) {
        setServices([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      try {
        const data = await api.listServices(
          activeProjectId,
          { search, criticality, environment },
          signal ? { signal } : {}
        );
        if (!signal?.aborted) setServices(data);
      } catch (err) {
        if (err?.name !== 'AbortError' && !signal?.aborted) {
          setError(err.message);
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [activeProjectId, search, criticality, environment]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadServices(controller.signal);
    return () => controller.abort();
  }, [loadServices]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (svc) => {
    setEditing(svc);
    setForm({
      name: svc.name || '',
      description: svc.description || '',
      owner: svc.owner || '',
      technology: svc.technology || '',
      environment: svc.environment || 'Production',
      criticality: svc.criticality || 'Medium',
      repositoryUrl: svc.repositoryUrl || '',
      documentationUrl: svc.documentationUrl || '',
      tags: (svc.tags || []).join(', ')
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const payload = {
        ...form,
        tags: form.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      };
      if (editing) {
        await api.updateService(editing._id, payload);
      } else {
        await api.createService(activeProjectId, payload);
      }
      setModalOpen(false);
      await loadServices();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (svc) => {
    if (!window.confirm(`Delete service "${svc.name}" and its linked dependencies/runbooks?`)) {
      return;
    }
    try {
      await api.deleteService(svc._id);
      await loadServices();
    } catch (err) {
      setError(err.message);
    }
  };

  if (!activeProjectId) {
    return (
      <EmptyState
        icon={Boxes}
        title="No Project Selected"
        description="Select or create a project to manage its service registry."
      />
    );
  }

  return (
    <div ref={pageRef} className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
            Service Registry
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Catalog of software components, ownership, technology, and criticality.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Register Service</span>
        </button>
      </div>

      {/* Compact filter bar */}
      <div className="flex flex-wrap gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            aria-label="Search services"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, owner, or technology..."
            className="w-full rounded border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-hidden"
          />
        </div>
        <select
          aria-label="Filter by criticality"
          value={criticality}
          onChange={(e) => setCriticality(e.target.value)}
          className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
        >
          <option value="">All Criticalities</option>
          <option value="Critical">Critical</option>
          <option value="High">High</option>
          <option value="Medium">Medium</option>
          <option value="Low">Low</option>
        </select>
        <select
          aria-label="Filter by environment"
          value={environment}
          onChange={(e) => setEnvironment(e.target.value)}
          className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
        >
          <option value="">All Environments</option>
          <option value="Production">Production</option>
          <option value="Staging">Staging</option>
          <option value="Development">Development</option>
          <option value="Shared">Shared</option>
        </select>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {loading ? (
        <LoadingState label="Loading services..." />
      ) : services.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title="No services found"
          description="Register a service to start building your architecture map."
          action={
            <button
              type="button"
              onClick={openCreate}
              className="rounded bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)]"
            >
              Register Service
            </button>
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--sidebar)] font-mono text-[11px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-3.5 py-2.5 font-medium">Service</th>
                <th className="px-3.5 py-2.5 font-medium">Owner</th>
                <th className="px-3.5 py-2.5 font-medium">Technology</th>
                <th className="px-3.5 py-2.5 font-medium">Environment</th>
                <th className="px-3.5 py-2.5 font-medium">Criticality</th>
                <th className="px-3.5 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {services.map((svc) => (
                <tr key={svc._id} className="transition-colors hover:bg-[var(--surface-hover)]">
                  <td className="px-3.5 py-2.5">
                    <Link
                      to={`/services/${svc._id}`}
                      className="font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                    >
                      {svc.name}
                    </Link>
                    <div className="mt-0.5 line-clamp-1 max-w-md text-[11px] text-[var(--text-muted)]">
                      {svc.description}
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 text-[var(--text-secondary)]">{svc.owner}</td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-[var(--text-secondary)]">
                    {svc.technology}
                  </td>
                  <td className="px-3.5 py-2.5 text-[var(--text-secondary)]">{svc.environment}</td>
                  <td className="px-3.5 py-2.5">
                    <CriticalityBadge level={svc.criticality} />
                  </td>
                  <td className="px-3.5 py-2.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(svc)}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text-primary)]"
                        title="Edit service"
                        aria-label={`Edit ${svc.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(svc)}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[#d47e83]"
                        title="Delete service"
                        aria-label={`Delete ${svc.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ModalDialog
        open={modalOpen}
        title={editing ? `Edit ${editing.name}` : 'Register New Service'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <ErrorBanner message={formError} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Service Name *
              </label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Owner / Team *
              </label>
              <input
                required
                value={form.owner}
                onChange={(e) => setForm({ ...form, owner: e.target.value })}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Description *
            </label>
            <textarea
              required
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Technology *
              </label>
              <input
                required
                value={form.technology}
                onChange={(e) => setForm({ ...form, technology: e.target.value })}
                placeholder="Node.js / Express"
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Environment
              </label>
              <select
                value={form.environment}
                onChange={(e) => setForm({ ...form, environment: e.target.value })}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="Production">Production</option>
                <option value="Staging">Staging</option>
                <option value="Development">Development</option>
                <option value="Shared">Shared</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Criticality
              </label>
              <select
                value={form.criticality}
                onChange={(e) => setForm({ ...form, criticality: e.target.value })}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Critical">Critical</option>
              </select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Repository URL
              </label>
              <input
                type="url"
                value={form.repositoryUrl}
                onChange={(e) => setForm({ ...form, repositoryUrl: e.target.value })}
                placeholder="https://github.com/..."
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Tags (comma-separated)
              </label>
              <input
                value={form.tags}
                onChange={(e) => setForm({ ...form, tags: e.target.value })}
                placeholder="auth, core, api"
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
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
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Register Service'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

function ServiceDetailView({ serviceId }) {
  const [service, setService] = useState(null);
  const [impact, setImpact] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const pageRef = usePageEntrance([serviceId]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const [svc, imp] = await Promise.all([
          api.getService(serviceId),
          api.getServiceImpact(serviceId)
        ]);
        if (!cancelled) {
          setService(svc);
          setImpact(imp);
        }
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [serviceId]);

  if (loading) return <LoadingState label="Loading service specification..." />;
  if (error) return <ErrorBanner message={error} />;
  if (!service) return null;

  return (
    <div ref={pageRef} className="mx-auto max-w-5xl space-y-6">
      {/* Document header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
        <div className="flex items-start gap-3">
          <Link
            to="/services"
            className="mt-0.5 rounded border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-medium text-[var(--text-primary)]">{service.name}</h1>
              <CriticalityBadge level={service.criticality} />
            </div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">{service.description}</p>
            <div className="mt-2.5 flex flex-wrap gap-4 font-mono text-[11px] text-[var(--text-muted)]">
              <span>
                Owner: <strong className="text-[var(--text-primary)]">{service.owner}</strong>
              </span>
              <span>
                Tech: <strong className="text-[var(--text-primary)]">{service.technology}</strong>
              </span>
              <span>
                Env: <strong className="text-[var(--text-primary)]">{service.environment}</strong>
              </span>
            </div>
          </div>
        </div>
        {service.repositoryUrl && (
          <a
            href={service.repositoryUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <span>Repository</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      {/* Section 1: Dependencies & Impact */}
      <section className="space-y-3 border-b border-[var(--border-subtle)] pb-5">
        <h2 className="text-sm font-medium text-[var(--text-primary)]">
          Potentially Affected Services if Modified ({impact?.totalAffectedCount ?? 0})
        </h2>
        {!impact?.totalAffectedCount ? (
          <p className="text-xs text-[var(--text-muted)]">No downstream dependents found.</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
            {impact.directDependents.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <span className="font-medium text-[#d47e83]">Direct · {d.name}</span>
                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  {d.path.join(' → ')}
                </span>
              </div>
            ))}
            {impact.indirectDependents.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                <span className="font-medium text-[#d5ae72]">
                  Indirect (depth {d.depth}) · {d.name}
                </span>
                <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                  {d.path.join(' → ')}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Runbooks & Deployments */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-2.5">
          <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
            <BookOpen className="h-4 w-4 text-[var(--text-muted)]" />
            <span>Linked Runbooks ({service.runbooks?.length || 0})</span>
          </h2>
          {!service.runbooks?.length ? (
            <p className="text-xs text-[var(--text-muted)]">No runbooks linked to this service.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
              {service.runbooks.map((rb) => (
                <li key={rb._id} className="px-3.5 py-2.5 text-xs">
                  <div className="font-medium text-[var(--text-primary)]">{rb.title}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                    {rb.category} · Reviewed {new Date(rb.lastReviewedAt).toLocaleDateString()}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2.5">
          <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
            <History className="h-4 w-4 text-[var(--text-muted)]" />
            <span>Manual Deployment History ({service.deployments?.length || 0})</span>
          </h2>
          {!service.deployments?.length ? (
            <p className="text-xs text-[var(--text-muted)]">No deployment records logged.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
              {service.deployments.map((dep) => (
                <li key={dep._id} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                  <div>
                    <span className="font-mono text-[var(--accent)]">{dep.version}</span>{' '}
                    <span className="text-[var(--text-secondary)]">· {dep.environment}</span>
                  </div>
                  <OutcomeBadge outcome={dep.outcome} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
