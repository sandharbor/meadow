/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { ReportLink as Link } from '../ReportLink.tsx';
import { isStaticExport } from '../staticExport.ts';
import type { ChangeSetSummary } from '../../server/changeSets.ts';
import { RunTabs } from './RunTabs.tsx';
import MarkdownView, { markdownPlainText } from './MarkdownView.tsx';
import { Modal, buttonClass, primaryButtonClass, timeAgo, useReportTooling } from './ReportOperations.tsx';
import { useRuns, type Run } from './RunsList.tsx';
import { RunStatusBadge } from './runSummary.tsx';
import { RunHoverCard, RunSummaryCells, RunSummaryHeadings, RUN_SUMMARY_GRID } from './RunHoverCard.tsx';
import { changeSetName } from '../../changeSetName.ts';

export type { ChangeSetSummary };
export const MAX_CHANGE_SET_DESCRIPTION = 20_000;

/** Saved Change Sets: local records, or the ones packaged in a published website. */
export function useChangeSets() {
  const [changeSets, setChangeSets] = useState<ChangeSetSummary[] | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/change-sets');
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not read Change Sets.');
      setChangeSets(body.changeSets); setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setChangeSets(value => value ?? []); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return { changeSets, error, refresh };
}

function RunFacts({ run }: { run?: Run }) {
  if (!run) return <p className="mt-1 text-xs text-neutral-500">Choose a run.</p>;
  const passed = run.scenarios.filter(scenario => scenario.status === 'passed').length;
  const failed = run.scenarios.filter(scenario => scenario.status === 'failed').length;
  const profile = run.origin ? run.origin.extensions.length ? `with ${run.origin.extensions.length} extension${run.origin.extensions.length === 1 ? '' : 's'}` : 'core only' : 'unknown profile';
  return <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs text-neutral-600">
    {run.displayName && <><dt className="text-neutral-400">Run ID</dt><dd className="break-all">{run.runId}</dd></>}
    <dt className="text-neutral-400">Source</dt><dd>{run.sourceLabel ?? 'Default'}</dd>
    <dt className="text-neutral-400">Started</dt><dd>{run.createdAt ? `${new Date(run.createdAt).toLocaleString()} (${timeAgo(run.createdAt)})` : '—'}</dd>
    <dt className="text-neutral-400">Capture</dt><dd>{profile}</dd>
    <dt className="text-neutral-400">Outcome</dt><dd>{run.scenarioCount} scenario{run.scenarioCount === 1 ? '' : 's'} · {passed} passed{failed ? ` · ${failed} failed` : ''}</dd>
    {run.notes && <><dt className="text-neutral-400">Notes</dt><dd className="whitespace-pre-line [overflow-wrap:anywhere]">{run.notes}</dd></>}
  </dl>;
}

/**
 * Select-only combobox. Its list is positioned against `menuAnchor`, so it spans the whole
 * Before/After area instead of one picker, with room for each run's full summary.
 */
function RunPicker({ label, value, onChange, runs, disabled, menuAnchor }: {
  label: string; value: string; onChange: (value: string) => void; runs: Run[]; disabled?: boolean; menuAnchor: RefObject<HTMLDivElement | null>;
}) {
  const labelId = useId(); const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState({ top: 0, maxHeight: 416 });
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const selected = runs.find(run => run.runId === value);
  const multiSource = new Set(runs.map(run => run.sourceId)).size > 1;
  const show = () => {
    const anchor = menuAnchor.current; const button = trigger.current;
    if (!anchor || !button || !runs.length) return;
    const below = button.getBoundingClientRect().bottom;
    // Fit the list in the dialog's visible area when there is reasonable room; otherwise the dialog scrolls.
    const room = (anchor.closest('dialog')?.getBoundingClientRect().bottom ?? window.innerHeight) - below - 16;
    setPosition({ top: below - anchor.getBoundingClientRect().top + 4, maxHeight: Math.min(416, Math.max(192, room)) });
    setActive(Math.max(0, runs.findIndex(run => run.runId === value))); setOpen(true);
  };
  const choose = (run: Run) => { onChange(run.runId); setOpen(false); trigger.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!trigger.current?.contains(event.target as HTMLElement) && !list.current?.contains(event.target as HTMLElement)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  useEffect(() => { if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [open, active]);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!open) { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) { event.preventDefault(); show(); } return; }
    const move = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: runs.length - 1 }[event.key as string];
    if (move !== undefined) { event.preventDefault(); setActive(Math.min(runs.length - 1, Math.max(0, move))); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (runs[active]) choose(runs[active]); }
    // Escape closes only the list; the surrounding dialog stays open.
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); }
    else if (event.key === 'Tab') setOpen(false);
  };
  return <div className="min-w-0 flex-1 rounded-lg border border-neutral-200 p-3">
    <span id={labelId} className="mb-1 block text-sm font-semibold text-neutral-800">{label}</span>
    <button ref={trigger} type="button" role="combobox" aria-labelledby={labelId} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
      aria-activedescendant={open ? `${listId}-${active}` : undefined} disabled={disabled} onKeyDown={onKeyDown} onClick={() => { if (open) setOpen(false); else show(); }}
      className="flex w-full items-center gap-2 rounded border border-neutral-300 bg-white p-2 text-left text-sm hover:border-brand-300 disabled:opacity-50">
      {selected
        ? <><RunStatusBadge run={selected} /><span className="min-w-0 flex-1 truncate font-mono text-neutral-800">{selected.displayName || selected.runId}</span></>
        : <span className="flex-1 text-neutral-500">Choose a run…</span>}
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className={`shrink-0 text-neutral-500 transition-transform ${open ? 'rotate-180' : ''}`}><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    <RunFacts run={selected} />
    {open && <div ref={list} id={listId} role="listbox" aria-labelledby={labelId} style={position}
      className="absolute inset-x-0 z-30 overflow-auto rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl">
      <RunSummaryHeadings className="px-3 pb-1" />
      {runs.map((run, index) => <div key={run.runId} id={`${listId}-${index}`} data-index={index} role="option" aria-selected={run.runId === value}
        onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => choose(run)}
        className={`flex cursor-pointer flex-wrap items-start gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-sm ${RUN_SUMMARY_GRID} ${run.runId === value ? 'border-brand-300' : 'border-transparent'} ${index === active ? 'bg-brand-50' : ''}`}>
        <RunSummaryCells run={run} showSource={multiSource} />
      </div>)}
    </div>}
  </div>;
}

/** Markdown with Write/Preview tabs. Rendering is shared with the overview and the static website. */
export function MarkdownField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const [preview, setPreview] = useState(false);
  const id = useId();
  const tab = (active: boolean) => `rounded-t border-b-2 px-2 py-1 text-xs font-medium ${active ? 'border-brand-500 text-neutral-900' : 'border-transparent text-neutral-500 hover:text-neutral-800'}`;
  return <div className="mb-4">
    <div className="mb-1 flex items-end justify-between gap-2">
      <label htmlFor={id} className="text-sm font-medium text-neutral-800">Description <span className="font-normal text-neutral-500">(optional, Markdown)</span></label>
      <div role="tablist" aria-label="Description editor" className="flex gap-1">
        <button type="button" role="tab" aria-selected={!preview} className={tab(!preview)} onClick={() => setPreview(false)}>Write</button>
        <button type="button" role="tab" aria-selected={preview} className={tab(preview)} onClick={() => setPreview(true)}>Preview</button>
      </div>
    </div>
    {preview
      ? <div aria-label="Description preview" className="min-h-[8rem] rounded border border-neutral-200 bg-neutral-50 p-3">{value.trim() ? <MarkdownView markdown={value} /> : <p className="text-sm text-neutral-400">Nothing to preview.</p>}</div>
      : <textarea id={id} value={value} disabled={disabled} rows={8} maxLength={MAX_CHANGE_SET_DESCRIPTION} onChange={event => onChange(event.target.value)}
        placeholder={'Explain the intent of this change, like a pull request description.\n\n## Why\n- …'} className="block w-full resize-y rounded border border-neutral-300 p-2 font-mono text-xs" />}
  </div>;
}

/** Create a Change Set from two explicit runs, or edit an existing one's label and description. */
export function ChangeSetDialog({ open, onClose, existing, onSaved }: { open: boolean; onClose: () => void; existing?: ChangeSetSummary; onSaved: (changeSet: ChangeSetSummary) => void }) {
  const { runs } = useRuns();
  const tooling = useReportTooling(open);
  const [label, setLabel] = useState('');
  const [description, setDescription] = useState('');
  const [before, setBefore] = useState('');
  const [after, setAfter] = useState('');
  const pickers = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setLabel(existing?.label ?? ''); setDescription(existing?.description ?? '');
    setBefore(existing?.beforeRunId ?? ''); setAfter(existing?.afterRunId ?? '');
  }, [open, existing]);
  const sameRun = Boolean(before && before === after);
  const save = async () => {
    const result = existing
      ? await tooling.mutate(`change-sets/${encodeURIComponent(existing.id)}`, { label, description })
      : await tooling.mutate('change-sets', { label, description, before, after });
    if (result) onSaved(result as ChangeSetSummary);
  };
  return <Modal open={open} onClose={onClose} labelledBy="change-set-dialog-title" wide>
    <div className="mb-4 flex items-center justify-between"><h2 id="change-set-dialog-title" className="text-lg font-bold">{existing ? 'Edit change set' : 'New change set'}</h2><button className={buttonClass} onClick={onClose}>Close</button></div>
    <label className="mb-4 block text-sm"><span className="mb-1 block font-medium text-neutral-800">Label <span className="font-normal text-neutral-500">(optional — you can add it after looking at the comparison)</span></span>
      <input value={label} maxLength={200} autoFocus onChange={event => setLabel(event.target.value)} placeholder="What does this pair of runs show?" className="block w-full rounded border border-neutral-300 p-2 text-sm" />
    </label>
    {existing
      ? <p className="mb-4 rounded bg-neutral-100 p-3 text-sm text-neutral-700">Comparing <span className="font-mono">{runs.find(run => run.runId === existing.beforeRunId)?.displayName || existing.beforeRunId}</span> → <span className="font-mono">{runs.find(run => run.runId === existing.afterRunId)?.displayName || existing.afterRunId}</span>. A different pair is a new Change Set.</p>
      : <div ref={pickers} className="relative mb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
          <RunPicker label="Before" value={before} onChange={setBefore} runs={runs} disabled={tooling.pending} menuAnchor={pickers} />
          <button type="button" className={`${buttonClass} self-center`} aria-label="Swap Before and After" title="Swap Before and After" onClick={() => { setBefore(after); setAfter(before); }}>⇄</button>
          <RunPicker label="After" value={after} onChange={setAfter} runs={runs} disabled={tooling.pending} menuAnchor={pickers} />
        </div>
        <p className="mt-2 text-xs text-neutral-500">Before and After are exactly the runs you choose, independent of their dates or results. Pick other runs to skip a flaky attempt.</p>
        {sameRun && <p role="alert" className="mt-1 text-xs text-red-700">Choose two different runs.</p>}
      </div>}
    <MarkdownField value={description} onChange={setDescription} disabled={tooling.pending} />
    {tooling.error && <p role="alert" className="mb-3 text-sm text-red-700">{tooling.error}</p>}
    <div className="flex justify-end gap-2">
      <button className={buttonClass} onClick={onClose}>Cancel</button>
      <button className={primaryButtonClass} disabled={tooling.pending || !tooling.state || (!existing && (!before || !after || sameRun))} onClick={() => { void save(); }}>{existing ? 'Save' : 'Create change set'}</button>
    </div>
  </Modal>;
}

/** Saved Change Sets: explicit Before/After run pairs whose comparisons use the current reporting code. */
export default function ChangeSets() {
  const { changeSets, error } = useChangeSets();
  const { runs } = useRuns();
  const runById = new Map(runs.map(run => [run.runId, run]));
  const multiSource = new Set(runs.map(run => run.sourceId)).size > 1;
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const live = !isStaticExport();
  return <div className="mx-auto max-w-6xl p-4 sm:p-6">
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 border-b border-neutral-200">
      <RunTabs changeSetCount={changeSets?.length} />
      {live && <div className="order-first mb-3 flex basis-full justify-end sm:order-none sm:basis-auto">
        <button className={primaryButtonClass} onClick={() => setCreating(true)}>New change set</button>
      </div>}
    </div>
    <p className="mb-4 text-sm text-neutral-500">{live
      ? 'A Change Set compares two chosen runs: added, removed, and modified scenarios and documents. It is recomputed with the current report code each time it opens.'
      : 'Change Sets included in this website, with the comparisons computed when it was published.'}</p>
    {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
    {changeSets && changeSets.length === 0 && <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
      {live ? <>No change sets yet. Choose <strong className="font-medium text-neutral-700">New change set</strong> to compare two runs.</> : 'This website contains no Change Sets.'}
    </div>}
    {changeSets && changeSets.length > 0 && <ul className="space-y-1.5" aria-label="Change sets">{changeSets.map(item => <li key={item.id}>
      <Link to={`/change-sets/${encodeURIComponent(item.id)}`} data-view-id={`change-set:${item.id}`} className="block rounded-lg border border-neutral-200 bg-white px-4 py-3 text-sm hover:border-brand-300 md:grid md:grid-cols-[9rem_minmax(0,1fr)] md:gap-x-4">
        <div className="mb-1 md:mb-0">
          <div className="font-medium text-neutral-800" title={new Date(item.createdAt).toLocaleString()}>{timeAgo(item.createdAt)}</div>
          <div className="text-xs text-neutral-500">{new Date(item.createdAt).toLocaleDateString()}</div>
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-neutral-900 [overflow-wrap:anywhere]">{item.label || <span className="italic text-neutral-500">{changeSetName(item)}</span>}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-neutral-600">
            <RunHoverCard run={runById.get(item.beforeRunId)} showSource={multiSource}><span className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-red-800">Before {runById.get(item.beforeRunId)?.displayName || item.beforeRunId}</span></RunHoverCard>
            <span aria-hidden="true">→</span>
            <RunHoverCard run={runById.get(item.afterRunId)} showSource={multiSource}><span className="rounded bg-green-50 px-1.5 py-0.5 font-mono text-green-800">After {runById.get(item.afterRunId)?.displayName || item.afterRunId}</span></RunHoverCard>
          </div>
          {item.description && <p className="mt-1 line-clamp-2 text-xs text-neutral-500">{markdownPlainText(item.description).slice(0, 300)}</p>}
          {item.unavailable && <p className="mt-1 text-xs text-amber-700">{item.unavailable}</p>}
        </div>
      </Link>
    </li>)}</ul>}
    {live && <ChangeSetDialog open={creating} onClose={() => setCreating(false)} onSaved={changeSet => { setCreating(false); navigate(`/change-sets/${encodeURIComponent(changeSet.id)}`); }} />}
  </div>;
}
