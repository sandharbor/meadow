/// <reference lib="webworker" />
import './host/globals';
import fs, { vol } from './host/fs';
import YAML from 'yaml';
import * as runtime from './runtime';
import { initializeWasm, graphRuns, searchRuns, wasmInitialization } from './host/wasi';
import { loadSession, materialize, materializeBytes, persistSession } from './host/storage';

declare const self: ServiceWorkerGlobalScope & { __meadowHome: string };

interface CheckpointPacket {
  schemaVersion: 1;
  id: string;
  runId: string;
  scenario: string;
  scenarioName: string;
  index: number;
  message: string;
  home: string;
  initialPath: string;
  hasServiceState: boolean;
  parts: { id: string; displayName: string; hasState: boolean }[];
  files: Record<string, string>;
}

let fixture: { files: Record<string, string> };
let home: string;
// Service workers have separate scopes but IndexedDB is shared across the origin.
// Keep each published build's example and checkpoint data in its own scope.
const scopePath = new URL(self.registration.scope).pathname;
const sessionPrefix = scopePath === '/' ? '' : scopePath;
const exampleKey = `${sessionPrefix}session`;
let sessionKey = exampleKey;
let activeCheckpoint: { packet: CheckpointPacket; packetUrl: string } | null = null;

function initVirtualSystem(targetHome: string) {
  home = targetHome;
  self.__meadowHome = home;
  vol.reset();
  fs.mkdirSync('/tmp', { recursive: true });
  fs.mkdirSync('/bin', { recursive: true });
  fs.writeFileSync('/bin/working_graph_bin', 'WASI');
  fs.writeFileSync('/bin/source_page_search_by_title_bin', 'WASI');
}

function materializeStaticAssets() {
  const staticFiles = Object.fromEntries(
    Object.entries(fixture.files).filter(([name]) => !name.startsWith('__HOME__')),
  );
  materialize(staticFiles);
}

function seedExample() {
  // A new namespace prevents module-level caches from seeing a previous home.
  initVirtualSystem(`/homes/${crypto.randomUUID()}`);
  sessionKey = exampleKey;
  activeCheckpoint = null;
  materialize(Object.fromEntries(Object.entries(fixture.files).map(([name, value]) => [name.replace('__HOME__', home), value])));
  const configPath = `${home}/bundles/example-bundle/config/bundle_config.yaml`;
  const config = YAML.parse(fs.readFileSync(configPath, 'utf8'));
  config.sourceDirectory = `${home}/source_graphs/example-bundle-data`;
  config.bundleGuid = crypto.randomUUID();
  fs.writeFileSync(configPath, YAML.stringify(config));
}

async function seedCheckpointPacket(packetUrl: string, forceReset = false) {
  const resolved = new URL(packetUrl, self.registration.scope);
  if (resolved.origin !== self.location.origin) {
    throw new Error('Checkpoint packets must be served from the same origin.');
  }
  const response = await fetch(resolved.href, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load checkpoint packet (${response.status})`);
  const packet = (await response.json()) as CheckpointPacket;
  if (packet.schemaVersion !== 1 || typeof packet.home !== 'string' || !packet.files) {
    throw new Error('Invalid checkpoint packet format.');
  }

  const key = `${sessionPrefix}checkpoint:${packet.id}`;
  sessionKey = key;
  activeCheckpoint = { packet, packetUrl: resolved.href };

  if (!forceReset) {
    const saved = await loadSession(key);
    if (saved) {
      initVirtualSystem(saved.home);
      materializeStaticAssets();
      materialize(saved.files);
      await runtime.initializeApplication(home, true);
      return;
    }
  }

  initVirtualSystem(packet.home);
  materializeStaticAssets();

  // Deduplicate blob fetches across paths pointing to the same content-addressed blob.
  const uniqueBlobUrls = [...new Set(Object.values(packet.files).map(rel => new URL(rel, resolved.href).href))];
  const blobBytes = new Map<string, Uint8Array>();
  await Promise.all(uniqueBlobUrls.map(async (blobHref) => {
    const blobResp = await fetch(blobHref);
    if (!blobResp.ok) throw new Error(`Could not load checkpoint blob (${blobResp.status})`);
    blobBytes.set(blobHref, new Uint8Array(await blobResp.arrayBuffer()));
  }));

  const materializedFiles: Record<string, Uint8Array> = {};
  for (const [virtualPath, relBlob] of Object.entries(packet.files)) {
    const blobHref = new URL(relBlob, resolved.href).href;
    const bytes = blobBytes.get(blobHref);
    if (bytes) materializedFiles[virtualPath] = bytes;
  }
  materializeBytes(materializedFiles);
  await runtime.initializeApplication(home, true);
  await persistSession(home, key);
}

const ready = (async () => {
  const response = await fetch(new URL('./fixture.json', self.registration.scope));
  if (!response.ok) throw new Error('The example fixture could not be loaded');
  fixture = await response.json();
  await initializeWasm(new URL('./working_graph.wasm', self.registration.scope).href);
  await initializeWasm(new URL('./source_page_search_by_title.wasm', self.registration.scope).href, 'source_page_search_by_title_bin');
  seedExample();
  const saved = await loadSession(exampleKey);
  if (saved) {
    fs.rmSync(home, { recursive: true, force: true });
    home = saved.home;
    self.__meadowHome = home;
    materialize(saved.files);
  }
  await runtime.initializeApplication(home, false);
  await persistSession(home, exampleKey);
})();

function statusPayload() {
  return {
    ready: true,
    home,
    initialPath: runtime.initialApplicationPath(home, activeCheckpoint?.packet.initialPath),
    checkpoint: activeCheckpoint ? {
      id: activeCheckpoint.packet.id,
      runId: activeCheckpoint.packet.runId,
      scenario: activeCheckpoint.packet.scenario,
      scenarioName: activeCheckpoint.packet.scenarioName,
      index: activeCheckpoint.packet.index,
      message: activeCheckpoint.packet.message,
      hasServiceState: activeCheckpoint.packet.hasServiceState,
    } : null,
    graphRuns,
    searchRuns,
    wasmInitialization,
  };
}

function normalizeScopedApiRequest(request: Request): Request {
  const url = new URL(request.url);
  if (scopePath !== '/' && url.pathname.startsWith(`${scopePath}api/`)) {
    const rewritten = new URL(`/${url.pathname.slice(scopePath.length)}${url.search}`, url.origin);
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    return new Request(rewritten.href, {
      method: request.method,
      headers: request.headers,
      ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
    } as RequestInit);
  }
  return request;
}

// The host serializes complete operations, including streamed generation. This
// keeps its async context adapter honest and makes Reset an operation boundary.
let queue: Promise<unknown> = Promise.resolve();
async function handle(request: Request) {
  try {
    await ready;
    const url = new URL(request.url);
    if (url.pathname.endsWith('/__lab/status')) return Response.json(statusPayload());
    if (url.pathname.endsWith('/__lab/load-checkpoint') && request.method === 'POST') {
      const body = (await request.json()) as { packetUrl?: string; forceReset?: boolean };
      if (!body.packetUrl) return Response.json({ error: 'Missing packetUrl' }, { status: 400 });
      graphRuns.length = 0;
      searchRuns.length = 0;
      await seedCheckpointPacket(body.packetUrl, Boolean(body.forceReset));
      return Response.json(statusPayload());
    }
    if (url.pathname.endsWith('/__lab/reset') && request.method === 'POST') {
      graphRuns.length = 0;
      searchRuns.length = 0;
      if (activeCheckpoint) {
        await seedCheckpointPacket(activeCheckpoint.packetUrl, true);
      } else {
        seedExample();
        await runtime.initializeApplication(home, false);
        await persistSession(home, sessionKey);
      }
      return Response.json({ reset: true });
    }
    const response = await runtime.handleApplicationRequest(normalizeScopedApiRequest(request));
    await persistSession(home, sessionKey);
    return response;
  } catch (error) {
    console.error('Browser runtime:', error);
    return Response.json({ error: (error as Error).message }, { status: 500 });
  }
}
self.addEventListener('install', event => { event.waitUntil(self.skipWaiting()); });
self.addEventListener('activate', event => { event.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const isApi = url.pathname.startsWith('/api/') || (scopePath !== '/' && url.pathname.startsWith(`${scopePath}api/`));
  const isLab = url.pathname.includes('/__lab/');
  if (!isApi && !isLab) return;
  const response = queue.catch(() => {}).then(() => handle(event.request));
  queue = response;
  event.respondWith(response);
});
