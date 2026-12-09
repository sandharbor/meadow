/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadToolingConfig } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { readJobs, retryReportJob, saveJob, type ReportJob } from './reportJobs.ts';
import { planPublication } from './reportPublication.ts';
// Retries launch a detached worker; record the launch instead.
const launched = vi.hoisted(() => [] as string[][]);
vi.mock('node:child_process', () => ({
  spawn: (_command: string, args: string[]) => { launched.push(args); return { pid: 4242, on: () => {}, unref: () => {} }; },
  execFileSync: () => { throw new Error('No such process.'); },
}));
const temporary: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); launched.splice(0); for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'report-retry-')); temporary.push(root);
  const file = path.join(root, 'tooling.json');
  const input = { version: 1, id: 'meadow', label: 'Meadow', artifactsRoot: path.join(root, 'artifacts'), stateDirectory: path.join(root, 'state'), publication: { awsProfile: 'my-profile', bucket: 'my-reports', prefix: 'reports/meadow', publicBaseUrl: 'https://reports.example/meadow/' } };
  writeFileSync(file, JSON.stringify(input)); vi.stubEnv('MEADOW_TOOLING_CONFIG', file);
  const run = path.join(root, 'artifacts', 'current', 'run'); mkdirSync(path.join(run, 'scenario'), { recursive: true });
  writeFileSync(path.join(run, 'scenario/manifest.json'), '{}'); writeFileSync(path.join(run, 'documents.json'), '{}');
  writeFileSync(path.join(run, 'run-origin.json'), JSON.stringify({ version: 1, sourceId: 'meadow', extensions: [], codeRevision: 'a'.repeat(40), state: 'complete', completedAt: new Date().toISOString() }));
  const plan = { ...planPublication(['run'], 'meadow', loadToolingConfig(), 'first-attempt'), description: 'Release check' };
  const failed: ReportJob = { id: 'a1b2c3d4-0000-4000-8000-000000000001', kind: 'publish', state: 'failed', createdAt: new Date(Date.now() - 60_000).toISOString(), plan, error: 'The AWS sign-in expired.' };
  saveJob(failed);
  return { root, file, input, run, plan, failed };
}

it('retrying a failed share publishes the same selection under a fresh snapshot and supersedes the failure', () => {
  const f = fixture();
  const job = retryReportJob(f.failed.id);
  expect(launched).toHaveLength(1); expect(launched[0]).toContain(job.id);
  expect(job.plan?.id).not.toBe(f.plan.id);
  expect(job.plan).toMatchObject({ runIds: f.plan.runIds, captures: f.plan.captures, bucket: 'my-reports', awsProfile: 'my-profile', description: 'Release check' });
  expect(job.plan?.prefix).toBe(`reports/meadow/${job.plan?.id}`);
  expect(readJobs().find(item => item.id === f.failed.id)?.retriedAs).toBe(job.id);
});

it('a retry is refused once the selection or destination changed, and only once per failure', () => {
  const f = fixture();
  writeFileSync(path.join(f.run, 'documents.json'), '{"changed":true}');
  expect(() => retryReportJob(f.failed.id)).toThrow('use Share… to review them again');
  writeFileSync(path.join(f.run, 'documents.json'), '{}');
  writeFileSync(f.file, JSON.stringify({ ...f.input, publication: { ...f.input.publication, awsProfile: 'other-profile' } }));
  expect(() => retryReportJob(f.failed.id)).toThrow('destination changed');
  writeFileSync(f.file, JSON.stringify(f.input));
  expect(launched).toHaveLength(0);
  const job = retryReportJob(f.failed.id);
  saveJob({ ...job, state: 'failed' });
  expect(() => retryReportJob(f.failed.id)).toThrow('already retried');
});

it('only failed or cancelled shares and deletions can be retried', () => {
  const f = fixture();
  saveJob({ ...f.failed, state: 'complete' });
  expect(() => retryReportJob(f.failed.id)).toThrow('Only a failed or cancelled');
  saveJob({ ...f.failed, id: 'a1b2c3d4-0000-4000-8000-000000000002', kind: 'e2e', plan: undefined });
  expect(() => retryReportJob('a1b2c3d4-0000-4000-8000-000000000002')).toThrow('Only a failed or cancelled');
  expect(() => retryReportJob('missing')).toThrow('Only a failed or cancelled');
});
