import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Boxes,
  FolderGit2,
  GitFork,
  Sparkles,
  BookOpen,
  History,
  ArrowRight,
  AlertTriangle
} from 'lucide-react';
import { api } from '../../lib/api.js';
import { usePageEntrance, useStaggerCards } from '../../hooks/useMotion.js';
import { CriticalityBadge, OutcomeBadge, SeverityBadge } from '../../components/ui/Badges.jsx';
import { MetricCard } from '../../components/ui/MetricCard.jsx';
import { EmptyState, ErrorBanner, LoadingState } from '../../components/ui/StateViews.jsx';

function buildDailySeries(records, dateKey, days = 7) {
  const counts = new Map();
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86_400_000);
    counts.set(d.toISOString().slice(0, 10), 0);
  }

  for (const rec of records || []) {
    const raw = rec[dateKey];
    if (!raw) continue;
    const key = new Date(raw).toISOString().slice(0, 10);
    if (counts.has(key)) {
      counts.set(key, counts.get(key) + 1);
    }
  }

  return Array.from(counts.entries()).map(([date, value]) => ({ date, value }));
}

export function OverviewPage({ activeProjectId, onLoadDemo, projects }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const pageRef = usePageEntrance([activeProjectId]);
  const cardsRef = useStaggerCards('[data-animate="card"]', [data]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const res = await api.getDashboard(activeProjectId || undefined);
        if (!cancelled) setData(res);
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
  }, [activeProjectId]);

  const assessmentSeries = useMemo(
    () => buildDailySeries(data?.recentAssessments, 'createdAt', 7),
    [data?.recentAssessments]
  );

  if (loading) return <LoadingState label="Loading workspace overview..." />;
  if (error) return <ErrorBanner message={error} />;

  if (!projects.length) {
    return (
      <div ref={pageRef}>
        <EmptyState
          icon={FolderGit2}
          title="Welcome to StackMap"
          description="Create a project in Settings or load the Acme Commerce Demo workspace to explore architecture mapping, dependency impact, and AI-assisted change analysis."
          action={
            <div className="flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={onLoadDemo}
                className="rounded bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)]"
              >
                Load Acme Commerce Demo
              </button>
              <Link
                to="/settings"
                className="rounded border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                Create Project
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  const activeProject = projects.find((p) => p._id === activeProjectId);
  const sev = data?.findingsBySeverity || { high: 0, medium: 0, low: 0 };
  const statusCounts = data?.findingsByStatus || { Open: 0, Accepted: 0, Resolved: 0 };

  return (
    <div ref={pageRef} className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
            {activeProject?.name || 'Workspace Overview'}
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            {activeProject?.description || 'Centralized service architecture and change intelligence.'}
          </p>
        </div>
        {activeProject?.teamLabel && (
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            {activeProject.teamLabel}
          </span>
        )}
      </div>

      {/* Compact Metric Row */}
      <div ref={cardsRef} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label="Projects"
          value={data?.totals?.projects ?? 0}
          subtitle="Active in MongoDB"
          icon={FolderGit2}
        />
        <MetricCard
          label="Services"
          value={data?.totals?.services ?? 0}
          subtitle="Registered components"
          icon={Boxes}
        />
        <MetricCard
          label="Dependencies"
          value={data?.totals?.dependencies ?? 0}
          subtitle="Directed edges (A → B)"
          icon={GitFork}
        />
        <MetricCard
          label="Assessments"
          value={data?.totals?.assessments ?? 0}
          subtitle="7-day activity (scrub to inspect)"
          data={assessmentSeries}
          color="#8b9cf7"
          chartHeight={36}
          icon={Sparkles}
        />
      </div>

      {/* Findings & Documentation Attention */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-[var(--text-primary)]">
              Findings by Severity & Status
            </h2>
            <Link
              to="/analysis"
              className="inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:text-[var(--accent-hover)]"
            >
              <span>Change Analysis</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-3 divide-x divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
            <div className="p-3">
              <div className="text-[11px] font-medium text-[#d47e83]">High</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[var(--text-primary)]">
                {sev.high}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] font-medium text-[#d5ae72]">Medium</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[var(--text-primary)]">
                {sev.medium}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] font-medium text-[#78b99a]">Low</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[var(--text-primary)]">
                {sev.low}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-5 text-xs text-[var(--text-secondary)]">
            <span>
              Open: <strong className="font-mono text-[var(--text-primary)]">{statusCounts.Open}</strong>
            </span>
            <span>
              Accepted:{' '}
              <strong className="font-mono text-[var(--text-primary)]">{statusCounts.Accepted}</strong>
            </span>
            <span>
              Resolved:{' '}
              <strong className="font-mono text-[var(--text-primary)]">{statusCounts.Resolved}</strong>
            </span>
          </div>
        </section>

        <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
              <BookOpen className="h-4 w-4 text-[var(--text-muted)]" />
              <span>Documentation Attention</span>
            </h2>
            <Link
              to="/knowledge"
              className="inline-flex items-center gap-1 text-xs text-[var(--accent)] hover:text-[var(--accent-hover)]"
            >
              <span>Knowledge Hub</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {!data?.servicesWithIncompleteDocs?.length ? (
            <p className="text-xs text-[var(--text-secondary)]">
              All services in this project have recently reviewed runbooks.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
              {data.servicesWithIncompleteDocs.slice(0, 5).map((item) => (
                <li
                  key={item.serviceId}
                  className="flex items-center justify-between px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 text-[#d5ae72]" />
                    <Link
                      to={`/services/${item.serviceId}`}
                      className="font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                    >
                      {item.name}
                    </Link>
                    <CriticalityBadge level={item.criticality} />
                  </div>
                  <span className="font-mono text-[11px] text-[#d5ae72]">{item.issue}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent Assessments & Deployments */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-[var(--text-primary)]">
              Recent Change Assessments
            </h2>
            <Link
              to="/analysis"
              className="text-xs text-[var(--accent)] hover:text-[var(--accent-hover)]"
            >
              New Assessment
            </Link>
          </div>
          {!data?.recentAssessments?.length ? (
            <p className="text-xs text-[var(--text-secondary)]">No change assessments recorded yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
              {data.recentAssessments.map((a) => (
                <Link
                  key={a._id}
                  to={`/analysis/${a._id}`}
                  className="flex items-center justify-between px-3.5 py-2.5 transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <div className="min-w-0 pr-3">
                    <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {a.title}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                      {a.changedServiceId?.name || 'Service'} ·{' '}
                      {a.impactResult?.totalAffectedCount ?? 0} potentially affected
                    </div>
                  </div>
                  <SeverityBadge severity={a.overallRisk} />
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
              <History className="h-4 w-4 text-[var(--text-muted)]" />
              <span>Recent Deployment Records</span>
            </h2>
            <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
              MANUAL RECORDS
            </span>
          </div>
          {!data?.recentDeployments?.length ? (
            <p className="text-xs text-[var(--text-secondary)]">No deployment records logged yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded-md border border-[var(--border-subtle)] bg-[var(--surface)]">
              {data.recentDeployments.map((d) => (
                <div key={d._id} className="flex items-center justify-between px-3.5 py-2.5">
                  <div className="min-w-0 pr-3">
                    <div className="text-xs font-medium text-[var(--text-primary)]">
                      {d.serviceId?.name || 'Service'}{' '}
                      <span className="font-mono text-[11px] text-[var(--accent)]">
                        {d.version}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                      {d.environment} · {new Date(d.deployedAt).toLocaleDateString()}
                    </div>
                  </div>
                  <OutcomeBadge outcome={d.outcome} />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
