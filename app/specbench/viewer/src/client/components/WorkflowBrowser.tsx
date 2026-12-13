/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { workflowStepDocuments } from '../../../../../concepts/workflows';
import { booleanRecordView } from '../scenarioViewState';
import { useScenarioSetting } from '../useScenarioViewState';
import type { BrowseDocument } from './DocumentBrowser';

type DocumentLink = { id: string; name: string };
type WorkflowProps = {
  documents: BrowseDocument[];
  openDocument: (doc: DocumentLink) => void;
};

const columns = (count: number) => ({ gridTemplateColumns: `repeat(${count || 1}, minmax(0, 1fr))` });

export function WorkflowEntry({ workflow, documents, openDocument, areas }: WorkflowProps & {
  workflow: BrowseDocument; areas?: DocumentLink[];
}) {
  const [expanded, setExpanded] = useScenarioSetting('docsSteps', {}, booleanRecordView);
  const open = expanded[workflow.id] === true;
  const steps = workflowStepDocuments(workflow, documents);
  const toggle = () => setExpanded(previous => {
    const next = { ...previous };
    if (open) delete next[workflow.id];
    else next[workflow.id] = true;
    return next;
  });
  const heading = <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <button className="text-left font-medium text-brand-600 underline" onClick={() => openDocument(workflow)}>{workflow.name}</button>
    {steps.length > 0 && <button className="flex items-center gap-1 rounded text-neutral-600 hover:text-brand-700"
      aria-expanded={open} aria-label={`Steps for ${workflow.name}`} onClick={toggle}>
      <span aria-hidden="true">{open ? '▾' : '▸'}</span>{steps.length} {steps.length === 1 ? 'step' : 'steps'}
    </button>}
  </div>;
  const list = <ol className="list-decimal space-y-1.5 pl-5 text-neutral-500" aria-label={`${workflow.name} steps`}>
    {steps.map(step => <li key={step.id}><button className="text-left align-top text-brand-600 underline" onClick={() => openDocument(step)}>{step.name}</button></li>)}
  </ol>;
  if (!areas) return <div className="space-y-2">{heading}{open && list}</div>;

  const participates = (area: DocumentLink) => workflow.appAreaIds?.includes(area.id);
  const indexes = areas.flatMap((area, index) => participates(area) ? [index] : []);
  const names = areas.filter(participates).map(area => area.name).join(', ') || 'General';
  const first = indexes[0] ?? 0, last = indexes.at(-1) ?? areas.length - 1;
  // Give long step titles at least two columns without widening the workflow's area span.
  const listStart = Math.max(0, Math.min(first, areas.length - 2));
  const listEnd = Math.min(areas.length, Math.max(last + 1, listStart + 2));
  return <div role="group" aria-label={workflow.name} className="relative border-b border-neutral-100 py-1 lg:grid" style={columns(areas.length)}>
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden lg:grid" style={columns(areas.length)}>
      {areas.map(area => <div key={area.id} className="border-l border-neutral-100" />)}
    </div>
    <div className="relative rounded border border-brand-100 bg-brand-50 p-2 lg:mx-1"
      style={{ gridColumn: indexes.length ? `${first + 1} / ${last + 2}` : '1 / -1' }}>
      <div className={indexes.length === 1 ? 'mb-1 text-neutral-500 lg:sr-only' : 'mb-1 text-neutral-500'}>{names}</div>
      {heading}
      {indexes.length > 1 && <div className="mt-2 hidden gap-2 lg:grid" style={columns(last - first + 1)}>
        {areas.slice(first, last + 1).map(area => <span key={area.id} title={area.name} data-area-id={area.id}
          data-applicable={participates(area)} className={participates(area) ? 'rounded border-t-2 border-brand-400' : 'border-t-2 border-dotted border-neutral-300'} />)}
      </div>}
    </div>
    {open && <div className="relative rounded-b border border-t-0 border-neutral-200 bg-neutral-50 p-3 lg:mx-1"
      style={{ gridColumn: indexes.length ? `${listStart + 1} / ${listEnd + 1}` : '1 / -1' }}>{list}</div>}
  </div>;
}

export default function WorkflowBrowser({ documents, areas, openDocument }: WorkflowProps & { areas: DocumentLink[] }) {
  const workflows = documents.filter(doc => doc.documentKind === 'workflow');
  if (!workflows.length) return <p className="text-xs text-neutral-500">No workflows in this catalog.</p>;
  return <div role="region" aria-label="Workflow area swim lanes" className="text-xs">
    <div className="hidden bg-neutral-50 text-center font-semibold lg:grid" style={columns(areas.length)}>
      {areas.map(area => <div key={area.id} className="border-l border-neutral-200 py-2">{area.name.replace(/^Bundle /, '')}</div>)}
    </div>
    {workflows.map(workflow => <WorkflowEntry key={workflow.id} workflow={workflow} documents={documents} areas={areas} openDocument={openDocument} />)}
  </div>;
}
