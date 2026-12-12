/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { ReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { loadToolingConfig, toolingChildEnvironment } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import type { reportStorage } from './reportStorage.ts';
import type { exportReport, PublicationProgress } from './reportPublication.ts';
import { deletablePublication, deletePublication, planPublication, publishReport, readPublication, removePublicationRecord, updatePublicationDescription } from './reportPublication.ts';
function fakeStorage() {
  const put = vi.fn<ReturnType<typeof reportStorage>['put']>().mockResolvedValue('etag');
  const copy = vi.fn<ReturnType<typeof reportStorage>['copy']>().mockResolvedValue('copy-etag');
  const factory = vi.fn(() => ({ put, copy, close: vi.fn() }));
  return { factory, put, copy };
}
const assemble: typeof exportReport = async (options, emit) => {
  emit({ task: 'Report viewer', done: 1, total: 1 });
  emit({ task: 'Scenario evidence', done: 1, total: 1 });
  mkdirSync(options.output, { recursive: true });
  writeFileSync(path.join(options.output, 'index.html'), 'captured report');
};
const roots: string[] = [];
afterEach(() => { vi.unstubAllGlobals(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'report-upload-')); roots.push(root);
  const file = path.join(root, 'tooling.json');
  writeFileSync(file, JSON.stringify({ version: 1, artifactsRoot: path.join(root, 'artifacts'), stateDirectory: path.join(root, 'durable'), publication: { awsProfile: 'explicit-profile', bucket: 'report-bucket', prefix: 'e2e/meadow', publicBaseUrl: 'https://reports.example/meadow/' } }));
  const config = loadToolingConfig({ MEADOW_TOOLING_CONFIG: file });
  const run = path.join(config.artifactsRoot, 'current', 'run'); mkdirSync(path.join(run, 'scenario'), { recursive: true });
  writeFileSync(path.join(run, 'scenario/manifest.json'), '{}'); writeFileSync(path.join(run, 'documents.json'), '{}');
  writeFileSync(path.join(run, 'run-origin.json'), JSON.stringify({ version: 1, sourceId: 'meadow', extensions: [], codeRevision: 'a'.repeat(40), state: 'complete', completedAt: new Date().toISOString() }));
  const plan = planPublication(['run'], 'meadow', config, 'snapshot'); return { config, plan };
}
it('a reserved snapshot cannot be overwritten and does not acquire a success receipt', async () => {
  const { config, plan } = fixture();
  const { factory, put } = fakeStorage();
  put.mockRejectedValueOnce(new Error('Snapshot already reserved'));
  await expect(publishReport(plan, () => {}, { config, storageFactory: factory, assemble })).rejects.toThrow('reserved');
  expect(put).toHaveBeenCalledTimes(1);
  expect(put.mock.calls[0][0]).toMatchObject({ IfNoneMatch: '*', Key: plan.prefix + '/__reserved' });
  expect(existsSync(path.join(config.stateDirectory, 'publications', plan.id + '.json'))).toBe(false);
});
it('a verified publication uses its explicit profile and its history survives artifact cleanup', async () => {
  const { config, plan } = fixture();
  const { factory, put } = fakeStorage();
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  await publishReport(plan, () => {}, { config, storageFactory: factory, assemble });
  expect(factory).toHaveBeenCalledWith('explicit-profile');
  expect(put.mock.calls.at(-1)![0].Key).toBe(plan.prefix + '/index.html');
  rmSync(config.artifactsRoot, { recursive: true });
  expect(JSON.parse(readFileSync(path.join(config.stateDirectory, 'publications/snapshot.json'), 'utf8')).url).toBe(plan.url);
});
it('uploads completed assets once while evidence is exporting and publishes the root index last', async () => {
  const { config, plan } = fixture();
  const { factory, put } = fakeStorage();
  const steps: PublicationProgress[] = [];
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  await publishReport(plan, () => {}, { config, storageFactory: factory, onProgress: progress => steps.push(progress), assemble: async (options, emit) => {
    expect(options.includeBrowserApp).toBe(true);
    await assemble(options, emit);
    emit({ task: 'Scenario evidence', done: 1, total: 5 });
    for (const version of ['before', 'after']) {
      const app = path.join(options.output, 'browser-app', version);
      mkdirSync(app, { recursive: true });
      for (const file of ['index.html', 'sw.js', 'graph.wasm']) writeFileSync(path.join(app, file), version);
      emit({ folder: 'browser-app/' + version });
    }
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(7));
    expect(steps.some(step => step.tasks?.some(task => task.name === 'S3 uploads' && task.done > 0)
      && step.tasks.some(task => task.name === 'Scenario evidence' && task.done === 1))).toBe(true);
    emit({ task: 'Scenario evidence', done: 5, total: 5 });
  } });
  const uploads = put.mock.calls.map(([input]) => input);
  expect(uploads).toHaveLength(9);
  expect(uploads.filter(input => input.ContentType === 'application/wasm')).toHaveLength(2);
  expect(uploads.filter(input => input.ContentType === 'text/javascript; charset=utf-8')).toHaveLength(2);
  expect(uploads.at(-1)?.Key).toBe(plan.prefix + '/index.html');
  expect(steps.at(-1)?.tasks?.every(task => task.complete)).toBe(true);
});
it('rebuilds content before conditional copy and falls back to fresh gzip bytes if the source disappeared', async () => {
  const { config } = fixture();
  const { factory, put, copy } = fakeStorage();
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  const content = 'large file'.repeat(2000);
  const share = (id: string, bytes: string) => publishReport(planPublication(['run'], 'meadow', config, id), () => {},
    { config, storageFactory: factory, assemble: async (options, emit) => {
      await assemble(options, emit);
      writeFileSync(path.join(options.output, 'file.txt'), bytes);
    } });
  await share('first', content);
  await share('second', content);
  expect(copy).toHaveBeenCalledWith('report-bucket', 'e2e/meadow/second/file.txt', 'e2e/meadow/first/file.txt', 'etag', undefined);
  copy.mockRejectedValueOnce(new Error('NoSuchKey'));
  await share('third', content);
  await share('fourth', content + 'changed');
  expect(copy).toHaveBeenCalledTimes(2);
  const uploaded = put.mock.calls.map(([input]) => input).filter(input => input.Key?.endsWith('/file.txt'));
  expect(uploaded).toHaveLength(3);
  expect(uploaded[1].ContentEncoding).toBe('gzip');
  expect(gunzipSync(uploaded[1].Body as Buffer).toString()).toBe(content);
});
it('reopens the entire media stream on a connection reset and compresses large manifests', async () => {
  const { config, plan } = fixture();
  const { factory, put } = fakeStorage();
  const recordings: Buffer[] = [];
  const manifest = 'large report '.repeat(200_000);
  put.mockImplementation(async input => {
    if (input.Body instanceof ReadStream) {
      const chunks: Buffer[] = [];
      for await (const chunk of input.Body) chunks.push(chunk as Buffer);
      recordings.push(Buffer.concat(chunks));
      if (recordings.length === 1) throw Object.assign(new Error('reset'), { code: 'ECONNRESET' });
    }
    return 'etag';
  });
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  await publishReport(plan, () => {}, { config, storageFactory: factory, assemble: async (options, emit) => {
    await assemble(options, emit);
    writeFileSync(path.join(options.output, 'video.webm'), 'complete recording');
    writeFileSync(path.join(options.output, 'manifest.json'), manifest);
  } });
  expect(recordings.map(bytes => bytes.toString())).toEqual(['complete recording', 'complete recording']);
  const compressed = put.mock.calls.find(([input]) => input.Key?.endsWith('/manifest.json'))![0];
  expect(compressed.ContentEncoding).toBe('gzip');
  expect(gunzipSync(compressed.Body as Buffer).toString()).toBe(manifest);
});

it('a failed asset never exposes an entry page or a receipt', async () => {
  const { config, plan } = fixture();
  const { factory, put } = fakeStorage();
  put.mockResolvedValueOnce('reserved').mockRejectedValueOnce(new Error('denied'));
  await expect(publishReport(plan, () => {}, { config, storageFactory: factory, assemble })).rejects.toThrow('denied');
  expect(put.mock.calls.some(([input]) => input.Key?.endsWith('index.html'))).toBe(false);
  expect(() => readPublication('meadow', plan.id, config)).toThrow('no longer recorded');
});
it('a wrong CDN response leaves the publication unsuccessful', async () => {
  const { config, plan } = fixture(); vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('different website')));
  await expect(publishReport(plan, () => {}, { config, storageFactory: fakeStorage().factory, assemble })).rejects.toThrow('does not serve');
  expect(existsSync(path.join(config.stateDirectory, 'publications/snapshot.json'))).toBe(false);
});
it('background tools use the active Node toolchain and do not inherit package-view resolver flags', () => {
  const env = toolingChildEnvironment({ PATH: '/usr/bin', NODE_OPTIONS: '--preserve-symlinks --preserve-symlinks-main --max-old-space-size=512' });
  expect(env.PATH?.split(path.delimiter)[0]).toBe(path.dirname(process.execPath));
  expect(env.NODE_OPTIONS).toBe('--max-old-space-size=512');
});
it('keeps a publication receipt with the selected source when shared from another profile', async () => {
  const { config: source, plan: original } = fixture();
  const config = { ...source, id: 'extended', label: 'Extended', allowExtensions: true,
    artifactsRoot: path.join(source.stateDirectory, 'other-captures'), stateDirectory: path.join(source.stateDirectory, 'other-state'),
    publication: { ...source.publication!, prefix: 'e2e/extended', publicBaseUrl: 'https://reports.example/extended/' }, sources: [source] };
  const plan = planPublication(['meadow--run'], 'meadow', config, original.id);
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  await publishReport(plan, () => {}, { config, storageFactory: fakeStorage().factory, assemble });
  expect(existsSync(path.join(source.stateDirectory, 'publications/snapshot.json'))).toBe(true);
  expect(existsSync(path.join(config.stateDirectory, 'publications/snapshot.json'))).toBe(false);
});

async function published(description?: string) {
  const { config, plan } = fixture(); let uploaded: Record<string, unknown> = {};
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  const { factory, put } = fakeStorage();
  await publishReport({ ...plan, description }, () => {}, { config, storageFactory: factory, assemble });
  uploaded = JSON.parse(String(put.mock.calls.find(([input]) => input.Key?.endsWith('/publication.json'))![0].Body));
  return { config, plan, uploaded };
}
it('keeps a description in the local record only, and edits or clears it there', async () => {
  const { config, plan, uploaded } = await published('Before the release');
  expect(uploaded).not.toHaveProperty('timing');
  const timing = readPublication('meadow', plan.id, config).timing!;
  expect(timing.elapsedMs).toBeGreaterThanOrEqual(0);
  expect(timing.tasks.at(-1)).toMatchObject({ name: 'Public URL', complete: true });
  expect(timing.tasks.every(row => row.startMs! <= row.endMs! && row.endMs! <= timing.elapsedMs)).toBe(true);
  expect(uploaded.id).toBe(plan.id); expect(uploaded).not.toHaveProperty('description');
  expect(readPublication('meadow', plan.id, config).description).toBe('Before the release');
  expect(updatePublicationDescription('meadow', plan.id, '  After review  ', config).description).toBe('After review');
  expect(readPublication('meadow', plan.id, config).description).toBe('After review');
  updatePublicationDescription('meadow', plan.id, '   ', config);
  expect(readPublication('meadow', plan.id, config)).not.toHaveProperty('description');
  expect(() => updatePublicationDescription('meadow', plan.id, 'x'.repeat(2001), config)).toThrow('under 2000');
});
it('deletes only the publication folder, counting files, and then forgets the record', async () => {
  const { config, plan } = await published(); const commands: string[][] = []; const steps: string[] = [];
  await deletePublication(deletablePublication('meadow', plan.id, config), true, () => {}, config, async (args, log) => {
    commands.push(args);
    if (args[1] === 'ls') log('2026-12-04 a\n2026-12-04 b\n\nTotal Objects: 2\n   Total Size: 10\n');
    if (args[1] === 'rm') { log('delete: s3://report-bucket/e2e/meadow/snapshot/index.html\ndelete: s3://report-bucket/'); log('e2e/meadow/snapshot/__reserved\n'); }
  }, undefined, progress => steps.push(`${progress.step}${progress.total === undefined ? '' : ` ${progress.done}/${progress.total}`}`));
  expect(commands.find(args => args[1] === 'rm')).toEqual(['s3', 'rm', 's3://report-bucket/e2e/meadow/snapshot/', '--recursive', '--profile', 'explicit-profile']);
  expect(steps).toEqual(['Checking AWS access', 'Counting published files', 'Deleting files 0/2', 'Deleting files 1/2', 'Deleting files 2/2', 'Deleting files 2/2']);
  expect(() => readPublication('meadow', plan.id, config)).toThrow('no longer recorded');
});
it('keeps the record marked as deleted when only the remote files go, even if nothing is left to list', async () => {
  const { config, plan } = await published('Keep me');
  await deletePublication(plan, false, () => {}, config, async args => { if (args[1] === 'ls') throw new Error('AWS command failed (1).'); });
  const record = readPublication('meadow', plan.id, config);
  expect(record.description).toBe('Keep me'); expect(record.remoteDeletedAt).toBeTruthy();
  expect(() => deletablePublication('meadow', plan.id, config)).toThrow('already deleted');
});
it('refuses to delete a destination that no longer matches the configured source', async () => {
  const { config, plan } = await published();
  const record = path.join(config.stateDirectory, 'publications', plan.id + '.json');
  writeFileSync(record, JSON.stringify({ ...plan, prefix: 'e2e' }));
  expect(() => deletablePublication('meadow', plan.id, config)).toThrow('no longer matches');
  removePublicationRecord('meadow', plan.id, config);
  expect(existsSync(record)).toBe(false);
  expect(() => readPublication('meadow', '../escape', config)).toThrow('Invalid publication ID');
});
it('keeps publications under a previous prefix deletable after the destination prefix changes', async () => {
  const { config, plan } = await published();
  const record = path.join(config.stateDirectory, 'publications', plan.id + '.json');
  writeFileSync(record, JSON.stringify({ ...plan, prefix: `old/meadow/${plan.id}` }));
  expect(() => deletablePublication('meadow', plan.id, config)).toThrow('no longer matches');
  config.publication!.previousPrefixes = ['old/meadow'];
  expect(deletablePublication('meadow', plan.id, config).prefix).toBe(`old/meadow/${plan.id}`);
  writeFileSync(record, JSON.stringify({ ...plan, prefix: `old/other/${plan.id}` }));
  expect(() => deletablePublication('meadow', plan.id, config)).toThrow('no longer matches');
});
