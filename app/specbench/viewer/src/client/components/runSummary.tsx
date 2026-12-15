/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { categorizeScenarios, SECTION_DEFS, StatusBadge } from './scenarioCategories.tsx';

export interface RunScenario {
  slug: string
  status: string
  hasIssues: boolean
}

export interface Run {
  sourceId?: string
  sourceLabel?: string
  publicationBlockedReason?: string | null
  runId: string
  scenarioCount: number
  status: string
  scenarios: RunScenario[]
  createdAt: string | null
  displayName?: string
  notes?: string
  totalDurationSeconds: number | null
  /** The capture's recorded origin: its source and mounted extensions (the capture profile). */
  origin?: { sourceId: string; label: string; extensions: string[]; state: string } | null
}

const COLUMN_LABELS: Record<string, string> = { failing: 'Fail', 'passing-issues': 'Issues', passing: 'Pass', 'not-run': 'Skip' };

export function RunStatusBadge({ run }: { run: Run }) {
  return <StatusBadge status={run.status} hasIssues={run.scenarios.some(scenario => scenario.hasIssues)} />;
}

/** Fail / Issues / Pass / Skip counts; `columns` lines them up under `RunCountHeadings` on wide screens. */
export function RunCounts({ run, columns }: { run: Run; columns: string }) {
  const sections = categorizeScenarios(run.scenarios, s => s.status === 'failed', s => s.hasIssues, undefined, s => s.status === 'skipped');
  return <span className={`flex gap-2 text-xs tabular-nums ${columns}`}>
    {sections.map(({ key, label, color, items }) => <span key={key} title={label} className={`font-medium ${items.length ? color : 'text-neutral-300'}`}>{items.length}</span>)}
  </span>;
}

export function RunCountHeadings({ className = '' }: { className?: string }) {
  return <span className={`grid grid-cols-4 text-right normal-case tracking-normal ${className}`}>
    {SECTION_DEFS.map(def => <span key={def.key} className={def.color} title={def.label}>{COLUMN_LABELS[def.key]}</span>)}
  </span>;
}

export function RunCountLegend({ className = '' }: { className?: string }) {
  return <div className={`flex items-center justify-end gap-3 text-[10px] text-neutral-400 ${className}`}>
    {SECTION_DEFS.map(def => <span key={def.key} className={def.color}>{def.key === 'passing-issues' ? 'Issues' : def.label}</span>)}
  </div>;
}

export const runDuration = (run: Run) => run.totalDurationSeconds != null ? `${run.totalDurationSeconds}s` : '';
