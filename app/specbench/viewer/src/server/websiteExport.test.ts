/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportWebsite, refreshWebsite, parseExportArguments, type ExportOptions } from './websiteExport.ts';
import { exportResourceKey, type SpecRunExport } from '../staticExport.ts';

import { captureCheckpoint, CHECKPOINT_REPO_DIRECTORY } from '../../../../tooling/local_services/src/checkpoints.ts';
import { buildBrowserApp } from './browserBuild.ts';

vi.mock('./browserBuild.ts', () => ({ buildBrowserApp: vi.fn((commit: string, directory: string) => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'index.html'), commit);
}) }));

const temporary: string[] = [];
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true }); });

function fixture(captured = true) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'website-export-test-'));
  temporary.push(root);
  const options: ExportOptions = { runIds: ['chosen'], output: path.join(root, 'website'), artifactsRoot: path.join(root, 'artifacts') };
  for (const id of ['chosen', 'other']) {
    const scenario = path.join(options.artifactsRoot, 'current', id, 'example');
    mkdirSync(scenario, { recursive: true });
    writeFileSync(path.join(scenario, 'manifest.json'), '{}');
  }
  const app = express();
  app.get('/api/runs', (_req, res) => res.json([{ runId: 'chosen' }, { runId: 'other' }]));
  app.get('/api/runs/:id', (_req, res) => res.json({ scenarios: [{ slug: 'example' }] }));
  app.get('/api/scenario-reviews', (_req, res) => res.json({ version: 1, reviews: [{ id: 'chosen-review' }, { id: 'other-review' }], events: [{ runId: 'chosen', reviewId: 'chosen-review' }, { runId: 'other', reviewId: 'other-review' }] }));
  app.get('/api/boundaries', (_req, res) => res.json({ entries: [] }));
  app.get('/api/documents', (req, res) => res.json({ provenance: req.query.run && captured ? 'captured' : 'current', documents: [{ id: req.query.run ? 'captured-document' : 'current-only-document' }] }));
  app.get('/api/:run/:scenario/manifest', (_req, res) => res.json({ testName: 'Example' }));
  app.get('/api/:run/:scenario/test-source', (_req, res) => res.json({ source: 'A known source excerpt', fixtures: [] }));
  app.get('/api/:run/:scenario/git-branches', (_req, res) => res.json({ branches: [], revisions: [] }));
  app.get('/api/:run/:scenario/video.webm', (_req, res) => res.type('video/webm').send(Buffer.from('mock-video-bytes')));
  app.get('*', (_req, res) => res.json([]));
  const build = async (directory: string) => { writeFileSync(path.join(directory, 'index.html'), '<html><head></head><body></body></html>'); };
  const resource = <T>(bundle: SpecRunExport, url: string): T => JSON.parse(readFileSync(path.join(options.output, bundle.resources[exportResourceKey(url)].file), 'utf8')) as T;
  return { app, options, build, root, resource };
}

describe('spec run website export', () => {
  it('requires explicit run and output arguments and deduplicates repeated selections', () => {
    expect(parseExportArguments(['--run', 'a', '--run', 'b', '--run', 'a', '--out', '/tmp/site'], '/tmp/artifacts')).toEqual({ runIds: ['a', 'b'], output: '/tmp/site', artifactsRoot: '/tmp/artifacts' });
    for (const args of [[], ['--run', 'a'], ['--out', '/tmp/site'], ['--run'], ['--unknown', 'x']]) expect(() => parseExportArguments(args, '/tmp/artifacts')).toThrow();
    expect(parseExportArguments(['--help'], '/tmp/artifacts')).toBeNull();
  });

  it('exports selected runs and their review history, preserves media, and supports several runs', async () => {
    const f = fixture();
    const bundle = await exportWebsite(f.app, f.options, f.build);
    expect(bundle.runIds).toEqual(['chosen']);
    expect(bundle.viewerRevision).toMatch(/^[a-f0-9]{40}$/);
    expect(f.resource(bundle, '/api/runs')).toEqual([{ runId: 'chosen' }]);
    expect(f.resource(bundle, '/api/scenario-reviews')).toEqual({ version: 1, reviews: [{ id: 'chosen-review' }], events: [{ runId: 'chosen', reviewId: 'chosen-review' }] });
    expect(Object.keys(bundle.resources).some(key => key.includes('/other/'))).toBe(false);
    expect(Object.values(bundle.resources).every(entry => existsSync(path.join(f.options.output, entry.file)))).toBe(true);
    const media = bundle.resources['/api/chosen/example/video.webm'];
    expect(media.contentType).toContain('video/webm');
    expect(readFileSync(path.join(f.options.output, media.file), 'utf8')).toBe('mock-video-bytes');
    expect(readFileSync(path.join(f.options.output, 'index.html'), 'utf8')).toContain('window.__MEADOW_SPEC_RUN_EXPORT__=');
    const counts: [number, number][] = [];
    const both = await exportWebsite(f.app, { ...f.options, runIds: ['chosen', 'other'], output: path.join(f.root, 'both'), onScenarioCaptured: (done, total) => counts.push([done, total]) }, f.build);
    expect(both.runIds).toEqual(['chosen', 'other']);
    expect(counts).toEqual([[0, 2], [1, 2], [2, 2]]);
    expect(both.resources['/api/other/example/manifest']).toBeDefined();
  });

  it('builds and refreshes the captured app for each side, even with identical checkpoint names', async () => {
    const f = fixture();
    const runIds = ['chosen', 'other'];
    const options = { ...f.options, runIds, includeBrowserApp: true };
    const homeDirectory = path.join(f.root, 'home');
    mkdirSync(homeDirectory);
    vi.stubEnv('MEADOW_BROWSER_APP_DIR', path.join(f.root, 'stale'));
    const origin = (id: string, sourceCommit?: string) => writeFileSync(path.join(options.artifactsRoot, 'current', id, 'run-origin.json'),
      JSON.stringify({ version: 1, sourceId: 'meadow', extensions: [], codeRevision: 'a'.repeat(40), sourceCommit, state: 'complete' }));
    for (const [index, id] of runIds.entries()) {
      origin(id, (index ? 'c' : 'b').repeat(40));
      writeFileSync(path.join(homeDirectory, 'state'), id);
      await captureCheckpoint({
        repo: path.join(options.artifactsRoot, 'current', id, 'example', CHECKPOINT_REPO_DIRECTORY),
        homeDirectory, parts: [], containers: {}, ports: {}, message: id, partition: 'test', fixtureHome: '', scenario: 'example',
        codeRevision: 'a'.repeat(40), uncommittedCode: true, place: '/' + id,
      });
    }
    const bundle = await exportWebsite(f.app, options, f.build);
    expect(buildBrowserApp).toHaveBeenCalledTimes(2);
    const refreshed = path.join(f.root, 'refreshed');
    await refreshWebsite({ ...options, refreshFrom: options.output, output: refreshed }, f.build);
    for (const [index, id] of runIds.entries()) {
      const entry = bundle.browserApp!.entriesByRun![id];
      expect(readFileSync(path.join(refreshed, entry), 'utf8')).toBe((index ? 'c' : 'b').repeat(40));
      const packet = bundle.browserApp!.checkpoints[`${id}/example/1`];
      expect(JSON.parse(readFileSync(path.join(refreshed, packet.packet), 'utf8'))).toMatchObject({ runId: id, initialPath: '/' + id });
    }
    origin('other', 'b'.repeat(40));
    const shared = await exportWebsite(f.app, { ...options, output: path.join(f.root, 'same') }, f.build);
    expect(buildBrowserApp).toHaveBeenCalledTimes(3);
    expect(shared.browserApp?.entriesByRun?.chosen).toBe(shared.browserApp?.entriesByRun?.other);
    origin('other');
    const mixed = await exportWebsite(f.app, { ...options, output: path.join(f.root, 'mixed') }, f.build);
    expect(Object.keys(mixed.browserApp!.entriesByRun!)).toEqual(['chosen']);
    expect(Object.keys(mixed.browserApp!.checkpoints)).toEqual(['chosen/example/1']);
    const disabled = await exportWebsite(f.app, { ...options, includeBrowserApp: false, output: path.join(f.root, 'disabled') }, f.build);
    expect(disabled.browserApp).toBeUndefined();
    vi.mocked(buildBrowserApp).mockImplementationOnce(() => { throw new Error('missing snapshot'); });
    const output = path.join(f.root, 'failed');
    await expect(exportWebsite(f.app, { ...options, output }, f.build)).rejects.toThrow(/chosen.*missing snapshot/);
    expect(existsSync(output)).toBe(false);
  }, 30_000); // Five exports read real Git checkpoint repositories under parallel CI load.

  it('packages a Change Set with its comparison and changed items, and requires the runs it compares', async () => {
    const f = fixture();
    const summary = (id: string, label: string) => ({ id, label, beforeRunId: 'chosen', afterRunId: 'other' });
    const changed = { changeId: 'scenario:a', status: 'modified', before: { viewable: true }, after: { viewable: true } };
    const unchanged = { changeId: 'scenario:b', status: 'unchanged', before: { viewable: true }, after: { viewable: true } };
    const app = express();
    app.get('/api/change-sets', (_req, res) => res.json({ changeSets: [summary('cs-included', 'Included'), summary('cs-left-out', 'Left out')] }));
    app.get('/api/change-sets/:id', (req, res) => res.json({ changeSet: summary(req.params.id, 'Included'), comparison: { items: [changed, unchanged] } }));
    app.get('/api/change-sets/:id/items/:changeId', (req, res) => res.json({ item: { changeId: req.params.changeId } }));
    app.use(f.app);
    const bundle = await exportWebsite(app, { ...f.options, runIds: ['chosen', 'other'], changeSetIds: ['cs-included'] }, f.build);
    expect(bundle.changeSetIds).toEqual(['cs-included']);
    expect(f.resource<{ changeSets: { id: string }[] }>(bundle, '/api/change-sets').changeSets.map(item => item.id)).toEqual(['cs-included']);
    expect(bundle.resources[exportResourceKey('/api/change-sets/cs-included')]).toBeDefined();
    expect(bundle.resources[exportResourceKey('/api/change-sets/cs-included/items/scenario%3Aa')]).toBeDefined();
    expect(Object.keys(bundle.resources).some(key => key.includes('scenario%3Ab') || key.includes('cs-left-out'))).toBe(false);
    await expect(exportWebsite(app, { ...f.options, output: path.join(f.root, 'partial'), changeSetIds: ['cs-included'] }, f.build)).rejects.toThrow('requires run other');
  });

  it('publishes captured documentation without leaking the current checkout catalog or boundary map', async () => {
    const f = fixture();
    const bundle = await exportWebsite(f.app, { ...f.options, capturedOnly: true }, f.build);
    expect(f.resource(bundle, '/api/documents')).toEqual({ provenance: 'captured', documents: [{ id: 'captured-document' }] });
    expect(f.resource(bundle, '/api/boundaries')).toEqual({ entries: [] });
    expect(Object.keys(bundle.resources).some(key => key.includes('current-only-document'))).toBe(false);
  });

  it('refuses current-document fallback during publication', async () => {
    const f = fixture(false);
    await expect(exportWebsite(f.app, { ...f.options, capturedOnly: true }, f.build)).rejects.toThrow('Captured documentation is required');
  });

  it('rejects invalid or missing input and refuses to overwrite existing output', async () => {
    const f = fixture();
    await expect(exportWebsite(f.app, { ...f.options, runIds: ['../escape'] }, f.build)).rejects.toThrow('Invalid run ID');
    await expect(exportWebsite(f.app, { ...f.options, runIds: ['missing'] }, f.build)).rejects.toThrow('Run not found');
    expect(existsSync(f.options.output)).toBe(false);
    mkdirSync(f.options.output);
    writeFileSync(path.join(f.options.output, 'keep.txt'), 'existing publication');
    await expect(exportWebsite(f.app, f.options, f.build)).rejects.toThrow('Output already exists');
    expect(readFileSync(path.join(f.options.output, 'keep.txt'), 'utf8')).toBe('existing publication');
  });

  it('leaves no published output or staging directory when a reader or build fails', async () => {
    const f = fixture();
    await expect(exportWebsite(f.app, f.options, async () => { throw new Error('build failed'); })).rejects.toThrow('build failed');
    expect(existsSync(f.options.output)).toBe(false);
    expect(readdirSync(f.root).some(name => name.startsWith('.meadow-export-'))).toBe(false);
    const broken = express();
    broken.get('*', (_req, res) => res.status(500).send('broken reader'));
    await expect(exportWebsite(broken, f.options, f.build)).rejects.toThrow('HTTP 500');
    expect(existsSync(f.options.output)).toBe(false);
    expect(readdirSync(f.root).some(name => name.startsWith('.meadow-export-'))).toBe(false);
  });

  it('keeps annotation authoring opt-in and refreshes presentation without recapturing evidence', async () => {
    const f = fixture();
    const original = await exportWebsite(f.app, f.options, f.build);
    expect(original.features).toBeUndefined();
    const selected = parseExportArguments(['--refresh-viewer', f.options.output, '--out', path.join(f.root, 'refreshed'), '--callouts'], f.options.artifactsRoot)!;
    const refreshed = await refreshWebsite(selected, f.build);
    expect(refreshed.features).toEqual({ callouts: true });
    expect(refreshed.runIds).toEqual(original.runIds);
    expect(refreshed.exportedAt).toBe(original.exportedAt);
    expect(refreshed.resources).toEqual(original.resources);
    for (const resource of Object.values(original.resources)) {
      expect(readFileSync(path.join(selected.output, resource.file))).toEqual(readFileSync(path.join(f.options.output, resource.file)));
    }
    await expect(refreshWebsite(selected, f.build)).rejects.toThrow('Output already exists');
    const media = original.resources['/api/chosen/example/video.webm'];
    rmSync(path.join(f.options.output, media.file));
    await expect(refreshWebsite({ ...selected, output: path.join(f.root, 'broken') }, f.build)).rejects.toThrow('Missing exported resource');
    expect(parseExportArguments(['--run', 'chosen', '--out', '/tmp/annotated', '--callouts'], '/tmp/artifacts')?.callouts).toBe(true);
    expect(() => parseExportArguments(['--run', 'chosen', '--refresh-viewer', '/tmp/source', '--out', '/tmp/out'], '/tmp/artifacts')).toThrow();
  });

  it('canonicalizes query order without losing escaped filenames', () => {
    expect(exportResourceKey('/api/concept?run=a&all=true')).toBe('/api/concept?all=true&run=a');
    expect(exportResourceKey('/api/file/folder%2ffile%20name')).toBe('/api/file/folder%2Ffile%20name');
    expect(exportResourceKey('/api/run/scenario/keyframe-file/keyframe-bundle%2Fcuration.png')).toBe('/api/run/scenario/keyframe-file/keyframe-bundle/curation.png');
  });
});
