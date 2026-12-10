/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadToolingConfig, mountedToolingExtensions, resolveArtifactRun } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { acquireToolingOperation, activeToolingOperation } from '../../../../shared_code/shared_dev/toolingOperation.ts';
import { startReportJob } from './reportJobs.ts';
import { awsFailureMessage, planPublication } from './reportPublication.ts';
import { createChangeSet, updateChangeSet } from './changeSets.ts';
const temporary: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'report-publication-')); temporary.push(root);
  const file = path.join(root, 'tooling.json');
  const input = { version: 1, id: 'extended', label: 'Extended', allowExtensions: true, artifactsRoot: path.join(root, 'extended'), stateDirectory: path.join(root, 'state'), sources: [{ id: 'meadow', label: 'Meadow', allowExtensions: false, artifactsRoot: path.join(root, 'meadow'), publication: { awsProfile: 'my-profile', bucket: 'my-reports', prefix: 'reports/meadow', publicBaseUrl: 'https://reports.example/meadow/' } }], publication: { awsProfile: 'another-profile', bucket: 'my-reports', prefix: 'reports/extended', publicBaseUrl: 'https://reports.example/extended/' } };
  writeFileSync(file, JSON.stringify(input)); const config = () => loadToolingConfig({ MEADOW_TOOLING_CONFIG: file });
  const capture = (sourceId: string, extensions: string[] = [], state = 'complete') => {
    const directory = path.join(root, sourceId, 'current', 'same-id'); mkdirSync(path.join(directory, 'scenario'), { recursive: true });
    writeFileSync(path.join(directory, 'scenario/manifest.json'), '{}'); writeFileSync(path.join(directory, 'documents.json'), '{}');
    writeFileSync(path.join(directory, 'run-origin.json'), JSON.stringify({ version: 1, sourceId, extensions, codeRevision: 'a'.repeat(40), state, completedAt: new Date().toISOString() }));
    return directory;
  };
  return { root, file, input, config, capture };
}
it('keeps same-named runs distinct and routes each selection to its own explicit destination', () => {
  const f = fixture(); f.capture('extended', ['example-extension']); f.capture('meadow');
  const config = f.config();
  expect(resolveArtifactRun('meadow--same-id', config)?.source.id).toBe('meadow');
  expect(planPublication(['same-id'], 'extended', config, 'snapshot').awsProfile).toBe('another-profile');
  expect(planPublication(['meadow--same-id'], 'meadow', config, 'snapshot')).toMatchObject({ awsProfile: 'my-profile', prefix: 'reports/meadow/snapshot', url: 'https://reports.example/meadow/snapshot/' });
  // Runs from several sources may share a destination when each is eligible for it.
  expect(() => planPublication(['same-id', 'meadow--same-id'], 'meadow', config)).toThrow('same-id: This destination accepts runs captured without extensions.');
  expect(planPublication(['same-id', 'meadow--same-id'], 'extended', config, 'snapshot').runIds).toEqual(['same-id', 'meadow--same-id']);
});
it('includes the runs each Change Set requires once and fingerprints the Change Set for review', () => {
  const f = fixture(); f.capture('extended', ['example-extension']); f.capture('meadow'); vi.stubEnv('MEADOW_TOOLING_CONFIG', f.file);
  const config = f.config();
  const { id } = createChangeSet({ label: 'Compare sources', before: 'same-id', after: 'meadow--same-id' }, config);
  const plan = planPublication(['meadow--same-id'], 'extended', config, 'snapshot', [id]);
  expect(plan.runIds.slice().sort()).toEqual(['meadow--same-id', 'same-id']);
  expect(plan.requiredRuns).toEqual({ [id]: ['same-id', 'meadow--same-id'] });
  expect(plan.changeSetCaptures?.[id]).toMatch(/^[0-9a-f]{64}$/);
  expect(() => planPublication([], 'meadow', config, 'snapshot', [id])).toThrow('without extensions');
  updateChangeSet(id, { description: 'Edited after review.' }, config);
  expect(() => startReportJob('publish', plan)).toThrow('review the publication again');
});
it('blocks unknown, unfinished, and extension-bearing captures from an extension-free destination', () => {
  const f = fixture(); const directory = f.capture('meadow', ['example-extension']);
  expect(() => planPublication(['meadow--same-id'], 'meadow', f.config())).toThrow('without extensions');
  f.capture('meadow', [], 'running'); expect(() => planPublication(['meadow--same-id'], 'meadow', f.config())).toThrow('not finished');
  rmSync(path.join(directory, 'run-origin.json')); expect(() => planPublication(['meadow--same-id'], 'meadow', f.config())).toThrow('unknown');
});
it('requires explicit credentials and rejects overlapping artifact roots and destinations', () => {
  const f = fixture(); delete (f.input.publication as { awsProfile?: string }).awsProfile;
  writeFileSync(f.file, JSON.stringify(f.input)); expect(f.config).toThrow();
  f.input.publication.awsProfile = 'explicit'; f.input.publication.prefix = 'reports/meadow/nested';
  writeFileSync(f.file, JSON.stringify(f.input)); expect(f.config).toThrow('overlap');
  f.input.publication.prefix = 'reports/extended'; f.input.artifactsRoot = f.input.sources[0].artifactsRoot;
  writeFileSync(f.file, JSON.stringify(f.input)); expect(f.config).toThrow('distinct');
});
it('ignores framework directories while detecting an actual additional provider', () => {
  const f = fixture(); for (const name of ['_module', 'S3PublishingProvider', 'ExamplePublishingProvider']) mkdirSync(path.join(f.root, 'app/publishing_providers', name), { recursive: true });
  expect(mountedToolingExtensions(f.root)).toEqual(['app/publishing_providers/ExamplePublishingProvider']);
});
it('holds an operation independently of a browser and refuses a concurrent owner', () => {
  const f = fixture(); const directory = path.join(f.root, 'lock'); const lease = acquireToolingOperation('publication', directory);
  try { expect(activeToolingOperation(directory)?.pid).toBe(process.pid); expect(() => acquireToolingOperation('switch', directory)).toThrow('active'); }
  finally { lease.release(); }
  expect(activeToolingOperation(directory)).toBeNull();
});

it('requires a new review when the configured destination or selected capture changes', () => {
  const f = fixture(); f.capture('meadow'); vi.stubEnv('MEADOW_TOOLING_CONFIG', f.file);
  const plan = planPublication(['meadow--same-id'], 'meadow', f.config());
  f.input.sources[0].publication.bucket = 'changed-bucket'; writeFileSync(f.file, JSON.stringify(f.input));
  expect(() => startReportJob('publish', plan)).toThrow('destination changed');
  f.input.sources[0].publication.bucket = 'my-reports'; writeFileSync(f.file, JSON.stringify(f.input));
  writeFileSync(path.join(f.root, 'meadow/current/same-id/documents.json'), '{"changed":true}');
  expect(() => startReportJob('publish', plan)).toThrow('review the publication again');
});

it('resolves file-relative paths consistently and keeps different checkout operation locks independent', () => {
  const left = fixture(), right = fixture();
  for (const f of [left, right]) {
    f.input.artifactsRoot = './captures'; f.input.stateDirectory = './state';
    writeFileSync(f.file, JSON.stringify(f.input));
  }
  expect(left.config().artifactsRoot).toBe(path.join(realpathSync(left.root), 'captures'));
  const first = acquireToolingOperation('left checkout', left.config().lockDirectory);
  const second = acquireToolingOperation('right checkout', right.config().lockDirectory);
  try { expect(activeToolingOperation(left.config().lockDirectory)?.token).not.toBe(activeToolingOperation(right.config().lockDirectory)?.token); }
  finally { first.release(); second.release(); }
});

it('follows a source configuration and its local override without duplicating its destination', () => {
  const f = fixture(); const sourceFile = path.join(f.root, 'source.json');
  writeFileSync(sourceFile, JSON.stringify({ version: 1, ...f.input.sources[0] }));
  writeFileSync(path.join(f.root, 'source.local.json'), JSON.stringify({ publication: { awsProfile: 'source-override' } }));
  writeFileSync(f.file, JSON.stringify({ ...f.input, sources: [{ configurationFile: './source.json' }] }));
  expect(f.config().sources[0].publication?.awsProfile).toBe('source-override');
  expect(f.config().sources[0].publication?.bucket).toBe('my-reports');
  writeFileSync(sourceFile, JSON.stringify({ version: 1, ...f.input.sources[0], sources: [{ configurationFile: './tooling.json' }] }));
  expect(f.config).toThrow('Cyclic');
});

it('never removes unrelated files from a configured operation directory', () => {
  const f = fixture(); const directory = path.join(f.root, 'ordinary-data'); mkdirSync(directory);
  const file = path.join(directory, 'keep.txt'); writeFileSync(file, 'developer data');
  expect(() => activeToolingOperation(directory)).toThrow('retained');
  expect(() => acquireToolingOperation('run', directory)).toThrow('retained');
  expect(readFileSync(file, 'utf8')).toBe('developer data');
});
it('an expired AWS SSO sign-in names the sign-in command for the configured profile', () => {
  const stderr = '\naws: [ERROR]: Error when retrieving token from sso: Token has expired and refresh failed\n';
  expect(awsFailureMessage(255, stderr, 'meadow-dev')).toBe('The AWS sign-in for profile meadow-dev has expired. Run `aws sso login --profile meadow-dev`, then try again.');
});
it('other AWS failures show the last line the CLI printed', () => {
  const stderr = 'upload failed\n\nAn error occurred (AccessDenied) when calling the PutObject operation: Access Denied\n';
  expect(awsFailureMessage(1, stderr, 'meadow-dev')).toBe('AWS command failed (1): An error occurred (AccessDenied) when calling the PutObject operation: Access Denied See the operation log for the full output.');
  expect(awsFailureMessage(1, '', 'meadow-dev')).toBe('AWS command failed (1). See the operation log for the full output.');
});
