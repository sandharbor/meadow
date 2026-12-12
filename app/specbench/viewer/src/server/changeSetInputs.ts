/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// Publication planning only needs saved identities and fingerprints. Keep the
// TypeScript parser and the comparison engine in the report reader.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { configuredArtifactSources, loadToolingConfig, type ArtifactSource, type ToolingConfig } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { REVIEW_SNAPSHOT_FILE } from '../../../specs/src/artifacts/reviewSnapshotFormat.js';
import { COMPARISON_SCHEMA, REVIEW_PROJECTION_SCHEMA } from '../comparisonSchemas.ts';

/** A source-qualified run reference. Local run IDs alone are not unique across sources. */
export interface ChangeSetRunRef { sourceId: string; runId: string }
/** The saved review artifact: an explicit, ordered Before/After pair plus the author's description. */
export interface ChangeSetRecord {
  version: 1;
  id: string;
  label: string;
  /** Markdown, rendered without raw HTML. */
  description?: string;
  createdAt: string;
  updatedAt?: string;
  before: ChangeSetRunRef;
  after: ChangeSetRunRef;
}

const ID_PATTERN = /^cs-[A-Za-z0-9_-]+$/;

export function changeSetDirectory(config: ToolingConfig): string { return path.join(config.stateDirectory, 'change-sets'); }
export function recordPath(id: string, config: ToolingConfig): string {
  if (!ID_PATTERN.test(id)) throw new Error('Invalid Change Set ID.');
  return path.join(changeSetDirectory(config), `${id}.json`);
}

/** The listed identity a run has in the viewer's URLs: secondary sources carry a `source--` prefix. */
export function listedRunId(ref: ChangeSetRunRef, config: ToolingConfig): string {
  const index = configuredArtifactSources(config).findIndex(source => source.id === ref.sourceId);
  if (index < 0) throw new Error(`Artifact source ${ref.sourceId} is no longer configured.`);
  return index ? `${ref.sourceId}--${ref.runId}` : ref.runId;
}
export function resolveRunRef(ref: ChangeSetRunRef, config: ToolingConfig): { source: ArtifactSource; directory: string } {
  const source = configuredArtifactSources(config).find(item => item.id === ref.sourceId);
  if (!source) throw new Error(`Artifact source ${ref.sourceId} is no longer configured.`);
  if (!/^[A-Za-z0-9_-]+$/.test(ref.runId)) throw new Error('Invalid run ID.');
  const directory = path.join(source.artifactsRoot, 'current', ref.runId);
  if (!existsSync(directory) || !statSync(directory).isDirectory()) throw new Error(`Run ${ref.runId} is no longer in ${source.label}'s current artifacts.`);
  return { source, directory };
}

export function readChangeSet(id: string, config: ToolingConfig = loadToolingConfig()): ChangeSetRecord {
  const file = recordPath(id, config);
  if (!existsSync(file)) throw new Error('This Change Set is not recorded.');
  const record = JSON.parse(readFileSync(file, 'utf8')) as ChangeSetRecord;
  if (record.version !== 1 || record.id !== id || !record.before?.runId || !record.after?.runId) throw new Error('Invalid Change Set record.');
  return record;
}

export const readJson = <T>(file: string): T | undefined => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as T : undefined;
export const readText = (file: string): string | undefined => existsSync(file) ? readFileSync(file, 'utf8') : undefined;

export interface ExecutedCapture { slug: string; status: string; scenarioId?: string; testName: string; directory: string }
export function executedScenarios(directory: string): ExecutedCapture[] {
  return readdirSync(directory).filter(name => !name.startsWith('__') && statSync(path.join(directory, name)).isDirectory()).sort().map(slug => {
    const scenarioDirectory = path.join(directory, slug);
    const meta = readJson<{ scenarioInfo?: { scenarioId?: string; testName?: string } }>(path.join(scenarioDirectory, 'report-meta.json'));
    const identity = readJson<{ scenarioId?: string }>(path.join(scenarioDirectory, 'scenario-identity.json'));
    const testName = meta?.scenarioInfo?.testName ?? slug;
    // Identity comes from what this run captured, never from today's checkout.
    let scenarioId = meta?.scenarioInfo?.scenarioId ?? identity?.scenarioId;
    if (!scenarioId) scenarioId = scenarioIdFromCapturedSource(readText(path.join(scenarioDirectory, 'test-source.ts')) ?? '');
    return { slug, status: readText(path.join(scenarioDirectory, 'status.txt'))?.trim() || 'unknown', ...(scenarioId ? { scenarioId } : {}), testName, directory: scenarioDirectory };
  });
}
/** Only the captured source counts; today's checkout never repairs historical identity. */
function scenarioIdFromCapturedSource(source: string): string | undefined {
  return source.match(/type:\s*['"]scenario-id['"],\s*description:\s*['"]([^'"]+)['"]/)?.[1];
}

/** Identity of a run's captured comparison inputs. Changes whenever those captures change. */
export function runInputFingerprint(ref: ChangeSetRunRef, config: ToolingConfig = loadToolingConfig()): string {
  const { directory } = resolveRunRef(ref, config);
  const hash = createHash('sha256').update(`${ref.sourceId}\0${ref.runId}\0`);
  for (const file of [REVIEW_SNAPSHOT_FILE, 'documents.json', 'run-origin.json']) {
    const full = path.join(directory, file);
    hash.update(file).update('\0').update(existsSync(full) ? readFileSync(full) : 'absent').update('\0');
  }
  for (const capture of executedScenarios(directory)) {
    hash.update(`${capture.slug}\0${capture.status}\0${capture.scenarioId ?? ''}\0`);
    if (!existsSync(path.join(directory, REVIEW_SNAPSHOT_FILE))) for (const file of ['test-source.ts', 'sections.json', 'name-text.json', 'description-text.json', 'checkpoints.json', 'manifest.json']) {
      const full = path.join(capture.directory, file);
      if (existsSync(full)) { const stat = statSync(full); hash.update(`${file}:${stat.size}:${stat.mtimeMs}\0`); }
    }
  }
  return hash.digest('hex');
}

/** Publication fingerprint: the saved definition (including its description) and both captured inputs. */
export function changeSetCaptureFingerprint(id: string, config: ToolingConfig = loadToolingConfig()): string {
  const record = readChangeSet(id, config);
  return createHash('sha256').update(JSON.stringify({ ...record, updatedAt: undefined })).update(runInputFingerprint(record.before, config)).update(runInputFingerprint(record.after, config))
    .update(`${COMPARISON_SCHEMA}:${REVIEW_PROJECTION_SCHEMA}`).digest('hex');
}
