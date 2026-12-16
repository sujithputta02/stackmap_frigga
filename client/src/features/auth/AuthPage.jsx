import React, { useState } from 'react';
import { Network, LogIn, UserPlus, ShieldCheck } from 'lucide-react';
import { api, setAuthToken } from '../../lib/api.js';
import { ErrorBanner } from '../../components/ui/StateViews.jsx';

export function AuthPage({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('Engineer');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res =
        mode === 'login'
          ? await api.login({ email, password })
          : await api.register({ name, email, password, role });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (demoRole = 'Admin') => {
    setError('');
    setLoading(true);
    try {
      const res = await api.demoLogin(demoRole);
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--background)] p-4 text-[var(--text-primary)]">
      <div className="w-full max-w-sm space-y-5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--accent)]">
            <Network className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
              StackMap
            </h1>
            <p className="text-[11px] text-[var(--text-muted)]">
              Engineering Architecture & Change Intelligence
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 rounded border border-[var(--border-subtle)] bg-[var(--sidebar)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`rounded py-1.5 font-medium transition-colors ${
              mode === 'login'
                ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError('');
            }}
            className={`rounded py-1.5 font-medium transition-colors ${
              mode === 'register'
                ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            Create Account
          </button>
        </div>

        <ErrorBanner message={error} onDismiss={() => setError('')} />

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Full Name
                </label>
                <input
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)]">
                  Workspace Role
                </label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="Engineer">Engineer (Create, edit, analyze)</option>
                  <option value="Viewer">Viewer (Read-only)</option>
                  <option value="Admin">Admin (Full workspace & RBAC control)</option>
                </select>
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Email
            </label>
            <input
              required
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="engineer@company.com"
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Password
            </label>
            <input
              required
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {mode === 'login' ? (
              <>
                <LogIn className="h-3.5 w-3.5" />
                <span>{loading ? 'Signing in...' : 'Sign In'}</span>
              </>
            ) : (
              <>
                <UserPlus className="h-3.5 w-3.5" />
                <span>{loading ? 'Creating account...' : 'Create Account'}</span>
              </>
            )}
          </button>
        </form>

        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <p className="text-[11px] font-medium text-[var(--text-secondary)]">
            Quick Demo Sign In by Role
          </p>
          <div className="grid grid-cols-3 gap-2">
            {['Admin', 'Engineer', 'Viewer'].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => handleDemoLogin(r)}
                disabled={loading}
                className="inline-flex items-center justify-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>{r}</span>
              </button>
            ))}
          </div>
          <p className="text-center text-[11px] text-[var(--text-muted)]">
            Admin: full RBAC · Engineer: edit &amp; analyze · Viewer: read-only
          </p>
        </div>
      </div>
    </div>
  );
}
