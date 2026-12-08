import type { ParticipatesIn, reportCallout } from '../../../../../concepts/index.js';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { calloutsView, captureCalloutView, restoreCalloutView, numberView, viewQuery, type ReportCallout } from '../scenarioViewState.ts';
import { updateViewQuery, useScenarioSetting, useViewSearchParams } from '../useScenarioViewState.ts';
import { elementReference, findViewElement } from '../viewElements.ts';
import { calloutsEnabled } from '../staticExport.ts';

export function CopyViewLink() {
  const [copied, setCopied] = useState(false);
  return <button aria-label="Copy view link" title="Copy this exact view" className="rounded border px-2 py-1 text-xs hover:bg-neutral-100"
    onClick={() => { window.dispatchEvent(new Event('report-flush-view')); void navigator.clipboard.writeText(window.location.href).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1800); }); }}>{copied ? 'Link copied' : 'Copy view link'}</button>;
}

export default function ReportCallouts() { return calloutsEnabled() ? <CalloutEditor /> : null; }

/** Keep a URL-only tour across ordinary in-app links. A reload still needs its shared URL. */
export function ReportTourNavigation() {
  const location = useLocation();
  const [query] = useViewSearchParams();
  const raw = query.get('callouts');
  const retained = useRef<string | null>(raw);
  const previousPage = useRef(location.pathname);
  useLayoutEffect(() => {
    if (!calloutsEnabled()) return;
    if (raw !== null) retained.current = raw;
    else if (previousPage.current !== location.pathname && retained.current) {
      updateViewQuery(next => { next.set('callouts', retained.current!); next.set('callout', '-1'); });
    } else retained.current = null;
    previousPage.current = location.pathname;
  }, [raw, location.pathname]);
  return null;
}

function CalloutEditor() {
  const location = useLocation();
  const navigate = useNavigate();
  const [callouts, setCallouts] = useScenarioSetting<ReportCallout[]>('callouts', [], calloutsView);
  const [active, setActive] = useScenarioSetting('callout', 0, numberView);
  const [picking, setPicking] = useState(false);
  const [hover, setHover] = useState<Element | null>(null);
  const [draft, setDraft] = useState<ReportCallout | null>(null);
  const [copied, setCopied] = useState(false);
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const index = active < 0 ? -1 : Math.min(Math.floor(active), callouts.length - 1);
  const current = index >= 0 ? callouts[index] : undefined;

  const presented = useRef<string | null>(null);
  useEffect(() => {
    if (!current) { presented.current = null; return; }
    if (picking || draft) return;
    const identity = JSON.stringify([index, current]);
    if (presented.current === identity) return;
    presented.current = identity;
    if (current.page && current.page !== location.pathname) {
      const query = viewQuery(window.location.href);
      restoreCalloutView(query, current);
      navigate({ pathname: current.page, search: query.toString() }, { replace: true });
    } else updateViewQuery(query => restoreCalloutView(query, current));
    window.dispatchEvent(new Event('report-restore-view'));
  }, [current, index, picking, draft, location.pathname, navigate]);

  // A full-size report overlay offers the same action from inside itself.
  useEffect(() => {
    const pick = () => { setDraft(null); setPicking(true); setHover(null); };
    window.addEventListener('report-callout-pick', pick);
    return () => window.removeEventListener('report-callout-pick', pick);
  }, []);
  useEffect(() => {
    if (!picking) return;
    const target = (event: Event) => event.target instanceof Element && !event.target.closest('[data-callout-tool]') ? event.target.closest('button, input, select, [role="button"], [data-source-line], [data-file-path], [data-callout-target]') ?? event.target : null;
    const preventInteraction = (event: Event) => { if (target(event)) { event.preventDefault(); event.stopImmediatePropagation(); } };
    const move = (event: PointerEvent) => setHover(target(event));
    const click = (event: MouseEvent) => {
      const element = target(event); if (!element) return;
      event.preventDefault(); event.stopImmediatePropagation();
      window.dispatchEvent(new Event('report-flush-view'));
      setDraft({ element: elementReference(element), content: '', view: captureCalloutView(window.location.href), page: location.pathname }); setPicking(false); setHover(null);
    };
    // Escape cancels picking before it can dismiss an underlying dialog.
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); setPicking(false); setHover(null); } };
    document.addEventListener('pointerdown', preventInteraction, true); document.addEventListener('pointermove', move, true); document.addEventListener('click', click, true); document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', preventInteraction, true); document.removeEventListener('pointermove', move, true); document.removeEventListener('click', click, true); document.removeEventListener('keydown', key, true); };
  }, [picking, location.pathname]);

  useEffect(() => {
    let revealed = false;
    const update = () => {
      const element = picking ? hover : current ? findViewElement(current.element) : null;
      if (!element || !element.getClientRects().length) { setBox(previous => previous === null ? previous : null); return; }
      if (!picking && !revealed) { revealed = true; element.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      const rect = element.getBoundingClientRect(), next = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      setBox(previous => previous && Object.keys(next).every(key => previous[key as keyof typeof next] === next[key as keyof typeof next]) ? previous : next);
    };
    update(); const observer = new MutationObserver(update); observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden'] });
    document.addEventListener('scroll', update, true); window.addEventListener('resize', update);
    return () => { observer.disconnect(); document.removeEventListener('scroll', update, true); window.removeEventListener('resize', update); };
  }, [current, picking, hover]);

  const cycle = (direction: number) => setActive(index < 0 ? 0 : (index + direction + callouts.length) % callouts.length);
  return <div data-callout-tool className="flex items-center gap-2">
    <button aria-label={picking ? 'Cancel callout selection' : 'Add callout'} aria-pressed={picking} disabled={!picking && callouts.length >= 50} className="rounded border border-brand-300 px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"
      onMouseDown={event => event.stopPropagation()} onClick={() => { setPicking(value => !value); setHover(null); }}>＋ Callout</button>
    {callouts.length > 0 && <button aria-label={`Show callouts (${callouts.length})`} className="rounded border px-2 py-1 text-xs" onClick={() => setActive(index < 0 ? 0 : -1)}>Callouts ({callouts.length})</button>}
    {createPortal(<>
      {box && <div aria-hidden="true" data-callout-highlight style={{ position: 'fixed', ...box, outline: '3px solid #b47716', background: '#efb83d20', pointerEvents: 'none', zIndex: 60 }} />}
      {picking && <div data-callout-tool data-callout-busy role="status" className="fixed bottom-5 left-1/2 z-[70] -translate-x-1/2 rounded bg-neutral-900 px-4 py-3 text-sm text-white shadow-lg">Choose an element for your callout. Escape cancels.</div>}
      {draft && <section data-callout-tool data-callout-busy role="dialog" aria-label="New callout" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(null); } }} className="fixed right-4 top-20 z-[70] w-[min(380px,calc(100vw-2rem))] rounded-lg border bg-white p-4 text-sm shadow-xl">
        <h2 className="mb-3 font-bold">Add context to this element</h2>
        <label className="block">Callout content<textarea autoFocus aria-label="Callout content" maxLength={4000} rows={5} className="mt-2 w-full rounded border p-2" value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} /></label>
        <div className="mt-3 flex gap-2"><button className="rounded bg-brand-600 px-3 py-2 text-white disabled:opacity-40" disabled={!draft.content.trim()} onClick={() => {
          setCallouts(value => [...value, { ...draft, content: draft.content.trim() }]); setActive(callouts.length); setDraft(null);
        }}>Save callout</button><button className="rounded border px-3 py-2" onClick={() => setDraft(null)}>Cancel</button></div>
      </section>}
      {current && !picking && !draft && <aside data-callout-tool role="dialog" aria-label="Report callout" style={{ position: 'fixed', zIndex: 65, width: 'min(360px, calc(100vw - 24px))', left: Math.max(12, Math.min(box?.left ?? window.innerWidth - 380, window.innerWidth - 380)), top: Math.max(60, Math.min(box ? box.top + box.height + 10 : 90, window.innerHeight - 270)) }} className="rounded-lg border border-amber-400 bg-amber-50 p-4 text-sm shadow-xl">
        <div className="mb-2 flex items-center justify-between"><strong>Callout {index + 1} of {callouts.length}</strong><button aria-label="Close callouts" className="rounded px-2 py-1 hover:bg-amber-100" onClick={() => setActive(-1)}>✕</button></div>
        <p className="max-h-[35vh] overflow-auto whitespace-pre-wrap break-words">{current.content}</p>
        {!box && <p role="status" className="mt-2 text-xs text-neutral-600">The associated element is not visible in this view.</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {callouts.length > 1 && <><button aria-label="Previous callout" className="rounded border px-2 py-1" onClick={() => cycle(-1)}>← Previous</button><button aria-label="Next callout" className="rounded border px-2 py-1" onClick={() => cycle(1)}>Next →</button></>}
          <button className="rounded border px-2 py-1" onClick={() => { window.dispatchEvent(new Event('report-flush-view')); void navigator.clipboard.writeText(window.location.href).then(() => setCopied(true)); }}>{copied ? 'Link copied' : 'Copy callout link'}</button>
          <button aria-label="Delete this callout" className="rounded px-2 py-1 text-neutral-600" onClick={() => { setCallouts(value => value.filter((_, i) => i !== index)); setActive(Math.max(0, index - 1)); }}>Delete</button>
        </div>
      </aside>}
    </>, document.body)}
  </div>;
}

export type ReportCalloutMeadowConceptParticipations = [
  ParticipatesIn<typeof reportCallout, 'author-and-present', typeof CalloutEditor>,
];
