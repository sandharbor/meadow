/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useEffect, useState } from 'react';
import type { ChangeItem } from '../../changeSetComparison.ts';
import { changeSetName } from '../../changeSetName.ts';
import type { ChangeSetView } from '../../server/changeSets.ts';
import { ReportLink as Link } from '../ReportLink.tsx';
import { booleanView, textView } from '../scenarioViewState.ts';
import { useScenarioSetting } from '../useScenarioViewState.ts';
import { ComparisonDialog, SideLink, comparable, loadChangeSet, statusTone } from './ChangeSetDetail.tsx';
import { useChangeSets } from './ChangeSets.tsx';
import { Modal, buttonClass } from './ReportOperations.tsx';

const labels = { added: 'Added', modified: 'Modified', removed: 'Deleted' } as const;
type Status = keyof typeof labels;
const statuses = Object.keys(labels) as Status[];
type ScenarioChange = ChangeItem & { status: Status };
const pill = 'rounded-full px-3 py-1 text-xs font-medium text-neutral-700 [overflow-wrap:anywhere]';
const row = 'filter-section filter-change-sets mb-1 rounded-md px-3 py-1.5 text-xs';
const setId = (term: string) => term.split('/')[0];

// A refinement is a single mix term, so "Without" and nested groups keep their meaning.
function indexChanges(view: ChangeSetView, runId: string) {
  const before = view.changeSet.beforeRunId === runId;
  const side = before ? 'before' : 'after';
  const opposite = before ? 'after' : 'before';
  const otherRun = before ? view.changeSet.afterRunId : view.changeSet.beforeRunId;
  const items = (view.comparison?.items ?? []).filter((item): item is ScenarioChange =>
    item.kind === 'scenario' && Object.hasOwn(labels, item.status));
  const bySlug = new Map<string, ScenarioChange>();
  const missing: ScenarioChange[] = [];
  for (const item of items) {
    const execution = item[side]?.executed;
    if (execution) bySlug.set(execution.slug, item);
    else missing.push(item);
  }
  return { view, bySlug, missing, opposite, otherRun, before, id: view.changeSet.id } as const;
}
type Changes = ReturnType<typeof indexChanges>;

function OtherSide({ changes, item }: { changes: Changes; item: ScenarioChange }) {
  return <SideLink item={item} side={item[changes.opposite]} runId={changes.otherRun} which={changes.before ? 'After' : 'Before'} />;
}

function Refinements({ changes, terms, choose, annotate, setAnnotate }: {
  changes: Changes; terms: string[]; choose: (value: string) => void;
  annotate: boolean; setAnnotate: (value: boolean) => void;
}) {
  const [missing, setMissing] = useState<Status | 'unexecuted'>();
  const { id, before, bySlug, view } = changes;
  const absent = before ? 'added' : 'removed';
  const unexecuted = changes.missing.filter(item => item.status !== absent);
  const absentItems = changes.missing.filter(item => item.status === absent);
  const items = missing === 'unexecuted' ? unexecuted : absentItems;
  const popup = (status: Status | 'unexecuted', label: string, count: number) =>
    <button type="button" className={pill + ' bg-white ring-1 ring-inset ring-amber-200 enabled:hover:bg-amber-100 disabled:opacity-50'}
      disabled={!count} aria-haspopup="dialog" onClick={() => setMissing(status)}>{label} ({count}){count > 0 && ' …'}</button>;
  return <div className={row + ' area-subareas'}>
    <div role="group" aria-label="Scenario changes" className="filter-row">
      <span className="filter-label font-medium text-neutral-600">Changes</span>
      <div className="filter-all"><button type="button" className={pill + ' filter-default'} aria-pressed={terms.includes(id)}
        onClick={() => choose(id)}>All ({bySlug.size})</button></div>
      <div className="filter-choices">
        {statuses.map(status => {
          if (absent === status) return <span key={status}>{popup(status, labels[status], absentItems.length)}</span>;
          const count = [...bySlug.values()].filter(item => item.status === status).length;
          const term = id + '/' + status;
          const selected = terms.includes(term);
          return <button type="button" key={status} className={pill + ' disabled:opacity-50'} aria-pressed={selected}
            disabled={!count && !selected} onClick={() => choose(selected ? id : term)}>{labels[status]} ({count})</button>;
        })}
        {unexecuted.length > 0 && popup('unexecuted', 'Not run', unexecuted.length)}
        <label className="flex cursor-pointer items-center gap-1.5 px-1 py-1 text-neutral-700">
          <input type="checkbox" checked={annotate} onChange={event => setAnnotate(event.target.checked)} />Annotate scenarios
        </label>
        <Link className="ml-auto text-brand-700 underline" to={'/change-sets/' + encodeURIComponent(id)}>Open change set</Link>
      </div>
    </div>
    {view.comparison?.notes.map(note => <p key={note} className="mt-1 text-amber-900">{note}</p>)}
    {missing && <Modal open onClose={() => setMissing(undefined)} labelledBy="absent-scenarios">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="absent-scenarios" className="text-base font-semibold">{missing === 'unexecuted' ? 'Scenarios not run' : labels[missing] + ' scenarios'} ({items.length})</h2>
        <button className={buttonClass} onClick={() => setMissing(undefined)}>Close</button>
      </div>
      <ul className="divide-y text-sm">{items.map(item => <li key={item.changeId} className="flex items-center justify-between gap-3 py-2">
        <span className="[overflow-wrap:anywhere]">{item.title}</span><OtherSide changes={changes} item={item} />
      </li>)}</ul>
    </Modal>}
  </div>;
}

/** The list is cheap. Load comparison data only for the selected set(s), including terms in a saved mix. */
export function useRunChangeSets(runId: string, terms: string[]) {
  const { changeSets, error } = useChangeSets();
  const choices = (changeSets ?? []).filter(set => set.beforeRunId === runId || set.afterRunId === runId);
  const ids = choices.filter(set => terms.some(term => setId(term) === set.id)).map(set => set.id).join(',');
  const [loaded, setLoaded] = useState<{ ids: string; runId: string; changes: Changes[]; error?: string }>();
  const [annotate, setAnnotate] = useScenarioSetting('annotate', true, booleanView);
  const [compare, setCompare] = useScenarioSetting('compare', '', textView);
  useEffect(() => {
    if (!ids) return;
    const controller = new AbortController();
    void Promise.all(ids.split(',').map(async id => {
      const view = await loadChangeSet(id, controller.signal);
      if (view.error || !view.comparison) throw new Error(view.error || 'This comparison is unavailable.');
      return indexChanges(view, runId);
    })).then(result => { if (!controller.signal.aborted) setLoaded({ ids, runId, changes: result }); })
      .catch(reason => { if (!controller.signal.aborted) setLoaded({ ids, runId, changes: [], error: String(reason) }); });
    return () => controller.abort();
  }, [ids, runId]);
  const result = loaded?.ids === ids && loaded.runId === runId ? loaded : undefined;
  const active = result?.changes ?? [];
  const failure = result?.error;
  const unavailable = changeSets && terms.some(term => !choices.some(set => set.id === setId(term)));
  const comparing = active.find(change => compare.startsWith(change.id + '/'));
  const navigate = (id: string, changeId: string) => setCompare(changeId ? id + '/' + changeId : '');

  const controls = (choose: (term: string) => void) => !choices.length && !terms.length ? null : <>
    <div className={row}>
      <div role="group" aria-label="Change sets" className="filter-row">
        <span className="filter-label font-medium text-neutral-600">Change sets</span>
        <div className="filter-all"><button className={pill + ' filter-default'} aria-pressed={!terms.length} onClick={() => choose('')}>All</button></div>
        <div className="filter-choices">{choices.map(set => {
          const selected = terms.some(term => setId(term) === set.id);
          return <button key={set.id} className={pill} aria-pressed={selected} title={set.beforeRunId + ' → ' + set.afterRunId}
            onClick={() => choose(selected ? '' : set.id)}>{changeSetName(set)} <span className="opacity-70">· {set.beforeRunId === runId ? 'Before' : 'After'}</span></button>;
        })}</div>
      </div>
    </div>
    {terms.length > 0 && (error || failure || unavailable
      ? <p role="alert" className="mb-2 text-xs text-red-700">{error || failure || 'This change set is unavailable for this run.'}</p>
      : !active.length && <p role="status" className="mb-2 text-xs text-neutral-500">Comparing runs…</p>)}
    {active.map(changes => <Refinements key={changes.id} {...{ changes, terms, choose, annotate, setAnnotate }} />)}
    {comparing && <ComparisonDialog view={comparing.view} changeId={compare.slice(comparing.id.length + 1)} onNavigate={item => navigate(comparing.id, item)} />}
  </>;

  return {
    controls,
    label(term: string) {
      const [id, status] = term.split('/');
      const set = choices.find(candidate => candidate.id === id);
      return set ? changeSetName(set) + (status ? ' · ' + labels[status as Status] : '') : term;
    },
    values(slug: string) {
      const values = new Set<string>();
      for (const changes of active) {
        const item = changes.bySlug.get(slug);
        if (item) { values.add(changes.id); values.add(changes.id + '/' + item.status); }
      }
      return values;
    },
    annotation(slug: string) {
      if (!annotate || !active.length) return null;
      return active.map(changes => {
        const item = changes.bySlug.get(slug);
        if (!item) return null;
        return <div key={changes.id} data-view-id={'change:' + changes.id + ':' + item.changeId}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs" onClick={event => event.stopPropagation()}>
          <Link className="min-w-0 truncate text-neutral-600 hover:underline" to={'/change-sets/' + encodeURIComponent(changes.id)}
            title={changeSetName(changes.view.changeSet)}>{active.length > 1 ? changeSetName(changes.view.changeSet) : 'Change set'}</Link>
          <span className={'rounded border px-1.5 py-0.5 font-medium ' + statusTone[item.status]}>{labels[item.status]}</span>
          <OtherSide changes={changes} item={item} />
          {item.status !== 'added' && comparable(item) && <button className="font-medium text-brand-700 underline" onClick={() => navigate(changes.id, item.changeId)}>Compare</button>}
        </div>;
      });
    },
  };
}
