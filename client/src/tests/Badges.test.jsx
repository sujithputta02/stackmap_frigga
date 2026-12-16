import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CriticalityBadge, SeverityBadge, FindingStatusBadge, OutcomeBadge } from '../components/ui/Badges.jsx';

describe('StackMap UI Badges', () => {
  it('renders criticality, severity, status, and outcome labels with accessible text', () => {
    render(
      <div>
        <CriticalityBadge level="Critical" />
        <SeverityBadge severity="high" />
        <FindingStatusBadge status="Resolved" />
        <OutcomeBadge outcome="Rolled Back" />
      </div>
    );

    expect(screen.getByText('Critical')).toBeInTheDocument();
    expect(screen.getByText('High Risk')).toBeInTheDocument();
    expect(screen.getByText('Resolved')).toBeInTheDocument();
    expect(screen.getByText('Rolled Back')).toBeInTheDocument();
  });
});
