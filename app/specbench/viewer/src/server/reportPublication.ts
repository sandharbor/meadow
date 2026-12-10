/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { configuredArtifactSources, loadToolingConfig, resolveArtifactRun, type ArtifactSource, type ToolingConfig } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { publicationEligibility, readRunOrigin } from './runOrigin.ts';
import { changeSetCaptureFingerprint, listedRunId, readChangeSet } from './changeSets.ts';
import { exportWebsite } from './websiteExport.ts';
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
export interface PublicationProgress { step: string; stepNumber: number; stepCount: number; done?: number; total?: number }
const PUBLICATION_STEPS = ['Checking AWS access', 'Capturing scenarios', 'Uploading files', 'Verifying the public URL'] as const;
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
function resolveBrowserAppDirectory(log: (message: string) => void): string | undefined {
  if (process.env.MEADOW_BROWSER_APP_DIR) {
    const configured = path.resolve(process.env.MEADOW_BROWSER_APP_DIR);
    if (!existsSync(path.join(configured, 'sw.js'))) throw new Error(`MEADOW_BROWSER_APP_DIR does not contain a built sw.js: ${configured}`);
    return configured;
  }
  const browserAppRoot = path.resolve(import.meta.dirname, '../../../../../browser_app');
  const distDir = path.join(browserAppRoot, 'dist');
  if (existsSync(path.join(distDir, 'sw.js'))) return distDir;
  if (!existsSync(path.join(browserAppRoot, 'package.json'))) return undefined;
  log('Building interactive browser app…\n');
  if (!existsSync(path.join(browserAppRoot, 'node_modules'))) {
    execFileSync('npm', ['ci'], { cwd: browserAppRoot, stdio: 'inherit' });
  }
  execFileSync('npm', ['run', 'build'], { cwd: browserAppRoot, stdio: 'inherit' });
  if (!existsSync(path.join(distDir, 'sw.js'))) throw new Error(`Building browser_app did not produce sw.js in ${distDir}`);
  return distDir;
}
export async function publishReport(app: Express, plan: PublicationPlan, log: (message: string) => void, config: ToolingConfig = loadToolingConfig(), command = awsCommand, signal?: globalThis.AbortSignal, onProgress?: (progress: PublicationProgress) => void): Promise<PublicationPlan> {
  const progress = progressReporter(PUBLICATION_STEPS, onProgress);
  const validated = planPublication(plan.runIds, plan.sourceId, config, plan.id, plan.changeSetIds ?? [], plan.includeBrowserApp ?? false);
  if (JSON.stringify(validated.captures) !== JSON.stringify(plan.captures) || JSON.stringify(validated.changeSetCaptures ?? {}) !== JSON.stringify(plan.changeSetCaptures ?? {})) throw new Error('The selected captures or Change Sets changed; review the publication again.');
  if (validated.awsProfile !== plan.awsProfile || validated.bucket !== plan.bucket || validated.prefix !== plan.prefix || validated.url !== plan.url) throw new Error('Publication configuration changed; review the destination again.');
  const source = configuredArtifactSources(config).find(item => item.id === plan.sourceId)!;
  const directory = path.join(config.stateDirectory, 'exports', plan.id);
  mkdirSync(path.dirname(directory), { recursive: true });
  const profile = ['--profile', source.publication!.awsProfile];
  const run = (args: string[], output = log) => { signal?.throwIfAborted(); return command([...args, ...profile], output); };
  try {
    signal?.throwIfAborted();
    progress('Checking AWS access');
    log(`Checking AWS profile ${plan.awsProfile}…\n`);
    await run(['sts', 'get-caller-identity', '--output', 'json']);
    log('Assembling the selected reports…\n');
    progress('Capturing scenarios');
    const browserApp = plan.includeBrowserApp ? resolveBrowserAppDirectory(log) : undefined;
    await exportWebsite(app, { runIds: plan.runIds, changeSetIds: plan.changeSetIds, artifactsRoot: config.artifactsRoot, output: directory, capturedOnly: true, callouts: true,
      ...(browserApp ? { browserApp } : {}),
      onProgress: message => log(message + '\n'), onScenarioCaptured: (done, total) => progress('Capturing scenarios', done, total) });
    writeFileSync(path.join(directory, 'publication.json'), JSON.stringify({ ...plan, description: undefined }, null, 2));
    // An exclusive marker reserves the fresh prefix before any report bytes upload.
    await run(['s3api', 'put-object', '--bucket', plan.bucket, '--key', `${plan.prefix}/__reserved`, '--body', path.join(directory, 'publication.json'), '--if-none-match', '*']);
    log('Uploading report files…\n');
    // The AWS CLI prints one `upload:` line per file, which counts the sync against the files on disk.
    const fileCount = readdirSync(directory, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).length;
    let uploaded = 0;
    progress('Uploading files', 0, fileCount);
    const countUploads = countLines('upload: ', log, finished => { uploaded = Math.min(fileCount - 1, uploaded + finished); progress('Uploading files', uploaded, fileCount); });
    const hasBrowserApp = existsSync(path.join(directory, 'browser-app', 'sw.js'));
    await run(['s3', 'sync', directory, `s3://${plan.bucket}/${plan.prefix}/`, '--exclude', 'index.html', ...(hasBrowserApp ? ['--exclude', 'browser-app/*.wasm', '--exclude', 'browser-app/sw.js'] : []), '--cache-control', 'public,max-age=31536000,immutable', '--no-progress'], countUploads);
    if (hasBrowserApp) {
      await run(['s3', 'sync', path.join(directory, 'browser-app'), `s3://${plan.bucket}/${plan.prefix}/browser-app/`, '--exclude', '*', '--include', '*.wasm', '--content-type', 'application/wasm', '--cache-control', 'public,max-age=31536000,immutable', '--no-progress'], countUploads);
      await run(['s3', 'cp', path.join(directory, 'browser-app', 'sw.js'), `s3://${plan.bucket}/${plan.prefix}/browser-app/sw.js`, '--content-type', 'text/javascript; charset=utf-8', '--cache-control', 'public,max-age=31536000,immutable', '--no-progress']);
    }
    await run(['s3', 'cp', path.join(directory, 'index.html'), `s3://${plan.bucket}/${plan.prefix}/index.html`, '--content-type', 'text/html; charset=utf-8', '--cache-control', 'public,max-age=31536000,immutable', '--no-progress']);
    progress('Uploading files', fileCount, fileCount);
    progress('Verifying the public URL');
    log('Verifying the public URL…\n');
    const response = await fetch(plan.url + 'index.html', { signal: signal ? globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(30_000)]) : globalThis.AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Public verification failed: HTTP ${response.status}. Check the configured URL and CDN routing.`);
    const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    if (digest(new Uint8Array(await response.arrayBuffer())) !== digest(readFileSync(path.join(directory, 'index.html')))) throw new Error('The public URL does not serve the uploaded report.');
    writePublication(plan, config);
    log(`Published ${plan.url}\n`);
    return plan;
  } finally { rmSync(directory, { recursive: true, force: true }); }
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
