import { ReportLink as Link } from '../ReportLink.tsx';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { isStaticExport } from '../staticExport.ts';
import { emptyReviews, findReview, type ReviewData } from '../../scenarioReviews.js';
export function useScenarioReviews() {
  const [data, setData] = useState<ReviewData>(emptyReviews);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/scenario-reviews');
      if (!response.ok) throw new Error('Could not load review history');
      setData(await response.json()); setError(null);
    } catch (cause) { setError(String(cause)); }
  }, []);
  useEffect(() => {
    void refresh();
    const changed = () => { void refresh(); };
    window.addEventListener('scenario-reviews-changed', changed);
    const interval = window.setInterval(changed, 5000);
    return () => { window.removeEventListener('scenario-reviews-changed', changed); window.clearInterval(interval); };
  }, [refresh]);
  const mutate = async (url: string, options: RequestInit) => {
    try {
      const response = await fetch(url, options);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not update review');
      setData(result); setError(null); window.dispatchEvent(new Event('scenario-reviews-changed'));
      return true;
    } catch (cause) { setError(String(cause)); return false; }
  };
  const update = (runId: string, slug: string, action: 'TOREVIEW' | 'REVIEWED' | 'NOTE', note?: string) =>
    mutate(`/api/${encodeURIComponent(runId)}/${encodeURIComponent(slug)}/review`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, note }),
    });
  const remove = (reviewId: string) => mutate(`/api/scenario-reviews/${encodeURIComponent(reviewId)}`, { method: 'DELETE' });
  return { data, error, update, remove };
}
export function ReviewActions({ runId, scenario, reviews, update, remove, onDone }: {
  runId: string; scenario: { slug: string; testName: string; scenarioId?: string }; reviews: ReviewData;
  update: ReturnType<typeof useScenarioReviews>['update'];
  remove: ReturnType<typeof useScenarioReviews>['remove'];
  onDone?: () => void;
}) {
  const review = findReview(reviews, scenario);
  const pending = review?.status === 'TOREVIEW';
  const [draft, setNote] = useState<string>();
  const note = draft ?? review?.note ?? '';
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const editorId = useId();
  const dirty = note.trim() !== (review?.note ?? '');
  const save = async (action: 'TOREVIEW' | 'REVIEWED' | 'NOTE' | 'DELETE') => {
    if (saving) return;
    setSaving(true);
    const success = action === 'DELETE' ? review && await remove(review.id) : await update(runId, scenario.slug, action, note);
    if (success) {
      setNote(undefined);
      onDone?.();
    }
    setSaving(false);
  };
  if (review && deleting === review.id) return <div role="alertdialog" aria-label="Delete review?" aria-describedby={editorId}
    className="w-80 max-w-full p-4 text-left text-sm text-neutral-900"
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setDeleting(undefined); } }}>
    <h3 className="font-semibold">Delete review?</h3>
    <p id={editorId} className="my-3 text-xs leading-5 text-neutral-600">This removes the review, its note, and its history for this scenario across all local runs. It can’t be undone.</p>
    <div className="flex justify-end gap-2 text-xs font-medium">
      <button type="button" autoFocus disabled={saving} className="rounded-md border border-neutral-200 px-3 py-2 hover:bg-neutral-50"
        onClick={() => setDeleting(undefined)}>Cancel</button>
      <button type="button" disabled={saving} className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700 hover:bg-red-100"
        onClick={() => void save('DELETE')}>Delete review</button>
    </div>
  </div>;
  return <div className="w-80 max-w-full max-sm:w-full p-4 text-left text-xs text-neutral-700">
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <label htmlFor={editorId} className="text-sm font-semibold text-neutral-900">Review note</label>
      {review ? <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium ${pending ? 'bg-violet-50 text-violet-700' : 'bg-emerald-50 text-emerald-700'}`}>
        <svg aria-hidden="true" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="10" cy="10" r="8" /><path d={pending ? 'M10 5v5l3 2' : 'm6 10 3 3 5-6'} />
        </svg>
        {pending ? 'Pending' : 'Completed'}
      </span> : <span className="text-neutral-500">Optional</span>}
    </div>
    <textarea id={editorId} title="Cmd/Ctrl+Enter to save" placeholder="What should I look for?" maxLength={500} rows={3}
      value={note} disabled={saving} onChange={event => setNote(event.target.value)}
      onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); void save(review ? 'NOTE' : 'TOREVIEW'); } }}
      className="block max-h-48 min-h-20 w-full resize-y rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm leading-5 text-neutral-900 placeholder:text-neutral-400 focus:border-violet-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-100" />
    {review && <div className="mt-2 flex items-center justify-between gap-2">
      <button type="button" disabled={saving} onClick={() => setDeleting(review.id)}
        className="-ml-2 flex items-center gap-1.5 rounded-md px-2 py-1.5 font-medium text-neutral-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-50">
        <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />
        </svg>
        Delete review
      </button>
      <button type="button" disabled={saving || !dirty} onClick={() => void save('NOTE')}
        className="ml-auto rounded-md bg-violet-100 px-3 py-1.5 font-semibold text-violet-800 hover:bg-violet-200 disabled:cursor-default disabled:bg-neutral-100 disabled:text-neutral-400">Save note</button>
    </div>}
    <div className={review ? 'mt-3 border-t border-neutral-200 pt-3' : 'mt-3'}>
      <button type="button" disabled={saving} onClick={() => void save(pending ? 'REVIEWED' : 'TOREVIEW')}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-violet-100 bg-violet-50 px-3 py-2 font-medium text-violet-700 hover:bg-violet-100 disabled:opacity-50">
        <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d={pending ? 'm5 12 4 4L19 6' : review ? 'M4 4v6h6M4 10a8 8 0 1 1 1 7' : 'M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0'} />
        </svg>
        {pending ? 'Complete review' : review ? 'Reopen review' : 'Mark for review'}
      </button>
    </div>
  </div>;
}

export function ScenarioReviewMenu(props: Parameters<typeof ReviewActions>[0]) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
  useLayoutEffect(() => {
    const anchor = trigger.current, menu = panel.current;
    if (!open || !anchor || !menu) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const left = Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8));
      const top = rect.bottom + menu.offsetHeight + 12 <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - menu.offsetHeight - 4);
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    };
    const outside = (event: PointerEvent) => {
      if (!anchor.contains(event.target as globalThis.Node) && !menu.contains(event.target as globalThis.Node)) setOpen(false);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    document.addEventListener('pointerdown', outside);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);
  if (isStaticExport()) return null;
  return <div onKeyDown={event => { if (open && event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <button ref={trigger} aria-label={`Review actions for ${props.scenario.testName}`} aria-expanded={open}
      className="flex h-6 w-8 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100 aria-expanded:bg-violet-100 aria-expanded:text-violet-700" onClick={() => setOpen(!open)}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="currentColor">
        <circle cx="3" cy="9" r="1.5" /><circle cx="9" cy="9" r="1.5" /><circle cx="15" cy="9" r="1.5" />
      </svg>
    </button>
    {open && <div ref={panel} className="fixed z-50 max-h-[calc(100vh-1rem)] w-80 max-w-[calc(100vw-1rem)] overflow-auto rounded-xl border border-neutral-200 bg-white shadow-xl">
      <ReviewActions {...props} onDone={close} />
    </div>}
  </div>;
}
export function ReviewLog({ data }: { data: ReviewData }) {
  return <section aria-label="Review log" className="mt-4 space-y-2">
    <h2 className="text-sm font-semibold">Review log</h2>
    {[...data.events].reverse().map(event => <article key={event.id} className="rounded border border-neutral-200 bg-white p-3 text-xs">
      <div className="flex flex-wrap gap-2"><time dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleString()}</time>
        <strong>{event.action === 'TOREVIEW' ? 'Marked for review' : event.action === 'NOTE' ? 'Note updated' : 'Review completed'}</strong>
        <Link className="text-brand-600 underline" to={`/${event.runId}/${event.slug}`}>{event.testName}</Link></div>
      {event.note && <p className="mt-1 whitespace-pre-wrap break-words text-neutral-700">{event.note}</p>}
      <details className="mt-1 text-neutral-500"><summary className="cursor-pointer">Captured metadata</summary>
        <dl className="mt-1 space-y-1"><div>Run: {event.runId}</div><div>Scenario ID: {event.scenarioId ?? event.reviewId}</div>
          <div>Code revision: {event.codeRevision ?? 'Not captured in this recording'}{event.uncommittedCode ? ' (with local changes)' : ''}</div>
          <div>Source: {event.testFile ?? 'Not captured'}</div></dl>
      </details>
    </article>)}
    {!data.events.length && <p className="text-xs text-neutral-500">No reviews recorded yet.</p>}
  </section>;
}
