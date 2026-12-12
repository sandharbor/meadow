/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { loadToolingConfig, toolingChildEnvironment } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { exportWebsite } from './websiteExport.ts';
import { deletablePublication, deletePublication, planPublication, publishReport, readPublication, removePublicationRecord, updatePublicationDescription } from './reportPublication.ts';
vi.mock('./websiteExport.ts', () => ({ exportWebsite: vi.fn(async (_app: unknown, options: { output: string }) => {
  mkdirSync(options.output, { recursive: true }); writeFileSync(path.join(options.output, 'index.html'), 'captured report');
}) }));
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
  const { config, plan } = fixture(); const commands: string[][] = [];
  await expect(publishReport(express(), plan, () => {}, config, async args => { commands.push(args); if (args[0] === 's3api') throw new Error('Snapshot already reserved'); })).rejects.toThrow('reserved');
  const uploads = commands.filter(args => args[0] !== 'sts');
  expect(uploads).toHaveLength(1); expect(uploads[0]).toContain('--if-none-match');
  expect(existsSync(path.join(config.stateDirectory, 'publications', plan.id + '.json'))).toBe(false);
  expect(existsSync(path.join(config.stateDirectory, 'exports', plan.id))).toBe(false);
});
it('a verified publication uses its explicit profile and its history survives artifact cleanup', async () => {
  const { config, plan } = fixture(); const commands: string[][] = [];
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  await publishReport(express(), plan, () => {}, config, async args => { commands.push(args); });
  expect(commands.every(args => args.slice(-2).join(' ') === '--profile explicit-profile')).toBe(true);
  expect(commands.at(-1)?.join(' ')).toContain('index.html');
  rmSync(config.artifactsRoot, { recursive: true });
  expect(JSON.parse(readFileSync(path.join(config.stateDirectory, 'publications/snapshot.json'), 'utf8')).url).toBe(plan.url);
});
it('uploads nested workers and WASM with explicit content types before the viewer entry page', async () => {
  const { config, plan } = fixture();
  const commands: string[][] = [];
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  vi.mocked(exportWebsite).mockImplementationOnce(async (_app, options) => {
    expect(options.includeBrowserApp).toBe(true);
    for (const version of ['before', 'after']) {
      const app = path.join(options.output, 'browser-app', version);
      mkdirSync(app, { recursive: true });
      for (const file of ['index.html', 'sw.js', 'graph.wasm']) writeFileSync(path.join(app, file), version);
    }
    writeFileSync(path.join(options.output, 'index.html'), 'captured report');
    return { version: 1, runIds: options.runIds, exportedAt: '', viewerRevision: '', viewerUncommitted: false, resources: {} };
  });
  await publishReport(express(), plan, () => {}, config, async args => { commands.push(args); });
  const uploads = commands.filter(args => args[0] === 's3').map(args => args.join(' '));
  expect(uploads[0]).toContain('--exclude browser-app/*.wasm --exclude browser-app/*/sw.js');
  expect(uploads[1]).toContain('--include *.wasm --content-type application/wasm');
  expect(uploads[2]).toContain('--include */sw.js --content-type text/javascript');
  expect(uploads[3]).toContain('/snapshot/index.html');
});

it('reports each step, counting uploads even when an upload line spans output chunks', async () => {
  const { config, plan } = fixture(); const steps: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  await publishReport(express(), plan, () => {}, config, async (args, log) => {
    if (args[1] === 'sync') { log('upload: publication.json to s3://report-bucket/e2e'); log('/meadow/snapshot/publication.json\n'); }
  }, undefined, progress => steps.push(`${progress.stepNumber}/${progress.stepCount} ${progress.step}${progress.total === undefined ? '' : ` ${progress.done}/${progress.total}`}`));
  // The mocked export writes index.html; publication.json joins it before the upload.
  expect(steps).toEqual(['1/4 Checking AWS access', '2/4 Capturing scenarios', '3/4 Uploading files 0/2', '3/4 Uploading files 1/2', '3/4 Uploading files 2/2', '4/4 Verifying the public URL']);
});
it('a wrong CDN response leaves the publication unsuccessful', async () => {
  const { config, plan } = fixture(); vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('different website')));
  await expect(publishReport(express(), plan, () => {}, config, async () => {})).rejects.toThrow('does not serve');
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
  await publishReport(express(), plan, () => {}, config, async () => {});
  expect(existsSync(path.join(source.stateDirectory, 'publications/snapshot.json'))).toBe(true);
  expect(existsSync(path.join(config.stateDirectory, 'publications/snapshot.json'))).toBe(false);
});

async function published(description?: string) {
  const { config, plan } = fixture(); let uploaded: Record<string, unknown> = {};
  vi.stubGlobal('fetch', vi.fn(async () => new globalThis.Response('captured report')));
  await publishReport(express(), { ...plan, description }, () => {}, config, async args => {
    if (args[1] === 'sync') uploaded = JSON.parse(readFileSync(path.join(args[2], 'publication.json'), 'utf8'));
  });
  return { config, plan, uploaded };
}
it('keeps a description in the local record only, and edits or clears it there', async () => {
  const { config, plan, uploaded } = await published('Before the release');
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
