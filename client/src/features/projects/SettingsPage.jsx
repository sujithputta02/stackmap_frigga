import React, { useEffect, useState } from 'react';
import {
  FolderPlus,
  Pencil,
  Trash2,
  Database,
  CheckCircle2,
  Users,
  GitBranch,
  FolderOpen,
  KeyRound
} from 'lucide-react';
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

  // Project source mode: 'blank' | 'github' | 'local'
  const [sourceMode, setSourceMode] = useState('blank');
  const [ghStatus, setGhStatus] = useState({ connected: false, username: '' });
  const [ghRepos, setGhRepos] = useState([]);
  const [ghTokenInput, setGhTokenInput] = useState('');
  const [ghRepoUrl, setGhRepoUrl] = useState('');
  const [ghConnecting, setGhConnecting] = useState(false);
  const [localPayload, setLocalPayload] = useState(null);
  const [createdPendingSyncId, setCreatedPendingSyncId] = useState('');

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

  const openCreate = async () => {
    setEditing(null);
    setName('');
    setDescription('');
    setTeamLabel('');
    setSourceMode('blank');
    setLocalPayload(null);
    setCreatedPendingSyncId('');
    setFormError('');
    setModalOpen(true);
    try {
      const status = await api.getGitHubStatus();
      setGhStatus(status);
      if (status.connected) {
        const repos = await api.getGitHubRepos().catch(() => []);
        setGhRepos(repos);
        if (repos.length > 0 && !ghRepoUrl) setGhRepoUrl(repos[0].url);
      }
    } catch {
      // ignore if not connected
    }
  };

  const handleOAuthAuthorizeInline = async () => {
    setFormError('');
    setGhConnecting(true);
    try {
      const returnUrl = `${window.location.origin}${window.location.pathname}`;
      const res = await api.getGitHubOAuthUrl(returnUrl);
      if (res.configured && res.url) {
        window.location.href = res.url;
        return;
      }
      setFormError(
        `GitHub OAuth App is not configured on the server yet. Set GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET (Callback URL: ${res.callbackUrl}), or paste a Personal Access Token below.`
      );
    } catch (err) {
      setFormError(err.message);
    } finally {
      setGhConnecting(false);
    }
  };

  const handleConnectGitHubInline = async () => {
    if (!ghTokenInput.trim()) return;
    setFormError('');
    setGhConnecting(true);
    try {
      const res = await api.connectGitHub(ghTokenInput.trim());
      setGhStatus(res);
      setGhTokenInput('');
      const repos = await api.getGitHubRepos().catch(() => []);
      setGhRepos(repos);
      if (repos.length > 0) setGhRepoUrl(repos[0].url);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setGhConnecting(false);
    }
  };

  const handleLocalFolderSelect = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const ignored = /(^|\/)(node_modules|\.git|dist|build|\.next|coverage|__pycache__|venv)\//i;
    const relevant = files.filter((f) => !ignored.test(f.webkitRelativePath || f.name));
    const firstRel = relevant[0]?.webkitRelativePath || files[0]?.webkitRelativePath || '';
    const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : 'Local Project';

    const filePaths = relevant
      .map((f) => {
        const rel = f.webkitRelativePath || f.name;
        return rel.includes('/') ? rel.split('/').slice(1).join('/') : rel;
      })
      .slice(0, 500);

    const manifestPattern =
      /(^|\/)(package\.json|requirements\.txt|go\.mod|dockerfile|docker-compose\.ya?ml)$/i;
    const manifestFiles = relevant
      .filter((f) => manifestPattern.test(f.webkitRelativePath || f.name))
      .slice(0, 12);

    const manifests = await Promise.all(
      manifestFiles.map(async (f) => ({
        path: f.webkitRelativePath || f.name,
        content: (await f.text()).slice(0, 8000)
      }))
    );

    const readmeFile = relevant.find((f) => /(^|\/)readme\.md$/i.test(f.webkitRelativePath || f.name));
    const readmeContent = readmeFile ? (await readmeFile.text()).slice(0, 15000) : '';

    setLocalPayload({ folderName, filePaths, manifests, readmeContent });
    if (!name.trim()) setName(folderName);
    if (!description.trim()) {
      setDescription(`Imported from local folder "${folderName}" (${filePaths.length} files scanned).`);
    }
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
        setModalOpen(false);
        await onRefreshProjects(editing._id);
      } else {
        const targetProjectId = createdPendingSyncId
          ? createdPendingSyncId
          : (await api.createProject({ name, description, teamLabel }))._id;
        setCreatedPendingSyncId(targetProjectId);
        let syncNote = '';
        try {
          if (sourceMode === 'github' && ghRepoUrl.trim()) {
            const synced = await api.syncProjectFromGitHub(targetProjectId, ghRepoUrl.trim());
            syncNote = ` — Synced ${synced.createdServices} service(s) & ${synced.createdDependencies} edge(s) from ${synced.repository}`;
          } else if (sourceMode === 'local' && localPayload) {
            const synced = await api.syncProjectFromLocal(targetProjectId, localPayload);
            syncNote = ` — Analyzed ${synced.createdServices} service(s) & ${synced.createdDependencies} edge(s) from local folder "${synced.folderName}"`;
          }
        } catch (syncErr) {
          await onRefreshProjects(targetProjectId);
          throw syncErr;
        }
        setCreatedPendingSyncId('');
        await onRefreshProjects(targetProjectId);
        setSuccessMsg(`Created project "${name}"${syncNote}.`);
        setModalOpen(false);
      }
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
                    aria-label={`Edit project ${p.name}`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(p)}
                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[#d47e83]"
                    title="Delete project"
                    aria-label={`Delete project ${p.name}`}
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
          {!editing && (
            <div className="space-y-2 rounded border border-[var(--border-subtle)] bg-[var(--background)] p-3">
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Project Source
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSourceMode('blank')}
                  className={`rounded border px-2 py-1.5 font-medium transition-colors ${
                    sourceMode === 'blank'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  Blank Project
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('github')}
                  className={`inline-flex items-center justify-center gap-1 rounded border px-2 py-1.5 font-medium transition-colors ${
                    sourceMode === 'github'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  <GitBranch className="h-3 w-3" />
                  <span>GitHub Repo</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('local')}
                  className={`inline-flex items-center justify-center gap-1 rounded border px-2 py-1.5 font-medium transition-colors ${
                    sourceMode === 'local'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]'
                  }`}
                >
                  <FolderOpen className="h-3 w-3" />
                  <span>Local Folder</span>
                </button>
              </div>

              {sourceMode === 'github' && (
                <div className="space-y-2 pt-1">
                  {ghStatus.connected ? (
                    <>
                      <div className="flex items-center justify-between text-[11px] text-[#78b99a]">
                        <span>Authorized as @{ghStatus.username}</span>
                        <span>{ghRepos.length} repos</span>
                      </div>
                      {ghRepos.length > 0 && (
                        <select
                          value={ghRepoUrl}
                          onChange={(e) => {
                            const url = e.target.value;
                            setGhRepoUrl(url);
                            const picked = ghRepos.find((r) => r.url === url);
                            if (picked) {
                              if (!name.trim()) setName(picked.name);
                              if (!description.trim()) {
                                setDescription(`Architecture & change intelligence for ${picked.fullName}`);
                              }
                            }
                          }}
                          className="w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          {ghRepos.map((r) => (
                            <option key={r.fullName} value={r.url}>
                              {r.fullName} {r.private ? '(Private)' : ''}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        value={ghRepoUrl}
                        onChange={(e) => setGhRepoUrl(e.target.value)}
                        placeholder="https://github.com/owner/repo"
                        className="w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                      />
                    </>
                  ) : (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={handleOAuthAuthorizeInline}
                        disabled={ghConnecting}
                        className="flex w-full items-center justify-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                      >
                        <GitBranch className="h-3.5 w-3.5" />
                        <span>
                          {ghConnecting ? 'Redirecting to GitHub...' : 'Authorize with GitHub (OAuth)'}
                        </span>
                      </button>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        Or connect using a Personal Access Token:
                      </p>
                      <div className="flex gap-1.5">
                        <input
                          type="password"
                          value={ghTokenInput}
                          onChange={(e) => setGhTokenInput(e.target.value)}
                          placeholder="ghp_... or github_pat_..."
                          className="flex-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                        />
                        <button
                          type="button"
                          onClick={handleConnectGitHubInline}
                          disabled={ghConnecting || !ghTokenInput.trim()}
                          className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-50"
                        >
                          <KeyRound className="h-3 w-3" />
                          <span>{ghConnecting ? '...' : 'Connect'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {sourceMode === 'local' && (
                <div className="space-y-1.5 pt-1">
                  <label className="block text-[11px] text-[var(--text-secondary)]">
                    Select a local project folder to scan manifests, services &amp; README:
                  </label>
                  <input
                    type="file"
                    webkitdirectory=""
                    directory=""
                    multiple
                    onChange={handleLocalFolderSelect}
                    className="block w-full text-xs text-[var(--text-secondary)] file:mr-2 file:rounded file:border file:border-[var(--border)] file:bg-[var(--surface-elevated)] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[var(--text-primary)]"
                  />
                  {localPayload && (
                    <div className="font-mono text-[11px] text-[#78b99a]">
                      Ready: "{localPayload.folderName}" ({localPayload.filePaths.length} files,{' '}
                      {localPayload.manifests.length} manifests
                      {localPayload.readmeContent ? ', README.md' : ''})
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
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
                        aria-label={`Role for ${u.name}`}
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
