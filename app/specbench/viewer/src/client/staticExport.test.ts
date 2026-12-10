/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installExportDataSource, isStaticExport, reportAssetUrl } from './staticExport.ts';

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
