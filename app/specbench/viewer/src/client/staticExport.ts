/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { exportResourceKey, type ExportResource, type SpecRunExport, type StateValues } from '../staticExport.ts';

declare global { interface Window { __MEADOW_SPEC_RUN_EXPORT__?: SpecRunExport } }

export const calloutsEnabled = () => window.__MEADOW_SPEC_RUN_EXPORT__?.features?.callouts === true;

export const isStaticExport = () => Boolean(window.__MEADOW_SPEC_RUN_EXPORT__);

/** Resolve the bundled browser app launch URL for a checkpoint in a static export, if available. */
export function browserAppCheckpointUrl(runId: string, scenario: string, index: number): { url: string; place?: string; hasServiceState: boolean } | null {
  const browserApp = window.__MEADOW_SPEC_RUN_EXPORT__?.browserApp;
  if (!browserApp) return null;
  const entry = browserApp.checkpoints[`${runId}/${scenario}/${index}`];
  const appEntry = browserApp.entriesByRun ? browserApp.entriesByRun[runId] : browserApp.entry;
  if (!entry || !appEntry) return null;
  const appUrl = new URL(appEntry, document.baseURI);
  const packetUrl = new URL(entry.packet, document.baseURI);
  appUrl.searchParams.set('checkpoint', packetUrl.pathname);
  // The browser app links back to the scenario it was opened from.
  const scenarioUrl = new URL(window.location.href);
  scenarioUrl.hash = `/${encodeURIComponent(runId)}/${encodeURIComponent(scenario)}`;
  appUrl.searchParams.set('from', scenarioUrl.pathname + scenarioUrl.search + scenarioUrl.hash);
  return { url: appUrl.href, place: entry.place, hasServiceState: entry.hasServiceState };
}

/** Change Sets this website contains; empty for the live viewer and older exports. */
export const packagedChangeSetIds = () => window.__MEADOW_SPEC_RUN_EXPORT__?.changeSetIds ?? [];

/** Media elements don't use fetch, so resolve their URLs through the same catalog. */
export function reportAssetUrl(apiUrl: string): string {
  const resource = window.__MEADOW_SPEC_RUN_EXPORT__?.resources[exportResourceKey(apiUrl)];
  return resource ? new URL(resource.file, document.baseURI).href : apiUrl;
}

/** Install before React mounts. All API reads resolve to files in this export. */
export function installExportDataSource(): void {
  const bundle = window.__MEADOW_SPEC_RUN_EXPORT__;
  if (!bundle) return;
  // Give the reports list a hash route too. View/tour state must never be mixed
  // with hosting parameters (for example a local Meadow preview token).
  if (!window.location.hash) {
    const address = new URL(window.location.href); address.hash = '/';
    window.history.replaceState(window.history.state, '', address.href);
  }
  const nativeFetch = window.fetch.bind(window);
  const trees = new Map<string, Promise<Record<string, string>>>();
  window.fetch = async (input, init) => {
    const request = typeof input === 'string' || input instanceof URL ? null : input;
    const url = new URL(request?.url ?? String(input), document.baseURI);
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return nativeFetch(input, init);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return Response.json({ error: 'This published spec run is read-only.' }, { status: 405 });
    let resource: ExportResource | undefined = bundle.resources[exportResourceKey(url.href)];
    const fileRequest = url.pathname.match(/^(.*\/home-commit\/[^/]+)\/file\/(.+)$/);
    const treeFile = fileRequest && bundle.gitFileTrees?.[exportResourceKey(fileRequest[1])];
    if (!resource && treeFile && fileRequest) {
      if (!trees.has(treeFile)) trees.set(treeFile, nativeFetch(new URL(treeFile, document.baseURI), { signal: init?.signal ?? request?.signal })
        .then(async response => { if (!response.ok) throw new Error('Historical file index is missing from this website.'); return response.json() as Promise<Record<string, string>>; })
        .catch(error => { trees.delete(treeFile); throw error; }));
      const tree = await trees.get(treeFile)!;
      const file = tree[decodeURIComponent(fileRequest[2])];
      if (file) resource = { file, status: 200, contentType: 'text/plain' };
    }
    if (!resource) return Response.json({ error: 'This evidence is not included in the export.' }, { status: 404 });
    const response = await nativeFetch(new URL(resource.file, document.baseURI), { ...init, method, signal: init?.signal ?? request?.signal });
    if (!response.ok) return response;
    if (resource.gitValues && method === 'GET') {
      const values = await response.json() as StateValues;
      const blobs = new Map<string, Promise<string>>();
      const read = async (file: string) => {
        const blob = await nativeFetch(new URL(file, document.baseURI), { signal: init?.signal ?? request?.signal });
        if (!blob.ok) throw new Error('Historical state is missing from this website.');
        // Match the original Node UTF-8 conversion, including a leading byte order mark.
        return new globalThis.TextDecoder('utf-8', { ignoreBOM: true }).decode(await blob.arrayBuffer());
      };
      await Promise.all(Object.entries(values).map(async ([name, value]) => {
        if (typeof value === 'string') return;
        if (!blobs.has(value.blob)) blobs.set(value.blob, read(value.blob));
        values[name] = await blobs.get(value.blob)!;
      }));
      return Response.json(values, { status: resource.status, headers: { 'Content-Type': resource.contentType } });
    }
    return new Response(response.body, { status: resource.status, headers: { 'Content-Type': resource.contentType } });
  };
}
