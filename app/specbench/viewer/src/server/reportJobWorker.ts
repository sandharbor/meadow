/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { toolingProjectRoot, loadToolingConfig, toolingChildEnvironment } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { acquireToolingOperation } from '../../../../shared_code/shared_dev/toolingOperation.ts';
import { jobDirectory, saveJob, type ReportJob } from './reportJobs.ts';
import { deletePublication, publishReport, type PublicationProgress } from './reportPublication.ts';
const id = process.argv[2];
if (!/^[a-f0-9-]+$/.test(id)) throw new Error('Invalid operation ID.');
const job = JSON.parse(readFileSync(path.join(jobDirectory(), id + '.json'), 'utf8')) as ReportJob;
Object.assign(process.env, toolingChildEnvironment());
let cancelled = false;
const cancellation = new globalThis.AbortController();
process.on('SIGINT', () => { cancelled = true; cancellation.abort(new Error('Operation cancelled')); });
process.on('SIGTERM', () => { cancelled = true; cancellation.abort(new Error('Operation cancelled')); });
let lease: ReturnType<typeof acquireToolingOperation> | undefined;
try {
  lease = acquireToolingOperation({ e2e: 'SpecBench run', publish: 'Report publication', unpublish: 'Report deletion' }[job.kind], loadToolingConfig().lockDirectory);
  process.env.MEADOW_TOOLING_OPERATION_TOKEN = lease.token;
  saveJob({ ...job, pid: process.pid, state: 'running' });
  if (job.kind === 'e2e') {
    const code = await new Promise<number | null>((resolve, reject) => {
      const config = loadToolingConfig();
      const child = spawn(path.join(toolingProjectRoot, 'app/specbench/specs/_module/scripts/slowcheck'), [], { cwd: toolingProjectRoot, env: { ...process.env, ...(config.e2eWorkers && { E2E_WORKERS: process.env.E2E_WORKERS || String(config.e2eWorkers) }) }, stdio: ['ignore', 'pipe', 'pipe'] });
      let prefix = '';
      child.stdout.on('data', data => {
        process.stdout.write(data);
        if (!job.runId) {
          prefix = (prefix + String(data)).slice(-4000); const match = prefix.match(/SpecBench run: ([A-Za-z0-9_-]+)/);
          if (match) { job.runId = match[1]; saveJob({ ...job, pid: process.pid, state: 'running' }); }
        }
      });
      child.stderr.on('data', data => process.stderr.write(data));
      child.on('error', reject); child.on('close', resolve);
    });
    if (code !== 0) throw new Error(`E2E exited with status ${code}. The report retains captured failure evidence.`);
  } else {
    // Step changes and completed steps save at once; counts within a step save at most twice a second.
    let saved: { step: string; at: number } | undefined;
    const recordProgress = (progress: PublicationProgress) => {
      const now = Date.now();
      if (saved?.step === progress.step && progress.done !== progress.total && now - saved.at < 500) return;
      saved = { step: progress.step, at: now }; saveJob({ ...job, pid: process.pid, state: 'running', progress });
    };
    const log = (message: string) => { process.stdout.write(message); };
    if (job.kind === 'unpublish') await deletePublication(job.plan!, Boolean(job.removeLocal), log, undefined, undefined, cancellation.signal, recordProgress);
    else {
      process.env.REPORT_VIEWER_EXPORT = '1'; process.env.REPORT_VIEWER_CAPTURED_ONLY = '1';
      const receipt = await publishReport(job.plan!, log, {
        signal: cancellation.signal, onProgress: recordProgress, startedAt: Date.parse(job.createdAt),
      });
      job.elapsedMs = receipt.timing?.elapsedMs;
    }
  }
  saveJob({ ...job, pid: process.pid, state: cancelled ? 'cancelled' : 'complete' });
} catch (error) {
  console.error(error);
  saveJob({ ...job, pid: process.pid, state: cancelled || existsSync(path.join(jobDirectory(), id + '.cancel')) ? 'cancelled' : 'failed', error: cancelled ? undefined : error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally { lease?.release(); }
