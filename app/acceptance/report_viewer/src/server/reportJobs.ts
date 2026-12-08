/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, openSync, closeSync, fstatSync, readSync, readFileSync, readdirSync, writeFileSync, renameSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { stripVTControlCharacters } from 'node:util';
import path from 'node:path';
import { loadToolingConfig, configuredArtifactSources, toolingProjectRoot } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { activeToolingOperation } from '../../../../shared_code/shared_dev/toolingOperation.ts';
import { cleanDescription, deletablePublication, planPublication, type PublicationPlan, type PublicationProgress } from './reportPublication.ts';
export type ReportJobKind = 'e2e' | 'publish' | 'unpublish';
export interface ReportJob { id: string; kind: ReportJobKind; state: 'starting' | 'running' | 'complete' | 'failed' | 'cancelled'; createdAt: string; pid?: number; runId?: string; plan?: PublicationPlan; progress?: PublicationProgress; error?: string;
  /** For `unpublish`: also forget the publication locally once its files are deleted. */
  removeLocal?: boolean }
const worker = path.join(import.meta.dirname, 'reportJobWorker.ts');
export function jobDirectory(): string { return path.join(loadToolingConfig().stateDirectory, 'jobs'); }
export function saveJob(job: ReportJob): void {
  const file = path.join(jobDirectory(), job.id + '.json'); mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + `.${process.pid}.tmp`; writeFileSync(temporary, JSON.stringify(job)); renameSync(temporary, file);
}
export function ownsReportJob(job: ReportJob): boolean {
  if (!job.pid) return false;
  try { return execFileSync('ps', ['-p', String(job.pid), '-o', 'args='], { encoding: 'utf8' }).includes(worker) && execFileSync('ps', ['-p', String(job.pid), '-o', 'args='], { encoding: 'utf8' }).includes(job.id); } catch { return false; }
}
export function readJobs(): ReportJob[] {
  if (!existsSync(jobDirectory())) return [];
  return readdirSync(jobDirectory()).filter(file => file.endsWith('.json')).map(file => {
    const job = JSON.parse(readFileSync(path.join(jobDirectory(), file), 'utf8')) as ReportJob;
    if (['running', 'starting'].includes(job.state) && !ownsReportJob(job) && Date.now() - Date.parse(job.createdAt) > 10_000) {
      job.state = existsSync(path.join(jobDirectory(), job.id + '.cancel')) ? 'cancelled' : 'failed'; job.error = job.state === 'cancelled' ? undefined : 'The background process stopped before recording a result.'; saveJob(job);
    }
    return job;
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function reportToolingState() {
  const config = loadToolingConfig();
  const sources = configuredArtifactSources(config);
  const sourceIds = new Set(sources.map(source => source.id));
  const histories = [...new Set(sources.map(source => path.join(source.stateDirectory || config.stateDirectory, 'publications')))];
  const publications = histories.flatMap(history => existsSync(history) ? readdirSync(history).filter(file => file.endsWith('.json')).map(file => JSON.parse(readFileSync(path.join(history, file), 'utf8')) as PublicationPlan) : []).filter(publication => sourceIds.has(publication.sourceId));
  return { profile: { id: config.id, label: config.label }, defaultPublicationSourceId: config.defaultPublicationSourceId || config.id, controlUrl: config.controlUrl,
    sources: configuredArtifactSources(config).map(source => ({ id: source.id, label: source.label, artifactsRoot: source.artifactsRoot, publication: source.publication ? { bucket: source.publication.bucket, awsProfile: source.publication.awsProfile, prefix: source.publication.prefix, publicBaseUrl: source.publication.publicBaseUrl } : null })),
    operation: activeToolingOperation(loadToolingConfig().lockDirectory), jobs: readJobs(), publications: [...new Map(publications.map(publication => [publication.sourceId + '/' + publication.id, publication])).values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
}
function ensureIdle(): void {
  if (activeToolingOperation(loadToolingConfig().lockDirectory) || readJobs().some(job => ['starting', 'running'].includes(job.state))) throw new Error('A tooling operation is already active.');
}
export function startReportJob(kind: 'e2e' | 'publish', selection?: PublicationPlan): ReportJob {
  ensureIdle();
  const description = kind === 'publish' ? cleanDescription(selection?.description) : undefined;
  const job: ReportJob = { id: randomUUID(), kind, state: 'starting', createdAt: new Date().toISOString(), ...(kind === 'publish' && { plan: { ...planPublication(selection?.runIds ?? [], selection?.sourceId ?? '', loadToolingConfig(), selection?.id, selection?.changeSetIds ?? []), ...(description && { description }) } }) };
  if (kind === 'publish' && (JSON.stringify(job.plan?.captures) !== JSON.stringify(selection?.captures) || JSON.stringify(job.plan?.changeSetCaptures ?? {}) !== JSON.stringify(selection?.changeSetCaptures ?? {}))) throw new Error('The selected captures or Change Sets changed; review the publication again.');
  if (kind === 'publish' && ['bucket', 'prefix', 'url', 'awsProfile'].some(key => job.plan?.[key as keyof PublicationPlan] !== selection?.[key as keyof PublicationPlan])) throw new Error('The destination changed; review it again before publishing.');
  return launchReportJob(job);
}
/** Delete a publication's files from S3 in the background. */
export function startUnpublishJob(sourceId: string, publicationId: string, removeLocal: boolean): ReportJob {
  ensureIdle();
  return launchReportJob({ id: randomUUID(), kind: 'unpublish', state: 'starting', createdAt: new Date().toISOString(), plan: deletablePublication(sourceId, publicationId), removeLocal });
}
function launchReportJob(job: ReportJob): ReportJob {
  saveJob(job);
  const log = openSync(path.join(jobDirectory(), job.id + '.log'), 'a');
  try {
    const child = spawn(process.execPath, ['--import', path.join(toolingProjectRoot, 'app/acceptance/report_viewer/node_modules/tsx/dist/loader.mjs'), worker, job.id], { detached: true, stdio: ['ignore', log, log], env: process.env });
    child.on('error', error => saveJob({ ...job, state: 'failed', error: error.message }));
    job.pid = child.pid; saveJob(job); child.unref(); return job;
  } finally { closeSync(log); }
}
export function cancelReportJob(id: string): void {
  const job = readJobs().find(item => item.id === id);
  if (!job || !['running', 'starting'].includes(job.state) || !ownsReportJob(job)) throw new Error('No owned background operation is running.');
  writeFileSync(path.join(jobDirectory(), id + '.cancel'), 'cancel');
  process.kill(-job.pid!, 'SIGINT');
  const timer = setTimeout(() => { if (ownsReportJob(job)) process.kill(-job.pid!, 'SIGKILL'); }, 15_000); timer.unref();
}
export function reportJobLog(id: string): string {
  if (!/^[a-f0-9-]+$/.test(id)) throw new Error('Invalid operation ID.');
  const file = path.join(jobDirectory(), id + '.log');
  if (!existsSync(file)) return '';
  const descriptor = openSync(file, 'r');
  try {
    const size = fstatSync(descriptor).size;
    const buffer = Buffer.alloc(Math.min(size, 32_000));
    readSync(descriptor, buffer, 0, buffer.length, size - buffer.length);
    return stripVTControlCharacters(buffer.toString('utf8'));
  } finally { closeSync(descriptor); }
}
