/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import type { ConceptText } from '../../../concepts/types.js';
import { renderConceptText } from '../../../concepts/types.js';
import type { MeadowDocument } from '../../../concepts/documents.js';
import { REVIEW_PROJECTION_SCHEMA, reviewRowKey, scenarioReviewRows, type ReviewRow, type ScenarioReviewProjection } from './reviewProjection.ts';

/**
 * A Change Set's comparison: a pure, deterministic calculation over two
 * captured runs. No current checkout, clock, or model participates, so the
 * same inputs always produce the same changes, ordering, and anchors.
 *
 * Bump the schema whenever matching, classification, or row content changes.
 */
export const COMPARISON_SCHEMA = 1;

/** How much of a run's declared specification was captured. */
export type InventoryBasis =
  /** review-snapshot.json: every declared scenario's complete specification. */
  | 'review-snapshot'
  /** documents.json only: the declared inventory is complete, but only executed scenarios have specifications. */
  | 'declared-inventory'
  /** Neither: only executed scenarios are known; additions and removals cannot be established. */
  | 'executed-only';

export interface ExecutedScenario { slug: string; status: string }
export interface InventoryScenario {
  scenarioId?: string;
  testFile?: string;
  testName: string;
  /** Undefined when this run did not capture the scenario's specification. */
  projection?: ScenarioReviewProjection;
  /** Undefined when this run did not execute the scenario. */
  executed?: ExecutedScenario;
}
export interface RunInventory {
  /** The listed, source-qualified run identity. */
  runId: string;
  sourceId: string;
  sourceLabel: string;
  basis: InventoryBasis;
  scenarios: InventoryScenario[];
  /** Undefined when this run predates captured document catalogs. */
  documents?: readonly MeadowDocument[];
}

export type ChangeStatus = 'added' | 'removed' | 'modified' | 'unchanged' | 'unavailable';
export type ItemKind = 'scenario' | 'document';
export interface ChangeSide {
  title: string;
  /** Scenario: spec path at capture. Document: document kind. */
  detail?: string;
  /** Scenarios only: execution evidence in this run, or undefined for Not run. */
  executed?: ExecutedScenario;
  /** Whether a specification or document version can be shown for this side. */
  viewable: boolean;
}
export interface ChangeItem {
  /** Stable within the Change Set: `scenario:<scenario id>` or `document:<document id>`. */
  changeId: string;
  kind: ItemKind;
  identity: string;
  status: ChangeStatus;
  title: string;
  before?: ChangeSide;
  after?: ChangeSide;
  /** Human-readable summary of what changed, or why the item is unavailable. */
  notes: string[];
}

export type RowState = 'same' | 'removed' | 'added' | 'changed';
export interface ComparedRow extends ReviewRow { state: RowState; note?: string }
export interface ComparedSide { rows: ComparedRow[]; displaySource?: string }
export interface ChangeDetail { item: ChangeItem; before?: ComparedSide; after?: ComparedSide }

export interface ComparisonCounts { added: number; removed: number; modified: number; unchanged: number; unavailable: number }
export interface ComparisonInputRef { runId: string; sourceId: string; sourceLabel: string; basis: InventoryBasis; scenarioCount: number; documentCount?: number }
export interface Comparison {
  schema: typeof COMPARISON_SCHEMA;
  projectionSchema: typeof REVIEW_PROJECTION_SCHEMA;
  before: ComparisonInputRef;
  after: ComparisonInputRef;
  complete: boolean;
  /** Explanations of anything that limits the comparison. */
  notes: string[];
  counts: { scenarios: ComparisonCounts; documents: ComparisonCounts };
  items: ChangeItem[];
}

const emptyCounts = (): ComparisonCounts => ({ added: 0, removed: 0, modified: 0, unchanged: 0, unavailable: 0 });
const inventoryComplete = (basis: InventoryBasis) => basis !== 'executed-only';
const compareText = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

/** Longest-common-subsequence alignment. Ties remove from Before before adding to After, so repeated content aligns deterministically. */
export function alignKeys(before: readonly string[], after: readonly string[]): { type: 'same' | 'removed' | 'added'; b?: number; a?: number }[] {
  const n = before.length, m = after.length;
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const ops: { type: 'same' | 'removed' | 'added'; b?: number; a?: number }[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) { ops.push({ type: 'same', b: i++, a: j++ }); continue; }
    if (i < n && (j >= m || table[i + 1][j] >= table[i][j + 1])) ops.push({ type: 'removed', b: i++ });
    else ops.push({ type: 'added', a: j++ });
  }
  return ops;
}

const linksDiffer = (left?: ConceptText, right?: ConceptText) => left && right && renderConceptText(left) === renderConceptText(right);

/**
 * Compare rows group by group (scenario sections or document sections, matched
 * by their stable IDs), then by sequence inside each group. Each side keeps its
 * own order; a removed/added pair in the same hunk is shown as a changed row.
 */
export function compareRows(before: ReviewRow[], after: ReviewRow[]): { before: ComparedRow[]; after: ComparedRow[]; changed: Set<string> } {
  const left: ComparedRow[] = before.map(row => ({ ...row, state: 'same' }));
  const right: ComparedRow[] = after.map(row => ({ ...row, state: 'same' }));
  const changedGroups = new Set<string>();
  const groups = [...new Set([...before.map(row => row.group), ...after.map(row => row.group)])];
  for (const group of groups) {
    const b = left.filter(row => row.group === group), a = right.filter(row => row.group === group);
    const ops = alignKeys(b.map(reviewRowKey), a.map(reviewRowKey));
    let hunk: { removed: ComparedRow[]; added: ComparedRow[] } = { removed: [], added: [] };
    const flush = () => {
      const pairs = Math.min(hunk.removed.length, hunk.added.length);
      for (let index = 0; index < hunk.removed.length; index++) hunk.removed[index].state = index < pairs && hunk.removed[index].kind === hunk.added[index].kind ? 'changed' : 'removed';
      for (let index = 0; index < hunk.added.length; index++) {
        const row = hunk.added[index], partner = hunk.removed[index];
        row.state = index < pairs && partner.kind === row.kind ? 'changed' : 'added';
        if (row.state === 'changed' && linksDiffer(partner.linked, row.linked)) { row.note = 'Link target changed'; partner.note = 'Link target changed'; }
      }
      hunk = { removed: [], added: [] };
    };
    for (const op of ops) {
      if (op.type === 'same') { flush(); continue; }
      changedGroups.add(group);
      if (op.type === 'removed') hunk.removed.push(b[op.b!]); else hunk.added.push(a[op.a!]);
    }
    flush();
  }
  return { before: left, after: right, changed: changedGroups };
}

function scenarioNotes(before: ComparedRow[], after: ComparedRow[]): string[] {
  const notes: string[] = [];
  const changed = (rows: ComparedRow[], kind: ReviewRow['kind']) => rows.some(row => row.kind === kind && row.state !== 'same');
  if (changed(before, 'title') || changed(after, 'title')) notes.push('Title edited');
  if (changed(before, 'description') || changed(after, 'description')) notes.push('Description edited');
  const beforeSections = new Set(before.filter(row => row.kind === 'section').map(row => row.group));
  const afterSections = new Set(after.filter(row => row.kind === 'section').map(row => row.group));
  for (const id of afterSections) if (!beforeSections.has(id)) notes.push(`Section ${id} added`);
  for (const id of beforeSections) if (!afterSections.has(id)) notes.push(`Section ${id} removed`);
  const edited = new Set([...before, ...after].filter(row => row.state !== 'same' && row.group !== 'prose' && beforeSections.has(row.group) && afterSections.has(row.group)).map(row => row.group));
  for (const id of edited) notes.push(`Section ${id} edited`);
  if ([...before, ...after].some(row => row.state !== 'same' && row.group === 'preamble')) notes.push('Code edited');
  const checkpoints = [...before, ...after].filter(row => row.kind === 'checkpoint' && row.state !== 'same').length;
  if (checkpoints) notes.push(`${checkpoints} checkpoint change${checkpoints === 1 ? '' : 's'}`);
  const beforeOrder = before.filter(row => row.kind === 'section' && afterSections.has(row.group)).map(row => row.group);
  const afterOrder = after.filter(row => row.kind === 'section' && beforeSections.has(row.group)).map(row => row.group);
  if (beforeOrder.join('\0') !== afterOrder.join('\0')) notes.push('Sections reordered');
  return notes;
}

/** Reader-visible document content in reading order. Anchors use section IDs and block ordinals. */
export function documentReviewRows(document: MeadowDocument, names: ReadonlyMap<string, string> = new Map()): ReviewRow[] {
  const name = (id: string) => names.get(id) ?? id;
  const rows: ReviewRow[] = [{ anchor: 'title', kind: 'title', group: 'prose', text: document.name }];
  if (document.semanticTitle) rows.push({ anchor: 'semantic-title', kind: 'description', group: 'prose', label: 'AKA', text: renderConceptText(document.semanticTitle), linked: document.semanticTitle });
  const kind = document.documentKind === 'concept' ? (document.kind ?? 'concept') : document.documentKind;
  const relations = [
    `Kind: ${kind.replaceAll('-', ' ')}`,
    ...(document.appAreaIds?.length ? [`Areas: ${document.appAreaIds.map(name).join(', ')}`] : []),
    ...(document.parentId ? [`Parent: ${name(document.parentId)}`] : []),
    ...(document.workflowId ? [`Workflow: ${name(document.workflowId)}`] : []),
    ...(document.stepIds?.length ? [`Steps: ${document.stepIds.map(name).join(' → ')}`] : []),
    ...(document.aliases?.length ? [`Also known as: ${document.aliases.join(', ')}`] : []),
  ];
  relations.forEach((text, index) => rows.push({ anchor: `meta:${index}`, kind: 'meta', group: 'meta', text }));
  rows.push({ anchor: 'description', kind: 'description', group: 'prose', text: renderConceptText(document.description), linked: document.description });
  for (const section of document.sections) {
    const group = `section:${section.id}`;
    rows.push({ anchor: group, kind: 'section', group, text: section.heading });
    section.blocks.forEach((block, blockIndex) => {
      if (block.kind === 'paragraph') rows.push({ anchor: `${group}:block:${blockIndex}`, kind: 'paragraph', group, text: renderConceptText(block.text), linked: block.text });
      else block.items.forEach((item, itemIndex) => rows.push({ anchor: `${group}:block:${blockIndex}:item:${itemIndex}`, kind: 'list-item', group, text: renderConceptText(item), linked: item }));
    });
  }
  return rows;
}

function documentNotes(before: ComparedRow[], after: ComparedRow[]): string[] {
  const notes: string[] = [];
  const touched = (predicate: (row: ComparedRow) => boolean) => [...before, ...after].some(row => row.state !== 'same' && predicate(row));
  if (touched(row => row.anchor === 'title')) notes.push('Name edited');
  if (touched(row => row.anchor === 'semantic-title')) notes.push('Semantic title edited');
  if (touched(row => row.anchor === 'description')) notes.push('Description edited');
  if (touched(row => row.group === 'meta')) notes.push('Kind or relationships changed');
  const headings = (rows: ComparedRow[]) => new Map(rows.filter(row => row.kind === 'section').map(row => [row.group, row.text]));
  const b = headings(before), a = headings(after);
  for (const [group, heading] of a) if (!b.has(group)) notes.push(`Section “${heading}” added`);
  for (const [group, heading] of b) if (!a.has(group)) notes.push(`Section “${heading}” removed`);
  for (const group of new Set([...before, ...after].filter(row => row.state !== 'same' && row.group.startsWith('section:') && a.has(row.group) && b.has(row.group)).map(row => row.group))) {
    notes.push(`Section “${a.get(group)}” edited`);
  }
  return notes;
}

interface Comparable { item: ChangeItem; rows?: { before: ReviewRow[]; after: ReviewRow[]; beforeSource?: string; afterSource?: string } }

/** Compare two run inventories. The result lists every item; callers show changed items by default. */
export function compareRuns(before: RunInventory, after: RunInventory): { comparison: Comparison; details: Map<string, ChangeDetail> } {
  const notes: string[] = [];
  const entries: Comparable[] = [];
  const describe = (side: RunInventory, label: 'Before' | 'After') => {
    if (side.basis === 'declared-inventory') notes.push(`${label} run ${side.runId} predates review snapshots: its declared inventory is complete, but only executed scenarios have captured specifications.`);
    if (side.basis === 'executed-only') notes.push(`${label} run ${side.runId} has no captured declared inventory, so scenario additions and removals cannot be established.`);
    if (!side.documents) notes.push(`${label} run ${side.runId} has no captured document catalog.`);
  };
  describe(before, 'Before'); describe(after, 'After');

  // Scenario identity: captured stable scenario IDs only. No fuzzy name matching.
  const index = (side: RunInventory, label: string) => {
    const byId = new Map<string, InventoryScenario>(), duplicates = new Set<string>(), anonymous: InventoryScenario[] = [];
    for (const scenario of side.scenarios) {
      if (!scenario.scenarioId) { anonymous.push(scenario); continue; }
      if (byId.has(scenario.scenarioId)) duplicates.add(scenario.scenarioId); else byId.set(scenario.scenarioId, scenario);
    }
    for (const id of duplicates) notes.push(`${label} run declares scenario ID ${id} more than once; its continuity cannot be established.`);
    if (anonymous.length) notes.push(`${label} run has ${anonymous.length} scenario${anonymous.length === 1 ? '' : 's'} without a captured stable identity (a legacy limitation); ${anonymous.length === 1 ? 'it is' : 'they are'} listed as unavailable.`);
    return { byId, duplicates, anonymous };
  };
  const b = index(before, 'Before'), a = index(after, 'After');
  const side = (scenario: InventoryScenario): ChangeSide => ({ title: scenario.testName, ...(scenario.testFile ? { detail: scenario.testFile } : {}), ...(scenario.executed ? { executed: scenario.executed } : {}), viewable: Boolean(scenario.projection) });
  const ids = [...new Set([...b.byId.keys(), ...a.byId.keys()])].sort(compareText);
  for (const id of ids) {
    const left = b.byId.get(id), right = a.byId.get(id);
    const base = { changeId: `scenario:${id}`, kind: 'scenario' as const, identity: id, title: (right ?? left)!.testName,
      ...(left ? { before: side(left) } : {}), ...(right ? { after: side(right) } : {}) };
    if (b.duplicates.has(id) || a.duplicates.has(id)) { entries.push({ item: { ...base, status: 'unavailable', notes: ['Duplicate scenario identity in a captured run.'] } }); continue; }
    if (left && right) {
      if (!left.projection || !right.projection) {
        const missing = [!left.projection && 'Before', !right.projection && 'After'].filter(Boolean).join(' and ');
        entries.push({ item: { ...base, status: 'unavailable', notes: [`${missing} did not capture this specification (not executed in a run without a review snapshot).`] } });
        continue;
      }
      const leftRows = scenarioReviewRows(left.projection), rightRows = scenarioReviewRows(right.projection);
      const equal = leftRows.length === rightRows.length && leftRows.every((row, i) => reviewRowKey(row) === reviewRowKey(rightRows[i]) && row.anchor === rightRows[i].anchor);
      entries.push({ item: { ...base, status: equal ? 'unchanged' : 'modified', notes: [] }, rows: { before: leftRows, after: rightRows, beforeSource: left.projection.displaySource, afterSource: right.projection.displaySource } });
    } else if (right) {
      if (!inventoryComplete(before.basis)) entries.push({ item: { ...base, status: 'unavailable', notes: ['The Before run did not capture its declared inventory, so this cannot be called an addition.'] } });
      else entries.push({ item: { ...base, status: 'added', notes: right.projection ? [] : ['This run did not capture the added specification.'] }, rows: right.projection ? { before: [], after: scenarioReviewRows(right.projection), afterSource: right.projection.displaySource } : undefined });
    } else {
      if (!inventoryComplete(after.basis)) entries.push({ item: { ...base, status: 'unavailable', notes: ['The After run did not capture its declared inventory, so absence there is not a removal.'] } });
      else entries.push({ item: { ...base, status: 'removed', notes: left!.projection ? [] : ['This run did not capture the removed specification.'] }, rows: left!.projection ? { before: scenarioReviewRows(left!.projection), after: [], beforeSource: left!.projection.displaySource } : undefined });
    }
  }
  const anonymous = [...b.anonymous.map(scenario => ['Before', scenario] as const), ...a.anonymous.map(scenario => ['After', scenario] as const)]
    .sort((x, y) => compareText(x[1].testFile ?? x[1].testName, y[1].testFile ?? y[1].testName) || compareText(x[0], y[0]));
  for (const [label, scenario] of anonymous) {
    const key = `legacy-${label.toLowerCase()}:${scenario.testFile ?? scenario.testName}`;
    entries.push({ item: { changeId: `scenario:${key}`, kind: 'scenario', identity: key, title: scenario.testName, status: 'unavailable',
      ...(label === 'Before' ? { before: side(scenario) } : { after: side(scenario) }), notes: ['No captured stable scenario identity.'] } });
  }

  if (before.documents && after.documents) {
    const names = new Map([...before.documents, ...after.documents].map(document => [document.id, document.name]));
    const left = new Map(before.documents.map(document => [document.id, document])), right = new Map(after.documents.map(document => [document.id, document]));
    const docSide = (document: MeadowDocument): ChangeSide => ({ title: document.name, detail: document.documentKind, viewable: true });
    for (const id of [...new Set([...left.keys(), ...right.keys()])].sort(compareText)) {
      const l = left.get(id), r = right.get(id);
      const base = { changeId: `document:${id}`, kind: 'document' as const, identity: id, title: (r ?? l)!.name, ...(l ? { before: docSide(l) } : {}), ...(r ? { after: docSide(r) } : {}) };
      const lr = l ? documentReviewRows(l, names) : [], rr = r ? documentReviewRows(r, names) : [];
      const status: ChangeStatus = !l ? 'added' : !r ? 'removed'
        : lr.length === rr.length && lr.every((row, i) => reviewRowKey(row) === reviewRowKey(rr[i]) && row.anchor === rr[i].anchor) ? 'unchanged' : 'modified';
      entries.push({ item: { ...base, status, notes: [] }, rows: { before: lr, after: rr } });
    }
  }

  const details = new Map<string, ChangeDetail>();
  const counts = { scenarios: emptyCounts(), documents: emptyCounts() };
  for (const entry of entries) {
    const { item } = entry;
    if (entry.rows && item.status !== 'unavailable') {
      const compared = compareRows(entry.rows.before, entry.rows.after);
      if (item.status === 'modified') item.notes = item.kind === 'scenario' ? scenarioNotes(compared.before, compared.after) : documentNotes(compared.before, compared.after);
      if (item.status === 'modified' && !item.notes.length) item.notes = ['Content edited'];
      details.set(item.changeId, { item,
        ...(item.before?.viewable ? { before: { rows: item.status === 'removed' ? compared.before.map(row => ({ ...row, state: 'removed' as const })) : compared.before, ...(entry.rows.beforeSource !== undefined ? { displaySource: entry.rows.beforeSource } : {}) } } : {}),
        ...(item.after?.viewable ? { after: { rows: item.status === 'added' ? compared.after.map(row => ({ ...row, state: 'added' as const })) : compared.after, ...(entry.rows.afterSource !== undefined ? { displaySource: entry.rows.afterSource } : {}) } } : {}) });
    }
    counts[item.kind === 'scenario' ? 'scenarios' : 'documents'][item.status]++;
  }
  const kindOrder = (item: ChangeItem) => item.kind === 'scenario' ? 0 : 1;
  const items = entries.map(entry => entry.item).sort((x, y) => kindOrder(x) - kindOrder(y) || compareText(x.title.toLowerCase(), y.title.toLowerCase()) || compareText(x.changeId, y.changeId));
  const ref = (side: RunInventory): ComparisonInputRef => ({ runId: side.runId, sourceId: side.sourceId, sourceLabel: side.sourceLabel, basis: side.basis, scenarioCount: side.scenarios.length, ...(side.documents ? { documentCount: side.documents.length } : {}) });
  const complete = before.basis === 'review-snapshot' && after.basis === 'review-snapshot' && Boolean(before.documents && after.documents)
    && !items.some(item => item.status === 'unavailable');
  return { comparison: { schema: COMPARISON_SCHEMA, projectionSchema: REVIEW_PROJECTION_SCHEMA, before: ref(before), after: ref(after), complete, notes, counts, items }, details };
}
