/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import type { ParticipatesIn, changeSet } from '../../../../../concepts/index.js';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { ChangeDetail, ChangeItem, ChangeSide, ChangeStatus, ComparedRow, ComparedSide, Comparison } from '../../changeSetComparison.ts';
import type { ChangeSetView } from '../../server/changeSets.ts';
import { ReportLink as Link } from '../ReportLink.tsx';
import { invertPoints, mapPosition, unchangedRowPairs, type AnchorPoint } from '../alignedScroll.ts';
import { booleanView, textView, viewQuery } from '../scenarioViewState.ts';
import { calloutsEnabled, isStaticExport } from '../staticExport.ts';
import { useScenarioSetting } from '../useScenarioViewState.ts';
import { ChangeSetDialog } from './ChangeSets.tsx';
import DocumentText, { documentUrl } from './DocumentText.tsx';
import { highlightTypeScriptLines } from './highlightTypeScript.ts';
import MarkdownView from './MarkdownView.tsx';
import { Modal, buttonClass, timeAgo, useReportTooling } from './ReportOperations.tsx';
import { changeSetName } from '../../changeSetName.ts';
import { RunHoverCard } from './RunHoverCard.tsx';
import { useRuns } from './RunsList.tsx';

type View = ChangeSetView;
const statusLabel = (item: Pick<ChangeItem, 'kind' | 'status'>): string => item.kind === 'document'
  ? ({ added: 'Created', removed: 'Deleted', modified: 'Modified', unchanged: 'Unchanged', unavailable: 'Unavailable' } as const)[item.status]
  : ({ added: 'Added', removed: 'Removed', modified: 'Modified', unchanged: 'Unchanged', unavailable: 'Unavailable' } as const)[item.status];
export const statusTone: Record<ChangeStatus, string> = {
  added: 'border-green-300 bg-green-50 text-green-800', removed: 'border-red-300 bg-red-50 text-red-800',
  modified: 'border-amber-300 bg-amber-50 text-amber-800', unchanged: 'border-neutral-200 bg-neutral-50 text-neutral-600', unavailable: 'border-neutral-300 bg-neutral-100 text-neutral-600',
};
export const comparable = (item: ChangeItem) => (item.status === 'modified' || item.status === 'added' || item.status === 'removed') && Boolean(item.before?.viewable || item.after?.viewable);
const itemUrl = (changeSetId: string) => `/api/change-sets/${encodeURIComponent(changeSetId)}`;

function StatusBadge({ item }: { item: Pick<ChangeItem, 'kind' | 'status'> }) {
  return <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${statusTone[item.status]}`}>{statusLabel(item)}</span>;
}

/** Where one side of an item opens in its own run, or null when that run has nothing to open. */
function sideUrl(item: ChangeItem, side: ChangeSide | undefined, runId: string): string | null {
  if (!side) return null;
  if (item.kind === 'document') return documentUrl(item.identity, runId);
  return side.executed ? `/${encodeURIComponent(runId)}/${encodeURIComponent(side.executed.slug)}` : null;
}

/** Passing is expected, so a side only mentions its result when it is anything else. */
function sideResult(item: ChangeItem, side: ChangeSide | undefined): { text: string; tone: string } | null {
  if (item.kind !== 'scenario' || !side) return null;
  if (!side.executed) return { text: 'not run', tone: 'text-neutral-500' };
  return side.executed.status === 'passed' ? null : { text: side.executed.status, tone: side.executed.status === 'failed' ? 'text-red-700' : 'text-neutral-500' };
}

/** A short Before or After link to that side in its own run, with its result when it did not pass. */
export function SideLink({ item, side, runId, which }: { item: ChangeItem; side?: ChangeSide; runId: string; which: 'Before' | 'After' }) {
  if (!side) return null;
  const url = sideUrl(item, side, runId);
  const result = sideResult(item, side);
  const label = <>{which}{result && <span className={result.tone}> · {result.text}</span>}</>;
  return url
    ? <Link to={url} className="text-xs text-brand-600 underline" aria-label={`${which}${result ? `, ${result.text}` : ''}: ${item.title}`}>{label}</Link>
    : <span className="text-xs text-neutral-500">{label}</span>;
}

/**
 * The title opens what is most worth reading: the after side of an added or modified item. A removed item
 * has no after side, so its title is plain text and Before opens what was removed.
 */
function ItemRow({ item, view, onOpen }: { item: ChangeItem; view: View; onOpen: (changeId: string) => void }) {
  const runs = { before: view.changeSet.beforeRunId, after: view.changeSet.afterRunId };
  const titleUrl = item.status === 'removed' ? null : sideUrl(item, item.after, runs.after);
  const titleClass = 'text-left font-medium text-neutral-900 hover:text-brand-700 hover:underline [overflow-wrap:anywhere]';
  const showsBoth = item.status === 'modified' || item.status === 'unavailable';
  // An added item only needs a note when its after side did not pass; the title already opens it.
  const addedResult = item.status === 'added' ? sideResult(item, item.after) : null;
  return <li data-callout-target data-view-id={`change:${item.changeId}`} className="rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm md:grid md:grid-cols-[6.5rem_minmax(0,1fr)_auto] md:items-start md:gap-x-3">
    <div className="mb-1 md:mb-0"><StatusBadge item={item} /></div>
    <div className="min-w-0">
      {titleUrl
        ? <Link to={titleUrl} className={titleClass}>{item.title}</Link>
        : item.status !== 'removed' && comparable(item)
          ? <button type="button" className={titleClass} onClick={() => onOpen(item.changeId)}>{item.title}</button>
          : <span className="font-medium text-neutral-800 [overflow-wrap:anywhere]">{item.title}</span>}
      {item.notes.length > 0 && <p className="mt-0.5 text-xs text-neutral-500">{item.notes.join(' · ')}</p>}
      {item.before && item.after && item.before.detail && item.after.detail && item.before.detail !== item.after.detail && <p className="mt-0.5 text-xs text-neutral-500">Moved from <span className="font-mono">{item.before.detail}</span> to <span className="font-mono">{item.after.detail}</span></p>}
    </div>
    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 md:mt-0 md:justify-end">
      {(showsBoth || item.status === 'removed') && <SideLink item={item} side={item.before} runId={runs.before} which="Before" />}
      {showsBoth && <SideLink item={item} side={item.after} runId={runs.after} which="After" />}
      {addedResult && <span className={`text-xs ${addedResult.tone}`}>{addedResult.text}</span>}
      {item.status === 'modified' && comparable(item) && <button type="button" className="text-xs font-medium text-brand-700 underline" onClick={() => onOpen(item.changeId)}>Compare</button>}
    </div>
  </li>;
}

function ItemGroup({ title, items, view, onOpen }: { title: string; items: ChangeItem[]; view: View; onOpen: (changeId: string) => void }) {
  if (!items.length) return null;
  return <section aria-label={title} className="mb-4">
    <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">{title} <span className="font-normal">({items.length})</span></h4>
    <ul className="space-y-1.5">{items.map(item => <ItemRow key={item.changeId} item={item} view={view} onOpen={onOpen} />)}</ul>
  </section>;
}

function Counts({ comparison }: { comparison: Comparison }) {
  const chip = (label: string, value: number, tone: string) => value > 0 && <span className={`rounded border px-2 py-0.5 ${tone}`}>{value} {label}</span>;
  const { scenarios, documents } = comparison.counts;
  return <div aria-label="Change counts" className="flex flex-wrap gap-1.5 text-xs">
    <span className="mr-1 self-center font-semibold text-neutral-600">Scenarios</span>
    {chip('added', scenarios.added, statusTone.added)}{chip('removed', scenarios.removed, statusTone.removed)}{chip('modified', scenarios.modified, statusTone.modified)}
    {chip('unavailable', scenarios.unavailable, statusTone.unavailable)}<span className="self-center text-neutral-400">{scenarios.unchanged} unchanged</span>
    <span className="ml-3 mr-1 self-center font-semibold text-neutral-600">Documents</span>
    {chip('created', documents.added, statusTone.added)}{chip('deleted', documents.removed, statusTone.removed)}{chip('modified', documents.modified, statusTone.modified)}
    <span className="self-center text-neutral-400">{documents.unchanged} unchanged</span>
  </div>;
}

const rowTone: Record<ComparedRow['state'], string> = {
  same: '', removed: 'bg-red-50 shadow-[inset_3px_0_0_theme(colors.red.400)]', added: 'bg-green-50 shadow-[inset_3px_0_0_theme(colors.green.500)]', changed: '',
};
function rowClass(row: ComparedRow, side: 'before' | 'after') {
  if (row.state !== 'changed') return rowTone[row.state];
  return side === 'before' ? rowTone.removed : rowTone.added;
}
/** Color is never the only indication: a gutter symbol and an accessible label accompany every highlight. */
function Marker({ row, side }: { row: ComparedRow; side: 'before' | 'after' }) {
  if (row.state === 'same') return <span aria-hidden="true" className="inline-block w-4 shrink-0 select-none" />;
  const removal = row.state === 'removed' || (row.state === 'changed' && side === 'before');
  const label = row.state === 'changed' ? (removal ? 'Changed: before' : 'Changed: after') : removal ? 'Removed' : 'Added';
  return <span role="img" aria-label={label} title={label + (row.note ? ` · ${row.note}` : '')} className={`inline-block w-4 shrink-0 select-none text-center font-bold ${removal ? 'text-red-700' : 'text-green-700'}`}>{removal ? '−' : '+'}</span>;
}

function ScenarioSideContent({ side, which, runId }: { side: ComparedSide; which: 'before' | 'after'; runId: string }) {
  const highlighted = useMemo(() => side.displaySource ? highlightTypeScriptLines(side.displaySource) : [], [side.displaySource]);
  const anchor = (row: ComparedRow) => `cmp:${which}:${row.anchor}`;
  return <div className="text-xs">
    {side.rows.map(row => {
      const common = { 'data-callout-target': true, 'data-view-id': anchor(row), 'data-row-state': row.state };
      if (row.kind === 'title' || row.kind === 'description') return <div key={row.anchor} {...common} className={`flex gap-1 px-2 py-1 ${row.kind === 'title' ? 'text-sm font-semibold' : 'text-neutral-600'} ${rowClass(row, which)}`}>
        <Marker row={row} side={which} /><div className="min-w-0 whitespace-pre-wrap">{row.linked ? <DocumentText text={row.linked} runId={runId} /> : row.text}{row.note && <span className="ml-2 text-[10px] text-neutral-500">({row.note})</span>}</div>
      </div>;
      if (row.kind === 'section') return <div key={row.anchor} {...common} className={`mx-2 my-3 flex gap-1 rounded-md border border-[#dcebf4] bg-sky-50 p-2 font-mono ${row.sectionType === 'setup' ? 'opacity-70' : ''} ${row.state !== 'same' ? 'ring-2 ' + (which === 'before' ? 'ring-red-300' : 'ring-green-400') : ''}`}>
        <Marker row={row} side={which} />
        <div className="min-w-0 whitespace-pre-wrap"><div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-sky-700">{row.label}</div>{row.linked ? <DocumentText text={row.linked} runId={runId} /> : row.text}</div>
      </div>;
      if (row.kind === 'checkpoint') return <div key={row.anchor} {...common} className={`my-2 flex gap-1 pr-2 font-mono ${rowClass(row, which)}`}>
        <Marker row={row} side={which} />
        <div style={{ marginLeft: `calc(${row.indent ?? 0}ch - 8px)` }} className="min-w-0 flex-1 whitespace-pre-wrap rounded-md border border-[#f4e8d2] bg-orange-50 p-2">
          <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-600">Checkpoint</div>{row.linked ? <DocumentText text={row.linked} runId={runId} /> : row.text}
        </div>
      </div>;
      const html = row.sourceLine ? highlighted[row.sourceLine - 1] : undefined;
      return <div key={row.anchor} {...common} className={`flex gap-1 pr-2 font-mono leading-relaxed ${rowClass(row, which)}`}>
        <Marker row={row} side={which} /><span className="whitespace-pre" dangerouslySetInnerHTML={{ __html: html ?? (row.text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!) || '&nbsp;') }} />
      </div>;
    })}
  </div>;
}

function DocumentSideContent({ side, which, runId }: { side: ComparedSide; which: 'before' | 'after'; runId: string }) {
  const content = (row: ComparedRow) => row.linked ? <DocumentText text={row.linked} runId={runId} /> : row.text;
  return <div className="px-2 text-sm text-neutral-800">
    {side.rows.map(row => {
      const common = { 'data-callout-target': true, 'data-view-id': `cmp:${which}:${row.anchor}`, 'data-row-state': row.state };
      const wrap = (className: string, children: ReactNode) => <div key={row.anchor} {...common} className={`flex gap-1 rounded px-1 ${rowClass(row, which)} ${className}`}><Marker row={row} side={which} /><div className="min-w-0 flex-1">{children}</div></div>;
      if (row.kind === 'title') return wrap('py-1', <h3 className="text-xl font-semibold">{row.text}</h3>);
      if (row.anchor === 'semantic-title') return wrap('py-0.5', <p className="text-sm text-neutral-600">AKA {content(row)}</p>);
      if (row.kind === 'meta') return wrap('', <p className="text-xs text-neutral-500">{row.text}</p>);
      if (row.kind === 'description') return wrap('py-1.5', <p className="whitespace-pre-line">{content(row)}</p>);
      if (row.kind === 'section') return wrap('mt-3 py-0.5', <h4 className="font-semibold">{row.text}</h4>);
      if (row.kind === 'list-item') return wrap('py-0.5', <p className="whitespace-pre-line"><span aria-hidden="true" className="mr-1.5">•</span>{content(row)}</p>);
      return wrap('py-1', <p className="whitespace-pre-line">{content(row)}</p>);
    })}
  </div>;
}

function SidePane({ detail, which, runId, name }: { name?: string; detail: ChangeDetail; which: 'before' | 'after'; runId: string }) {
  const side = detail.item[which], compared = detail[which];
  const label = which === 'before' ? 'Before' : 'After';
  return <section aria-label={`${label} version`} data-view-id={`cmp-${which}-scroll`} className="min-w-0 lg:min-h-0 border-neutral-200 lg:overflow-auto lg:[&:first-child]:border-r">
    <header className={`sticky top-0 z-10 flex flex-wrap items-baseline gap-x-2 border-b px-3 py-2 text-xs ${which === 'before' ? 'bg-red-50/95' : 'bg-green-50/95'}`}>
      <strong className="text-sm">{label}</strong>
      <span title={runId} className="break-all font-mono text-neutral-600">{name || runId}</span>
      <span className="ml-auto"><SideLink item={detail.item} side={side} runId={runId} which={label} /></span>
    </header>
    {!side && <p className="p-4 text-sm text-neutral-500">Not present in this run.</p>}
    {side && !compared && <p className="p-4 text-sm text-neutral-500">This run did not capture this version.</p>}
    {compared && (detail.item.kind === 'scenario' ? <ScenarioSideContent side={compared} which={which} runId={runId} /> : <DocumentSideContent side={compared} which={which} runId={runId} />)}
  </section>;
}

const comparisonScrollers = ['cmp-scroll', 'cmp-before-scroll', 'cmp-after-scroll'];
/** Report the comparison panes as unscrolled so the closed dialog's positions leave the view link. */
function forgetComparisonScroll(): void {
  for (const id of comparisonScrollers) {
    const node = document.querySelector<HTMLElement>(`[data-view-id="${id}"]`);
    if (node) { node.scrollTop = 0; node.scrollLeft = 0; node.dispatchEvent(new Event('scroll')); }
  }
}

const contentOffset = (pane: HTMLElement, node: Element) => node.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;

/**
 * Side by side, the Before and After panes scroll vertically as one: unchanged rows stay level,
 * and where one side's change is longer, the other side moves proportionally through its shorter part.
 * Horizontal scrolling stays per pane. Returns a map from After positions to Before positions.
 */
function useAlignedScroll(detail: ChangeDetail | null) {
  const toBefore = useRef<((y: number) => number) | null>(null);
  useEffect(() => {
    toBefore.current = null;
    if (!detail?.before || !detail.after) return;
    const before = document.querySelector<HTMLElement>('[data-view-id="cmp-before-scroll"]');
    const after = document.querySelector<HTMLElement>('[data-view-id="cmp-after-scroll"]');
    if (!before || !after) return;
    const pairs = unchangedRowPairs(detail.before.rows, detail.after.rows);
    let forward: AnchorPoint[] = [], backward: AnchorPoint[] = [];
    const measure = () => {
      const offsets = (pane: HTMLElement) => new Map([...pane.querySelectorAll<HTMLElement>('[data-view-id^="cmp:"]')].map(node => [node.dataset.viewId!, contentOffset(pane, node)]));
      const left = offsets(before), right = offsets(after);
      forward = [{ from: 0, to: 0 }];
      for (const [leftAnchor, rightAnchor] of pairs) {
        const from = left.get(`cmp:before:${leftAnchor}`), to = right.get(`cmp:after:${rightAnchor}`), last = forward[forward.length - 1];
        if (from !== undefined && to !== undefined && from >= last.from && to >= last.to) forward.push({ from, to });
      }
      const last = forward[forward.length - 1];
      forward.push({ from: Math.max(before.scrollHeight, last.from), to: Math.max(after.scrollHeight, last.to) });
      backward = invertPoints(forward);
    };
    measure();
    toBefore.current = y => mapPosition(backward, y);
    // A programmatic scroll echoes back as a scroll event; skipping it keeps the panes from chasing each other.
    const echoes = new WeakMap<HTMLElement, number>();
    const follow = (source: HTMLElement, target: HTMLElement, points: () => AnchorPoint[]) => () => {
      const echo = echoes.get(source); echoes.delete(source);
      if (echo !== undefined && Math.abs(source.scrollTop - echo) < 1) return;
      if (getComputedStyle(source).overflowY !== 'auto') return; // Stacked, the panes already share one scroller.
      const reference = source.clientHeight / 3;
      target.scrollTop = mapPosition(points(), source.scrollTop + reference) - reference;
      echoes.set(target, target.scrollTop);
    };
    const fromBefore = follow(before, after, () => forward), fromAfter = follow(after, before, () => backward);
    before.addEventListener('scroll', fromBefore); after.addEventListener('scroll', fromAfter);
    const resize = new ResizeObserver(measure);
    for (const pane of [before, after]) { resize.observe(pane); for (const child of pane.children) resize.observe(child); }
    return () => { before.removeEventListener('scroll', fromBefore); after.removeEventListener('scroll', fromAfter); resize.disconnect(); toBefore.current = null; };
  }, [detail]);
  return toBefore;
}

/** A full-size comparison. Not a native modal dialog, so the report's callout tools stay usable over it. */
export function ComparisonDialog({ view, changeId, onNavigate, runById }: { runById?: Map<string, { displayName?: string }>; view: View; changeId: string; onNavigate: (changeId: string) => void }) {
  const changeSetId = view.changeSet.id;
  const onClose = useCallback(() => { forgetComparisonScroll(); onNavigate(''); }, [onNavigate]);
  const [detail, setDetail] = useState<ChangeDetail | null>(null);
  const [error, setError] = useState('');
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null); setError('');
    void fetch(`${itemUrl(changeSetId)}/items/${encodeURIComponent(changeId)}`, { signal: controller.signal })
      .then(async response => { const body = await response.json(); if (!response.ok) throw new Error(body.error || 'This change could not be loaded.'); setDetail(body); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => controller.abort();
  }, [changeSetId, changeId]);
  // A link that saved the panes' scroll positions restores them; otherwise each comparison opens at its first change.
  const toBefore = useAlignedScroll(detail);
  const restoringScroll = useRef(viewQuery(window.location.href).get('scroll')?.includes('cmp-') ?? false);
  useEffect(() => {
    if (!detail) return;
    if (restoringScroll.current) { restoringScroll.current = false; return; }
    const frame = requestAnimationFrame(() => {
      const reveal = (container: Element | null, target: Element | null | undefined) => {
        if (!(container instanceof HTMLElement) || !target) return;
        const offset = target.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
        container.scrollTop = Math.max(0, offset - container.clientHeight / 3);
      };
      const firstChange = (root: ParentNode | null) => root?.querySelector('[data-row-state]:not([data-row-state="same"])');
      const panes = (['before', 'after'] as const).map(which => document.querySelector(`[data-view-id="cmp-${which}-scroll"]`));
      const sideBySide = panes.every(pane => pane && getComputedStyle(pane).overflowY === 'auto');
      const [before, after] = panes as HTMLElement[];
      if (sideBySide && toBefore.current) {
        // Reveal whichever side's first change comes first, in Before's coordinates; the After pane follows.
        const changes = [firstChange(before) && contentOffset(before, firstChange(before)!), firstChange(after) && toBefore.current(contentOffset(after, firstChange(after)!))]
          .filter((offset): offset is number => typeof offset === 'number');
        if (changes.length) before.scrollTop = Math.max(0, Math.min(...changes) - before.clientHeight / 3);
      } else if (sideBySide) panes.forEach(pane => reveal(pane, firstChange(pane)));
      else reveal(document.querySelector('[data-view-id="cmp-scroll"]'), firstChange(document.querySelector('[data-view-id="cmp-scroll"]')));
      // Record the new positions, including unscrolled panes, so a shared link never carries the previous change's scroll.
      for (const id of comparisonScrollers) document.querySelector(`[data-view-id="${id}"]`)?.dispatchEvent(new Event('scroll'));
    });
    return () => cancelAnimationFrame(frame);
  }, [detail, toBefore]);
  const changed = view.comparison?.items.filter(comparable) ?? [];
  const position = changed.findIndex(item => item.changeId === changeId);
  const item = detail?.item ?? view.comparison?.items.find(entry => entry.changeId === changeId);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      // The callout picker and editor handle Escape first.
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[data-callout-busy]')) return;
      event.preventDefault(); onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return <div data-change-comparison className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 p-0 sm:p-3" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div role="dialog" aria-modal="true" aria-labelledby="comparison-title" data-view-id="comparison-dialog" className="flex h-full w-full max-w-[110rem] flex-col overflow-hidden bg-white shadow-2xl sm:rounded-xl">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        {item && <StatusBadge item={item} />}
        <h2 id="comparison-title" className="min-w-0 flex-1 truncate text-sm font-semibold sm:text-base" title={item?.title}>{item?.title ?? 'Change'}</h2>
        <span className="hidden text-xs text-neutral-500 md:inline" aria-hidden="true"><span className="font-bold text-red-700">−</span> removed · <span className="font-bold text-green-700">+</span> added</span>
        {changed.length > 1 && <>
          <button type="button" className={buttonClass} disabled={position <= 0} aria-label="Previous change" onClick={() => onNavigate(changed[position - 1].changeId)}>←</button>
          <span className="text-xs tabular-nums text-neutral-500">{position + 1} / {changed.length}</span>
          <button type="button" className={buttonClass} disabled={position < 0 || position >= changed.length - 1} aria-label="Next change" onClick={() => onNavigate(changed[position + 1].changeId)}>→</button>
        </>}
        {calloutsEnabled() && <button type="button" data-callout-tool className="rounded border border-brand-300 px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"
          onClick={() => window.dispatchEvent(new Event('report-callout-pick'))}>＋ Callout</button>}
        <button ref={closeRef} type="button" className={buttonClass} onClick={onClose}>Close</button>
      </div>
      {item && item.notes.length > 0 && <p className="border-b bg-neutral-50 px-3 py-1.5 text-xs text-neutral-600">{item.notes.join(' · ')}</p>}
      {error && <p role="alert" className="p-4 text-sm text-red-700">{error}</p>}
      {!detail && !error && <p role="status" className="p-4 text-sm text-neutral-500">Loading comparison…</p>}
      {detail && <div data-view-id="cmp-scroll" className="grid min-h-0 flex-1 grid-cols-1 content-start overflow-auto lg:content-stretch lg:grid-cols-2 lg:overflow-hidden" data-comparison-ready>
        <SidePane detail={detail} which="before" name={runById?.get(view.changeSet.beforeRunId)?.displayName} runId={view.changeSet.beforeRunId} />
        <SidePane detail={detail} which="after" name={runById?.get(view.changeSet.afterRunId)?.displayName} runId={view.changeSet.afterRunId} />
      </div>}
    </div>
  </div>;
}

function DeleteDialog({ open, onClose, view }: { open: boolean; onClose: () => void; view: View }) {
  const tooling = useReportTooling(open);
  const navigate = useNavigate();
  return <Modal open={open} onClose={onClose} labelledBy="delete-change-set-title">
    <h2 id="delete-change-set-title" className="mb-2 text-lg font-bold">Delete change set</h2>
    <p className="mb-4 text-sm text-neutral-600">“{changeSetName(view.changeSet)}” is removed from this list. Its runs and any published websites are not affected.</p>
    {tooling.error && <p role="alert" className="mb-3 text-sm text-red-700">{tooling.error}</p>}
    <div className="flex justify-end gap-2"><button className={buttonClass} onClick={onClose}>Cancel</button>
      <button className="rounded border border-red-700 bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50" disabled={tooling.pending || !tooling.state}
        onClick={() => { void tooling.mutate(`change-sets/${encodeURIComponent(view.changeSet.id)}/delete`, {}).then(result => { if (result) navigate('/change-sets'); }); }}>Delete</button></div>
  </Modal>;
}

export async function loadChangeSet(changeSetId: string, signal: AbortController['signal']): Promise<View> {
  const response = await fetch(itemUrl(changeSetId), { signal });
  const body = await response.json();
  if (!response.ok) throw new Error(isStaticExport() && response.status === 404 ? 'This Change Set is not included in this website.' : body.error || 'This Change Set could not be loaded.');
  return body;
}

/** One Change Set: its description, then the generated comparison of its two runs. */
export default function ChangeSetDetail() {
  const { changeSetId = '' } = useParams();
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [openItem, setOpenItem] = useScenarioSetting('item', '', textView);
  const [showUnchanged, setShowUnchanged] = useScenarioSetting('unchanged', false, booleanView);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const live = !isStaticExport();
  const { runs } = useRuns();
  const runById = new Map(runs.map(run => [run.runId, run]));
  const multiSource = new Set(runs.map(run => run.sourceId)).size > 1;
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void loadChangeSet(changeSetId, controller.signal).then(setView)
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => controller.abort();
  }, [changeSetId, reload]);
  if (error) return <div className="mx-auto max-w-6xl p-6"><p role="alert" className="text-sm text-red-700">{error}</p><Link to="/change-sets" className="mt-3 inline-block text-sm text-brand-600 underline">All change sets</Link></div>;
  if (!view) return <p role="status" className="p-6 text-sm text-neutral-500">Comparing runs…</p>;
  const { changeSet, comparison } = view;
  const items = comparison?.items ?? [];
  const visible = (kind: ChangeItem['kind'], status: ChangeStatus) => items.filter(item => item.kind === kind && item.status === status);
  const unchangedCount = items.filter(item => item.status === 'unchanged').length;
  return <div className="mx-auto max-w-6xl p-4 sm:p-6">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-neutral-200 pb-3">
      <div className="min-w-0">
        <Link to="/change-sets" className="text-xs font-medium text-brand-600 hover:text-brand-700">← Change Sets</Link>
        <h2 data-callout-target data-view-id="change-set-title" className="mt-1 text-xl font-bold text-neutral-900 [overflow-wrap:anywhere]">{changeSet.label || <span className="font-semibold italic text-neutral-500">{changeSetName(changeSet)}</span>}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-neutral-600">
          <RunHoverCard run={runById.get(changeSet.beforeRunId)} showSource={multiSource}><Link to={`/${encodeURIComponent(changeSet.beforeRunId)}`} className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-red-800 hover:underline">Before {runById.get(changeSet.beforeRunId)?.displayName || changeSet.beforeRunId}</Link></RunHoverCard>
          <span aria-hidden="true">→</span>
          <RunHoverCard run={runById.get(changeSet.afterRunId)} showSource={multiSource}><Link to={`/${encodeURIComponent(changeSet.afterRunId)}`} className="rounded bg-green-50 px-1.5 py-0.5 font-mono text-green-800 hover:underline">After {runById.get(changeSet.afterRunId)?.displayName || changeSet.afterRunId}</Link></RunHoverCard>
          <span className="text-neutral-400" title={new Date(changeSet.createdAt).toLocaleString()}>· created {timeAgo(changeSet.createdAt)}</span>
        </div>
      </div>
      {live && <div className="flex gap-2"><button className={buttonClass} onClick={() => setEditing(true)}>Edit</button><button className={buttonClass} onClick={() => setDeleting(true)}>Delete…</button></div>}
    </div>
    {changeSet.description && <section aria-label="Change set description" data-view-id="change-set-description" className="mb-5 rounded-lg border border-neutral-200 bg-white p-4">
      <MarkdownView markdown={changeSet.description} anchorPrefix="cs-description" className="[&_[data-view-id]]:scroll-mt-4" />
    </section>}
    {view.error && <p role="alert" className="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{view.error}</p>}
    {comparison && <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Counts comparison={comparison} />
        <label className="flex items-center gap-1.5 text-xs text-neutral-600"><input type="checkbox" checked={showUnchanged} onChange={event => setShowUnchanged(event.target.checked)} />Show unchanged ({unchangedCount})</label>
      </div>
      {comparison.notes.length > 0 && <ul aria-label="Comparison limitations" className="mb-4 space-y-1 rounded border border-neutral-200 bg-neutral-50 p-3 text-xs text-neutral-600">
        {comparison.notes.map((note, index) => <li key={index}>{note}</li>)}
      </ul>}
      <h3 className="mb-2 mt-4 text-base font-semibold text-neutral-900">Scenarios</h3>
      {(['added', 'removed', 'modified', 'unavailable'] as const).map(status => <Fragment key={status}><ItemGroup title={statusLabel({ kind: 'scenario', status })} items={visible('scenario', status)} view={view} onOpen={setOpenItem} /></Fragment>)}
      {showUnchanged && <ItemGroup title="Unchanged" items={visible('scenario', 'unchanged')} view={view} onOpen={setOpenItem} />}
      {!items.some(item => item.kind === 'scenario' && item.status !== 'unchanged') && <p className="mb-4 text-sm text-neutral-500">No scenario specification changes.</p>}
      <h3 className="mb-2 mt-6 text-base font-semibold text-neutral-900">Documents</h3>
      {(['added', 'removed', 'modified', 'unavailable'] as const).map(status => <Fragment key={status}><ItemGroup title={statusLabel({ kind: 'document', status })} items={visible('document', status)} view={view} onOpen={setOpenItem} /></Fragment>)}
      {showUnchanged && <ItemGroup title="Unchanged" items={visible('document', 'unchanged')} view={view} onOpen={setOpenItem} />}
      {!items.some(item => item.kind === 'document' && item.status !== 'unchanged') && <p className="mb-4 text-sm text-neutral-500">{comparison.before.documentCount === undefined || comparison.after.documentCount === undefined ? 'Document changes are unavailable for these runs.' : 'No document changes.'}</p>}
      <p className="mt-6 text-xs text-neutral-400">{live ? 'Computed now from the captured runs with the current report code' : 'Computed when this website was published'} · comparison schema {comparison.schema} · projection schema {comparison.projectionSchema}</p>
    </>}
    {openItem && comparison && <ComparisonDialog runById={runById} view={view} changeId={openItem} onNavigate={setOpenItem} />}
    {live && <ChangeSetDialog open={editing} existing={changeSet} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setReload(value => value + 1); }} />}
    {live && <DeleteDialog open={deleting} onClose={() => setDeleting(false)} view={view} />}
  </div>;
}

export type ChangeSetMeadowConceptParticipations = [
  ParticipatesIn<typeof changeSet, 'review-changes', typeof ChangeSetDetail>,
];
