/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { MeadowBundleImportResult, MeadowBundleImportStage, MeadowBundleImportStatus } from '../../../../../contracts/types/shared/sourcing/meadowBundleImport.js';
import { getConfigDirectory } from '../bundle-config/bundleConfigPaths.js';
import { ArchiveError, extractArchive, inspectArchive } from './zipArchive.js';
import { LocationError, localArchivePath, remoteArchiveUrl, resolveMeadowBundleLocation, type MeadowBundleArchiveLocation } from './meadowBundleLocation.js';

type ActiveStage = Exclude<MeadowBundleImportStage, 'ready' | 'failed'>;

/** An acquisition failure names the stage so the user can see what to fix before retrying. */
export class MeadowBundleAcquisitionError extends Error {
  constructor(readonly stage: ActiveStage, message: string) { super(message); }
}

export interface AcquisitionProgress {
  stage: (stage: ActiveStage) => void;
  bytes: (receivedBytes: number, totalBytes?: number) => void;
}

const IMPORT_ID = /^[a-z0-9]{12}$/;
const MANAGED_FOLDER = 'bundle';
const REQUEST_TIMEOUT_MS = 60_000;

export function importedSourcesRoot(): string {
  return path.join(getConfigDirectory(), 'imported_sources');
}

export function newImportId(): string {
  let id = '';
  while (id.length < 12) id += randomBytes(12).toString('base64').replace(/[^a-z0-9]/g, '');
  return id.slice(0, 12);
}

/** The stable managed directory that an imported source's configuration names. */
export function managedImportDirectory(importId: string): string {
  if (!IMPORT_ID.test(importId)) throw new Error('An imported source needs a 12-character managed identity.');
  return path.join(importedSourcesRoot(), importId, MANAGED_FOLDER);
}

function failure(stage: ActiveStage, error: unknown): MeadowBundleAcquisitionError {
  if (error instanceof MeadowBundleAcquisitionError) return error;
  if (error instanceof LocationError || error instanceof ArchiveError) return new MeadowBundleAcquisitionError(stage, error.message);
  const message = error instanceof Error ? error.message : String(error);
  return new MeadowBundleAcquisitionError(stage, message);
}

async function fetchChecked(url: URL, what: string): Promise<Response> {
  let response: Response;
  try { response = await globalThis.fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }); }
  catch (error) { throw new LocationError(`Could not reach ${url.href}: ${error instanceof Error ? error.message : String(error)}.`); }
  if (response.status === 404) throw new LocationError(`${what} was not found at ${url.href}.`);
  if (!response.ok) throw new LocationError(`${url.href} answered with HTTP ${response.status}.`);
  return response;
}

async function locateArchive(input: string): Promise<MeadowBundleArchiveLocation> {
  const location = resolveMeadowBundleLocation(input);
  if (location.kind === 'remote-zip') return { kind: 'remote', url: location.archiveUrl };
  if (location.kind === 'local-zip') return { kind: 'local', path: location.archivePath };
  if (location.kind === 'remote-site') {
    const response = await fetchChecked(location.manifestUrl, 'No Sources Export for this site');
    return { kind: 'remote', url: remoteArchiveUrl(location.manifestUrl, await response.text()) };
  }
  if (!fs.existsSync(location.manifestPath)) throw new LocationError(`This folder has no Sources Export. Expected ${location.manifestPath}.`);
  return { kind: 'local', path: localArchivePath(location.manifestPath, fs.readFileSync(location.manifestPath, 'utf8')) };
}

async function readRemote(url: URL, progress: AcquisitionProgress): Promise<Buffer> {
  const response = await fetchChecked(url, 'The bundle archive');
  const declared = Number(response.headers.get('content-length'));
  const total = Number.isFinite(declared) && declared > 0 ? declared : undefined;
  const chunks: Buffer[] = [];
  let received = 0;
  progress.bytes(0, total);
  if (!response.body) throw new Error('The server sent no archive.');
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      received += value.byteLength;
      progress.bytes(received, total);
    }
  } catch (error) {
    throw new Error(`The download was interrupted after ${received} bytes: ${error instanceof Error ? error.message : String(error)}.`);
  }
  if (total !== undefined && received !== total) throw new Error(`The download ended after ${received} of ${total} bytes.`);
  return Buffer.concat(chunks);
}

async function readLocal(archivePath: string, progress: AcquisitionProgress): Promise<Buffer> {
  if (!fs.existsSync(archivePath)) throw new LocationError(`The archive named by the manifest does not exist: ${archivePath}.`);
  const total = fs.statSync(archivePath).size;
  const chunks: Buffer[] = [];
  let received = 0;
  progress.bytes(0, total);
  for await (const chunk of fs.createReadStream(archivePath)) {
    chunks.push(chunk as Buffer);
    received += (chunk as Buffer).length;
    progress.bytes(received, total);
  }
  return Buffer.concat(chunks);
}

function describe(importId: string, directory: string, bundleFolderName: string, fileCount: number): MeadowBundleImportResult {
  const suggestion = bundleFolderName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, '').replace(/-+$/, '').slice(0, 64);
  const folders = (relative: string) => fs.readdirSync(path.join(directory, relative), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => path.posix.join(relative, entry.name)).sort();
  const topLevel = folders('');
  const rootEntries = fs.readdirSync(directory);
  // A multi-source export keeps its named sources below sources/; list those original folders.
  const topLevelFolders = rootEntries.length === 1 && topLevel[0] === 'sources' ? folders('sources') : topLevel;
  return { importId, directory, bundleFolderName, suggestedSourceName: suggestion || 'meadow-bundle', fileCount, topLevelFolders };
}

/**
 * Swaps a fully extracted copy into the managed location. The previous copy is
 * restored if the swap cannot complete, so a failure never leaves partial material.
 */
function installManagedCopy(importId: string, staged: string): string {
  const destination = managedImportDirectory(importId);
  const previous = path.join(path.dirname(destination), `.previous-${newImportId()}`);
  const hadPrevious = fs.existsSync(destination);
  if (hadPrevious) fs.renameSync(destination, previous);
  try { fs.renameSync(staged, destination); }
  catch (error) {
    if (hadPrevious) fs.renameSync(previous, destination);
    throw error;
  }
  if (hadPrevious) fs.rmSync(previous, { recursive: true, force: true });
  return destination;
}

export interface AcquireOptions {
  input: string;
  importId: string;
  progress?: AcquisitionProgress;
  /** Runs around the managed-copy replacement, for example to hold the sourcing lock. */
  replace?: <T>(action: () => T) => Promise<T>;
}

/** Locate, read, and extract into staging; only a validated copy replaces the managed one. */
export async function acquireMeadowBundle({ input, importId, progress = { stage: () => {}, bytes: () => {} }, replace = action => Promise.resolve(action()) }: AcquireOptions): Promise<MeadowBundleImportResult> {
  managedImportDirectory(importId);
  let stage: ActiveStage = 'locating';
  const enter = (next: ActiveStage) => { stage = next; progress.stage(next); };
  const workspace = path.join(importedSourcesRoot(), importId);
  const staging = path.join(workspace, `.staging-${newImportId()}`);
  try {
    enter('locating');
    const archiveLocation = await locateArchive(input);
    enter(archiveLocation.kind === 'remote' ? 'downloading' : 'reading');
    const archive = archiveLocation.kind === 'remote' ? await readRemote(archiveLocation.url, progress) : await readLocal(archiveLocation.path, progress);
    enter('extracting');
    const inspected = inspectArchive(archive);
    fs.mkdirSync(workspace, { recursive: true });
    extractArchive(inspected, staging);
    enter('preparing');
    const directory = await replace(() => installManagedCopy(importId, staging));
    return describe(importId, directory, inspected.bundleFolderName, inspected.files.length);
  } catch (error) {
    throw failure(stage, error);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

const statuses = new Map<string, MeadowBundleImportStatus & { updatedAt: number }>();
const STATUS_RETENTION_MS = 30 * 60_000;

/** Starts acquisition for the creation form and exposes progress for polling. */
export function startMeadowBundleImport(input: string): MeadowBundleImportStatus {
  for (const [id, status] of statuses) if (Date.now() - status.updatedAt > STATUS_RETENTION_MS) statuses.delete(id);
  const importId = newImportId();
  const status = { importId, input, stage: 'locating' as MeadowBundleImportStage, receivedBytes: 0, updatedAt: Date.now() };
  statuses.set(importId, status);
  const update = (changes: Partial<MeadowBundleImportStatus>) => Object.assign(status, changes, { updatedAt: Date.now() });
  void acquireMeadowBundle({ input, importId, progress: {
    stage: stage => update({ stage }),
    bytes: (receivedBytes, totalBytes) => update({ receivedBytes, totalBytes }),
  } }).then(result => update({ stage: 'ready', result }), (error: MeadowBundleAcquisitionError) => {
    fs.rmSync(path.join(importedSourcesRoot(), importId), { recursive: true, force: true });
    update({ stage: 'failed', failedStage: error.stage, error: error.message });
  });
  return meadowBundleImportStatus(importId)!;
}

export function meadowBundleImportStatus(importId: string): MeadowBundleImportStatus | undefined {
  const status = statuses.get(importId);
  if (!status) return undefined;
  const value: MeadowBundleImportStatus & { updatedAt?: number } = { ...status };
  delete value.updatedAt;
  return value;
}
