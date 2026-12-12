/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserAppCheckpointUrl, installExportDataSource, isStaticExport, reportAssetUrl } from './staticExport.ts';

const originalFetch = window.fetch;
afterEach(() => { window.fetch = originalFetch; delete window.__MEADOW_SPEC_RUN_EXPORT__; });

function install() {
  const nativeFetch = vi.fn(async (_input: Parameters<typeof window.fetch>[0], _init?: RequestInit) => new Response('[{"runId":"chosen"}]'));
  window.fetch = nativeFetch;
  window.__MEADOW_SPEC_RUN_EXPORT__ = { version: 1, runIds: ['chosen'], exportedAt: '2026-11-28T00:00:00Z', viewerRevision: 'revision', viewerUncommitted: false, resources: {
    '/api/runs': { file: 'data/runs.json', status: 200, contentType: 'application/json' },
    '/api/notes': { file: 'data/missing.json', status: 404, contentType: 'text/plain' },
  } };
  installExportDataSource();
  return nativeFetch;
}

describe('published website data source', () => {
  it('opens each side with its own app and packet, and still reads single-build exports', () => {
    install();
    const checkpoints = Object.fromEntries(['before', 'other--after'].map(id => [`${id}/example/1`, {
      packet: `checkpoints/${id}/example/1.json`, message: 'Open', hasServiceState: false,
    }]));
    const bundle = window.__MEADOW_SPEC_RUN_EXPORT__!;
    const entriesByRun = { before: 'browser-app/one/index.html', 'other--after': 'browser-app/two/index.html' };
    bundle.browserApp = { entriesByRun, checkpoints };
    for (const [id, entry] of Object.entries(entriesByRun)) {
      const url = new URL(browserAppCheckpointUrl(id, 'example', 1)!.url);
      expect(url.pathname).toBe(new URL(entry, document.baseURI).pathname);
      expect(url.searchParams.get('checkpoint')).toBe(new URL(checkpoints[`${id}/example/1`].packet, document.baseURI).pathname);
      expect(url.searchParams.get('from')).toContain(`#/${id}/example`);
    }
    bundle.browserApp = { entriesByRun: {}, checkpoints };
    expect(browserAppCheckpointUrl('before', 'example', 1)).toBeNull();
    bundle.browserApp = { entry: 'browser-app/', checkpoints };
    expect(browserAppCheckpointUrl('before', 'example', 1)?.url).toContain('browser-app/?checkpoint=');
  });

  it('leaves the live viewer data source unchanged', () => {
    const fetch = vi.fn();
    window.fetch = fetch;
    installExportDataSource();
    expect(isStaticExport()).toBe(false);
    expect(window.fetch).toBe(fetch);
    expect(reportAssetUrl('/api/video.webm')).toBe('/api/video.webm');
  });

  it('reads published files and resolves media relative to the document', async () => {
    const native = install();
    const response = await window.fetch('/api/runs');
    expect(await response.json()).toEqual([{ runId: 'chosen' }]);
    expect(response.headers.get('Content-Type')).toBe('application/json');
    expect(String(native.mock.calls[0][0])).toBe(new URL('data/runs.json', document.baseURI).href);
    expect(reportAssetUrl('/api/runs')).toBe(new URL('data/runs.json', document.baseURI).href);
  });

  it('does not contact a backend for missing evidence or write operations', async () => {
    const native = install();
    expect((await window.fetch('/api/not-exported')).status).toBe(404);
    expect((await window.fetch('/api/runs', { method: 'POST' })).status).toBe(405);
    expect(native).not.toHaveBeenCalled();
  });

  it('preserves optional evidence status and reports missing published files', async () => {
    const native = install();
    const response = await window.fetch('/api/notes');
    expect(response.status).toBe(404);
    expect(response.headers.get('Content-Type')).toBe('text/plain');
    native.mockImplementationOnce(async () => new Response('missing file', { status: 404 }));
    expect((await window.fetch('/api/runs')).status).toBe(404);
  });

  it('reassembles large state entries with one read per shared blob and preserves the original text', async () => {
    const native = install();
    window.__MEADOW_SPEC_RUN_EXPORT__!.resources['/api/state'] = {
      file: 'data/snapshot.json', status: 200, contentType: 'application/json', gitValues: true,
    };
    native.mockImplementation(async input => String(input).endsWith('snapshot.json')
      ? Response.json({ one: { blob: 'git/object.txt' }, small: 'inline', two: { blob: 'git/object.txt' } })
      : new Response(new Uint8Array([239, 187, 191, 65, 255])));
    const response = await window.fetch('/api/state');
    expect(await response.text()).toBe(JSON.stringify({ one: '\uFEFFA\uFFFD', small: 'inline', two: '\uFEFFA\uFFFD' }));
    expect(native).toHaveBeenCalledTimes(2);
    native.mockImplementationOnce(async () => Response.json({ missing: { blob: 'git/missing.txt' } }))
      .mockImplementationOnce(async () => new Response('not found', { status: 404 }));
    await expect(window.fetch('/api/state')).rejects.toThrow('Historical state');
  });

  it('loads a historical file from a shared blob through its lazy filename index', async () => {
    const native = install();
    window.__MEADOW_SPEC_RUN_EXPORT__!.gitFileTrees = { '/api/run/scenario/home-commit/revision': 'git/tree.json' };
    native.mockImplementation(async input => String(input).endsWith('/git/tree.json')
      ? Response.json({ 'folder/café.md': 'git/blob.txt' }) : new Response('captured content'));
    expect(await (await window.fetch('/api/run/scenario/home-commit/revision/file/folder%2Fcaf%C3%A9.md')).text()).toBe('captured content');
    expect((await window.fetch('/api/run/scenario/home-commit/revision/file/not-present')).status).toBe(404);
    expect(native.mock.calls.map(call => String(call[0]))).toEqual([
      new URL('git/tree.json', document.baseURI).href, new URL('git/blob.txt', document.baseURI).href,
    ]);
  });
});
