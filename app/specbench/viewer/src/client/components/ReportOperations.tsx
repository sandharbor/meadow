/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import type { PublicationPlan } from '../../server/reportPublication.ts';
import type { ReportJob } from '../../server/reportJobs.ts';
import { RunCountHeadings, RunCountLegend, RunCounts, RunStatusBadge, runDuration, type Run } from './runSummary.tsx';
import { changeSetName } from '../../changeSetName.ts';

export interface ToolingState {
  mutationToken: string; defaultPublicationSourceId?: string; profile: { id: string; label: string }; controlUrl?: string;
  sources: { id: string; label: string; publication: { bucket: string; awsProfile: string; prefix: string; publicBaseUrl: string } | null }[];
  operation: { label: string } | null; jobs: ReportJob[]; publications: PublicationPlan[];
}
export type { ReportJob, PublicationPlan };

export const buttonClass = 'rounded border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-100 disabled:opacity-50';
export const primaryButtonClass = 'rounded border border-brand-600 bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50';

/** Listed runs from secondary sources carry a `source--` prefix; publication records may omit it. */
export const runKey = (sourceId: string | undefined, runId: string) => `${sourceId ?? ''}/${sourceId && runId.startsWith(sourceId + '--') ? runId.slice(sourceId.length + 2) : runId}`;

export const isActiveJob = (job: ReportJob) => job.state === 'starting' || job.state === 'running';

/** Polls the background-operation state shared by the runs and shared-report pages. */
export function useReportTooling(enabled = true) {
  const [state, setState] = useState<ToolingState | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const refresh = useCallback(async () => {
    const response = await fetch('/api/report-tooling');
    if (!response.ok) throw new Error('Could not read report operations.');
    setState(await response.json());
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const poll = () => fetch('/api/report-tooling')
      .then(response => { if (!response.ok) throw new Error('Could not read report operations.'); return response.json(); })
      .then(value => { if (active) setState(value); })
      .catch(reason => { if (active) setError(String(reason)); });
    void poll(); const timer = setInterval(() => { void poll(); }, 1500);
    return () => { active = false; clearInterval(timer); };
  }, [enabled]);
  const mutate = useCallback(async (endpoint: string, body: unknown, token = state?.mutationToken ?? '') => {
    setPending(true); setError('');
    try {
      const response = await fetch('/api/report-tooling/' + endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Meadow-Token': token }, body: JSON.stringify(body) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'The operation could not start.');
      await refresh(); return result;
    } catch (reason) {
      // Server errors arrive already stringified as "Error: …"; show the message once.
      setError((reason instanceof Error ? reason.message : String(reason)).replace(/^Error: /, '')); return null;
    } finally { setPending(false); }
  }, [refresh, state?.mutationToken]);
  const busy = pending || Boolean(state?.operation) || Boolean(state?.jobs.some(isActiveJob));
  return { state, error, pending, busy, mutate };
}

/** Failed or cancelled jobs stay listed until the person dismisses them on this device. */
export function useDismissedJobs() {
  const key = 'meadow-report-dismissed-jobs';
  const [dismissed, setDismissed] = useState<string[]>(() => { try { return JSON.parse(window.localStorage.getItem(key) || '[]'); } catch { return []; } });
  const dismiss = (id: string) => setDismissed(value => { const next = [...value, id].slice(-50); window.localStorage.setItem(key, JSON.stringify(next)); return next; });
  return { isDismissed: (id: string) => dismissed.includes(id), dismiss };
}

export function timeAgo(isoString: string): string {
  const seconds = Math.floor((Date.now() - new Date(isoString).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days !== 1 ? 's' : ''} ago`;
}

export function Modal({ open, onClose, labelledBy, children, wide }: { open: boolean; onClose: () => void; labelledBy: string; children: ReactNode; wide?: boolean }) {
  const dialog = useRef<ComponentRef<'dialog'>>(null);
  useEffect(() => { if (open) dialog.current?.showModal(); else dialog.current?.close(); }, [open]);
  return <dialog aria-labelledby={labelledBy} ref={dialog} onCancel={onClose} onClose={onClose} className={`m-auto max-h-[90dvh] w-[calc(100%-2rem)] ${wide ? 'max-w-4xl' : 'max-w-2xl'} overflow-auto rounded-xl border p-5 shadow-xl backdrop:bg-black/50`}>
    {open && children}
  </dialog>;
}

/** Live tail of one background job's log. */
export function JobLogDialog({ job, onClose }: { job: ReportJob | null; onClose: () => void }) {
  const [log, setLog] = useState('');
  useEffect(() => {
    if (!job) { setLog(''); return; }
    let mounted = true;
    const poll = () => fetch('/api/report-tooling/log/' + job.id).then(response => response.text()).then(value => { if (mounted) setLog(value); }).catch(() => {});
    void poll(); const timer = setInterval(() => { void poll(); }, 1500);
    return () => { mounted = false; clearInterval(timer); };
  }, [job]);
  return <Modal open={Boolean(job)} onClose={onClose} labelledBy="job-log-title" wide>
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 id="job-log-title" className="text-lg font-bold">{job ? { e2e: 'SpecBench run', publish: 'Report publication', unpublish: 'Report deletion' }[job.kind] : ''} log</h2>
      <button className={buttonClass} onClick={onClose}>Close</button>
    </div>
    <pre className="max-h-[70dvh] overflow-auto whitespace-pre-wrap rounded bg-neutral-900 p-3 text-xs text-white">{log || 'Waiting for output…'}</pre>
  </Modal>;
}

/** The running job's current step, with a filling bar when the step has countable work. */
function JobProgress({ progress }: { progress: NonNullable<ReportJob['progress']> }) {
  const { step, stepNumber, stepCount, done, total, tasks } = progress;
  const counted = done !== undefined && total !== undefined && total > 0;
  const percent = counted ? Math.min(100, Math.floor((done / total) * 100)) : 0;
  return <div className="basis-full">
    <div className="mb-1 flex flex-wrap justify-between gap-x-3 text-xs text-neutral-600">
      {tasks ? <span className="font-medium">{step}</span> : <span>Step {stepNumber} of {stepCount}: {step}</span>}
      {counted && <span className="tabular-nums">{tasks ? `${done} of ${total} tasks complete` : `${done.toLocaleString()} / ${total.toLocaleString()} · ${percent}%`}</span>}
    </div>
    <div role="progressbar" aria-label={step} aria-valuemin={0} aria-valuemax={counted ? total : undefined} aria-valuenow={counted ? done : undefined}
      className="h-1.5 overflow-hidden rounded-full bg-brand-100">
      <div className={`h-full rounded-full bg-brand-500 ${counted ? 'transition-[width] duration-500' : 'w-full animate-pulse opacity-40'}`} style={counted ? { width: `${percent}%` } : undefined} />
    </div>
    {tasks && <details className="mt-2 text-xs text-neutral-700">
      <summary className="w-fit cursor-pointer select-none font-medium text-brand-800 hover:underline">Sharing details</summary>
      <ul className="mt-2 divide-y divide-neutral-200 rounded-md border border-neutral-200 bg-white px-3">
        {tasks.map(task => {
          const waiting = !task.complete && task.total === 0;
          const counts = task.total > 1 ? `${task.done.toLocaleString()} / ${task.total.toLocaleString()}` : '';
          return <li key={task.name} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${task.complete ? 'bg-green-600' : waiting ? 'bg-neutral-300' : 'animate-pulse bg-brand-500'}`} />
              {task.name}
            </span>
            <span className="tabular-nums text-neutral-600">
              {task.complete ? (counts ? `${counts} · Done` : 'Done') : waiting ? 'Waiting' : counts || 'In progress'}
            </span>
          </li>;
        })}
      </ul>
    </details>}
  </div>;
}

/** A background job that still needs attention: in progress, or ended without a result. */
export function JobRow({ job, label, pending, onCancel, onLog, onDismiss, onRetry, retryDisabled, children }: {
  job: ReportJob; label: string; pending: boolean; onCancel: () => void; onLog: () => void; onDismiss: () => void;
  /** Offered once the job has failed or been cancelled. */
  onRetry?: () => void; retryDisabled?: boolean; children?: ReactNode;
}) {
  const active = isActiveJob(job);
  const tone = active ? 'border-brand-300 bg-brand-50' : job.state === 'failed' ? 'border-red-200 bg-red-50' : 'border-neutral-200 bg-neutral-50';
  return <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-4 py-3 text-sm ${tone}`}>
    {active
      ? <span className="inline-flex items-center gap-1.5 rounded bg-brand-100 px-2 py-0.5 text-xs font-medium text-brand-800"><span className="h-2 w-2 animate-pulse rounded-full bg-brand-500" aria-hidden="true" />{job.state === 'starting' ? 'STARTING' : 'RUNNING'}</span>
      : <span className={`rounded px-2 py-0.5 text-xs font-medium ${job.state === 'failed' ? 'bg-red-100 text-red-800' : 'bg-neutral-200 text-neutral-700'}`}>{job.state.toUpperCase()}</span>}
    <span className="min-w-0 flex-1 font-medium text-neutral-800" role="status">{label}<span className="ml-2 text-xs font-normal text-neutral-500">{timeAgo(job.createdAt)}</span></span>
    {children}
    <button className="text-xs text-neutral-600 underline hover:text-neutral-900" onClick={onLog}>Show log</button>
    {!active && onRetry && <button className={buttonClass} disabled={retryDisabled} onClick={onRetry}>Retry</button>}
    {active
      ? <button className={buttonClass} disabled={pending} onClick={onCancel}>Cancel</button>
      : <button className="text-xs text-neutral-500 hover:text-neutral-900" aria-label="Dismiss" onClick={onDismiss}>Dismiss</button>}
    {active && job.progress && <JobProgress progress={job.progress} />}
    {job.error && <p className="basis-full text-xs text-red-700">{job.error}</p>}
  </div>;
}

export const MAX_DESCRIPTION_LENGTH = 2000;
/** What a share is for, shown in the Shared list. Kept locally and editable later. */
export function DescriptionField({ value, onChange, disabled, autoFocus }: { value: string; onChange: (value: string) => void; disabled?: boolean; autoFocus?: boolean }) {
  return <label className="mb-4 block text-sm">
    <span className="mb-1 block font-medium text-neutral-800">Description <span className="font-normal text-neutral-500">(optional)</span></span>
    <textarea value={value} onChange={event => onChange(event.target.value)} disabled={disabled} autoFocus={autoFocus} rows={2} maxLength={MAX_DESCRIPTION_LENGTH}
      placeholder="What is this share for?" className="block w-full resize-y rounded border border-neutral-300 p-2 text-sm" />
  </label>;
}

const SHARE_ROW_GRID = 'sm:grid sm:grid-cols-[1rem_4.5rem_minmax(0,1fr)_5.5rem_9rem_3rem] sm:items-center sm:gap-x-3';

interface ShareableChangeSet { id: string; label: string; beforeRunId: string; afterRunId: string; createdAt: string; unavailable?: string }

/** Runs each selected Change Set requires, so they cannot be deselected while it stays selected. */
export function requiredRunsFor(changeSets: readonly ShareableChangeSet[], selected: readonly string[]): Map<string, ShareableChangeSet[]> {
  const required = new Map<string, ShareableChangeSet[]>();
  for (const changeSet of changeSets) if (selected.includes(changeSet.id)) for (const runId of [changeSet.beforeRunId, changeSet.afterRunId]) required.set(runId, [...(required.get(runId) ?? []), changeSet]);
  return required;
}

/** Choose any runs and saved Change Sets, then publish them together to one configured destination. */
export function ShareDialog({ open, onClose, runs, state, busy, error, mutate }: {
  open: boolean; onClose: () => void; runs: Run[]; state: ToolingState | null; busy: boolean; error: string;
  mutate: (endpoint: string, body: unknown) => Promise<unknown>;
}) {
  const [sourceId, setSourceId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedChangeSets, setSelectedChangeSets] = useState<string[]>([]);
  const [changeSets, setChangeSets] = useState<ShareableChangeSet[]>([]);
  const [description, setDescription] = useState('');
  const [includeBrowserApp, setIncludeBrowserApp] = useState(true);
  const [tab, setTab] = useState<'runs' | 'change-sets'>('runs');
  useEffect(() => {
    if (!open) return;
    setSelected([]); setSelectedChangeSets([]); setDescription(''); setIncludeBrowserApp(true); setTab('runs'); setSourceId(state?.defaultPublicationSourceId || state?.profile.id || '');
    let active = true;
    void fetch('/api/change-sets').then(response => response.ok ? response.json() : { changeSets: [] }).then(body => { if (active) setChangeSets(body.changeSets ?? []); }).catch(() => {});
    return () => { active = false; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const source = state?.sources.find(item => item.id === sourceId);
  const multiSource = Boolean(state && state.sources.length > 1);
  const required = requiredRunsFor(changeSets, selectedChangeSets);
  const included = [...new Set([...selected, ...required.keys()])];
  const runBlocked = (runId: string) => runs.find(run => run.runId === runId)?.publicationBlockedReason || (runs.some(run => run.runId === runId) ? '' : 'Run is no longer in the local artifact folders.');
  // The destination is shown above, so planning runs behind Publish; the dialog stays open only to show a failure.
  const publish = async () => {
    const plan = await mutate('plan', { runIds: selected, changeSetIds: selectedChangeSets, sourceId, includeBrowserApp }) as PublicationPlan | null;
    if (plan && await mutate('start', { kind: 'publish', selection: { ...plan, description } })) onClose();
  };
  const summary = [included.length && `${included.length} run(s)`, selectedChangeSets.length && `${selectedChangeSets.length} change set(s)`].filter(Boolean).join(', ');
  return <Modal open={open} onClose={onClose} labelledBy="share-test-runs-title" wide>
    <div className="mb-4 flex items-center justify-between"><h2 id="share-test-runs-title" className="text-lg font-bold">Share spec runs and change sets</h2><button className={buttonClass} onClick={onClose}>Close</button></div>
    {multiSource && <label className="mb-3 block text-sm">Publish to <select disabled={busy} value={sourceId} className="ml-2 rounded border p-2" onChange={event => setSourceId(event.target.value)}>{state!.sources.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
    <DescriptionField value={description} onChange={setDescription} disabled={busy} />
    <label className="mb-4 flex cursor-pointer items-start gap-2.5 rounded-lg border border-neutral-200 p-3 text-sm hover:border-brand-300">
      <input type="checkbox" className="mt-0.5" checked={includeBrowserApp} disabled={busy} onChange={event => setIncludeBrowserApp(event.target.checked)} />
      <span>
        <span className="block font-medium text-neutral-800">Include interactive browser app</span>
        <span className="mt-0.5 block text-xs text-neutral-500">Open in Browser uses the source saved with each run. Older runs without a source snapshot include evidence only.</span>
      </span>
    </label>
    {source?.publication
      ? <div className="mb-4 rounded bg-neutral-100 p-3 text-sm"><strong>Destination</strong><p>AWS profile: {source.publication.awsProfile}</p><p className="break-all font-mono">s3://{source.publication.bucket}/{source.publication.prefix}/</p><p className="break-all">{source.publication.publicBaseUrl}</p></div>
      : <p className="mb-4 text-sm">Configure an AWS profile, bucket, path prefix, and public base URL before sharing.</p>}
    {/* Separate tabs keep a long Change Set list from pushing the runs out of view. */}
    <div role="tablist" aria-label="What to share" className="mb-3 flex gap-1 border-b border-neutral-200">
      {([['runs', 'Runs', runs.length, included.length], ['change-sets', 'Change sets', changeSets.length, selectedChangeSets.length]] as const).map(([id, label, total, chosen]) =>
        <button key={id} type="button" role="tab" id={`share-tab-${id}`} aria-selected={tab === id} aria-controls={`share-panel-${id}`} onClick={() => setTab(id)}
          className={`-mb-px border-b-2 px-3 py-1.5 text-sm font-medium ${tab === id ? 'border-brand-500 text-neutral-900' : 'border-transparent text-neutral-500 hover:text-neutral-800'}`}>
          {label} <span className="font-normal text-neutral-500">({total}){chosen ? ` · ${chosen} selected` : ''}</span>
        </button>)}
    </div>
    {tab === 'change-sets' && <section id="share-panel-change-sets" role="tabpanel" aria-labelledby="share-tab-change-sets">
      {changeSets.length === 0 && <p className="rounded-lg border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500">No change sets yet. Create one on the Change Sets tab to compare two runs.</p>}
      {changeSets.length > 0 && <p className="mb-2 text-xs text-neutral-500">A change set includes its Before and After runs automatically.</p>}
      <div className="space-y-1.5">{changeSets.map(changeSet => {
        const blocked = changeSet.unavailable || [changeSet.beforeRunId, changeSet.afterRunId].map(runId => runBlocked(runId) && `${runId}: ${runBlocked(runId)}`).find(Boolean) || '';
        const checked = selectedChangeSets.includes(changeSet.id);
        return <label key={changeSet.id} className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm ${checked ? 'border-brand-300 bg-brand-50' : 'border-neutral-200'} ${blocked ? 'opacity-60' : 'cursor-pointer hover:border-brand-300'}`}>
          <input type="checkbox" className="mt-1" checked={checked} disabled={Boolean(blocked) || busy} onChange={event => setSelectedChangeSets(value => event.target.checked ? [...value, changeSet.id] : value.filter(id => id !== changeSet.id))} />
          <span className="min-w-0 flex-1">
            <span className="font-medium text-neutral-800 [overflow-wrap:anywhere]">{changeSetName(changeSet)}</span>
            <span className="mt-0.5 block font-mono text-xs text-neutral-500 [overflow-wrap:anywhere]">{runs.find(run => run.runId === changeSet.beforeRunId)?.displayName || changeSet.beforeRunId} → {runs.find(run => run.runId === changeSet.afterRunId)?.displayName || changeSet.afterRunId}</span>
            {blocked && <span className="mt-0.5 block text-xs text-neutral-500">{blocked}</span>}
          </span>
        </label>;
      })}</div>
    </section>}
    {tab === 'runs' && <section id="share-panel-runs" role="tabpanel" aria-labelledby="share-tab-runs">
    <div className={`hidden px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-400 ${SHARE_ROW_GRID}`}>
      <span /><span /><span>Run</span><span>Started</span><RunCountHeadings /><span className="text-right">Time</span>
    </div>
    <div className="space-y-1.5">{runs.map(run => {
      const blocked = run.publicationBlockedReason || '';
      const requiredBy = required.get(run.runId);
      const checked = selected.includes(run.runId) || Boolean(requiredBy);
      return <label key={run.runId} className={`flex flex-wrap items-start gap-x-3 gap-y-1 rounded-lg border px-3 py-2.5 text-sm ${SHARE_ROW_GRID} ${checked ? 'border-brand-300 bg-brand-50' : 'border-neutral-200'} ${blocked ? 'opacity-60' : 'cursor-pointer hover:border-brand-300'}`}>
        <input type="checkbox" className="mt-1 sm:mt-0" checked={checked} disabled={Boolean(blocked) || busy || Boolean(requiredBy)} onChange={event => { setSelected(value => event.target.checked ? [...value, run.runId] : value.filter(id => id !== run.runId)); }} />
        <span><RunStatusBadge run={run} /></span>
        <span className="min-w-0 flex-1">
          <span className="font-mono font-medium text-neutral-800 [overflow-wrap:anywhere]">{run.displayName || run.runId}</span>
          {run.displayName && <span className="ml-2 break-all font-mono text-xs text-neutral-500">{run.runId}</span>}
          {multiSource && <span className="ml-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600">{run.sourceLabel}</span>}
          {run.notes && <span className="mt-0.5 block whitespace-pre-line text-xs text-neutral-500 [overflow-wrap:anywhere]">{run.notes}</span>}
          {requiredBy && <span className="mt-0.5 block text-xs text-brand-700">Required by {requiredBy.map(changeSet => `“${changeSetName(changeSet)}”`).join(', ')}</span>}
          {blocked && <span className="mt-0.5 block text-xs text-neutral-500">{blocked}</span>}
        </span>
        <span aria-hidden="true" className="basis-full sm:hidden" />
        <span className="pl-7 text-xs text-neutral-500 sm:pl-0" title={run.createdAt ? new Date(run.createdAt).toLocaleString() : undefined}>{run.createdAt ? timeAgo(run.createdAt) : '—'}</span>
        <RunCounts run={run} columns="sm:grid sm:grid-cols-4 sm:gap-0 sm:text-right" />
        <span className="text-xs tabular-nums text-neutral-400 sm:text-right">{runDuration(run)}</span>
      </label>;
    })}</div>
    <RunCountLegend className="mt-2 sm:hidden" />
    </section>}
    {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
    <div className="sticky -bottom-5 -mx-5 -mb-5 mt-4 flex justify-end gap-2 border-t bg-white px-5 py-3">
      <button className={primaryButtonClass} disabled={(!selected.length && !selectedChangeSets.length) || !source?.publication || busy} onClick={() => { void publish(); }}>Publish{summary ? ` ${summary}` : ''}</button>
    </div>
  </Modal>;
}
