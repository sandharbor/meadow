/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportWebsite, refreshWebsite, parseExportArguments, type ExportOptions } from './websiteExport.ts';
import { exportResourceKey, type SpecRunExport } from '../staticExport.ts';

const temporary: string[] = [];
afterEach(() => { for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true }); });

function fixture() {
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
  app.get('/api/documents', (_req, res) => res.json({ documents: [] }));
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
    const both = await exportWebsite(f.app, { ...f.options, runIds: ['chosen', 'other'], output: path.join(f.root, 'both') }, f.build);
    expect(both.runIds).toEqual(['chosen', 'other']);
    expect(both.resources['/api/other/example/manifest']).toBeDefined();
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
