/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { fork, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ExportEvent } from './reportExportWorker.ts';
import { configuredArtifactSources, loadToolingConfig, resolveArtifactRun, type ArtifactSource, type ToolingConfig } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { publicationEligibility, readRunOrigin } from './runOrigin.ts';
import { changeSetCaptureFingerprint, listedRunId, readChangeSet } from './changeSetInputs.ts';
import { ReportUploads, reportStorage } from './reportStorage.ts';
import type { ExportOptions } from './websiteExport.ts';
export interface PublicationPlan { id: string; sourceId: string; label: string;
  /** Every included run (listed, source-qualified IDs): explicit selections plus those Change Sets require. */
  runIds: string[]; captures: Record<string, string>;
  /** Saved Change Sets packaged with their comparisons, and fingerprints of their definitions and inputs. */
  changeSetIds?: string[]; changeSetCaptures?: Record<string, string>;
  /** Which included runs each Change Set requires. */
  requiredRuns?: Record<string, string[]>; bucket: string; awsProfile: string; prefix: string; url: string; createdAt: string;
  /** Whether to package the interactive browser app and precompiled checkpoint packets. */
  includeBrowserApp?: boolean;
  /** A local note shown in the Shared list; never uploaded, so editing it cannot leave a stale remote copy. */
  description?: string;
  /** Recorded locally after public verification, absent on older receipts. */
  timing?: PublicationTiming;
  /** Set when the published files were deleted from S3 but the local record was kept. */
  remoteDeletedAt?: string }
export const MAX_DESCRIPTION_LENGTH = 2000;
/** Trimmed description text, or undefined when blank. */
export function cleanDescription(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new Error('A description must be text.');
  const text = value.trim();
  if (text.length > MAX_DESCRIPTION_LENGTH) throw new Error(`Keep the description under ${MAX_DESCRIPTION_LENGTH} characters.`);
  return text || undefined;
}
/** Where a running publication is: its step, and a count when the step has countable work. */
export interface PublicationTask {
  name: string; done: number; total: number; complete: boolean;
  /** Milliseconds since job creation. Waiting tasks have no start offset. */
  startMs?: number; endMs?: number;
}
export interface PublicationTiming { elapsedMs: number; tasks: PublicationTask[]; copied?: number }
export interface PublicationProgress { step: string; stepNumber: number; stepCount: number; done?: number; total?: number; tasks?: PublicationTask[] }
const PUBLICATION_STEPS = ['Preparing reports', 'Uploading files', 'Verifying the public URL'] as const;
const DELETION_STEPS = ['Checking AWS access', 'Counting published files', 'Deleting files'] as const;
function progressReporter<Steps extends readonly string[]>(steps: Steps, onProgress?: (progress: PublicationProgress) => void) {
  return (step: Steps[number], done?: number, total?: number) =>
    onProgress?.({ step, stepNumber: steps.indexOf(step) + 1, stepCount: steps.length, ...(total !== undefined && { done, total }) });
}
/** Passes AWS CLI output through while counting complete lines that start with `marker`. */
function countLines(marker: string, log: (message: string) => void, onCount: (count: number) => void) {
  let partial = '';
  return (message: string) => {
    log(message);
    const lines = (partial + message).split('\n'); partial = lines.pop() ?? '';
    const count = lines.filter(line => line.startsWith(marker)).length;
    if (count) onCount(count);
  };
}
/**
 * Plan a publication of any runs and any saved Change Sets. A Change Set brings its Before and After
 * runs. Each run is read from, and checked against, its own artifact source; `sourceId` chooses the
 * single destination for the complete website.
 */
export function planPublication(runIds: string[], sourceId: string, config = loadToolingConfig(), id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`, changeSetIds: string[] = [], includeBrowserApp = true): PublicationPlan {
  const source = configuredArtifactSources(config).find(item => item.id === sourceId);
  if (!source?.publication) throw new Error('Configure an explicit AWS profile, publication bucket, path prefix, and public base URL for this artifact source.');
  if (new Set(runIds).size !== runIds.length || new Set(changeSetIds).size !== changeSetIds.length) throw new Error('Select distinct runs and Change Sets.');
  if (!runIds.length && !changeSetIds.length) throw new Error('Select one or more runs or Change Sets.');
  const included = [...runIds];
  const requiredRuns: Record<string, string[]> = {};
  const changeSetCaptures: Record<string, string> = {};
  for (const changeSetId of changeSetIds) {
    const record = readChangeSet(changeSetId, config);
    const required = [listedRunId(record.before, config), listedRunId(record.after, config)];
    for (const runId of required) if (!included.includes(runId)) included.push(runId);
    requiredRuns[changeSetId] = required;
    changeSetCaptures[changeSetId] = changeSetCaptureFingerprint(changeSetId, config);
  }
  const captures: Record<string, string> = {};
  for (const runId of included) {
    const run = resolveArtifactRun(runId, config);
    if (!run) throw new Error(`${runId}: this run is no longer in the local artifact folders.`);
    const reason = publicationEligibility(run.directory, run.source) ?? destinationRefusal(run.directory, source);
    if (reason) throw new Error(`${runId}: ${reason}`);
    captures[runId] = createHash('sha256').update(run.source.id).update('\0').update(realpathSync(run.directory)).update(readFileSync(path.join(run.directory, 'run-origin.json'))).update(readFileSync(path.join(run.directory, 'documents.json'))).digest('hex');
  }
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Invalid publication ID.');
  return { id, sourceId, label: source.label, runIds: included, captures, ...(changeSetIds.length ? { changeSetIds, changeSetCaptures, requiredRuns } : {}),
    includeBrowserApp,
    bucket: source.publication.bucket, awsProfile: source.publication.awsProfile, prefix: `${source.publication.prefix}/${id}`, url: source.publication.publicBaseUrl + id + '/', createdAt: new Date().toISOString() };
}
/** The destination's own policy still applies to runs read from another source. */
function destinationRefusal(directory: string, destination: ArtifactSource): string | null {
  return !destination.allowExtensions && (readRunOrigin(directory)?.extensions.length ?? 0) > 0 ? 'This destination accepts runs captured without extensions.' : null;
}
/** AWS CLI errors that mean the profile's SSO sign-in is missing or expired. */
const SSO_SIGN_IN_ERRORS = [/token has expired/i, /error loading sso token/i, /sso session .* (has expired|is otherwise invalid)/i, /error when retrieving token from sso/i];
/** The message shown when an AWS CLI command exits unsuccessfully: what the CLI said, and the sign-in command when that is the fix. */
export function awsFailureMessage(code: number | null, stderr: string, profile?: string): string {
  if (profile && SSO_SIGN_IN_ERRORS.some(pattern => pattern.test(stderr)))
    return `The AWS sign-in for profile ${profile} has expired. Run \`aws sso login --profile ${profile}\`, then try again.`;
  const detail = stderr.split('\n').map(line => line.trim().replace(/^aws: \[ERROR\]:\s*/, '')).filter(Boolean).at(-1)?.slice(0, 300);
  return `AWS command failed (${code})${detail ? `: ${detail}` : '.'} See the operation log for the full output.`;
}
export function awsCommand(args: string[], log: (message: string) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('aws', args, { env: { ...process.env, AWS_PAGER: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    // The tail of stderr is enough to name the failure.
    let stderr = '';
    child.stdout.on('data', data => log(String(data)));
    child.stderr.on('data', data => { const text = String(data); log(text); stderr = (stderr + text).slice(-4000); });
    const profileIndex = args.indexOf('--profile');
    const profile = profileIndex >= 0 ? args[profileIndex + 1] : undefined;
    child.on('error', error => reject(new Error(`Could not start the AWS CLI: ${error.message}. Install it and authenticate the configured profile.`)));
    child.on('close', code => code === 0 ? resolve() : reject(new Error(awsFailureMessage(code, stderr, profile))));
  });
}
/** Synchronous Git readers in the export must not stall the S3 connection pool. */
export function exportReport(options: ExportOptions, receive: (event: ExportEvent) => void) {
  return new Promise<void>((resolve, reject) => {
    const worker = fork(path.join(import.meta.dirname, 'reportExportWorker.ts'), {
      execArgv: ['--preserve-symlinks', '--import', path.resolve(import.meta.dirname, '../../node_modules/tsx/dist/loader.mjs')],
    });
    let failure: unknown;
    worker.on('message', (event: ExportEvent) => {
      if (failure) return;
      if ('error' in event) failure = new Error(event.error);
      else try { receive(event); } catch (error) { failure = error; }
    });
    worker.on('error', reject);
    worker.on('exit', code => {
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error(`Report export stopped (${code}). See the operation log.`));
      else resolve();
    });
    worker.send(options);
  });
}

interface PublicationOptions {
  config?: ToolingConfig;
  storageFactory?: typeof reportStorage;
  signal?: globalThis.AbortSignal;
  onProgress?: (progress: PublicationProgress) => void;
  assemble?: typeof exportReport;
  startedAt?: number;
}

export async function publishReport(plan: PublicationPlan, log: (message: string) => void, options: PublicationOptions = {}): Promise<PublicationPlan> {
  const { config = loadToolingConfig(), storageFactory = reportStorage, signal, onProgress, assemble = exportReport, startedAt = Date.now() } = options;
  const elapsed = () => Math.max(0, Date.now() - startedAt);
  const validated = planPublication(plan.runIds, plan.sourceId, config, plan.id, plan.changeSetIds ?? [], plan.includeBrowserApp ?? false);
  if (JSON.stringify(validated.captures) !== JSON.stringify(plan.captures) || JSON.stringify(validated.changeSetCaptures ?? {}) !== JSON.stringify(plan.changeSetCaptures ?? {})) throw new Error('The selected captures or Change Sets changed; review the publication again.');
  if (validated.awsProfile !== plan.awsProfile || validated.bucket !== plan.bucket || validated.prefix !== plan.prefix || validated.url !== plan.url) throw new Error('Publication configuration changed; review the destination again.');
  const exports = path.join(config.stateDirectory, 'exports');
  mkdirSync(exports, { recursive: true });
  const temporary = mkdtempSync(path.join(exports, 'publication-'));
  const directory = path.join(temporary, 'site');
  const tasks = new Map<string, PublicationTask>();
  let step: typeof PUBLICATION_STEPS[number] = 'Preparing reports';
  const startup = elapsed();
  tasks.set('Startup', { name: 'Startup', done: 1, total: 1, complete: true, startMs: 0, endMs: startup });
  for (const name of ['AWS reservation', 'Scenario evidence', 'Report viewer', ...(plan.includeBrowserApp ? ['Browser app', 'Checkpoint scenarios'] : []),
    ...(plan.changeSetIds?.length ? ['Change Set comparisons'] : []), 'S3 uploads', 'Public URL']) {
    tasks.set(name, { name, done: 0, total: 0, complete: false });
  }
  const task = (name: string, done: number, total: number, complete = done === total) => {
    const now = elapsed();
    tasks.set(name, { name, done, total, complete, startMs: tasks.get(name)?.startMs ?? now, ...(complete && { endMs: now }) });
    const rows = [...tasks.values()];
    onProgress?.({ step, stepNumber: PUBLICATION_STEPS.indexOf(step) + 1, stepCount: PUBLICATION_STEPS.length,
      done: rows.filter(row => row.complete).length, total: rows.length, tasks: rows });
  };
  const storage = storageFactory(plan.awsProfile);
  const uploads = new ReportUploads(plan, storage, signal, (done, total) => task('S3 uploads', done, total + 1, false), config.stateDirectory);
  const publication = JSON.stringify({ ...plan, description: undefined, timing: undefined }, null, 2);
  const files = (root: string, folder = '') => readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
  try {
    signal?.throwIfAborted();
    task('AWS reservation', 0, 1);
    log(`Reserving the destination with AWS profile ${plan.awsProfile}…\n`);
    // Gate all uploads on the exclusive reservation while the local export starts.
    const waiting: string[] = [];
    let reserved = false, failure: unknown;
    const reservation = storage.put({ Bucket: plan.bucket, Key: plan.prefix + '/__reserved', IfNoneMatch: '*',
      Body: publication, ContentType: 'application/json' }, signal).then(() => {
      reserved = true;
      task('AWS reservation', 1, 1);
      if (waiting.length) uploads.enqueue(directory, waiting);
    }).catch(error => {
      const message = error instanceof Error ? error.message : String(error);
      failure = /SSO|token has expired/i.test(message)
        ? new Error(`AWS sign-in failed. Run \`aws sso login --profile ${plan.awsProfile}\`, then try again. ${message}`)
        : error;
    });
    try {
      await assemble({ runIds: plan.runIds, changeSetIds: plan.changeSetIds, artifactsRoot: config.artifactsRoot, output: directory,
        capturedOnly: true, callouts: true, privateOutput: true, includeBrowserApp: plan.includeBrowserApp ?? false }, event => {
        if (failure) throw failure;
        if ('error' in event) throw new Error(event.error);
        if ('task' in event) return task(event.task, event.done, event.total);
        const names = 'files' in event ? event.files : files(directory, event.folder);
        if (reserved) uploads.enqueue(directory, names);
        else waiting.push(...names);
      });
    } finally { await reservation; }
    if (failure) throw failure;
    // Evidence-only legacy runs may have no compatible checkpoints.
    for (const [name, row] of tasks) {
      if (row.startMs === undefined && ['Browser app', 'Checkpoint scenarios'].includes(name)) tasks.delete(name);
    }
    step = 'Uploading files';
    writeFileSync(path.join(directory, 'publication.json'), publication);
    uploads.enqueue(directory, files(directory));
    await uploads.finish();
    // Publish the entry page only after all producers and their uploads succeeded.
    await uploads.upload(directory, 'index.html');
    const total = tasks.get('S3 uploads')!.total;
    task('S3 uploads', total, total);
    step = 'Verifying the public URL';
    task('Public URL', 0, 1);
    log('Verifying the public URL…\n');
    const response = await fetch(plan.url + 'index.html', { signal: signal ? globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(30_000)]) : globalThis.AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Public verification failed: HTTP ${response.status}. Check the configured URL and CDN routing.`);
    const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    if (digest(new Uint8Array(await response.arrayBuffer())) !== digest(readFileSync(path.join(directory, 'index.html')))) throw new Error('The public URL does not serve the uploaded report.');
    task('Public URL', 1, 1);
    const receipt: PublicationPlan = { ...plan, timing: { elapsedMs: elapsed(), tasks: [...tasks.values()], copied: uploads.copied } };
    writePublication(receipt, config);
    log(`Published ${total} files, including ${uploads.copied} server-side copies.\n`);
    try { uploads.remember(); } catch { log('Could not save the local upload cache.\n'); }
    log(`Published ${plan.url}\n`);
    return receipt;
  } finally {
    await uploads.finish().catch(() => {});
    storage.close();
    rmSync(temporary, { recursive: true, force: true });
  }
}

/** The local record of one publication, kept with the source it was shared from. */
function publicationRecordPath(sourceId: string, id: string, config: ToolingConfig): string {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('Invalid publication ID.');
  const source = configuredArtifactSources(config).find(item => item.id === sourceId);
  if (!source) throw new Error('This publication belongs to a source that is no longer configured.');
  return path.join(source.stateDirectory || config.stateDirectory, 'publications', `${id}.json`);
}
export function readPublication(sourceId: string, id: string, config: ToolingConfig = loadToolingConfig()): PublicationPlan {
  const file = publicationRecordPath(sourceId, id, config);
  if (!existsSync(file)) throw new Error('This publication is no longer recorded.');
  return JSON.parse(readFileSync(file, 'utf8')) as PublicationPlan;
}
function writePublication(plan: PublicationPlan, config: ToolingConfig): void {
  const file = publicationRecordPath(plan.sourceId, plan.id, config); mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`; writeFileSync(temporary, JSON.stringify(plan, null, 2)); renameSync(temporary, file);
}
export function updatePublicationDescription(sourceId: string, id: string, description: unknown, config: ToolingConfig = loadToolingConfig()): PublicationPlan {
  const updated: PublicationPlan = { ...readPublication(sourceId, id, config), description: cleanDescription(description) };
  writePublication(updated, config); return updated;
}
/** Forget a publication locally. Its published files, if any, stay where they are. */
export function removePublicationRecord(sourceId: string, id: string, config: ToolingConfig = loadToolingConfig()): void {
  rmSync(publicationRecordPath(sourceId, id, config), { force: true });
}
/** Refuse to delete anything but the publication's own folder under its source's current or a previous destination prefix. */
export function deletablePublication(sourceId: string, id: string, config: ToolingConfig = loadToolingConfig()): PublicationPlan {
  const plan = readPublication(sourceId, id, config);
  if (plan.remoteDeletedAt) throw new Error('The published files were already deleted.');
  const destination = configuredArtifactSources(config).find(item => item.id === sourceId)?.publication;
  const prefixes = destination ? [destination.prefix, ...(destination.previousPrefixes ?? [])] : [];
  if (!destination || plan.id !== id || plan.bucket !== destination.bucket || plan.awsProfile !== destination.awsProfile || !prefixes.some(prefix => plan.prefix === `${prefix}/${id}`))
    throw new Error(`This publication's destination no longer matches the configured source. Delete s3://${plan.bucket}/${plan.prefix}/ by hand if it should go.`);
  return plan;
}
/** Delete a publication's files from S3, then forget it locally or mark it as no longer published. */
export async function deletePublication(plan: PublicationPlan, removeLocal: boolean, log: (message: string) => void, config: ToolingConfig = loadToolingConfig(), command = awsCommand, signal?: globalThis.AbortSignal, onProgress?: (progress: PublicationProgress) => void): Promise<void> {
  const validated = deletablePublication(plan.sourceId, plan.id, config);
  if (validated.bucket !== plan.bucket || validated.prefix !== plan.prefix) throw new Error('Publication record changed; review the deletion again.');
  const progress = progressReporter(DELETION_STEPS, onProgress);
  const profile = ['--profile', plan.awsProfile];
  const run = (args: string[], output = log) => { signal?.throwIfAborted(); return command([...args, ...profile], output); };
  const location = `s3://${plan.bucket}/${plan.prefix}/`;
  progress('Checking AWS access');
  log(`Checking AWS profile ${plan.awsProfile}…\n`);
  await run(['sts', 'get-caller-identity', '--output', 'json']);
  progress('Counting published files');
  log(`Counting files under ${location}…\n`);
  let total = 0;
  // Listing prints every object; only the summary goes to the log.
  // The AWS CLI exits 1 when nothing is listed, as after an interrupted deletion; access was checked above.
  try { await run(['s3', 'ls', location, '--recursive', '--summarize'], message => { const match = message.match(/Total Objects: (\d+)/); if (match) { total = Number(match[1]); log(match[0] + '\n'); } }); }
  catch (error) { signal?.throwIfAborted(); if (total) throw error; log('No published files remain.\n'); }
  let deleted = 0;
  progress('Deleting files', 0, total);
  log(`Deleting ${location}…\n`);
  await run(['s3', 'rm', location, '--recursive'], countLines('delete: ', log, count => { deleted = Math.min(total, deleted + count); progress('Deleting files', deleted, total); }));
  progress('Deleting files', total, total);
  if (removeLocal) removePublicationRecord(plan.sourceId, plan.id, config);
  else { try { writePublication({ ...readPublication(plan.sourceId, plan.id, config), remoteDeletedAt: new Date().toISOString() }, config); } catch { /* The record was removed meanwhile. */ } }
  log(`Deleted ${location}\n`);
}
