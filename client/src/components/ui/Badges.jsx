import React from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Info,
  RotateCcw,
  ShieldAlert,
  HelpCircle
} from 'lucide-react';

export function CriticalityBadge({ level }) {
  const map = {
    Critical: {
      cls: 'bg-[#d47e83]/12 text-[#d47e83] border-[#d47e83]/35',
      icon: AlertOctagon
    },
    High: {
      cls: 'bg-[#d5ae72]/12 text-[#d5ae72] border-[#d5ae72]/35',
      icon: AlertTriangle
    },
    Medium: {
      cls: 'bg-[#80a8d5]/12 text-[#80a8d5] border-[#80a8d5]/35',
      icon: Info
    },
    Low: {
      cls: 'bg-[#23272e] text-[#a1a8b3] border-[#30353d]',
      icon: CircleDot
    }
  };
  const cfg = map[level] || map.Medium;
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${cfg.cls}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{level || 'Medium'}</span>
    </span>
  );
}

export function SeverityBadge({ severity }) {
  const normalized = (severity || 'low').toLowerCase();
  const map = {
    high: {
      label: 'High Risk',
      cls: 'bg-[#d47e83]/12 text-[#d47e83] border-[#d47e83]/35',
      icon: ShieldAlert
    },
    medium: {
      label: 'Medium Risk',
      cls: 'bg-[#d5ae72]/12 text-[#d5ae72] border-[#d5ae72]/35',
      icon: AlertTriangle
    },
    low: {
      label: 'Low Risk',
      cls: 'bg-[#78b99a]/12 text-[#78b99a] border-[#78b99a]/35',
      icon: Info
    },
    unknown: {
      label: 'Unknown',
      cls: 'bg-[#23272e] text-[#a1a8b3] border-[#30353d]',
      icon: HelpCircle
    }
  };
  const cfg = map[normalized] || map.unknown;
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${cfg.cls}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{cfg.label}</span>
    </span>
  );
}

export function FindingStatusBadge({ status }) {
  const map = {
    Open: {
      cls: 'bg-[#d5ae72]/12 text-[#d5ae72] border-[#d5ae72]/35',
      icon: CircleDot
    },
    Accepted: {
      cls: 'bg-[#80a8d5]/12 text-[#80a8d5] border-[#80a8d5]/35',
      icon: Info
    },
    Resolved: {
      cls: 'bg-[#78b99a]/12 text-[#78b99a] border-[#78b99a]/35',
      icon: CheckCircle2
    }
  };
  const cfg = map[status] || map.Open;
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${cfg.cls}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{status}</span>
    </span>
  );
}

export function OutcomeBadge({ outcome }) {
  const map = {
    Success: {
      cls: 'bg-[#78b99a]/12 text-[#78b99a] border-[#78b99a]/35',
      icon: CheckCircle2
    },
    Failed: {
      cls: 'bg-[#d47e83]/12 text-[#d47e83] border-[#d47e83]/35',
      icon: AlertOctagon
    },
    'Rolled Back': {
      cls: 'bg-[#d5ae72]/12 text-[#d5ae72] border-[#d5ae72]/35',
      icon: RotateCcw
    },
    Unknown: {
      cls: 'bg-[#23272e] text-[#a1a8b3] border-[#30353d]',
      icon: HelpCircle
    }
  };
  const cfg = map[outcome] || map.Unknown;
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${cfg.cls}`}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span>{outcome}</span>
    </span>
  );
}
