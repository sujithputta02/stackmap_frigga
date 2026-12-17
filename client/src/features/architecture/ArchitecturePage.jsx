import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ReactFlow,
  Background,
  Controls,
  MarkerType,
  Handle,
  Position,
  useNodesState,
  useEdgesState
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { GitFork, Plus, Trash2, Zap, Network, ArrowRight, Info, GitBranch, Sparkles } from 'lucide-react';
import { api } from '../../lib/api.js';
import { usePageEntrance, usePanelSlide } from '../../hooks/useMotion.js';
import { CriticalityBadge } from '../../components/ui/Badges.jsx';
import { EmptyState, ErrorBanner, LoadingState, ModalDialog } from '../../components/ui/StateViews.jsx';

const CRITICALITY_ACCENTS = {
  Critical: 'border-l-[#d47e83]',
  High: 'border-l-[#d5ae72]',
  Medium: 'border-l-[#80a8d5]',
  Low: 'border-l-[#737d89]'
};

function ServiceNode({ data, selected }) {
  const leftStripe = CRITICALITY_ACCENTS[data.criticality] || CRITICALITY_ACCENTS.Medium;
  const impactStyle =
    data.impactRole === 'changed'
      ? 'ring-1 ring-[var(--accent)] border-[var(--accent)]'
      : data.impactRole === 'direct'
        ? 'ring-1 ring-[#d47e83] border-[#d47e83]'
        : data.impactRole === 'indirect'
          ? 'ring-1 ring-[#d5ae72] border-[#d5ae72]'
          : '';

  return (
    <div
      className={`min-w-[205px] rounded-md border border-[var(--border)] border-l-[3px] bg-[var(--surface)] px-3 py-2.5 transition-colors ${leftStripe} ${
        selected ? 'ring-1 ring-[var(--accent)] border-[var(--accent)]' : impactStyle
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2 !w-2 !border-[#17191d] !bg-[var(--accent)]"
      />
      <div className="flex items-start justify-between gap-2">
        <div className="text-[13px] font-medium text-[var(--text-primary)]">{data.name}</div>
        <CriticalityBadge level={data.criticality} />
      </div>
      <div className="mt-1 font-mono text-[11px] text-[var(--text-secondary)]">
        {data.technology}
      </div>
      <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{data.owner}</div>
      {data.impactRole && (
        <div className="mt-2 rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent)]">
          {data.impactRole === 'changed'
            ? 'TARGET SERVICE'
            : data.impactRole === 'direct'
              ? 'DIRECT DEPENDENT'
              : 'INDIRECT DEPENDENT'}
        </div>
      )}
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-[#17191d] !bg-[var(--accent)]"
      />
    </div>
  );
}

const nodeTypes = { serviceNode: ServiceNode };

export function ArchitecturePage({ activeProjectId }) {
  const [arch, setArch] = useState({ services: [], dependencies: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedServiceId, setSelectedServiceId] = useState(null);
  const [impact, setImpact] = useState(null);
  const [impactLoading, setImpactLoading] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [depType, setDepType] = useState('sync_api');
  const [depDesc, setDepDesc] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [syncOpen, setSyncOpen] = useState(false);
  const [syncRepoUrl, setSyncRepoUrl] = useState('');
  const [syncError, setSyncError] = useState('');
  const [syncing, setSyncing] = useState(false);

  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  const pageRef = usePageEntrance([activeProjectId]);
  const panelRef = usePanelSlide([selectedServiceId]);

  const loadArchitecture = useCallback(async () => {
    if (!activeProjectId) {
      setArch({ services: [], dependencies: [] });
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.getArchitecture(activeProjectId);
      setArch(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeProjectId]);

  useEffect(() => {
    setSelectedServiceId(null);
    setImpact(null);
    loadArchitecture();
  }, [loadArchitecture]);

  useEffect(() => {
    const directIds = new Set((impact?.directDependents || []).map((d) => d.id));
    const indirectIds = new Set((impact?.indirectDependents || []).map((d) => d.id));
    const changedId = impact?.changedService?.id;

    setNodes((prevNodes) => {
      const prevMap = new Map(prevNodes.map((n) => [n.id, n]));
      return arch.services.map((svc, idx) => {
        const existing = prevMap.get(svc._id);
        const hasPos = svc.position && (svc.position.x !== 0 || svc.position.y !== 0);
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        let impactRole = null;
        if (changedId === svc._id) impactRole = 'changed';
        else if (directIds.has(svc._id)) impactRole = 'direct';
        else if (indirectIds.has(svc._id)) impactRole = 'indirect';

        return {
          ...(existing || {}),
          id: svc._id,
          type: 'serviceNode',
          position: existing?.position || (hasPos ? svc.position : { x: 80 + col * 290, y: 60 + row * 160 }),
          data: { ...svc, impactRole }
        };
      });
    });

    const affectedSet = new Set([changedId, ...directIds, ...indirectIds].filter(Boolean));
    const mappedEdges = arch.dependencies.map((dep) => {
      const isDirect = directIds.has(dep.sourceServiceId) && dep.targetServiceId === changedId;
      const isIndirect =
        !isDirect &&
        Boolean(changedId) &&
        affectedSet.has(dep.sourceServiceId) &&
        affectedSet.has(dep.targetServiceId);
      const isHighlighted = isDirect || isIndirect;
      const strokeColor = isDirect ? '#d47e83' : isIndirect ? '#8b9cf7' : '#4a5260';
      return {
        id: dep._id,
        source: dep.sourceServiceId,
        target: dep.targetServiceId,
        label: dep.dependencyType,
        type: 'smoothstep',
        animated: isHighlighted,
        style: {
          stroke: strokeColor,
          strokeWidth: isHighlighted ? 1.8 : 1.25
        },
        labelStyle: { fill: '#a1a8b3', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' },
        labelBgStyle: { fill: '#17191d', fillOpacity: 0.92 },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: strokeColor
        }
      };
    });

    setEdges(mappedEdges);
  }, [arch, impact, setNodes, setEdges]);

  const selectedService = useMemo(
    () => arch.services.find((s) => s._id === selectedServiceId) || null,
    [arch.services, selectedServiceId]
  );

  const selectedDependencies = useMemo(() => {
    if (!selectedServiceId) return { outbound: [], inbound: [] };
    const svcMap = new Map(arch.services.map((s) => [s._id, s]));
    return {
      outbound: arch.dependencies
        .filter((d) => d.sourceServiceId === selectedServiceId)
        .map((d) => ({ ...d, target: svcMap.get(d.targetServiceId) })),
      inbound: arch.dependencies
        .filter((d) => d.targetServiceId === selectedServiceId)
        .map((d) => ({ ...d, source: svcMap.get(d.sourceServiceId) }))
    };
  }, [arch, selectedServiceId]);

  const handleRunImpact = async (serviceId) => {
    setImpactLoading(true);
    try {
      const res = await api.getServiceImpact(serviceId);
      setImpact(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setImpactLoading(false);
    }
  };

  function wouldCreateCycleClient(deps, src, tgt) {
    if (src === tgt) return true;
    const adj = new Map();
    for (const d of deps) {
      if (!adj.has(d.sourceServiceId)) adj.set(d.sourceServiceId, []);
      adj.get(d.sourceServiceId).push(d.targetServiceId);
    }
    const visited = new Set([tgt]);
    const queue = [tgt];
    while (queue.length > 0) {
      const curr = queue.shift();
      if (curr === src) return true;
      for (const next of adj.get(curr) || []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return false;
  }

  const handleCreateDependency = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!sourceId || !targetId) {
      setFormError('Select both source and target services.');
      return;
    }
    if (sourceId === targetId) {
      setFormError('A service cannot depend on itself. Choose two different services.');
      return;
    }
    const isDuplicate = arch.dependencies.some(
      (d) => d.sourceServiceId === sourceId && d.targetServiceId === targetId
    );
    if (isDuplicate) {
      const srcName = arch.services.find((s) => s._id === sourceId)?.name || 'Source';
      const tgtName = arch.services.find((s) => s._id === targetId)?.name || 'Target';
      setFormError(`${srcName} already depends on ${tgtName}.`);
      return;
    }
    if (wouldCreateCycleClient(arch.dependencies, sourceId, targetId)) {
      const srcName = arch.services.find((s) => s._id === sourceId)?.name || 'Source';
      const tgtName = arch.services.find((s) => s._id === targetId)?.name || 'Target';
      setFormError(`Adding ${srcName} → ${tgtName} would create a dependency cycle.`);
      return;
    }
    setSubmitting(true);
    try {
      await api.createDependency(activeProjectId, {
        sourceServiceId: sourceId,
        targetServiceId: targetId,
        dependencyType: depType,
        description: depDesc
      });
      setAddOpen(false);
      setDepDesc('');
      await loadArchitecture();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteDependency = async (depId) => {
    try {
      await api.deleteDependency(depId);
      setImpact(null);
      await loadArchitecture();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSyncGitHub = async (e) => {
    e.preventDefault();
    if (!syncRepoUrl.trim()) {
      setSyncError('Enter a valid public GitHub repository URL.');
      return;
    }
    setSyncing(true);
    setSyncError('');
    try {
      await api.syncProjectFromGitHub(activeProjectId, syncRepoUrl.trim());
      setSyncOpen(false);
      setSyncRepoUrl('');
      setSelectedServiceId(null);
      setImpact(null);
      await loadArchitecture();
    } catch (err) {
      setSyncError(err.message);
    } finally {
      setSyncing(false);
    }
  };

  if (!activeProjectId) {
    return (
      <EmptyState
        icon={Network}
        title="No Project Selected"
        description="Select or create a project to view its interactive architecture graph."
      />
    );
  }

  if (loading) return <LoadingState label="Loading architecture graph..." />;

  return (
    <div ref={pageRef} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-[var(--text-primary)]">
            Architecture Explorer
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Edge semantics: <span className="font-mono text-[var(--text-primary)]">A → B</span>{' '}
            means Service A depends on Service B.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSyncError('');
              setSyncOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            <GitBranch className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Sync GitHub</span>
          </button>
          <button
            type="button"
            onClick={() => {
            setFormError('');
            let defaultSrc = arch.services[0]?._id || '';
            let defaultTgt = arch.services[1]?._id || '';
            outer: for (const s of arch.services) {
              for (const t of arch.services) {
                if (s._id === t._id) continue;
                const dup = arch.dependencies.some(
                  (d) => d.sourceServiceId === s._id && d.targetServiceId === t._id
                );
                if (!dup && !wouldCreateCycleClient(arch.dependencies, s._id, t._id)) {
                  defaultSrc = s._id;
                  defaultTgt = t._id;
                  break outer;
                }
              }
            }
            setSourceId(defaultSrc);
            setTargetId(defaultTgt);
            setAddOpen(true);
          }}
          disabled={arch.services.length < 2}
          className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[#14161a] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
            <span>Add Dependency</span>
          </button>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError('')} />

      {arch.services.length === 0 ? (
        <EmptyState
          icon={Network}
          title="No services in this project"
          description="Add services in the Services Registry first, then connect dependencies here."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <div className="relative h-[460px] min-w-0 overflow-hidden rounded-md border border-[var(--border)] bg-[#14161a] sm:h-[580px]">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              nodeTypes={nodeTypes}
              onNodeClick={(_, node) => {
                setSelectedServiceId(node.id);
                setImpact(null);
              }}
              fitView
            >
              <Background color="#272c33" gap={20} size={1} />
              <Controls />
            </ReactFlow>

            <div className="pointer-events-none absolute bottom-3 left-14 flex flex-wrap gap-3 rounded border border-[var(--border)] bg-[var(--surface)]/95 px-2.5 py-1 text-[11px] text-[var(--text-secondary)]">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#d47e83]" /> Critical
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#d5ae72]" /> High
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#80a8d5]" /> Medium
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#737d89]" /> Low
              </span>
            </div>
          </div>

          <aside
            ref={panelRef}
            aria-live="polite"
            className="min-w-0 max-h-[580px] overflow-y-auto rounded-md border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            {!selectedService ? (
              <div className="flex h-full flex-col items-center justify-center py-12 text-center text-[var(--text-muted)]">
                <Info className="mb-2 h-5 w-5" />
                <p className="text-xs font-medium text-[var(--text-primary)]">
                  Select a service node
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Inspect dependencies or run deterministic impact analysis.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-medium text-[var(--text-primary)]">
                      {selectedService.name}
                    </h2>
                    <CriticalityBadge level={selectedService.criticality} />
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {selectedService.description}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                    <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-1.5 py-0.5">
                      {selectedService.technology}
                    </span>
                    <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-1.5 py-0.5">
                      {selectedService.environment}
                    </span>
                    <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-1.5 py-0.5">
                      {selectedService.owner}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleRunImpact(selectedService._id)}
                  disabled={impactLoading}
                  className="flex w-full items-center justify-center gap-1.5 rounded bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[#14161a] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span>
                    {impactLoading ? 'Calculating Impact...' : 'Analyze Potential Impact'}
                  </span>
                </button>

                {impact && (
                  <div className="space-y-2.5 rounded border border-[var(--accent)]/40 bg-[var(--accent)]/8 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-medium text-[var(--accent)]">
                        DETERMINISTIC IMPACT ({impact.totalAffectedCount} AFFECTED)
                      </span>
                      <span className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                        {impact.totalAffectedCount === 0
                          ? 'Isolated'
                          : impact.totalAffectedCount >= 3
                          ? 'Wide Blast Radius'
                          : 'Localized'}
                      </span>
                    </div>

                    <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      Traversed saved MongoDB edges (<span className="font-mono">A → B</span>) via
                      reverse BFS from <span className="font-medium text-[var(--text-primary)]">{selectedService.name}</span>:
                      {' '}{impact.directDependents.length} direct, {impact.indirectDependents.length} indirect dependent(s).
                    </p>

                    {impact.totalAffectedCount === 0 ? (
                      <div className="rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2.5 text-[11px] text-[var(--text-secondary)]">
                        No downstream services depend on <span className="font-medium text-[var(--text-primary)]">{selectedService.name}</span>.
                        {selectedDependencies.outbound.length > 0
                          ? ` It is an entry/leaf consumer that depends on ${selectedDependencies.outbound.length} upstream service(s).`
                          : ' Add dependency edges or sync a multi-service repository to trace downstream impact.'}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {impact.directDependents.map((d) => (
                          <div
                            key={d.id}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[#d47e83]">Direct: {d.name}</span>
                              {d.criticality && (
                                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                  {d.criticality}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                              {d.reason || `Directly depends on ${selectedService.name}`}
                            </p>
                            <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                              {d.path.join(' → ')}
                            </div>
                          </div>
                        ))}
                        {impact.indirectDependents.map((d) => (
                          <div
                            key={d.id}
                            className="rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[#d5ae72]">
                                Indirect (depth {d.depth}): {d.name}
                              </span>
                              {d.criticality && (
                                <span className="font-mono text-[10px] text-[var(--text-muted)]">
                                  {d.criticality}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                              {d.reason || `Transitively affected (${d.depth} hops)`}
                            </p>
                            <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                              {d.path.join(' → ')}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <Link
                      to={`/analysis?serviceId=${encodeURIComponent(selectedService._id)}`}
                      className="flex w-full items-center justify-center gap-1.5 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]/60 hover:bg-[var(--surface-hover)]"
                    >
                      <Sparkles className="h-3 w-3 text-[var(--accent)]" />
                      <span>Create Change Assessment for {selectedService.name}</span>
                    </Link>
                  </div>
                )}

                <div className="border-t border-[var(--border-subtle)] pt-3">
                  <h3 className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Depends On ({selectedDependencies.outbound.length})
                  </h3>
                  {selectedDependencies.outbound.length === 0 ? (
                    <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                      No outbound dependencies.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-1">
                      {selectedDependencies.outbound.map((d) => (
                        <li
                          key={d._id}
                          className="flex items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                        >
                          <span className="flex items-center gap-1.5 text-[var(--text-primary)]">
                            <ArrowRight className="h-3 w-3 text-[var(--accent)]" />
                            {d.target?.name || 'Unknown'}
                            <span className="font-mono text-[10px] text-[var(--text-muted)]">
                              ({d.dependencyType})
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDeleteDependency(d._id)}
                            className="text-[var(--text-muted)] hover:text-[#d47e83]"
                            title="Remove dependency"
                            aria-label={`Remove dependency on ${d.target?.name || 'service'}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="border-t border-[var(--border-subtle)] pt-3">
                  <h3 className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Used By ({selectedDependencies.inbound.length})
                  </h3>
                  {selectedDependencies.inbound.length === 0 ? (
                    <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                      No inbound dependents.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-1">
                      {selectedDependencies.inbound.map((d) => (
                        <li
                          key={d._id}
                          className="flex items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <span>{d.source?.name || 'Unknown'}</span>
                          <span className="font-mono text-[10px] text-[var(--text-muted)]">
                            {d.dependencyType}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </aside>
        </div>
      )}

      <ModalDialog
        open={addOpen}
        title="Add Service Dependency"
        description="Define a directed dependency: Source Service depends on Target Service (Source → Target)."
        onClose={() => setAddOpen(false)}
      >
        <form onSubmit={handleCreateDependency} className="space-y-3.5">
          <ErrorBanner message={formError} />
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Source Service (Consumer)
            </label>
            <select
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
            >
              {arch.services.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Target Service (Provider / Dependency)
            </label>
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
            >
              {arch.services.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Dependency Type
            </label>
            <select
              value={depType}
              onChange={(e) => setDepType(e.target.value)}
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
            >
              <option value="sync_api">Synchronous API (REST/gRPC)</option>
              <option value="async_event">Async Event / Queue</option>
              <option value="database">Database / Storage</option>
              <option value="auth">Authentication / Identity</option>
              <option value="library">Shared Library</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Description (Optional)
            </label>
            <input
              type="text"
              value={depDesc}
              onChange={(e) => setDepDesc(e.target.value)}
              placeholder="e.g., Validates JWT tokens on checkout"
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--text-primary)]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="rounded border border-[var(--border)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[#14161a] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              <GitFork className="h-3.5 w-3.5" />
              <span>{submitting ? 'Saving...' : 'Create Dependency'}</span>
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={syncOpen}
        title="Sync Architecture from GitHub"
        description="Inspect a GitHub repository to auto-detect services, dependencies, tech stack, commits/releases, and README."
        onClose={() => setSyncOpen(false)}
      >
        <form onSubmit={handleSyncGitHub} className="space-y-3.5">
          <ErrorBanner message={syncError} />
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              GitHub Repository URL *
            </label>
            <input
              required
              type="url"
              value={syncRepoUrl}
              onChange={(e) => setSyncRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repo"
              className="mt-1 w-full rounded border border-[var(--border)] bg-[var(--background)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSyncOpen(false)}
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
              <span>{syncing ? 'Scanning Repo...' : 'Sync Repository'}</span>
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
