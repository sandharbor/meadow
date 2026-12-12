/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Express, RequestHandler } from 'express';
import { loadToolingConfig, resolveArtifactRun, type ToolingConfig } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { renderConceptText, type ConceptText } from '../../../../concepts/types.js';
import type { ScenarioSection } from '../../../../concepts/acceptance.js';
import type { RecordedCheckpoint } from '../../../specs/src/artifacts/scenarioCheckpoints.js';
import { readDocumentSnapshot } from '../../../specs/src/artifacts/documentSnapshot.js';
import { readReviewSnapshot } from '../../../specs/src/artifacts/reviewSnapshot.js';
import { REVIEW_PROJECTION_SCHEMA, scenarioReviewProjection } from '../reviewProjection.ts';
import { COMPARISON_SCHEMA, compareRuns, type ChangeDetail, type Comparison, type InventoryScenario, type RunInventory } from '../changeSetComparison.ts';

import {
  changeSetDirectory, recordPath, readChangeSet, listedRunId, resolveRunRef, readText, readJson,
  executedScenarios, runInputFingerprint, type ChangeSetRunRef, type ChangeSetRecord, type ExecutedCapture,
} from './changeSetInputs.ts';
export {
  readChangeSet, listedRunId, resolveRunRef, runInputFingerprint, changeSetCaptureFingerprint,
  type ChangeSetRunRef, type ChangeSetRecord,
} from './changeSetInputs.ts';

export interface ChangeSetSummary extends ChangeSetRecord {
  /** Listed (URL) run identities for the two inputs. */
  beforeRunId: string;
  afterRunId: string;
  /** Why an input cannot be read, if it cannot. */
  unavailable?: string;
}
export interface InputFingerprint { runId: string; sourceId: string; fingerprint: string; basis: RunInventory['basis'] }
export interface ChangeSetView { changeSet: ChangeSetSummary; inputs?: { before: InputFingerprint; after: InputFingerprint }; comparison?: Comparison; error?: string }

export const MAX_CHANGE_SET_DESCRIPTION = 20_000;
export const MAX_CHANGE_SET_LABEL = 200;
function runRefFromListed(listed: unknown, config: ToolingConfig): ChangeSetRunRef {
  if (typeof listed !== 'string') throw new Error('Choose a Before run and an After run.');
  const run = resolveArtifactRun(listed, config);
  if (!run) throw new Error(`Run ${listed} was not found.`);
  return { sourceId: run.source.id, runId: run.runId };
}

/** Blank is allowed: the label can be added once the comparison shows what the pair is about. */
function cleanLabel(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error('A label must be text.');
  const label = value.trim().replace(/\s+/g, ' ');
  if (label.length > MAX_CHANGE_SET_LABEL) throw new Error(`Keep the label under ${MAX_CHANGE_SET_LABEL} characters.`);
  return label;
}
function cleanMarkdown(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('A description must be text.');
  const text = value.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  if (text.length > MAX_CHANGE_SET_DESCRIPTION) throw new Error(`Keep the description under ${MAX_CHANGE_SET_DESCRIPTION.toLocaleString()} characters.`);
  return text.trim() ? text : undefined;
}

function writeRecord(record: ChangeSetRecord, config: ToolingConfig): void {
  const file = recordPath(record.id, config); mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`; writeFileSync(temporary, JSON.stringify(record, null, 2)); renameSync(temporary, file);
}
export function listChangeSets(config: ToolingConfig = loadToolingConfig()): ChangeSetSummary[] {
  const directory = changeSetDirectory(config);
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter(file => file.endsWith('.json')).flatMap(file => {
    try { return [summarize(readChangeSet(file.slice(0, -5), config), config)]; } catch { return []; }
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}
function summarize(record: ChangeSetRecord, config: ToolingConfig): ChangeSetSummary {
  let unavailable: string | undefined;
  let beforeRunId = record.before.runId, afterRunId = record.after.runId;
  try { beforeRunId = listedRunId(record.before, config); afterRunId = listedRunId(record.after, config); resolveRunRef(record.before, config); resolveRunRef(record.after, config); }
  catch (error) { unavailable = error instanceof Error ? error.message : String(error); }
  return { ...record, beforeRunId, afterRunId, ...(unavailable ? { unavailable } : {}) };
}

/** Save a new Change Set. The pair is fixed for its lifetime; choosing another pair creates another Change Set. */
export function createChangeSet(input: { label?: unknown; description?: unknown; before?: unknown; after?: unknown }, config: ToolingConfig = loadToolingConfig(), now = new Date()): ChangeSetSummary {
  const before = runRefFromListed(input.before, config), after = runRefFromListed(input.after, config);
  if (before.sourceId === after.sourceId && before.runId === after.runId) throw new Error('Choose two different runs.');
  resolveRunRef(before, config); resolveRunRef(after, config);
  const description = cleanMarkdown(input.description);
  const record: ChangeSetRecord = { version: 1, id: `cs-${now.toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`, label: cleanLabel(input.label),
    ...(description ? { description } : {}), createdAt: now.toISOString(), before, after };
  writeRecord(record, config);
  return summarize(record, config);
}
/** Edit the label or description. The Before/After pair and identity never change. */
export function updateChangeSet(id: string, input: { label?: unknown; description?: unknown }, config: ToolingConfig = loadToolingConfig()): ChangeSetSummary {
  const record = readChangeSet(id, config);
  const description = input.description === undefined ? record.description : cleanMarkdown(input.description);
  const updated: ChangeSetRecord = { ...record, label: input.label === undefined ? record.label : cleanLabel(input.label), updatedAt: new Date().toISOString() };
  if (description) updated.description = description; else delete updated.description;
  writeRecord(updated, config);
  return summarize(updated, config);
}
export function deleteChangeSet(id: string, config: ToolingConfig = loadToolingConfig()): void {
  readChangeSet(id, config); rmSync(recordPath(id, config), { force: true });
}

/** A scenario's specification as executed by a run that predates review snapshots. */
function executedProjection(capture: ExecutedCapture) {
  const directory = capture.directory;
  let source = readText(path.join(directory, 'test-source.ts'));
  let fields: { testName?: string; nameText?: ConceptText; description?: string; descriptionText?: ConceptText; sections?: ScenarioSection[]; checkpoints?: RecordedCheckpoint[] } = {
    nameText: readJson(path.join(directory, 'name-text.json')), descriptionText: readJson(path.join(directory, 'description-text.json')),
    description: readText(path.join(directory, 'description.txt')), sections: readJson(path.join(directory, 'sections.json')), checkpoints: readJson(path.join(directory, 'checkpoints.json')),
  };
  if (source === undefined) {
    const manifest = readJson<{ testSource?: string } & typeof fields>(path.join(directory, 'manifest.json'));
    if (!manifest?.testSource) return undefined;
    source = manifest.testSource; fields = manifest;
  }
  return scenarioReviewProjection({ source, testName: capture.testName, ...fields });
}

const readableName = (projection: ReturnType<typeof executedProjection>, fallback: string) => projection?.title.linked ? renderConceptText(projection.title.linked) : fallback;

/** Read one captured run as comparison input, with an explicit completeness basis. */
export function readRunInventory(ref: ChangeSetRunRef, config: ToolingConfig = loadToolingConfig()): RunInventory {
  const { source, directory } = resolveRunRef(ref, config);
  const runId = listedRunId(ref, config);
  const executed = executedScenarios(directory);
  const executedById = new Map(executed.flatMap(capture => capture.scenarioId ? [[capture.scenarioId, capture] as const] : []));
  const executedBySlug = new Map(executed.map(capture => [capture.slug, capture]));
  const run = (capture?: ExecutedCapture) => capture ? { executed: { slug: capture.slug, status: capture.status } } : {};
  let documents;
  try { documents = readDocumentSnapshot(directory); } catch (error) { throw new Error(`${runId}: corrupt captured document catalog (${error instanceof Error ? error.message : String(error)}).`); }
  let review;
  try { review = readReviewSnapshot(directory); } catch (error) { throw new Error(`${runId}: corrupt review snapshot (${error instanceof Error ? error.message : String(error)}).`); }
  const base = { runId, sourceId: source.id, sourceLabel: source.label, ...(documents ? { documents: documents.documents } : {}) };
  if (review) {
    return { ...base, basis: 'review-snapshot', scenarios: review.scenarios.map((scenario): InventoryScenario => ({
      ...(scenario.scenarioId ? { scenarioId: scenario.scenarioId } : {}), testFile: scenario.testFile, testName: scenario.testName,
      projection: scenarioReviewProjection({ source: scenario.source, testName: scenario.testName, nameText: scenario.nameText, description: scenario.description,
        descriptionText: scenario.descriptionText, sections: scenario.sections,
        checkpoints: scenario.checkpoints.map((checkpoint, index) => ({ id: index + 1, message: checkpoint.message, ...(checkpoint.text ? { text: checkpoint.text } : {}), timestamp: '', sourceLine: checkpoint.line })) }),
      ...run(scenario.scenarioId ? executedById.get(scenario.scenarioId) : executedBySlug.get(scenario.slug)),
    })) };
  }
  if (documents) {
    return { ...base, basis: 'declared-inventory', scenarios: documents.scenarios.map((declared): InventoryScenario => {
      const capture = declared.scenarioId ? executedById.get(declared.scenarioId) : undefined;
      const projection = capture ? executedProjection(capture) : undefined;
      return { ...(declared.scenarioId ? { scenarioId: declared.scenarioId } : {}), testFile: declared.testFile,
        testName: readableName(projection, capture?.testName ?? path.basename(declared.testFile).replace(/\.spec\.ts$/, '')), ...(projection ? { projection } : {}), ...run(capture) };
    }) };
  }
  return { ...base, basis: 'executed-only', scenarios: executed.map((capture): InventoryScenario => {
    const projection = executedProjection(capture);
    return { ...(capture.scenarioId ? { scenarioId: capture.scenarioId } : {}), testName: readableName(projection, capture.testName), ...(projection ? { projection } : {}), ...run(capture) };
  }) };
}

const cache = new Map<string, { comparison: Comparison; details: Map<string, ChangeDetail> }>();
/** Compute through the current reporting code. Cache identity is the ordered inputs plus schema versions, never the Change Set ID. */
export function computeChangeSet(id: string, config: ToolingConfig = loadToolingConfig()): ChangeSetView & { details?: Map<string, ChangeDetail> } {
  const record = readChangeSet(id, config);
  const changeSet = summarize(record, config);
  if (changeSet.unavailable) return { changeSet, error: changeSet.unavailable };
  try {
    const before: InputFingerprint = { runId: changeSet.beforeRunId, sourceId: record.before.sourceId, fingerprint: runInputFingerprint(record.before, config), basis: 'executed-only' };
    const after: InputFingerprint = { runId: changeSet.afterRunId, sourceId: record.after.sourceId, fingerprint: runInputFingerprint(record.after, config), basis: 'executed-only' };
    const key = [COMPARISON_SCHEMA, REVIEW_PROJECTION_SCHEMA, before.fingerprint, after.fingerprint].join(':');
    let result = cache.get(key);
    if (!result) {
      result = compareRuns(readRunInventory(record.before, config), readRunInventory(record.after, config));
      cache.set(key, result);
      if (cache.size > 24) cache.delete(cache.keys().next().value!);
    }
    before.basis = result.comparison.before.basis; after.basis = result.comparison.after.basis;
    return { changeSet, inputs: { before, after }, comparison: result.comparison, details: result.details };
  } catch (error) {
    return { changeSet, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Descriptions can exceed the viewer's default JSON body limit; install before the general parser. */
export const changeSetBodyParser = (json: (options: { limit: string }) => RequestHandler): [string, RequestHandler] => ['/api/report-tooling/change-sets', json({ limit: '256kb' })];

/** Register after the report-tooling mutation-token guard; writes go through that guard. */
export function registerChangeSetRoutes(app: Express, config: () => ToolingConfig = loadToolingConfig): void {
  app.get('/api/change-sets', (_req, res) => {
    try { res.json({ changeSets: listChangeSets(config()) }); } catch (error) { res.status(500).json({ error: String(error) }); }
  });
  app.get('/api/change-sets/:id', (req, res) => {
    try {
      const view = computeChangeSet(req.params.id, config());
      delete view.details;
      res.json(view);
    } catch (error) { res.status(404).json({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.get('/api/change-sets/:id/items/:changeId', (req, res) => {
    try {
      const view = computeChangeSet(req.params.id, config());
      if (view.error) return res.status(409).json({ error: view.error });
      const detail = view.details?.get(req.params.changeId);
      if (!detail) return res.status(404).json({ error: 'This change has no comparable versions.' });
      return res.json(detail);
    } catch (error) { return res.status(404).json({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.post('/api/report-tooling/change-sets', (req, res) => {
    try { res.json(createChangeSet(req.body ?? {}, config())); } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.post('/api/report-tooling/change-sets/:id', (req, res) => {
    try { res.json(updateChangeSet(req.params.id, req.body ?? {}, config())); } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.post('/api/report-tooling/change-sets/:id/delete', (req, res) => {
    try { deleteChangeSet(req.params.id, config()); res.json({ deleted: true }); } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
  });
}
