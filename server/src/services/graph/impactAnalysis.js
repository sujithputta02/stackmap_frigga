/**
 * Deterministic Dependency Graph & Impact Analysis
 *
 * Edge semantics:
 *   sourceServiceId -> targetServiceId means "source depends on target".
 *   When targetServiceId changes, sourceServiceId is potentially affected.
 */

/**
 * Checks if adding an edge (sourceId -> targetId) would create a cycle.
 * A cycle is formed if targetId can already reach sourceId via forward dependencies.
 */
export function wouldCreateCycle(dependencies, sourceId, targetId) {
  const src = String(sourceId);
  const tgt = String(targetId);

  if (src === tgt) return true;

  const forwardAdj = new Map();
  for (const dep of dependencies) {
    const s = String(dep.sourceServiceId);
    const t = String(dep.targetServiceId);
    if (!forwardAdj.has(s)) forwardAdj.set(s, []);
    forwardAdj.get(s).push(t);
  }

  const visited = new Set([tgt]);
  const queue = [tgt];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === src) return true;

    const neighbors = forwardAdj.get(current) || [];
    for (const next of neighbors) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return false;
}

/**
 * Computes direct and transitive (indirect) potentially affected services
 * when `changedServiceId` is modified, using BFS over reverse dependency edges.
 */
export function computeImpactAnalysis({ services, dependencies, changedServiceId }) {
  const targetId = String(changedServiceId);
  const serviceMap = new Map();
  for (const svc of services) {
    serviceMap.set(String(svc._id || svc.id), {
      id: String(svc._id || svc.id),
      name: svc.name,
      criticality: svc.criticality || 'Medium',
      environment: svc.environment || 'Production'
    });
  }

  const changedService = serviceMap.get(targetId);
  if (!changedService) {
    return {
      changedService: { id: targetId, name: 'Unknown Service', criticality: 'Medium' },
      directDependents: [],
      indirectDependents: [],
      totalAffectedCount: 0,
      cycleDetected: false
    };
  }

  // Reverse adjacency: target -> list of { dependentId, dependencyType, description }
  const reverseAdj = new Map();
  for (const dep of dependencies) {
    const src = String(dep.sourceServiceId);
    const tgt = String(dep.targetServiceId);
    if (!serviceMap.has(src) || !serviceMap.has(tgt)) continue;
    if (!reverseAdj.has(tgt)) reverseAdj.set(tgt, []);
    reverseAdj.get(tgt).push({
      dependentId: src,
      dependencyType: dep.dependencyType || 'sync_api',
      description: dep.description || ''
    });
  }

  const directDependents = [];
  const indirectDependents = [];
  const visited = new Set([targetId]);
  let cycleDetected = false;

  // Queue entries: { serviceId, depth, pathIds, pathNames, viaType }
  const queue = [
    {
      serviceId: targetId,
      depth: 0,
      pathIds: [targetId],
      pathNames: [changedService.name],
      viaType: null
    }
  ];

  while (queue.length > 0) {
    const current = queue.shift();
    const inbound = reverseAdj.get(current.serviceId) || [];

    for (const edge of inbound) {
      const depId = edge.dependentId;
      if (current.pathIds.includes(depId)) {
        cycleDetected = true;
        continue;
      }

      if (visited.has(depId)) {
        continue;
      }

      visited.add(depId);
      const depService = serviceMap.get(depId);
      const nextDepth = current.depth + 1;

      // Path is displayed from dependent -> ... -> changedService (A -> B -> C)
      const displayPath = [depService.name, ...current.pathNames];
      const nextPathIds = [depId, ...current.pathIds];

      if (nextDepth === 1) {
        directDependents.push({
          id: depService.id,
          name: depService.name,
          criticality: depService.criticality,
          dependencyType: edge.dependencyType,
          path: displayPath,
          reason: `${depService.name} directly depends on ${changedService.name} (${edge.dependencyType}). Potentially affected.`
        });
      } else {
        const intermediary = current.pathNames[0];
        indirectDependents.push({
          id: depService.id,
          name: depService.name,
          criticality: depService.criticality,
          depth: nextDepth,
          path: displayPath,
          reason: `${depService.name} transitively depends on ${changedService.name} via ${intermediary}. Potentially affected.`
        });
      }

      queue.push({
        serviceId: depId,
        depth: nextDepth,
        pathIds: nextPathIds,
        pathNames: displayPath,
        viaType: edge.dependencyType
      });
    }
  }

  return {
    changedService: {
      id: changedService.id,
      name: changedService.name,
      criticality: changedService.criticality
    },
    directDependents,
    indirectDependents,
    totalAffectedCount: directDependents.length + indirectDependents.length,
    cycleDetected
  };
}
