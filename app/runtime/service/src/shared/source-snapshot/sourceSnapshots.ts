/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import os from 'node:os';
import { AsyncLocalStorage } from 'node:async_hooks';
import { loadTrackingRecords, saveTrackingRecords, separateTrackingEvidence } from '../bundle-node/trackingRecords.js';
import { sourceFilenameIn } from '../bundle-node/sourceFileNames.js';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import YAML from 'yaml';
import { loadAppConfig } from '../../../../../shared_code/utils/appConfigUtils.js';
import { commitChangesNative } from '../utils/configDirectory/gitUtils/gitStatusUtils.js';
import { getConfigDirectory } from '../bundle-config/bundleConfigPaths.js';
import type { BundleConfig, BundleSource } from '../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import type { BundleNodeConfig } from '../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import type { SourceSnapshotSummary } from '../../../../../contracts/types/shared/sourcing/sourcing.js';
import { parseBundleNodeConfig, stringifyBundleNodeConfig } from '../../../../../shared_code/utils/bundleNodeConfigUtils.js';
import { textDocumentCodec, writeDurableDocument } from '../../../../../shared_code/utils/durableDocument.js';
import { runWorkingGraphJson, invalidateWorkingGraphCache } from '../utils/workingGraphUtils.js';
import type { WorkingGraphRustOutput } from '../bundle-graph/workingGraphService.js';
import { captureFilenameCounts } from './sourceFilenameCounts.js';
import { scopeSourceSnapshot, sourceInventory, forgetLiveSourceLinks, rememberLiveSourceLinks, captureSourceAvailability } from './sourceDiscovery.js';
import { materializedSourceTree, pruneMaterializedSourceTrees, retainAcceptedSourceTree, retainCandidateSourceTree, storeSourceTree, type SourceGitTree } from './sourceGit.js';
import { bundleSources, LEGACY_SOURCE_ID, sourceGraphPath } from '../../../../../shared_code/utils/bundleSourceUtils.js';
import { copyDiscoveredSources, nodeInSnapshot, nodesInSnapshot, snapshotSourceRegistry } from './sourceRegistrySnapshots.js';

export interface SnapshotFile {
  digest: string;
  size: number;
}

export interface SourceSnapshot extends SourceSnapshotSummary {
  /** Presence evidence captured for previous paths; scoped absence alone is not deletion. */
  /** Whole-source filename frequencies captured for admitted names; absent in older snapshots. */
  filenameCounts?: Record<string, number>;
  sourceAvailability?: Record<string, 'present' | 'missing' | 'disconnected'>;
  sources?: BundleSource[];
  /** The candidate owns its proposed registry until acceptance installs it atomically. */
  sourceProposal?: {
    sources: BundleSource[];
    sourceOutputLayout?: 'multi';
    baseConfigFingerprint: string;
    startingSelectionsChanged?: boolean;
    nodes: BundleNodeConfig[];
    entryBundleNodeId: NonNullable<BundleConfig['entryBundleNodeId']>;
    defaultTraversalBundleNodeId: NonNullable<BundleConfig['defaultTraversalBundleNodeId']>;
  };
  git?: SourceGitTree;
  /** Used only while discovering live sources; never written to snapshot metadata. */
  transientSourceRoot?: string;
  transientComposed?: boolean;
  digest: string;
  files: Record<string, SnapshotFile>;
  directories: string[];
  graph?: WorkingGraphRustOutput;
}

export interface SourcingState {
  version: 1;
  storage?: "git";
  acceptedId: string;
  candidateId?: string;
  history: SourceSnapshotSummary[];
}

export class SourcingError extends Error {
  constructor(message: string, readonly statusCode = 409, readonly code?: string) { super(message); this.name = 'SourcingError'; }
}

const locks = new Map<string, Promise<unknown>>();
const heldSourcingLocks = new AsyncLocalStorage<ReadonlySet<string>>();

export async function withSourcingLock<T>(bundleDirectory: string, action: () => Promise<T>): Promise<T> {
  if (heldSourcingLocks.getStore()?.has(bundleDirectory)) return await action();
  const held = new Set([...(heldSourcingLocks.getStore() ?? []), bundleDirectory]);
  const previous = locks.get(bundleDirectory) ?? Promise.resolve();
  const pending = previous.catch(() => undefined).then(() => heldSourcingLocks.run(held, action));
  locks.set(bundleDirectory, pending);
  try { return await pending; }
  finally {
    if (locks.get(bundleDirectory) === pending) {
      locks.delete(bundleDirectory);
      const state = loadSourcingState(bundleDirectory);
      if (state) pruneMaterializedSourceTrees([state.acceptedId, ...(state.candidateId ? [state.candidateId] : [])].map(id => loadSourceSnapshotManifest(bundleDirectory, id).git).filter((git): git is SourceGitTree => Boolean(git)));
    }
  }
}

export function sourcingRoot(bundleDirectory: string): string { return path.join(bundleDirectory, 'raw/sourcing'); }
export function sourcingStatePath(bundleDirectory: string): string { return path.join(sourcingRoot(bundleDirectory), 'state.json'); }

export function snapshotDirectory(bundleDirectory: string, id: string): string {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new SourcingError('Invalid source snapshot identity', 400);
  return path.join(sourcingRoot(bundleDirectory), 'snapshots', id);
}

export function snapshotSourceRoot(bundleDirectory: string, id: string, snapshot?: SourceSnapshot): string {
  if (snapshot?.transientSourceRoot) return snapshot.transientSourceRoot;
  const manifest = path.join(snapshotDirectory(bundleDirectory, id), 'snapshot.json');
  const stored = () => loadSourceSnapshotManifest(bundleDirectory, id);
  const git = snapshot?.git ?? (fs.existsSync(manifest) ? stored().git : undefined);
  if (git) {
    const root = materializedSourceTree(git);
    const directories = snapshot?.directories ?? stored().directories;
    for (const directory of directories) fs.mkdirSync(sourcePath(root, directory), { recursive: true });
    return root;
  }
  return path.join(snapshotDirectory(bundleDirectory, id), 'source');
}

export function sha256(bytes: string | Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }

export function writeSourcingJson(filename: string, value: unknown): void {
  writeDurableDocument({ path: filename, value: `${JSON.stringify(value, null, 2)}\n`, codec: textDocumentCodec });
}

export function loadSourcingState(bundleDirectory: string): SourcingState | null {
  // Resolve any home-wide proposal transaction before exposing either pointer.
  getConfigDirectory();
  recoverSourcingAcceptance(bundleDirectory);
  const filename = sourcingStatePath(bundleDirectory);
  if (!fs.existsSync(filename)) return null;
  const state = JSON.parse(fs.readFileSync(filename, 'utf8')) as SourcingState;
  if (state.version !== 1 || !Array.isArray(state.history)) throw new SourcingError('Invalid sourcing state');
  snapshotDirectory(bundleDirectory, state.acceptedId);
  if (state.candidateId) snapshotDirectory(bundleDirectory, state.candidateId);
  return state;
}

export function loadSourceSnapshot(bundleDirectory: string, id: string): SourceSnapshot {
  const snapshot = readSourceSnapshot(bundleDirectory, id);
  if (snapshot.graph) snapshot.graph = decodeWorkingGraphKeys(snapshot.graph, true);
  return snapshot;
}

// Snapshot documents are replaced atomically, so a file stamp identifies one version.
// Large captured graphs make repeated parsing the dominant cost of reading metadata.
type SnapshotManifest = Omit<SourceSnapshot, 'graph'>;
const snapshotManifests = new Map<string, { stamp: string; manifest: SnapshotManifest }>();
const snapshotGraphs = new Map<string, { stamp: string; graph: SourceSnapshot['graph'] }>();

function snapshotFileStamp(filename: string): string {
  const stat = fs.statSync(filename, { bigint: true });
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function remember<T>(cache: Map<string, T>, key: string, value: T, limit: number): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) cache.delete(cache.keys().next().value!);
}

function withoutGraph(snapshot: SourceSnapshot): SnapshotManifest {
  const manifest: SourceSnapshot = { ...snapshot };
  delete manifest.graph;
  return manifest;
}

function readSourceSnapshot(bundleDirectory: string, id: string): SourceSnapshot {
  const filename = path.join(snapshotDirectory(bundleDirectory, id), 'snapshot.json');
  const stamp = snapshotFileStamp(filename);
  const snapshot = JSON.parse(fs.readFileSync(filename, 'utf8')) as SourceSnapshot;
  if (snapshot.id !== id || !snapshot.files || !Array.isArray(snapshot.directories)) throw new SourcingError('Invalid source snapshot');
  remember(snapshotManifests, filename, { stamp, manifest: globalThis.structuredClone(withoutGraph(snapshot)) }, 16);
  return snapshot;
}

/** A snapshot without its captured graph, for readers that use only its files, sources, and storage. */
export function loadSourceSnapshotManifest(bundleDirectory: string, id: string): SourceSnapshot {
  const filename = path.join(snapshotDirectory(bundleDirectory, id), 'snapshot.json');
  const cached = snapshotManifests.get(filename);
  if (cached && cached.stamp === snapshotFileStamp(filename)) return globalThis.structuredClone(cached.manifest);
  return withoutGraph(readSourceSnapshot(bundleDirectory, id));
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** The captured graph of a retained snapshot, shared between readers and therefore immutable. */
export function loadSourceSnapshotGraph(bundleDirectory: string, id: string): Readonly<SourceSnapshot['graph']> {
  const filename = path.join(snapshotDirectory(bundleDirectory, id), 'snapshot.json');
  const stamp = snapshotFileStamp(filename);
  const cached = snapshotGraphs.get(filename);
  if (cached?.stamp === stamp) return cached.graph;
  const graph = deepFreeze(loadSourceSnapshot(bundleDirectory, id).graph);
  remember(snapshotGraphs, filename, { stamp, graph }, 2);
  return graph;
}

export function acceptedSourceRoot(bundleDirectory: string): string {
  const state = loadSourcingState(bundleDirectory);
  if (!state) throw new SourcingError('Open Sourcing to capture the first source snapshot before generating.');
  return snapshotSourceRoot(bundleDirectory, state.acceptedId);
}

export function loadSourceBundleConfig(bundleDirectory: string): BundleConfig {
  return YAML.parse(fs.readFileSync(path.join(bundleDirectory, 'config/bundle_config.yaml'), 'utf8')) as BundleConfig;
}

export function loadSourceNodeConfigs(bundleDirectory: string): BundleNodeConfig[] {
  return parseBundleNodeConfig(fs.readFileSync(path.join(bundleDirectory, 'config/bundle_node_config.yaml'), 'utf8'));
}

export { sourceConfigFingerprint } from '../../../../../shared_code/utils/sourceSnapshotFingerprint.js';

export function nodeSourcePath(config: BundleNodeConfig): string {
  if (config.bundleNodeKind === 'collection') return serializeBundleNodeKey(bundleNodeKeyFromConfig(config));
  if (config.bundleNodeKind === 'folder') return sourceGraphPath(config.sourceId, config.sourceGraphSubdirectory);
  const extension = config.fileType === 'excalidraw' ? 'excalidraw.md' : config.fileType;
  return sourceGraphPath(config.sourceId, path.posix.join(config.sourceGraphSubdirectory ?? '', `${config.bundleNodeName}.${extension}`));
}

export function snapshotFilePath(snapshot: SourceSnapshot, config: BundleNodeConfig): string {
  config = nodeInSnapshot(snapshot, config);
  const canonical = nodeSourcePath(config);
  if (snapshot.files[canonical]) return canonical;
  if (config.bundleNodeKind === 'file' && config.fileType === 'excalidraw') {
    const alternative = sourceGraphPath(config.sourceId, path.posix.join(config.sourceGraphSubdirectory ?? '', `${config.bundleNodeName}.md`));
    if (snapshot.files[alternative]) return alternative;
  }
  return canonical;
}

export function sourcePath(root: string, relative: string): string {
  if (relative.includes('\\') || relative.includes('\0') || relative.split('/').some(segment => segment === '..' || segment === '.')
    || path.isAbsolute(relative)) throw new SourcingError('Invalid source path', 400);
  const result = path.resolve(root, relative);
  if (result !== path.resolve(root) && !result.startsWith(`${path.resolve(root)}${path.sep}`)) throw new SourcingError('Source path is outside the snapshot', 400);
  return result;
}

function inventory(root: string): Pick<SourceSnapshot, 'files' | 'directories' | 'digest' | 'fileCount'> {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new SourcingError('Source directory is unavailable; the accepted snapshot has been kept.');
  const files: Record<string, SnapshotFile> = {};
  const directories: string[] = [];
  const visit = (directory: string, relative: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.name.endsWith('.nodespec.yaml')) continue;
      const key = relative ? `${relative}/${entry.name}` : entry.name;
      const filename = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new SourcingError(`Cannot capture the symbolic link ${key}; the accepted snapshot has been kept.`);
      if (entry.isDirectory()) {
        directories.push(key);
        visit(filename, key);
      } else if (entry.isFile()) {
        const contents = fs.readFileSync(filename);
        files[key] = { digest: sha256(contents), size: contents.length };
      }
    }
  };
  visit(root, '');
  return { files, directories, fileCount: Object.keys(files).length, digest: sha256(JSON.stringify({ files, directories })) };
}

/** Content filters always inspect the same admitted bytes as the displayed capture. */
export function hydrateSnapshotNodeContents(root: string, snapshot: SourceSnapshot, nodes: WorkingGraphRustOutput['nodes']): void {
  for (const node of nodes) {
    if (node.bundleNodeKind !== 'file' || !node.fileType || !['md', 'txt', 'json', 'html', 'css', 'js', 'svg', 'excalidraw'].includes(node.fileType)) continue;
    const key = bundleNodeKeySourceGraphPath(node.bundleNodeKey);
    const filename = [node.sourceFile?.path, key, ...(node.fileType === 'excalidraw' ? [`${key}.md`, key.replace(/\.excalidraw$/, '.md')] : [])]
      .find((value): value is string => Boolean(value && snapshot.files[value]));
    if (filename) node.body = fs.readFileSync(sourcePath(root, filename), 'utf8');
  }
}

import { bundleNodeKeySourceGraphPath } from '../../../../../shared_code/utils/bundleNodeKey.js';

export async function snapshotGraph(bundleDirectory: string, snapshot: SourceSnapshot, nodes = loadSourceNodeConfigs(bundleDirectory), frontierDepth = 1, rebuildIndex = false, config = loadSourceBundleConfig(bundleDirectory)): Promise<WorkingGraphRustOutput> {
  const { graph, graphRoot } = await traverseSnapshot(bundleDirectory, snapshot, nodes, frontierDepth, rebuildIndex, config);
  const decoded = decodeWorkingGraphKeys(graph);
  if (!snapshot.transientSourceRoot) hydrateSnapshotNodeContents(graphRoot, snapshot, decoded.nodes);
  return decoded;
}

async function traverseSnapshot(bundleDirectory: string, snapshot: SourceSnapshot, nodes: BundleNodeConfig[], frontierDepth: number, rebuildIndex: boolean, config: BundleConfig): Promise<{ graph: WorkingGraphRustOutput; graphRoot: string }> {
  nodes = nodesInSnapshot(snapshot, nodes);
  const appConfig = loadAppConfig(getConfigDirectory());
  const scratchDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-snapshot-graph-'));
  const temporary = path.join(scratchDirectory, 'nodes.yaml');
  try {
    const configuration = stringifyBundleNodeConfig(nodes);
    fs.writeFileSync(temporary, configuration);
    const graphRoot = snapshotSourceRoot(bundleDirectory, snapshot.id, snapshot);
    const graph = await runWorkingGraphJson<WorkingGraphRustOutput>({
      graphRoot, sources: snapshotSourceRegistry(snapshot, graphRoot), bundleNodeConfigPath: temporary,
      rebuildIndex, immutableSource: !snapshot.transientSourceRoot,
      cacheConfigIdentity: path.join(sourcingRoot(bundleDirectory), `graph-${sha256(configuration)}`),
      entryBundleNodeId: config.entryBundleNodeId!, defaultTraversalBundleNodeId: config.defaultTraversalBundleNodeId!,
      defaultOutlinksDepth: config.defaultOutlinksDepth, defaultInlinksDepth: config.defaultInlinksDepth,
      frontierDepth, allowImagesToExtendToFrontier: config.allowImagesToExtendToFrontier ?? appConfig.allowImagesToExtendToFrontier ?? true, allowLowerDepths: false,
    });
    return { graph, graphRoot };
  } finally { fs.rmSync(scratchDirectory, { recursive: true, force: true }); }
}

/**
 * Run a retained snapshot's traversal ahead of the review that will request it, so
 * native work overlaps live discovery. Results are reused only for identical inputs.
 * The returned promise settles when the traversal ends and never rejects.
 */
export async function prefetchSnapshotGraph(bundleDirectory: string, snapshot: SourceSnapshot, frontierDepth: number, context?: { config: BundleConfig; nodes: BundleNodeConfig[] }): Promise<void> {
  try {
    const config = context?.config ?? loadSourceBundleConfig(bundleDirectory);
    const nodes = context?.nodes ?? loadSourceNodeConfigs(bundleDirectory);
    if (snapshot.transientSourceRoot || missingSnapshotRoles(snapshot, config, nodes).length) return;
    await traverseSnapshot(bundleDirectory, snapshot, nodes, frontierDepth, false, config);
  } catch { /* The review reports any failure when it requests this graph. */ }
}

export async function discoverSourceSnapshot(bundleDirectory: string, rebuildIndex = false, context?: { config: BundleConfig; nodes: BundleNodeConfig[]; frontierDepth?: number }): Promise<SourceSnapshot> {
  try {
    const config = context?.config ?? loadSourceBundleConfig(bundleDirectory);
    const sources = bundleSources(config);
    if (!sources.length) throw new SourcingError('Bundle has no source directory');
    for (const source of sources) {
      if (!fs.existsSync(source.directory) || !fs.statSync(source.directory).isDirectory()) throw new SourcingError(`Source "${source.name}" is disconnected: its directory is unavailable (${source.directory}); the accepted snapshot has been kept. Reconnect, relocate, or deliberately remove this source.`);
    }
    const live: SourceSnapshot = { id: randomUUID().replace(/-/g, ''), capturedAt: new Date().toISOString(),
      ...(config.sources && { sources: globalThis.structuredClone(config.sources) }),
      ...sourceInventory({}, [], config.sources), transientSourceRoot: sources[0].directory };
    for (const source of sources) invalidateWorkingGraphCache(source.directory);
    // A curation focus narrows the displayed graph, not the source capture. Keep
    // the entry traversal so changing focus cannot discard its captured pages.
    const graph = await snapshotGraph(bundleDirectory, live, context?.nodes ?? loadSourceNodeConfigs(bundleDirectory), context?.frontierDepth ?? 0, rebuildIndex,
      { ...config, defaultTraversalBundleNodeId: config.entryBundleNodeId });
    // File metadata comes from the same Rust read that produced each node's parsed links.
    // Physical paths matter: an Excalidraw node can be backed by an ordinary .md filename.
    for (const node of graph.nodes) {
      if (node.bundleNodeKind !== 'file') continue;
      if (!node.sourceFile) throw new SourcingError(`Source metadata is unavailable for ${node.bundleNodeKey}`);
      const { path: filename, digest, size } = node.sourceFile;
      live.files[filename] = { digest, size };
    }
    const scoped = scopeSourceSnapshot(live, graph);
    scoped.filenameCounts = captureFilenameCounts(sources.map(source => source.directory), Object.keys(scoped.files));
    rememberLiveSourceLinks(bundleDirectory, scoped.digest, graph);
    return scoped;
  } catch (error) {
    forgetLiveSourceLinks(bundleDirectory);
    if (error instanceof SourcingError) throw error;
    throw new SourcingError(error instanceof Error ? error.message : String(error));
  }
}

export async function captureSourceSnapshot(bundleDirectory: string, options: { preserveTrackedContent?: boolean; discovery?: SourceSnapshot; context?: { config: BundleConfig; nodes: BundleNodeConfig[] } } = {}): Promise<SourceSnapshot> {
  const config = options.context?.config ?? loadSourceBundleConfig(bundleDirectory);
  if (options.preserveTrackedContent) {
    const discovery = await discoverSourceSnapshot(bundleDirectory, false, options.context);
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-source-import-'));
    try {
      copyDiscoveredSources(discovery, temporary);
      // These bytes were already retained by tracking. Preserve that historical material
      // when introducing snapshots, including a tracked page whose live path has moved.
      for (const node of options.context?.nodes ?? loadSourceNodeConfigs(bundleDirectory)) {
        if (node.bundleNodeKind !== 'file' || node.listType === 'blacklist') continue;
        // A retained copy may carry either name a drawing can have; overlay it
        // on the source's own file, so the source keeps one file per node.
        const retainedDirectory = path.dirname(sourcePath(path.join(bundleDirectory, 'raw/tracked_page_content'), nodeSourcePath(node)));
        const retainedName = sourceFilenameIn(retainedDirectory, node);
        if (!retainedName) continue;
        const retained = path.join(retainedDirectory, retainedName);
        if (!fs.statSync(retained).isFile()) continue;
        const sourceDirectory = path.dirname(sourcePath(temporary, nodeSourcePath(node)));
        const destination = path.join(sourceDirectory, sourceFilenameIn(sourceDirectory, node) ?? retainedName);
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        // Source copies can inherit read-only permissions. Replace the temporary
        // file before overlaying retained bytes; never alter the source itself.
        fs.rmSync(destination, { force: true });
        fs.copyFileSync(retained, destination);
      }
      const imported = { ...discovery, ...sourceInventory(inventory(temporary).files, discovery.directories, discovery.sources), transientSourceRoot: temporary, transientComposed: true };
      imported.graph = await availableSnapshotGraph(bundleDirectory, imported, 0, options.context);
      return await captureSourceSnapshot(bundleDirectory, { discovery: imported, context: options.context });
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }
  const discovered = options.discovery ?? await discoverSourceSnapshot(bundleDirectory, false, options.context);
  const { transientSourceRoot, transientComposed, ...snapshot } = discovered;
  if (!transientSourceRoot) throw new SourcingError('Source discovery is unavailable');
  for (const source of discovered.sources ?? [{ directory: transientSourceRoot }]) {
    const canonicalSource = fs.realpathSync(source.directory);
    if (path.resolve(bundleDirectory) === canonicalSource || path.resolve(bundleDirectory).startsWith(`${canonicalSource}${path.sep}`)) throw new SourcingError('The source directory contains this bundle’s storage. Choose a source directory outside bundle storage.');
  }
  const state = loadSourcingState(bundleDirectory);
  const previous = state ? loadSourceSnapshotManifest(bundleDirectory, state.acceptedId) : undefined;
  const temporary = snapshot.sources && !transientComposed ? fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-source-capture-')) : undefined;
  let stored: Awaited<ReturnType<typeof storeSourceTree>>;
  try {
    if (temporary) copyDiscoveredSources(discovered, temporary);
    stored = await storeSourceTree(temporary ?? transientSourceRoot, snapshot.files, config.bundleGuid ?? path.basename(bundleDirectory), previous?.git?.commit);
  } finally { if (temporary) fs.rmSync(temporary, { recursive: true, force: true }); }
  const captured = sourceInventory(stored.files, snapshot.directories, snapshot.sources);
  if (captured.digest !== snapshot.digest) throw new SourcingError('Source files changed during capture. Check for changes again.');
  snapshot.git = { commit: stored.commit, tree: stored.tree, branch: stored.branch };
  if (previous) snapshot.sourceAvailability = captureSourceAvailability(previous, config);
  try { writeSourcingJson(path.join(snapshotDirectory(bundleDirectory, snapshot.id), 'snapshot.json'), snapshot); }
  catch (error) {
    const retained = state?.candidateId ? loadSourceSnapshotManifest(bundleDirectory, state.candidateId).git : previous?.git;
    if (retained) retainCandidateSourceTree(retained);
    throw error;
  }
  return snapshot;
}

export function snapshotSummary(snapshot: SourceSnapshot, acceptedAt?: string): SourceSnapshotSummary {
  return { id: snapshot.id, capturedAt: snapshot.capturedAt, fileCount: snapshot.fileCount,
    ...(snapshot.sources && { sourceNames: snapshot.sources.map(source => ({ id: source.id, name: source.name, ...(source.aliases?.length && { aliases: source.aliases }) })) }), ...(acceptedAt && { acceptedAt }) };
}

/** Convert retained history from its own captured graph, never from today's live library. */
async function migrateSourceSnapshots(bundleDirectory: string, state: SourcingState): Promise<SourcingState> {
  let migrated = false;
  let parent: string | undefined;
  const config = loadSourceBundleConfig(bundleDirectory);
  const ids = [...state.history.map(item => item.id), ...(state.candidateId ? [state.candidateId] : [])];
  for (const id of [...new Set(ids)]) {
    let snapshot = loadSourceSnapshot(bundleDirectory, id);
    const candidate = id === state.candidateId;
    if (!snapshot.git) {
      if (!snapshot.graph) throw new SourcingError('This legacy snapshot has no captured graph. Its original source material has been preserved because it cannot be safely narrowed.');
      const source = snapshotSourceRoot(bundleDirectory, id, snapshot);
      snapshot = scopeSourceSnapshot(snapshot, snapshot.graph);
      const stored = await storeSourceTree(source, snapshot.files, config.bundleGuid ?? path.basename(bundleDirectory), parent);
      if (sourceInventory(stored.files, snapshot.directories, snapshot.sources).digest !== snapshot.digest) throw new SourcingError('Retained source material changed during migration.');
      snapshot.git = { commit: stored.commit, tree: stored.tree, branch: stored.branch };
      // Publish the immutable reference before removing its former expanded representation.
      if (!candidate) retainAcceptedSourceTree(snapshot.git);
      writeSourcingJson(path.join(snapshotDirectory(bundleDirectory, id), 'snapshot.json'), snapshot);
      fs.rmSync(source, { recursive: true, force: true });
      migrated = true;
    }
    if (!candidate) parent = snapshot.git.commit;
  }
  const next: SourcingState = { ...state, storage: "git", history: state.history.map(item => snapshotSummary(loadSourceSnapshot(bundleDirectory, item.id), item.acceptedAt)) };
  if (JSON.stringify(next) !== JSON.stringify(state)) writeSourcingJson(sourcingStatePath(bundleDirectory), next);
  if (migrated) await commitChangesNative([sourcingRoot(bundleDirectory)], `migrate source snapshots for ${path.basename(bundleDirectory)}`, { configDir: getConfigDirectory() });
  return next;
}

/** Initial capture belongs to Sourcing/curation entry, never to generation. */
export async function initializeSourcing(bundleDirectory: string): Promise<SourcingState> {
  const initialized = loadSourcingState(bundleDirectory);
  if (initialized?.storage === "git") return initialized;
  if (initialized) return await withSourcingLock(bundleDirectory, () => migrateSourceSnapshots(bundleDirectory, initialized));
  return await withSourcingLock(bundleDirectory, async () => {
    const existing = loadSourcingState(bundleDirectory);
    if (existing) return await migrateSourceSnapshots(bundleDirectory, existing);
    const snapshot = await captureSourceSnapshot(bundleDirectory, { preserveTrackedContent: true });
    if (snapshot.git) retainAcceptedSourceTree(snapshot.git);
    const state: SourcingState = { version: 1, storage: "git", acceptedId: snapshot.id, history: [snapshotSummary(snapshot, new Date().toISOString())] };
    const configPath = path.join(bundleDirectory, 'config/bundle_node_config.yaml');
    const nodes = separateTrackingEvidence(bundleDirectory, loadSourceNodeConfigs(bundleDirectory));
    writeDurableDocument({ path: configPath, value: stringifyBundleNodeConfig(nodes), codec: textDocumentCodec });
    writeSourcingJson(sourcingStatePath(bundleDirectory), state);
    if (snapshot.graph) rememberReachableProvenance(bundleDirectory, snapshot, snapshot.graph, nodes);
    if (!path.basename(bundleDirectory).startsWith('.') && fs.existsSync(path.join(getConfigDirectory(), '.git'))) {
      await commitChangesNative([path.dirname(configPath), sourcingRoot(bundleDirectory)], `capture initial source snapshot for ${path.basename(bundleDirectory)}`, { configDir: getConfigDirectory() });
    }
    return state;
  });
}

export function verifySourceSnapshot(bundleDirectory: string, snapshot: SourceSnapshot): void {
  const material = inventory(snapshotSourceRoot(bundleDirectory, snapshot.id));
  const digest = snapshot.git ? sourceInventory(material.files, snapshot.directories, snapshot.sources).digest : material.digest;
  if (digest !== snapshot.digest) throw new SourcingError('The captured snapshot has changed on disk. Capture a new source update before accepting.');
}

interface AcceptanceJournal { state: SourcingState; nodeConfig: string; bundleConfig?: string; }

function acceptanceJournalPath(bundleDirectory: string): string { return path.join(sourcingRoot(bundleDirectory), 'acceptance-journal.json'); }

function recoverSourcingAcceptance(bundleDirectory: string): void {
  const filename = acceptanceJournalPath(bundleDirectory);
  if (!fs.existsSync(filename)) return;
  const journal = JSON.parse(fs.readFileSync(filename, 'utf8')) as AcceptanceJournal;
  if (!journal.state || typeof journal.nodeConfig !== 'string') throw new SourcingError('Invalid source acceptance recovery record');
  const accepted = loadSourceSnapshotManifest(bundleDirectory, journal.state.acceptedId);
  if (accepted.git) retainAcceptedSourceTree(accepted.git);
  writeSourcingJson(sourcingStatePath(bundleDirectory), journal.state);
  writeDurableDocument({ path: path.join(bundleDirectory, 'config/bundle_node_config.yaml'), value: journal.nodeConfig, codec: textDocumentCodec });
  if (journal.bundleConfig !== undefined) writeDurableDocument({ path: path.join(bundleDirectory, 'config/bundle_config.yaml'), value: journal.bundleConfig, codec: textDocumentCodec });
  fs.rmSync(filename);
}

/** No asynchronous work may occur between these writes; recovery restores both sides after interruption. */
export function installAcceptedSnapshot(bundleDirectory: string, previous: SourcingState, next: SourcingState, configs: BundleNodeConfig[], proposal?: SourceSnapshot['sourceProposal']): void {
  const configPath = path.join(bundleDirectory, 'config/bundle_node_config.yaml');
  const bundleConfigPath = path.join(bundleDirectory, 'config/bundle_config.yaml');
  const bundleConfig = fs.readFileSync(bundleConfigPath, 'utf8');
  writeSourcingJson(acceptanceJournalPath(bundleDirectory), { state: previous, nodeConfig: fs.readFileSync(configPath, 'utf8'), bundleConfig });
  try {
    writeDurableDocument({ path: configPath, value: stringifyBundleNodeConfig(configs), codec: textDocumentCodec });
    if (proposal) {
      const document = YAML.parseDocument(bundleConfig);
      if (proposal) {
        if (!document.has('sources')) {
          for (const key of ['generationOpenKnowledgeFormatIndexSourcePath', 'generationOpenKnowledgeFormatLogSourcePath']) {
            const value = document.get(key);
            if (typeof value === 'string' && value) document.set(key, sourceGraphPath(LEGACY_SOURCE_ID, value.replace(/^\//, '')));
          }
        }
        document.delete('sourceDirectory');
        document.set('sources', proposal.sources);
        if (proposal.sourceOutputLayout) document.set('sourceOutputLayout', proposal.sourceOutputLayout);
        document.set('entryBundleNodeId', proposal.entryBundleNodeId);
        document.set('defaultTraversalBundleNodeId', proposal.defaultTraversalBundleNodeId);
      }
      writeDurableDocument({ path: bundleConfigPath, value: document.toString(), codec: textDocumentCodec });
    }
    const accepted = loadSourceSnapshotManifest(bundleDirectory, next.acceptedId);
    if (accepted.git) retainAcceptedSourceTree(accepted.git);
    writeSourcingJson(sourcingStatePath(bundleDirectory), next);
    fs.rmSync(acceptanceJournalPath(bundleDirectory));
  } catch (error) { recoverSourcingAcceptance(bundleDirectory); throw error; }
}

import type { ParticipatesIn, sourceSnapshot } from '../../../../../concepts/index.js';
export type SourceCaptureMeadowConceptParticipations = [ParticipatesIn<typeof sourceSnapshot, "capture", typeof captureSourceSnapshot>];

// Keyed by the cached native result, so an entry lives exactly as long as that result.
const reviewGraphs = new WeakMap<WorkingGraphRustOutput, WorkingGraphRustOutput>();

function freezeGraphRecords(graph: WorkingGraphRustOutput): WorkingGraphRustOutput {
  graph.nodes.forEach(node => Object.freeze(node));
  graph.edges.forEach(edge => Object.freeze(edge));
  for (const value of Object.values(graph)) if (value && typeof value === 'object') Object.freeze(value);
  return Object.freeze(graph);
}

/**
 * A retained snapshot's traversal for read-only review. Reviews of the same inputs share
 * it, so its records are frozen, and it carries no page bodies: add them with
 * withSnapshotBodies to the nodes a review returns.
 */
export async function reviewSnapshotGraph(bundleDirectory: string, snapshot: SourceSnapshot, context?: { config: BundleConfig; nodes: BundleNodeConfig[] }): Promise<WorkingGraphRustOutput | undefined> {
  const config = context?.config ?? loadSourceBundleConfig(bundleDirectory);
  const nodes = context?.nodes ?? loadSourceNodeConfigs(bundleDirectory);
  if (missingSnapshotRoles(snapshot, config, nodes).length) return undefined;
  const { graph } = await traverseSnapshot(bundleDirectory, snapshot, nodes, 0, false, config);
  let decoded = reviewGraphs.get(graph);
  if (!decoded) {
    decoded = freezeGraphRecords(decodeWorkingGraphKeys(graph));
    reviewGraphs.set(graph, decoded);
  }
  return decoded;
}

/** Copies of review graph nodes with the captured page bodies a full traversal includes. */
export function withSnapshotBodies(bundleDirectory: string, snapshot: SourceSnapshot, nodes: WorkingGraphRustOutput['nodes']): WorkingGraphRustOutput['nodes'] {
  const copies = nodes.map(node => ({ ...node }));
  if (!snapshot.transientSourceRoot) hydrateSnapshotNodeContents(snapshotSourceRoot(bundleDirectory, snapshot.id, snapshot), snapshot, copies);
  return copies;
}

/** Missing role sources remain reviewable; all other traversal failures are surfaced. */
export async function availableSnapshotGraph(bundleDirectory: string, snapshot: SourceSnapshot, frontierDepth = 1, context?: { config: BundleConfig; nodes: BundleNodeConfig[] }): Promise<WorkingGraphRustOutput | undefined> {
  const config = context?.config ?? loadSourceBundleConfig(bundleDirectory);
  const nodes = context?.nodes ?? loadSourceNodeConfigs(bundleDirectory);
  if (missingSnapshotRoles(snapshot, config, nodes).length) return undefined;
  return await snapshotGraph(bundleDirectory, snapshot, nodes, frontierDepth, false, config);
}

/** Collection members are required source roles too; the graph root always represents the empty folder locator. */
export function missingSnapshotRoles(snapshot: SourceSnapshot, config: BundleConfig, nodes: BundleNodeConfig[]): BundleNodeConfig[] {
  const roles = new Set([config.entryBundleNodeId, config.defaultTraversalBundleNodeId]);
  for (const node of nodes) if (roles.has(node.bundleNodeId) && node.bundleNodeKind === 'collection') {
    for (const member of node.memberBundleNodeIds) roles.add(member);
  }
  return nodes.filter(node => roles.has(node.bundleNodeId) && (
    node.bundleNodeKind === 'file' ? !snapshot.files[snapshotFilePath(snapshot, node)]
      : node.bundleNodeKind === 'folder' && Boolean(snapshotFilePath(snapshot, node)) && !snapshot.directories.includes(snapshotFilePath(snapshot, node))
  ));
}

const graphNodeIndexes = new WeakMap<WorkingGraphRustOutput['nodes'], Map<string, WorkingGraphRustOutput['nodes'][number]>>();

/** The first graph node with a key, as a search in graph order finds it, through an index built once per graph. */
export function graphNodeByKey(graph: Pick<WorkingGraphRustOutput, 'nodes'> | undefined, key: string): WorkingGraphRustOutput['nodes'][number] | undefined {
  if (!graph) return undefined;
  let index = graphNodeIndexes.get(graph.nodes);
  if (!index) {
    index = new Map();
    for (const node of graph.nodes) if (!index.has(node.bundleNodeKey)) index.set(node.bundleNodeKey, node);
    graphNodeIndexes.set(graph.nodes, index);
  }
  return index.get(key);
}

export function rememberReachableProvenance(bundleDirectory: string, snapshot: SourceSnapshot, graph: NonNullable<SourceSnapshot['graph']>, configs: BundleNodeConfig[]): void {
  const records = loadTrackingRecords(bundleDirectory);
  const nodes = new Map<string, (typeof graph.nodes)[number]>();
  // Keep the first node for each identity, as a search in graph order would.
  for (const node of graph.nodes) if (node.bundleNodeId && !nodes.has(node.bundleNodeId)) nodes.set(node.bundleNodeId, node);
  for (const config of configs) {
    const node = nodes.get(config.bundleNodeId);
    if (!node || node.isFrontierNode) continue;
    const route = [...node.path];
    if (route.at(-1) !== node.bundleNodeKey) route.push(node.bundleNodeKey);
    records[config.bundleNodeId] = { ...records[config.bundleNodeId], lastReachable: { keyEncodingVersion: 1, path: snapshotFilePath(snapshot, config), snapshotId: snapshot.id, route } };
  }
  saveTrackingRecords(bundleDirectory, records);
}

import { decodeWorkingGraphKeys } from '../bundle-graph/workingGraphKeyCodec.js';

import { serializeBundleNodeKey, bundleNodeKeyFromConfig } from '../../../../../shared_code/utils/bundleNodeKey.js';
