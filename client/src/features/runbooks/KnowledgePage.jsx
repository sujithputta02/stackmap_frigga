import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BookOpen, Plus, Pencil, Trash2, AlertTriangle, FileText } from 'lucide-react';
import { api } from '../../lib/api.js';
import { usePageEntrance } from '../../hooks/useMotion.js';
import { EmptyState, ErrorBanner, LoadingState, ModalDialog } from '../../components/ui/StateViews.jsx';

const CATEGORIES = ['Setup', 'API', 'Operations', 'Troubleshooting', 'Architecture', 'Other'];

export function KnowledgePage({ activeProjectId }) {
  const [searchParams] = useSearchParams();
  const requestedRunbookId = searchParams.get('runbookId') || '';
  const [runbooks, setRunbooks] = useState([]);
  const [services, setServices] = useState([]);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [selectedId, setSelectedId] = useState(requestedRunbookId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [serviceId, setServiceId] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Operations');
  const [content, setContent] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const pageRef = usePageEntrance([activeProjectId]);

  const loadAll = useCallback(async () => {
    if (!activeProjectId) {
      setRunbooks([]);
      setServices([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [rbs, svcs] = await Promise.all([
        api.listRunbooksByProject(activeProjectId, { category: categoryFilter }),
        api.listServices(activeProjectId)
      ]);
      setRunbooks(rbs);
      setServices(svcs);
      setServiceId((prev) =>
        svcs.some((s) => s._id === prev) ? prev : svcs[0]?._id || ''
      );
      setSelectedId((prev) => {
        if (requestedRunbookId && rbs.some((r) => r._id === requestedRunbookId)) {
          return requestedRunbookId;
        }
        if (prev && rbs.some((r) => r._id === prev)) return prev;
        return rbs[0]?._id || '';
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId, categoryFilter, requestedRunbookId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setCategory('Operations');
    setContent('');
    setServiceId(services[0]?._id || '');
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (rb) => {
    setEditing(rb);
    setTitle(rb.title);
    setCategory(rb.category);
    setContent(rb.content);
    setServiceId(rb.serviceId?._id || rb.serviceId);
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editing) {
        await api.updateRunbook(editing._id, { title, category, content });
      } else {
        const created = await api.createRunbook(serviceId, { title, category, content });
        setSelectedId(created._id);
      }
      setModalOpen(false);
      await loadAll();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rb) => {
    if (!window.confirm(`Delete runbook "${rb.title}"?`)) return;
    try {
      await api.deleteRunbook(rb._id);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  if (!activeProjectId) {
    return (
      <EmptyState
        icon={BookOpen}
        title="No Project Selected"
        description="Select or create a project to manage engineering runbooks."
      />
    );
  }

  const staleThreshold = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const activeRunbook = runbooks.find((r) => r._id === selectedId) || runbooks[0] || null;

  return (
    <div ref={pageRef} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
            Knowledge Hub
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Service runbooks, API contracts, and operational notes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Filter runbooks by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value="">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={openCreate}
            disabled={services.length === 0}
            className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Runbook</span>
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {loading ? (
        <LoadingState label="Loading runbooks..." />
      ) : runbooks.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title="No runbooks found"
          description="Create documentation linked to your services so change assessments can verify contract consistency."
        />
      ) : (
        /* Obsidian-inspired split document workspace */
        <div className="grid min-h-[520px] overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface)] lg:grid-cols-[290px_1fr]">
          <aside className="border-b border-[var(--border-subtle)] bg-[var(--sidebar)] lg:border-r lg:border-b-0">
            <div className="border-b border-[var(--border-subtle)] px-3.5 py-2.5 font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Documents ({runbooks.length})
            </div>
            <div className="divide-y divide-[var(--border-subtle)]">
              {runbooks.map((rb) => {
                const isSelected = activeRunbook?._id === rb._id;
                const isOverdue =
                  !rb.lastReviewedAt || new Date(rb.lastReviewedAt).getTime() < staleThreshold;
                return (
                  <button
                    key={rb._id}
                    type="button"
                    onClick={() => setSelectedId(rb._id)}
                    className={`w-full px-3.5 py-2.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-[var(--surface-elevated)]'
                        : 'hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        <span className="line-clamp-1">{rb.title}</span>
                      </span>
                      {isOverdue && (
                        <AlertTriangle
                          className="h-3.5 w-3.5 shrink-0 text-[#d5ae72]"
                          title="Review overdue (>90d)"
                        />
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[var(--text-muted)]">
                      <span>{rb.serviceId?.name || 'Service'}</span>
                      <span>{rb.category}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {activeRunbook && (
            <article className="flex flex-col justify-between p-6">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
                  <div>
                    <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--text-muted)]">
                      <span className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[var(--accent)]">
                        {activeRunbook.category}
                      </span>
                      <span>·</span>
                      <span>{activeRunbook.serviceId?.name || 'Unknown Service'}</span>
                    </div>
                    <h2 className="mt-2 text-lg font-medium text-[var(--text-primary)]">
                      {activeRunbook.title}
                    </h2>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(activeRunbook)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(activeRunbook)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:border-[#d47e83]/40 hover:text-[#d47e83]"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                <pre className="mt-5 overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--text-primary)]">
                  {activeRunbook.content}
                </pre>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3 font-mono text-[11px] text-[var(--text-muted)]">
                <span>
                  Last reviewed:{' '}
                  {activeRunbook.lastReviewedAt
                    ? new Date(activeRunbook.lastReviewedAt).toLocaleDateString()
                    : 'Never'}
                </span>
                {(!activeRunbook.lastReviewedAt ||
                  new Date(activeRunbook.lastReviewedAt).getTime() < staleThreshold) && (
                  <span className="inline-flex items-center gap-1 text-[#d5ae72]">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Review overdue (&gt;90 days)
                  </span>
                )}
              </div>
            </article>
          )}
        </div>
      )}

      <ModalDialog
        open={modalOpen}
        title={editing ? 'Edit Runbook' : 'Create Runbook'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <ErrorBanner message={formError} />
          {!editing && (
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Linked Service *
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
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Title *
              </label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Content (Markdown / Plain Text) *
            </label>
            <textarea
              required
              rows={7}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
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
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Runbook'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
