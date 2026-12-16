import React, { useEffect, useState } from 'react';
import { FolderPlus, Pencil, Trash2, Database, CheckCircle2, Users } from 'lucide-react';
import { api } from '../../lib/api.js';
import { usePageEntrance } from '../../hooks/useMotion.js';
import { ErrorBanner, ModalDialog } from '../../components/ui/StateViews.jsx';

export function SettingsPage({
  projects,
  activeProjectId,
  onSelectProject,
  onRefreshProjects,
  onLoadDemo,
  demoLoading,
  currentUser
}) {
  const [users, setUsers] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [teamLabel, setTeamLabel] = useState('');
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const pageRef = usePageEntrance([]);

  useEffect(() => {
    if (currentUser?.role === 'Admin') {
      api.listUsers().then(setUsers).catch(() => {});
    }
  }, [currentUser]);

  const handleRoleChange = async (userId, role) => {
    try {
      const updated = await api.updateUserRole(userId, role);
      setUsers((prev) => prev.map((u) => (u._id === userId ? updated : u)));
      setSuccessMsg(`Updated role for ${updated.name} to ${updated.role}.`);
    } catch (err) {
      setError(err.message);
    }
  };

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setTeamLabel('');
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (p) => {
    setEditing(p);
    setName(p.name);
    setDescription(p.description);
    setTeamLabel(p.teamLabel || '');
    setFormError('');
    setModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      if (editing) {
        await api.updateProject(editing._id, { name, description, teamLabel });
        setSuccessMsg(`Updated project "${name}".`);
      } else {
        const created = await api.createProject({ name, description, teamLabel });
        onSelectProject(created._id);
        setSuccessMsg(`Created project "${name}".`);
      }
      setModalOpen(false);
      await onRefreshProjects();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p) => {
    if (
      !window.confirm(
        `Delete project "${p.name}" and ALL its services, dependencies, runbooks, and assessments? This cannot be undone.`
      )
    ) {
      return;
    }
    try {
      await api.deleteProject(p._id);
      setSuccessMsg(`Deleted project "${p.name}".`);
      await onRefreshProjects();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div ref={pageRef} className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
            Workspace Settings
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Manage StackMap projects or reload the reproducible Acme Commerce Demo dataset.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onLoadDemo}
            disabled={demoLoading}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            <Database className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>{demoLoading ? 'Seeding Demo...' : 'Reset / Load Demo Data'}</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)]"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>New Project</span>
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {successMsg && (
        <div className="flex items-center gap-2 rounded border border-[#78b99a]/35 bg-[#78b99a]/10 px-3.5 py-2 text-xs text-[var(--text-primary)]">
          <CheckCircle2 className="h-4 w-4 text-[#78b99a]" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border)] bg-[var(--surface)]">
        {projects.map((p) => {
          const isActive = p._id === activeProjectId;
          return (
            <div
              key={p._id}
              className={`p-4 transition-colors ${isActive ? 'bg-[var(--surface-elevated)]/60' : ''}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-medium text-[var(--text-primary)]">{p.name}</h2>
                    {p.isDemo && (
                      <span className="rounded border border-[var(--border)] bg-[var(--background)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                        DEMO
                      </span>
                    )}
                    {isActive && (
                      <span className="font-mono text-[10px] text-[#78b99a]">● ACTIVE</span>
                    )}
                  </div>
                  {p.teamLabel && (
                    <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                      {p.teamLabel}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onSelectProject(p._id)}
                      className="mr-2 text-xs font-medium text-[var(--accent)] hover:text-[var(--accent-hover)]"
                    >
                      Set Active
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(p)}
                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    title="Edit project"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(p)}
                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[#d47e83]"
                    title="Delete project"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{p.description}</p>

              <div className="mt-2.5 font-mono text-[11px] text-[var(--text-muted)]">
                {p.stats?.services ?? 0} services · {p.stats?.dependencies ?? 0} dependencies ·{' '}
                {p.stats?.assessments ?? 0} assessments
              </div>
            </div>
          );
        })}
      </div>

      <ModalDialog
        open={modalOpen}
        title={editing ? 'Edit Project' : 'Create Project'}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <ErrorBanner message={formError} />
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Project Name *
            </label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Team Label
            </label>
            <input
              value={teamLabel}
              onChange={(e) => setTeamLabel(e.target.value)}
              placeholder="e.g., Core Platform Engineering"
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Description *
            </label>
            <textarea
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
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
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Project'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {currentUser?.role === 'Admin' && (
        <section className="space-y-3 border-t border-[var(--border-subtle)] pt-5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="text-sm font-medium text-[var(--text-primary)]">
              Team & RBAC Access Control
            </h2>
          </div>
          <div className="overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--sidebar)] font-mono text-[11px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="px-3.5 py-2.5 font-medium">User</th>
                  <th className="px-3.5 py-2.5 font-medium">Email</th>
                  <th className="px-3.5 py-2.5 font-medium">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {users.map((u) => (
                  <tr key={u._id}>
                    <td className="px-3.5 py-2.5 font-medium text-[var(--text-primary)]">
                      {u.name}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[11px] text-[var(--text-secondary)]">
                      {u.email}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <select
                        value={u.role}
                        disabled={u._id === currentUser._id}
                        onChange={(e) => handleRoleChange(u._id, e.target.value)}
                        className="rounded border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--text-primary)] disabled:opacity-60"
                      >
                        <option value="Admin">Admin</option>
                        <option value="Engineer">Engineer</option>
                        <option value="Viewer">Viewer</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
