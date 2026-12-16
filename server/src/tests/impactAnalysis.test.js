import { describe, it, expect } from 'vitest';
import { computeImpactAnalysis, wouldCreateCycle } from '../services/graph/impactAnalysis.js';

describe('Graph Impact Analysis & Cycle Detection', () => {
  const services = [
    { _id: 'A', name: 'Storefront', criticality: 'High' },
    { _id: 'B', name: 'Order Service', criticality: 'Critical' },
    { _id: 'C', name: 'Identity Service', criticality: 'Critical' },
    { _id: 'D', name: 'Notification Service', criticality: 'Medium' },
    { _id: 'E', name: 'Standalone Worker', criticality: 'Low' }
  ];

  // Semantics: source depends on target (A -> B means A depends on B)
  const dependencies = [
    { sourceServiceId: 'A', targetServiceId: 'B', dependencyType: 'sync_api' },
    { sourceServiceId: 'B', targetServiceId: 'C', dependencyType: 'auth' },
    { sourceServiceId: 'D', targetServiceId: 'C', dependencyType: 'auth' }
  ];

  it('identifies direct and indirect dependents with exact paths', () => {
    const result = computeImpactAnalysis({
      services,
      dependencies,
      changedServiceId: 'C'
    });

    expect(result.changedService.name).toBe('Identity Service');
    expect(result.directDependents.map((d) => d.name).sort()).toEqual([
      'Notification Service',
      'Order Service'
    ]);
    expect(result.indirectDependents.map((d) => d.name)).toEqual(['Storefront']);

    const storefront = result.indirectDependents[0];
    expect(storefront.path).toEqual(['Storefront', 'Order Service', 'Identity Service']);
    expect(storefront.depth).toBe(2);
    expect(result.totalAffectedCount).toBe(3);
  });

  it('handles disconnected services with zero affected dependents', () => {
    const result = computeImpactAnalysis({
      services,
      dependencies,
      changedServiceId: 'E'
    });
    expect(result.totalAffectedCount).toBe(0);
    expect(result.directDependents).toEqual([]);
    expect(result.indirectDependents).toEqual([]);
  });

  it('detects potential cycles before edge creation', () => {
    // Self-dependency
    expect(wouldCreateCycle(dependencies, 'A', 'A')).toBe(true);
    // C -> A would create C -> A -> B -> C cycle
    expect(wouldCreateCycle(dependencies, 'C', 'A')).toBe(true);
    // A -> D is safe (no path from D to A)
    expect(wouldCreateCycle(dependencies, 'A', 'D')).toBe(false);
  });

  it('handles pre-existing cyclic data safely without infinite loops', () => {
    const cyclicDeps = [
      { sourceServiceId: 'A', targetServiceId: 'B', dependencyType: 'sync_api' },
      { sourceServiceId: 'B', targetServiceId: 'C', dependencyType: 'sync_api' },
      { sourceServiceId: 'C', targetServiceId: 'A', dependencyType: 'sync_api' }
    ];

    const result = computeImpactAnalysis({
      services,
      dependencies: cyclicDeps,
      changedServiceId: 'C'
    });

    expect(result.cycleDetected).toBe(true);
    expect(result.totalAffectedCount).toBe(2);
  });
});
