import { ReportLink as Link } from '../ReportLink.tsx';
import { useViewSearchParams } from '../useScenarioViewState.ts';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useScenarioSetting } from '../useScenarioViewState.ts';
import { booleanView, enumView, jsonView, numberView, type ViewCodec } from '../scenarioViewState.ts';
import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { useParams } from 'react-router-dom';
import { documentUrl } from './DocumentText.tsx';
import type { DocumentKind } from '../../../../../concepts/documents.js';
import { addScenarioFilterTerm, formatScenarioFilterExpression, parseScenarioFilterExpression } from '../scenarioFilterExpression.ts';
import { ConceptDetails } from './ConceptPage.tsx';

type Mode = 'embedded' | 'sidebar' | 'floating';
type Location = { id: string; implementation?: string };
type Bounds = { x: number; y: number; width: number; height: number };
const prefix = 'report-concept-';
const read = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(window.localStorage.getItem(prefix + key) ?? 'null') ?? fallback; } catch { return fallback; }
};
const save = (key: string, value: unknown) => { try { window.localStorage.setItem(prefix + key, JSON.stringify(value)); } catch { /* Optional layout preference. */ } };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(Number.isFinite(value) ? value : min, Math.max(min, max)));
const fit = (bounds: Bounds): Bounds => {
  const width = clamp(bounds.width, 300, window.innerWidth - 24);
  const height = clamp(bounds.height, 220, window.innerHeight - 72);
  return { width, height, x: clamp(bounds.x, 12, window.innerWidth - width - 12), y: clamp(bounds.y, 56, window.innerHeight - height - 12) };
};

const locationView = jsonView<Location>(value => Boolean(value && typeof value === 'object' && typeof (value as Location).id === 'string' && ((value as Location).implementation === undefined || typeof (value as Location).implementation === 'string')));
const historyView = jsonView<Location[]>(value => Array.isArray(value) && value.every(item => locationView.parse(JSON.stringify(item)) !== undefined));
const boundsView = jsonView<Bounds>(value => Boolean(value && typeof value === 'object' && ['x', 'y', 'width', 'height'].every(key => typeof (value as Record<string, unknown>)[key] === 'number' && Number.isFinite((value as Record<string, number>)[key]))));
function useConceptSetting<T>(shared: boolean, key: string, initial: T | (() => T), codec: ViewCodec<T>): [T, Dispatch<SetStateAction<T>>] {
  const local = useState(initial), linked = useScenarioSetting(key, initial, codec);
  return shared ? linked : local;
}

export default function ConceptExplorer({ concept: selected, selectedConceptIds, onSelectConcept, onSidebarWidth, scenario, linkedView = false }: {
  concept: { id: string; name: string } | null;
  selectedConceptIds: string[];
  onSelectConcept?: (id: string, add: boolean, kind: DocumentKind) => void;
  onSidebarWidth?: (width: number) => void;
  linkedView?: boolean;
  scenario?: { runId: string; counts: Readonly<Record<string, number>> | null; shareView?: boolean; onClose: () => void };
}) {
  const shared = Boolean(scenario?.shareView || linkedView);
  const key = (field: string) => `${scenario ? 'concept' : 'docExplorer'}${field}`;
  const [documentKind, setDocumentKind] = useState<DocumentKind>('concept');
  const { runId: routeRunId } = useParams();
  const runId = scenario?.runId ?? routeRunId;
  const [searchParams] = useViewSearchParams();
  const [lastSelected, setLastSelected] = useState(selected);
  const [expanded, setExpanded] = useConceptSetting(shared && !scenario, key('Open'), Boolean(scenario), booleanView);
  const [mode, setMode] = useConceptSetting<Mode>(shared && !scenario, key('Mode'), scenario ? 'floating' : 'embedded', enumView(['embedded', 'sidebar', 'floating']));
  const [location, setLocation] = useConceptSetting<Location>(shared, key('Page'), { id: selected?.id ?? '' }, locationView);
  const [history, setHistory] = useConceptSetting<Location[]>(shared, key('History'), [], historyView);
  const [rawBounds, setBounds] = useConceptSetting(shared, key('Bounds'), () => fit(shared ? { x: window.innerWidth - 680, y: 90, width: 640, height: 560 } : read<Bounds>('bounds', { x: window.innerWidth - 680, y: 90, width: 640, height: 560 })), boundsView);
  const bounds = fit(rawBounds);
  const [sidebarWidth, setSidebarWidth] = useConceptSetting(shared, key('Width'), () => clamp(shared ? 420 : read<number>('sidebar-width', 420), 300, window.innerWidth - 120), numberView);
  const concept = selected ?? lastSelected ?? (shared && location.id ? { id: location.id, name: location.id } : null);
  const previousRoot = useRef(selected?.id);
  const gesture = useRef<{ kind: 'move' | 'floating' | 'sidebar'; x: number; y: number; bounds: Bounds; width: number } | null>(null);
  const selectionFromExplorer = useRef(false);
  const selectionKey = selectedConceptIds.join('\0');
  useEffect(() => {
    if (selected) {
      setLastSelected(selected);
      if ((!shared || previousRoot.current !== selected.id) && !selectionFromExplorer.current) { setLocation({ id: selected.id }); setHistory([]); }
    }
    previousRoot.current = selected?.id;
    selectionFromExplorer.current = false;
  }, [selected, selectionKey, shared, setHistory, setLocation]);
  useEffect(() => { if (!scenario) save('mode', mode); }, [mode, scenario]);
  useEffect(() => { if (!scenario) save('bounds', bounds); }, [bounds, scenario]);
  useEffect(() => { if (!scenario) save('sidebar-width', sidebarWidth); }, [sidebarWidth, scenario]);
  useEffect(() => {
    onSidebarWidth?.(expanded && mode === 'sidebar' ? sidebarWidth + 12 : 0);
    return () => onSidebarWidth?.(0);
  }, [expanded, mode, sidebarWidth, onSidebarWidth]);
  useEffect(() => {
    const resize = () => { setBounds(value => fit(value)); setSidebarWidth(value => clamp(value, 300, window.innerWidth - 120)); };
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [setBounds, setSidebarWidth]);
  if (!concept) return null;
  const navigate = (id: string, implementation?: string) => {
    setHistory(value => [...value, location]); setLocation({ id, implementation });
  };
  const begin = (event: PointerEvent<HTMLElement>, kind: 'move' | 'floating' | 'sidebar') => {
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind, x: event.clientX, y: event.clientY, bounds, width: sidebarWidth };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const start = gesture.current;
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (start.kind === 'move') setBounds(fit({ ...start.bounds, x: start.bounds.x + dx, y: start.bounds.y + dy }));
    else if (start.kind === 'sidebar') setSidebarWidth(clamp(start.width - dx, 300, window.innerWidth - 120));
    else setBounds({ ...start.bounds,
      width: clamp(start.bounds.width + dx, 300, window.innerWidth - start.bounds.x - 12),
      height: clamp(start.bounds.height + dy, 220, window.innerHeight - start.bounds.y - 12) });
  };
  const end = () => { gesture.current = null; };
  const viewedConceptSelected = selectedConceptIds.includes(location.id);
  const selectConcept = (add: boolean) => {
    selectionFromExplorer.current = true;
    onSelectConcept?.(location.id, add, documentKind);
  };
  const close = () => { setExpanded(false); scenario?.onClose(); };
  const relatedCount = scenario?.counts ? scenario.counts[location.id] ?? 0 : null;
  const relatedParams = new window.URLSearchParams(searchParams);
  const section = documentKind === 'design-pressure' ? 'pressure' : documentKind === 'fixture' ? 'bundle' : 'doc';
  const mix = relatedParams.get('mix');
  if (mix) {
    const parsed = parseScenarioFilterExpression(mix);
    if (parsed.expression) relatedParams.set('mix', formatScenarioFilterExpression(addScenarioFilterTerm(parsed.expression, section, location.id)));
  } else if (!relatedParams.getAll(section).includes(location.id)) relatedParams.append(section, location.id);
  const selectRelated = scenario && documentKind !== 'code-boundary' && <Link to={`/${scenario.runId}?${relatedParams}`} className="inline-flex cursor-pointer items-center gap-2 rounded border border-brand-200 px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50">
    Select related scenarios <span className="rounded-full bg-brand-100 px-1.5 py-0.5 tabular-nums" aria-label={relatedCount === null ? 'Loading related scenarios' : `${relatedCount} related scenarios`}>{relatedCount ?? '…'}</span>
  </Link>;
  const openPage = <Link to={documentUrl(location.id, runId, location.implementation)}
    target="_blank" rel="noopener noreferrer" onClick={() => window.setTimeout(close, 0)} className="cursor-pointer rounded border border-neutral-300 bg-white px-2 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
    Open in new page <span aria-hidden="true">↗</span>
  </Link>;
  const displayControl = <label className="flex items-center gap-1 text-xs text-neutral-500">View
    <select aria-label="Concept display" value={mode} className="rounded border bg-white px-2 py-1 text-neutral-700"
      onChange={event => { setMode(event.target.value as Mode); setExpanded(true); }}>
      <option value="embedded">Embedded</option><option value="sidebar">Sidebar</option><option value="floating">Floating</option>
    </select>
  </label>;
  const content = <>
    {(history.length > 0 || location.id !== concept.id || location.implementation) && <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2 text-xs">
      {history.length > 0 && <button className="cursor-pointer text-brand-600 hover:underline" onClick={() => {
        setLocation(history[history.length - 1]); setHistory(value => value.slice(0, -1));
      }}>← Back</button>}
      {(location.id !== concept.id || location.implementation) && <button className="cursor-pointer text-brand-600 hover:underline"
        onClick={() => { setLocation({ id: concept.id }); setHistory([]); }}>Return to {concept.name}</button>}
    </div>}
    {!scenario && <div role="group" aria-label="Concept selection" className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs">
      <span className={`mr-auto ${viewedConceptSelected ? 'font-medium text-brand-600' : 'text-neutral-400'}`}>
        {viewedConceptSelected ? '✓ Selected' : 'Not selected'}
      </span>
      <button className="cursor-pointer rounded border border-brand-200 px-2 py-1 font-medium text-brand-600 hover:bg-brand-50 disabled:cursor-default disabled:opacity-40"
        title="Make this the only selected concept" disabled={viewedConceptSelected && selectedConceptIds.length === 1}
        onClick={() => selectConcept(false)}>Select</button>
      <button className="cursor-pointer rounded border border-neutral-200 px-2 py-1 text-neutral-600 hover:bg-neutral-50 disabled:cursor-default disabled:opacity-40"
        disabled={viewedConceptSelected} onClick={() => selectConcept(true)}>Add to selection</button>
    </div>}
    <div data-view-id="concept-scroll" className="min-h-0 flex-1 overflow-auto p-4" key={`${location.id}:${location.implementation ?? ''}`}>
      <ConceptDetails runId={runId} onDocumentKind={setDocumentKind} conceptId={location.id} selected={location.implementation} onNavigate={navigate} showTitle={mode !== 'embedded' || location.id !== concept.id} />
    </div>
  </>;
  const detached = expanded && mode !== 'embedded' ? createPortal(
    <section data-concept-view data-view-id="concept-panel" role={mode === 'floating' ? 'dialog' : 'region'} aria-label={mode === 'floating' ? 'Floating concept details' : 'Concept sidebar'}
      aria-modal={mode === 'floating' ? false : undefined}
      className={`fixed z-40 flex flex-col border border-neutral-200 bg-white shadow-xl ${mode === 'floating' ? 'rounded-lg' : ''}`}
      style={mode === 'floating' ? { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height } : { right: 0, top: 56, bottom: 0, width: sidebarWidth }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
      <div data-concept-panel-header className={`flex flex-wrap items-center gap-3 border-b bg-neutral-50 px-4 py-2 ${mode === 'floating' ? 'cursor-move select-none' : ''}`}
        style={mode === 'floating' ? { touchAction: 'none' } : undefined}
        onPointerDown={event => {
          if (mode === 'floating' && event.button === 0 && !(event.target instanceof window.Element && event.target.closest('a, button, input, select, label'))) begin(event, 'move');
        }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        {mode === 'floating' ? <div role="button" tabIndex={0} aria-label="Move concept panel" className="mr-auto cursor-move select-none font-semibold text-neutral-700" style={{ touchAction: 'none' }}
          onKeyDown={event => { if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault(); setBounds(value => fit({ ...value, x: value.x + (event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0), y: value.y + (event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0) })); }}>Concept details ⋮⋮</div>
          : <span className="mr-auto font-semibold text-neutral-700">Concept details</span>}
        {selectRelated}{openPage}{!scenario && displayControl}
        <button aria-label="Close concept details" className="cursor-pointer rounded px-2 py-1 text-neutral-500 hover:bg-neutral-200" onClick={close}>✕</button>
      </div>
      {content}
      {mode === 'sidebar' ? <div role="separator" aria-label="Resize concept sidebar" aria-orientation="vertical" aria-valuemin={300} aria-valuemax={window.innerWidth - 120} aria-valuenow={sidebarWidth} tabIndex={0}
        className="absolute inset-y-0 left-0 w-2 cursor-col-resize hover:bg-brand-100" style={{ touchAction: 'none' }}
        onPointerDown={event => begin(event, 'sidebar')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setSidebarWidth(value => clamp(value + (event.key === 'ArrowLeft' ? 20 : -20), 300, window.innerWidth - 120)); } }} />
        : <button aria-label="Resize concept panel" className="absolute bottom-0 right-0 h-5 w-5 cursor-nwse-resize text-neutral-400" style={{ touchAction: 'none' }}
          onPointerDown={event => begin(event, 'floating')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
          onKeyDown={event => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); setBounds(value => fit({ ...value, width: value.width + (event.key === 'ArrowLeft' ? -20 : event.key === 'ArrowRight' ? 20 : 0), height: value.height + (event.key === 'ArrowUp' ? -20 : event.key === 'ArrowDown' ? 20 : 0) })); } }}>◢</button>}
    </section>, document.body) : null;
  if (scenario) return detached;
  return <section aria-label="Concept explorer" hidden={!selected && (!expanded || mode !== 'embedded')} className="mt-2 rounded border border-neutral-200 bg-white">
    <div className="flex flex-wrap items-center gap-3 px-3 py-2">
      <h2 className="mr-auto text-sm font-semibold text-neutral-800">{concept.name}</h2>
      <button aria-label={expanded ? 'Hide concept details' : 'Show concept details'} aria-expanded={expanded}
        className="cursor-pointer text-xs font-medium text-brand-600" onClick={() => setExpanded(value => !value)}>{expanded ? '▾' : '▸'} Details</button>
      {(!expanded || mode === 'embedded') && <>{openPage}{!scenario && displayControl}</>}
    </div>
    {expanded && mode === 'embedded' && <div aria-label="Concept details" className="flex flex-col border-t">{content}</div>}
    {detached}
  </section>;
}
