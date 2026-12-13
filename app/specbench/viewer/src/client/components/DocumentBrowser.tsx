/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { type ReactNode } from 'react';
import type { DocumentSection, DocumentText } from '../../../../../concepts/documents';
import { renderConceptText } from '../../../../../concepts/types';
import WorkflowBrowser, { WorkflowEntry } from './WorkflowBrowser';
import { groupSubAreas, groupUiSubAreas } from '../subAreaGroups';
import { useScenarioSetting } from '../useScenarioViewState.ts';
import { booleanView, enumView, textView } from '../scenarioViewState.ts';

export interface BrowseDocument {
  semanticTitle?: DocumentText;
  id: string; name: string; description: string; documentKind?: string; kind?: string;
  appAreaIds?: readonly string[]; aliases?: readonly string[]; sections?: readonly DocumentSection[];
  subAreas?: readonly { areaId: string; order: number }[];
  parentId?: string;
  stepIds?: readonly string[];
}

const tabs = {
  areas: 'App areas', workflows: 'Workflows', ui: 'UI areas', pressures: 'Design pressures', all: 'All documents',
};
const tabIds = Object.keys(tabs) as (keyof typeof tabs)[];
type DocumentLink = { id: string; name: string };
type BrowserProps = {
  documents: BrowseDocument[]; areas: DocumentLink[]; pressures: ReactNode;
  openDocument: (doc: DocumentLink) => void;
};

function AreaDocuments({ documents, areas, tab, openDocument }: Omit<BrowserProps, 'pressures'> & {
  tab: 'areas' | 'ui';
}) {
  const subAreas = groupSubAreas(areas, documents);
  const ui = groupUiSubAreas(areas, documents);
  const link = (doc: DocumentLink) => <button className="text-left text-brand-600 underline" onClick={() => openDocument(doc)}>{doc.name}</button>;

  function list(items: BrowseDocument[], children = new Map<string | undefined, BrowseDocument[]>()): ReactNode {
    return <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
      {items.map(doc => {
        const nested = children.get(doc.id);
        if (doc.documentKind === 'workflow') return <li key={doc.id} className="basis-full">
          <WorkflowEntry workflow={doc} documents={documents} openDocument={openDocument} />
        </li>;
        return <li key={doc.id} className={nested ? 'basis-full' : undefined}>
          {link(doc)}
          {nested && <div className="ml-1 mt-1.5 border-l-2 pl-3">{list(nested, children)}</div>}
        </li>;
      })}
    </ul>;
  }

  const sections = [...areas, { id: '', name: 'General and cross-cutting' }].map(area => {
    const members = documents.filter(doc => doc.kind !== 'app-area' && (area.id
      ? doc.appAreaIds?.includes(area.id) : !doc.appAreaIds?.length || doc.appAreaIds.length > 1));
    const workflowGroup = subAreas.find(group => group.area.id === area.id);
    const uiGroup = ui.find(group => group.area.id === area.id);
    const workflowChildren = new Map(workflowGroup?.rows.map(row => [row.parent?.id, row.subAreas]));
    const uiChildren = new Map(uiGroup?.rows.map(row => [row.parent?.id, row.uiSubAreas]));
    const workflows = members.filter(doc => doc.documentKind === 'workflow');
    const workflowRoots = workflowChildren.get(undefined) ?? [];
    const uiRoots = uiChildren.get(undefined) ?? [];
    const other = members.filter(doc => doc.documentKind !== 'workflow' && doc.documentKind !== 'workflow-step'
      && !workflowGroup?.subAreas.includes(doc) && !uiGroup?.uiSubAreas.includes(doc));
    if (tab === 'ui' && !uiRoots.length) return null;

    const group = (title: string, content: ReactNode) => tab === 'areas'
      ? <div className="mt-2 grid gap-1 sm:grid-cols-[8rem_1fr]">
          <h4 className="text-xs font-medium text-neutral-600">{title}</h4>{content}
        </div> : content;
    return <section key={area.id} className="space-y-2 border-t border-neutral-100 py-3" aria-label={`${area.name} documents`}>
      <h3 className="font-medium">{area.id ? link(area) : area.name}</h3>
      {tab === 'areas' && workflows.length > 0 && group(tabs.workflows, list(workflows))}
      {tab === 'areas' && workflowRoots.length > 0 && group('Workflow subareas', list(workflowRoots, workflowChildren))}
      {uiRoots.length > 0 && group(tabs.ui, list(uiRoots, uiChildren))}
      {tab === 'areas' && other.length > 0 && group('Other documents', list(other))}
    </section>;
  });
  return sections.some(Boolean) ? sections : <p className="text-xs text-neutral-500">No UI areas in this catalog.</p>;
}

export default function DocumentBrowser({ documents, areas, pressures, openDocument }: BrowserProps) {
  const [tab, setTab] = useScenarioSetting('docsTab', 'areas', enumView(tabIds));
  const [open, setOpen] = useScenarioSetting('docsOpen', false, booleanView);
  const [search, setSearch] = useScenarioSetting('docsSearch', '', textView);
  const query = search.trim().toLocaleLowerCase();
  const matching = query ? documents.filter(doc => [doc.name, doc.description, ...(doc.semanticTitle ? [renderConceptText(doc.semanticTitle)] : []), ...(doc.aliases ?? []),
    ...(doc.sections ?? []).flatMap(section => [section.heading, ...section.blocks.flatMap(block => block.kind === 'paragraph' ? [renderConceptText(block.text)] : block.items.map(text => renderConceptText(text)))])]
    .join(' ').toLocaleLowerCase().includes(query)) : documents;
  return <details open={open} onToggle={event => { if (event.currentTarget.open !== open) setOpen(event.currentTarget.open); }} data-view-id="browse-docs" className="mb-3 rounded border border-neutral-200 px-3 py-2 text-sm">
    <summary className="cursor-pointer font-medium">Browse docs</summary>
    <div className="my-3 flex flex-wrap items-center gap-3">
      <div role="tablist" aria-label="Documentation sections" className="flex flex-wrap gap-1">{tabIds.map(id => <button key={id} role="tab" aria-selected={tab === id} className="rounded px-2 py-1 text-xs aria-selected:bg-brand-100 aria-selected:text-brand-700" onClick={() => setTab(id)}>{tabs[id]}</button>)}</div>
      <input aria-label="Search documents" type="search" placeholder="Search documents…" className="rounded border px-2 py-1 text-xs" value={search} onChange={event => setSearch(event.target.value)} />
    </div>
    {open && <div role="tabpanel" aria-label={query ? 'Document search results' : tabs[tab]}>
      {query || tab === 'all' ? <>
        {query && <p className="mb-2 text-xs text-neutral-500">{matching.length} matching documents</p>}
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">{matching.map(doc =>
          <button key={doc.id} className="text-left text-brand-600 underline" onClick={() => openDocument(doc)}>{doc.name}</button>)}</div>
      </> : tab === 'pressures' ? pressures
        : tab === 'workflows' ? <WorkflowBrowser documents={documents} areas={areas} openDocument={openDocument} />
        : <AreaDocuments documents={documents} areas={areas} tab={tab} openDocument={openDocument} />}
    </div>}
  </details>;
}
