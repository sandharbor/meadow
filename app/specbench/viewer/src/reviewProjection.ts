/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import type { ConceptText } from '../../../concepts/types.js';
import { renderConceptText } from '../../../concepts/types.js';
import type { ScenarioSection } from '../../../concepts/acceptance.js';
import type { RecordedCheckpoint } from '../../specs/src/artifacts/scenarioCheckpoints.js';
import { testSourceDisplay } from './testSourceDisplay.ts';
import { checkpointSourceBlocks, testSourceLocations, type CheckpointSourceBlock, type TestSourceLocations } from './testSourceLocations.ts';

/**
 * The simplified Test Code representation that reviewers read. The ordinary
 * scenario viewer and Change Set comparisons both consume this projection, so
 * a comparison never drifts from what a reviewer normally sees.
 *
 * Bump the schema whenever a change alters what is displayed; cached
 * comparisons are keyed by it.
 */
export const REVIEW_PROJECTION_SCHEMA = 2;

export interface ReviewProjectionInput {
  /** The complete captured spec source. */
  source: string;
  testName: string;
  nameText?: ConceptText;
  description?: string;
  descriptionText?: ConceptText;
  sections?: readonly ScenarioSection[];
  checkpoints?: readonly RecordedCheckpoint[];
}

export type ReviewLine =
  | { kind: 'hidden' }
  | { kind: 'code'; text: string }
  | { kind: 'section'; sectionId: string; sectionType: ScenarioSection['type']; label: string; text: ConceptText; preserveCode?: boolean }
  | { kind: 'checkpoint'; message: string; text?: ConceptText; checkpointId?: number; indent: number; endLine: number };

export interface ScenarioReviewProjection {
  schema: typeof REVIEW_PROJECTION_SCHEMA;
  /** Source with simple capture wrappers removed; line numbers match the captured source. */
  displaySource: string;
  commandLines: number[];
  locations: TestSourceLocations;
  checkpointBlocks: CheckpointSourceBlock[];
  /** Linked name and description shown above the code, when the scenario declares linked prose. */
  prose?: { title: { text: string; linked?: ConceptText }; description?: { text: string; linked?: ConceptText } };
  title: { text: string; linked?: ConceptText };
  description?: { text: string; linked?: ConceptText };
  /** The simplified view's disposition of each display-source line (index = line - 1). */
  lines: ReviewLine[];
  /** Whether the simplified view differs from the real code, so the viewer offers its toggle. */
  simplifies: boolean;
}

const within = (line: number, range?: { start: number; end: number }) => Boolean(range && line >= range.start && line <= range.end);

export function scenarioReviewProjection(input: ReviewProjectionInput): ScenarioReviewProjection {
  const source = input.source.replace(/\r\n?/g, '\n');
  const checkpoints = [...(input.checkpoints ?? [])];
  const display = testSourceDisplay(source);
  const locations = testSourceLocations(source, checkpoints);
  const blocks = checkpointSourceBlocks(source, checkpoints);
  const sections = input.sections?.length ? input.sections : undefined;
  const displayedSections = sections ? locations.sections : undefined;
  const prose = input.nameText ? locations.scenarioProse : undefined;
  const title = { text: input.testName, ...(input.nameText ? { linked: input.nameText } : {}) };
  const description = input.description ? { text: input.description, ...(input.descriptionText ? { linked: input.descriptionText } : {}) } : undefined;
  const textLines = display.source.split('\n');
  const tests = sections?.filter(section => section.type !== 'setup') ?? [];
  const lines = textLines.map((text, index): ReviewLine => {
    const number = index + 1;
    const firstStep = displayedSections?.steps[0];
    if (firstStep && number < firstStep.start) return { kind: 'hidden' };
    if (firstStep && within(number, locations.testClosing)) return { kind: 'hidden' };
    if (within(number, locations.finalStateCheckSkip)) return { kind: 'hidden' };
    if (number < (locations.setupLine ?? 1)) return { kind: 'hidden' };
    if (prose && (within(number, prose.name) || within(number, prose.description))) return { kind: 'hidden' };
    if (prose && number >= prose.name.start - 1 && locations.testLine && number < locations.testLine && !text.trim()) return { kind: 'hidden' };
    if (displayedSections) {
      const { declaration, steps } = displayedSections;
      if (within(number, declaration)) return { kind: 'hidden' };
      if (steps.some(step => within(number, step.returnedValues))) return { kind: 'hidden' };
      const step = steps.find(step => (number >= step.start && number <= step.end) || (number >= step.closingStart && number <= step.closingEnd));
      const section = step && sections!.find(section => section.id === step.id);
      if (step && section) {
        if (number !== step.start) return step.preserveWrapper ? { kind: 'code', text } : { kind: 'hidden' };
        const label = section.type === 'setup' ? 'Setup' : `Section ${tests.findIndex(item => item.id === section.id) + 1}`;
        return { kind: 'section', sectionId: section.id, sectionType: section.type, label, text: section.text,
          ...(step.preserveWrapper ? { preserveCode: true } : {}) };
      }
    }
    const block = blocks.find(block => number >= block.line && number <= block.endLine);
    if (block) return number === block.line
      ? { kind: 'checkpoint', message: block.message, ...(block.text ? { text: block.text } : {}), ...(block.checkpointId !== undefined ? { checkpointId: block.checkpointId } : {}), indent: block.indent, endLine: block.endLine }
      : { kind: 'hidden' };
    return { kind: 'code', text };
  });
  const simplifies = Boolean(display.commandLines.length || (locations.setupLine ?? 1) > 1 || prose
    || (sections && locations.sections?.steps.length) || locations.finalStateCheckSkip);
  return {
    schema: REVIEW_PROJECTION_SCHEMA, displaySource: display.source, commandLines: display.commandLines, locations, checkpointBlocks: blocks,
    ...(prose ? { prose: { title, ...(description ? { description } : {}) } } : {}), title, ...(description ? { description } : {}), lines, simplifies,
  };
}

/** One reader-visible unit of a projection, with a side-independent semantic anchor. */
export interface ReviewRow {
  /** Stable within a scenario: section identity plus ordinal within that section. */
  anchor: string;
  kind: 'title' | 'description' | 'section' | 'code' | 'checkpoint' | 'meta' | 'paragraph' | 'list-item';
  /** Section identity, or `prose` for the title/description and `preamble` before the first section. */
  group: string;
  text: string;
  linked?: ConceptText;
  label?: string;
  sectionType?: ScenarioSection['type'];
  indent?: number;
  /** Navigation metadata only; never part of equality. */
  sourceLine?: number;
}

/** Canonical equality for a row: authored text and link identities, excluding presentation and source locations. */
export function reviewRowKey(row: Pick<ReviewRow, 'kind' | 'text' | 'linked'>): string {
  const links = row.linked?.segments.map(segment => segment.kind === 'text' ? ['t', segment.text] : ['l', segment.conceptId, segment.label]);
  return JSON.stringify([row.kind, row.kind === 'code' ? row.text.replace(/\s+$/, '') : row.text, links ?? null]);
}

export function scenarioReviewRows(projection: ScenarioReviewProjection): ReviewRow[] {
  const rows: ReviewRow[] = [];
  const title = projection.title;
  rows.push({ anchor: 'title', kind: 'title', group: 'prose', text: title.linked ? renderConceptText(title.linked) : title.text, ...(title.linked ? { linked: title.linked } : {}) });
  if (projection.description) {
    const description = projection.description;
    rows.push({ anchor: 'description', kind: 'description', group: 'prose', text: description.linked ? renderConceptText(description.linked) : description.text, ...(description.linked ? { linked: description.linked } : {}) });
  }
  let group = 'preamble';
  const ordinals = new Map<string, number>();
  const sourceLines = projection.displaySource.split('\n');
  const next = (key: string) => { const value = ordinals.get(key) ?? 0; ordinals.set(key, value + 1); return value; };
  projection.lines.forEach((line, index) => {
    if (line.kind === 'hidden') return;
    if (line.kind === 'section') {
      group = line.sectionId;
      rows.push({ anchor: `section:${line.sectionId}`, kind: 'section', group, text: renderConceptText(line.text), linked: line.text, label: line.label, sectionType: line.sectionType, sourceLine: index + 1 });
      if (line.preserveCode) rows.push({ anchor: `section:${group}:code:${next(`${group}:code`)}`, kind: 'code', group,
        text: sourceLines[index].replace(/\s+$/, ''), sourceLine: index + 1 });
    } else if (line.kind === 'checkpoint') {
      rows.push({ anchor: `section:${group}:checkpoint:${next(`${group}:checkpoint`)}`, kind: 'checkpoint', group, text: line.text ? renderConceptText(line.text) : line.message, ...(line.text ? { linked: line.text } : {}), indent: line.indent, sourceLine: index + 1 });
    } else {
      rows.push({ anchor: `section:${group}:code:${next(`${group}:code`)}`, kind: 'code', group, text: line.text.replace(/\s+$/, ''), sourceLine: index + 1 });
    }
  });
  // Trailing blank code lines are layout, not authored review content.
  while (rows.length && rows.at(-1)!.kind === 'code' && !rows.at(-1)!.text) rows.pop();
  return rows;
}
