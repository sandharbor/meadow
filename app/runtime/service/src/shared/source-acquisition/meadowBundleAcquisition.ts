/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { MeadowBundleImportResult, MeadowBundleImportStage, MeadowBundleImportStatus } from '../../../../../contracts/types/shared/sourcing/meadowBundleImport.js';
import { getConfigDirectory } from '../bundle-config/bundleConfigPaths.js';
import { checksum, SOURCE_FILES_DIRECTORY, type SourceFile } from '../sourceFilesManifest.js';
import { localFile, readSiteFile, readSourceManifest, resolveMeadowBundleLocation } from './meadowBundleLocation.js';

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
  const message = error instanceof Error ? error.message : String(error);
  return new MeadowBundleAcquisitionError(stage, message);
}

function reusableBytes(directory: string, file: SourceFile): Buffer | undefined {
  try {
    const previous = localFile(directory, file.path);
    if (fs.statSync(previous).size !== file.size) return;
    const bytes = fs.readFileSync(previous);
    if (checksum(bytes) === file.sha256) return bytes;
  } catch { /* Missing, replaced or unreadable files are fetched again. */ }
}

async function stageFiles(root: URL, files: SourceFile[], current: string, staging: string, progress: AcquisitionProgress) {
  fs.mkdirSync(staging, { recursive: true });
  let received = 0;
  const pending: SourceFile[] = [];
  for (const file of files) {
    const target = path.join(staging, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const bytes = reusableBytes(current, file);
    if (bytes) fs.writeFileSync(target, bytes, { flag: 'wx' });
    else pending.push(file);
  }
  const total = pending.reduce((sum, file) => sum + file.size, 0);
  progress.bytes(0, total);
  // Bound concurrent requests and wait for all writers before cleaning up a failed batch.
  for (let start = 0; start < pending.length; start += 6) {
    const batch = await Promise.allSettled(pending.slice(start, start + 6).map(async file => {
      const bytes = await readSiteFile(root, SOURCE_FILES_DIRECTORY + '/files/' + file.path, file.size, length => {
        received += length;
        progress.bytes(received, total);
      });
      if (bytes.length !== file.size || checksum(bytes) !== file.sha256) throw new Error(`Checksum or size mismatch for ${file.path}. Retry after the publisher finishes updating the site.`);
      await fs.promises.writeFile(path.join(staging, file.path), bytes, { flag: 'wx' });
    }));
    for (const result of batch) if (result.status === 'rejected') throw result.reason;
  }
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
 * Swaps a fully verified copy into the managed location. The previous copy is
 * restored if the swap cannot complete, so a failure never leaves partial material.
 */
async function installManagedCopy(importId: string, staged: string, installed?: () => void | Promise<void>): Promise<string> {
  const destination = managedImportDirectory(importId);
  const previous = path.join(path.dirname(destination), `.previous-${newImportId()}`);
  const hadPrevious = fs.existsSync(destination);
  if (hadPrevious) fs.renameSync(destination, previous);
  try {
    fs.renameSync(staged, destination);
    try { await installed?.(); }
    catch (error) { fs.renameSync(destination, staged); throw error; }
  } catch (error) {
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
  /** Save an approved location change inside the same rollback boundary. */
  installed?: () => void | Promise<void>;
  /** Runs around the managed-copy replacement, for example to hold the sourcing lock. */
  replace?: <T>(action: () => Promise<T>) => Promise<T>;
}

/** Locate, read, and verify into staging; only a validated copy replaces the managed one. */
export async function acquireMeadowBundle({ input, importId, installed, progress = { stage: () => {}, bytes: () => {} }, replace = action => action() }: AcquireOptions): Promise<MeadowBundleImportResult> {
  const current = managedImportDirectory(importId);
  let stage: ActiveStage = 'locating';
  const enter = (next: ActiveStage) => { stage = next; progress.stage(next); };
  const workspace = path.join(importedSourcesRoot(), importId);
  const staging = path.join(workspace, `.staging-${newImportId()}`);
  try {
    enter('locating');
    const root = resolveMeadowBundleLocation(input);
    const manifest = await readSourceManifest(root);
    enter(root.protocol === 'file:' ? 'reading' : 'downloading');
    await stageFiles(root, manifest.files, current, staging, progress);
    enter('preparing');
    const result = describe(importId, staging, manifest.bundleFolderName, manifest.files.length);
    const directory = await replace(() => installManagedCopy(importId, staging, installed));
    return { ...result, directory };
  } catch (error) {
    throw failure(stage, error);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

const statuses = new Map<string, MeadowBundleImportStatus & { updatedAt: number }>();
const STATUS_RETENTION_MS = 30 * 60_000;

/** Starts acquisition for the creation form and exposes progress for polling. */
export function startMeadowBundleImport(input: string, installed?: (id: string) => void): MeadowBundleImportStatus {
  for (const [id, status] of statuses) if (Date.now() - status.updatedAt > STATUS_RETENTION_MS) statuses.delete(id);
  const importId = newImportId();
  const status = { importId, input, stage: 'locating' as MeadowBundleImportStage, receivedBytes: 0, updatedAt: Date.now() };
  statuses.set(importId, status);
  const update = (changes: Partial<MeadowBundleImportStatus>) => Object.assign(status, changes, { updatedAt: Date.now() });
  void acquireMeadowBundle({ input, importId, installed: () => installed?.(importId), progress: {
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
