/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { timeAgo } from './ReportOperations.tsx';
import { RunCountHeadings, RunCounts, RunStatusBadge, runDuration, type Run } from './runSummary.tsx';

/** Same columns as the Share dialog's run rows, without the checkbox. */
export const RUN_SUMMARY_GRID = 'sm:grid sm:grid-cols-[4.5rem_minmax(0,1fr)_5.5rem_9rem_3rem] sm:items-center sm:gap-x-3';

export function RunSummaryHeadings({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`hidden text-[11px] font-medium uppercase tracking-wide text-neutral-400 ${RUN_SUMMARY_GRID} ${className}`}>
    <span /><span>Run</span><span>Started</span><RunCountHeadings /><span className="text-right">Time</span>
  </div>;
}

/** One run's status, ID, source, notes, start, counts and duration: the cells of a `RUN_SUMMARY_GRID` row. */
export function RunSummaryCells({ run, showSource }: { run: Run; showSource?: boolean }) {
  return <>
    <span><RunStatusBadge run={run} /></span>
    <span className="min-w-0 flex-1">
      <span className="font-mono font-medium text-neutral-800 [overflow-wrap:anywhere]">{run.displayName || run.runId}</span>
      {run.displayName && <span className="ml-2 break-all font-mono text-xs text-neutral-500">{run.runId}</span>}
      {showSource && run.sourceLabel && <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600">{run.sourceLabel}</span>}
      {run.notes && <span className="mt-0.5 block whitespace-pre-line text-xs text-neutral-500 [overflow-wrap:anywhere]">{run.notes}</span>}
    </span>
    <span aria-hidden="true" className="basis-full sm:hidden" />
    <span className="text-xs text-neutral-500" title={run.createdAt ? new Date(run.createdAt).toLocaleString() : undefined}>{run.createdAt ? timeAgo(run.createdAt) : '—'}</span>
    <RunCounts run={run} columns="sm:grid sm:grid-cols-4 sm:gap-0 sm:text-right" />
    <span className="text-xs tabular-nums text-neutral-400 sm:text-right">{runDuration(run)}</span>
  </>;
}

const GAP = 6;
const MARGIN = 8;
const OPEN_DELAY = 200;

/**
 * Shows a run's summary row while the pointer rests on, or focus is in, `children`.
 * Without a `run` (no longer in the artifact folders) the children render alone.
 */
export function RunHoverCard({ run, showSource, children }: { run?: Run; showSource?: boolean; children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; width: number } | null>(null);

  const show = (delay: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(true), delay); };
  const hide = useCallback(() => { clearTimeout(timer.current); setOpen(false); setPosition(null); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, true);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('scroll', hide, true); };
  }, [open, hide]);
  // Below the identifier, or above it when the page has no room below; always inside the window.
  useLayoutEffect(() => {
    if (!open || !trigger.current || !card.current) return;
    const anchor = trigger.current.getBoundingClientRect();
    const width = Math.min(720, window.innerWidth - 2 * MARGIN);
    const height = card.current.offsetHeight;
    const below = anchor.bottom + GAP;
    const top = below + height > window.innerHeight - MARGIN && anchor.top - GAP - height >= MARGIN ? anchor.top - GAP - height : below;
    setPosition({ top, left: Math.max(MARGIN, Math.min(anchor.left, window.innerWidth - width - MARGIN)), width });
  }, [open]);

  if (!run) return <>{children}</>;
  return <span ref={trigger} className="inline-flex" aria-describedby={open ? id : undefined}
    onMouseEnter={() => show(OPEN_DELAY)} onMouseLeave={hide} onFocus={() => show(0)} onBlur={hide}>
    {children}
    {open && createPortal(<div ref={card} id={id} role="tooltip" data-view-id="run-hover-card"
      style={position ?? { top: 0, left: 0, width: Math.min(720, window.innerWidth - 2 * MARGIN), visibility: 'hidden' }}
      className="pointer-events-none fixed z-50 rounded-lg border border-neutral-200 bg-white p-1.5 text-left shadow-xl">
      <RunSummaryHeadings className="px-3 pb-1" />
      <div className={`flex flex-wrap items-start gap-x-3 gap-y-1 rounded-md px-3 py-2 text-sm ${RUN_SUMMARY_GRID}`}>
        <RunSummaryCells run={run} showSource={showSource} />
      </div>
    </div>, document.body)}
  </span>;
}
