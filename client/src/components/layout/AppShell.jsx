import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Network,
  Boxes,
  Sparkles,
  BookOpen,
  History,
  Settings,
  Menu,
  X,
  Database,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  LogOut
} from 'lucide-react';
import { useSidebarStagger } from '../../hooks/useMotion.js';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/architecture', label: 'Architecture Explorer', icon: Network },
  { to: '/services', label: 'Services', icon: Boxes },
  { to: '/analysis', label: 'Change Analysis', icon: Sparkles },
  { to: '/knowledge', label: 'Knowledge Hub', icon: BookOpen },
  { to: '/deployments', label: 'Deployment History', icon: History },
  { to: '/settings', label: 'Settings', icon: Settings }
];

const ROUTE_TITLES = {
  '/': 'Overview',
  '/architecture': 'Architecture Explorer',
  '/services': 'Service Registry',
  '/analysis': 'Change Analysis',
  '/knowledge': 'Knowledge Hub',
  '/deployments': 'Deployment History',
  '/settings': 'Settings'
};

export function AppShell({
  projects,
  activeProjectId,
  onSelectProject,
  onLoadDemo,
  demoLoading,
  health,
  user,
  onLogout,
  children
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');

  const location = useLocation();
  const navigate = useNavigate();
  const navRef = useSidebarStagger();

  const activeProject = projects.find((p) => p._id === activeProjectId);
  const baseRoute = '/' + (location.pathname.split('/')[1] || '');
  const pageTitle = ROUTE_TITLES[baseRoute] || 'StackMap';

  useEffect(() => {
    function onKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
        setCmdQuery('');
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const filteredCmdItems = NAV_ITEMS.filter((item) =>
    item.label.toLowerCase().includes(cmdQuery.trim().toLowerCase())
  );

  const sidebarContent = (isMobile = false) => {
    const isCompact = !isMobile && collapsed;
    return (
      <div className="flex h-full flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--sidebar)]">
        <div>
          {/* Wordmark + collapse button */}
          <div className="flex h-12 items-center justify-between border-b border-[var(--border-subtle)] px-3">
            <div className="flex items-center gap-2 overflow-hidden">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--accent)]">
                <Network className="h-4 w-4" />
              </div>
              {!isCompact && (
                <span className="truncate text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                  StackMap
                </span>
              )}
            </div>
            {!isMobile && (
              <button
                type="button"
                onClick={() => setCollapsed((c) => !c)}
                className="rounded p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                title={isCompact ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-label={isCompact ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {isCompact ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
            )}
          </div>

          {/* Project selector inside sidebar */}
          {!isCompact && (
            <div className="border-b border-[var(--border-subtle)] px-3 py-2.5">
              <label
                htmlFor={isMobile ? 'mobile-project-select' : 'sidebar-project-select'}
                className="block text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]"
              >
                Workspace Project
              </label>
              <select
                id={isMobile ? 'mobile-project-select' : 'sidebar-project-select'}
                value={activeProjectId || ''}
                onChange={(e) => onSelectProject(e.target.value)}
                className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-hidden"
              >
                {projects.length === 0 && <option value="">No projects yet</option>}
                {projects.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name} {p.isDemo ? '(Demo)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Navigation links */}
          <nav
            ref={isMobile ? undefined : navRef}
            className="space-y-0.5 px-2 py-3"
            aria-label="Main navigation"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  data-animate="nav-item"
                  title={isCompact ? item.label : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `group flex items-center gap-2.5 rounded px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
                      isCompact ? 'justify-center' : ''
                    } ${
                      isActive
                        ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]'
                        }`}
                      />
                      {!isCompact && <span className="truncate">{item.label}</span>}
                    </>
                  )}
                </NavLink>
              );
            })}
          </nav>
        </div>

        {/* Footer status */}
        <div className="border-t border-[var(--border-subtle)] p-3">
          {isCompact ? (
            <div
              className="flex justify-center"
              title={health?.aiConfigured ? 'Gemini Ready' : 'Deterministic Mode'}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.aiConfigured ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
                }`}
              />
            </div>
          ) : (
            <div className="space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between text-[var(--text-secondary)]">
                <span>Analysis Engine</span>
                <span
                  className={`inline-flex items-center gap-1.5 font-medium ${
                    health?.aiConfigured ? 'text-[var(--success)]' : 'text-[var(--warning)]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      health?.aiConfigured ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
                    }`}
                  />
                  {health?.aiConfigured
                    ? health.aiProvider === 'openrouter'
                      ? 'OpenRouter Ready'
                      : 'Gemini Ready'
                    : 'Deterministic'}
                </span>
              </div>
              <div className="flex items-center justify-between text-[var(--text-secondary)]">
                <span className="truncate font-medium text-[var(--text-primary)]">
                  {user?.name || 'Workspace User'}
                </span>
                <span className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
                  {user?.role || 'Engineer'}
                </span>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--surface)] py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <LogOut className="h-3 w-3" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-[var(--background)] text-[var(--text-primary)]">
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden shrink-0 transition-[width] duration-200 ease-out lg:block ${
          collapsed ? 'w-14' : 'w-56'
        }`}
      >
        <div className={`fixed inset-y-0 left-0 z-20 ${collapsed ? 'w-14' : 'w-56'} transition-[width] duration-200 ease-out`}>
          {sidebarContent(false)}
        </div>
      </aside>

      {/* Mobile sidebar drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/65" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 w-60">{sidebarContent(true)}</div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="relative z-10 m-3 h-8 w-8 rounded border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--text-secondary)]"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-12 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--background)]/95 px-4 backdrop-blur-xs lg:px-6">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded border border-[var(--border)] bg-[var(--surface)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs">
              <span className="text-[var(--text-muted)]">
                {activeProject ? activeProject.name : 'StackMap'}
              </span>
              <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span className="font-medium text-[var(--text-primary)]">{pageTitle}</span>
            </nav>

            {activeProject?.isDemo && (
              <span className="hidden sm:inline-flex rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                DEMO
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCmdQuery('');
                setCmdOpen(true);
              }}
              className="hidden sm:inline-flex items-center gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              title="Open command launcher (⌘K)"
            >
              <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>Jump to...</span>
              <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--sidebar)] px-1 font-mono text-[10px] text-[var(--text-muted)]">
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              onClick={onLoadDemo}
              disabled={demoLoading}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]/60 hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              <Database className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>{demoLoading ? 'Seeding...' : 'Load Demo Data'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-5 lg:px-7 lg:py-6">{children}</main>
      </div>

      {/* Raycast/Linear Command Launcher (⌘K) */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-24 p-4"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
              <Search className="h-4 w-4 text-[var(--text-muted)]" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Navigate to screen..."
                className="w-full bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-hidden"
              />
              <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                ESC
              </kbd>
            </div>
            <div className="max-h-64 overflow-y-auto p-1.5">
              {filteredCmdItems.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
                  No matching views.
                </div>
              ) : (
                filteredCmdItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.to}
                      type="button"
                      onClick={() => {
                        navigate(item.to);
                        setCmdOpen(false);
                      }}
                      className="flex w-full items-center gap-2.5 rounded px-3 py-2 text-left text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <Icon className="h-4 w-4 text-[var(--accent)]" />
                      <span>{item.label}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
