import { loadToolingConfig, resolveArtifactRun } from '../../../../shared_code/shared_dev/toolingConfig.ts';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { createHash } from 'node:crypto';
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import type { Express } from 'express';
import type { Config as TailwindConfig } from 'tailwindcss';
import { exportResourceKey, type SpecRunExport, type BrowserAppCheckpointEntry } from '../staticExport.ts';
import type { ReviewData } from '../scenarioReviews.ts';
import { GitWebsiteExport } from './gitWebsiteExport.ts';
import { readRunOrigin } from './runOrigin.ts';
import { buildBrowserApp } from './browserBuild.ts';
import { CheckpointWebsiteExport } from './checkpointWebsiteExport.ts';
import type { ChangeSetSummary, ChangeSetView } from './changeSets.ts';
import { changeSetName } from '../changeSetName.ts';

export interface ExportOptions { runIds: string[];
  /** Saved Change Sets to package; each one's Before and After runs must be among runIds. */
  changeSetIds?: string[]; output: string; artifactsRoot: string; callouts?: boolean; refreshFrom?: string; capturedOnly?: boolean;
  /** Publication always sets this explicitly. A prebuilt app is only for local exports of legacy runs. */
  includeBrowserApp?: boolean;
  browserApp?: string; onProgress?: (message: string) => void;
  /** Called before the first scenario and after each captured scenario, across all selected runs. */
  onScenarioCaptured?: (done: number, total: number) => void }
const VIEWER_ROOT = path.resolve(import.meta.dirname, '../..');
const HELP = `Export selected Meadow spec runs as an interactive static website.

Usage: npm run export:website -- --run RUN_ID [--run RUN_ID ...] [--change-set ID ...] --out DIRECTORY
       [--artifacts-root DIRECTORY] [--callouts]
       npm run export:website -- --refresh-viewer EXPORT_DIRECTORY --out DIRECTORY [--callouts]

--run              A completed run in the artifacts root's current/ directory; repeat to select several.
--change-set       A saved Change Set; its Before and After runs are included automatically.
--out              A new output directory. Existing directories are never overwritten.
--artifacts-root   Defaults to the configured artifact root.
--include-browser-app  Build each run's captured app for its checkpoints.
--browser-app      Prebuilt directory for local exports of runs without source snapshots.
--callouts         Enable URL-only annotation tools in this exported demonstration.
--refresh-viewer   Rebuild an existing export's viewer, preserving its captured evidence.

Serve the output directory with any ordinary static file server. No report API or URL rewrite rules are required.
`;

export function parseExportArguments(args: string[], defaultArtifactsRoot: string): ExportOptions | null {
  if (args.includes('--help') || args.includes('-h')) return null;
  const options: ExportOptions = { runIds: [], output: '', artifactsRoot: defaultArtifactsRoot };
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--include-browser-app') { options.includeBrowserApp = true; continue; }
    if (flag === '--callouts') { options.callouts = true; continue; }
    if (!['--run', '--change-set', '--out', '--artifacts-root', '--refresh-viewer', '--browser-app'].includes(flag)) throw new Error(`Unknown argument: ${flag}`);
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    if (flag === '--run') options.runIds.push(value);
    else if (flag === '--change-set') (options.changeSetIds ??= []).push(value);
    else if (flag === '--out') options.output = path.resolve(value);
    else if (flag === '--refresh-viewer') options.refreshFrom = path.resolve(value);
    else if (flag === '--browser-app') options.browserApp = path.resolve(value);
    else options.artifactsRoot = path.resolve(value);
  }
  options.runIds = [...new Set(options.runIds)];
  if (options.changeSetIds) options.changeSetIds = [...new Set(options.changeSetIds)];
  if (options.refreshFrom && (options.runIds.length || options.changeSetIds?.length)) throw new Error('--refresh-viewer preserves run selection; do not combine it with --run or --change-set.');
  if ((!options.runIds.length && !options.changeSetIds?.length && !options.refreshFrom) || !options.output) throw new Error('--run or --change-set (or --refresh-viewer) and --out are required. Use --help for usage.');
  return options;
}

export const exportWebsiteHelp = HELP;

/** Resolve all browsing APIs with the real viewer's readers, once, at export time. */
export async function exportWebsite(app: Express, options: ExportOptions, buildClient?: (directory: string) => Promise<void>): Promise<SpecRunExport> {
  const changeSetIds = [...new Set(options.changeSetIds ?? [])];
  if (!options.runIds.length && !changeSetIds.length) throw new Error('Select at least one run or Change Set.');
  const config = { ...loadToolingConfig(), artifactsRoot: options.artifactsRoot };
  const runDirectory = (id: string) => resolveArtifactRun(id, config)?.directory ?? path.join(options.artifactsRoot, 'current', id);
  if (existsSync(options.output)) throw new Error(`Output already exists: ${options.output}`);
  let scenarioTotal = 0;
  for (const runId of options.runIds) {
    if (!/^[A-Za-z0-9_-]+$/.test(runId)) throw new Error(`Invalid run ID: ${runId}`);
    const directory = runDirectory(runId);
    if (!existsSync(directory) || !statSync(directory).isDirectory()) throw new Error(`Run not found: ${runId}`);
    const scenarios = readdirSync(directory).filter(name => !name.startsWith('__') && statSync(path.join(directory, name)).isDirectory());
    if (!scenarios.length || scenarios.some(slug => !existsSync(path.join(directory, slug, 'manifest.json')))) throw new Error(`Run has no complete assembled evidence: ${runId}`);
    scenarioTotal += scenarios.length;
  }
  mkdirSync(path.dirname(options.output), { recursive: true });
  const staging = mkdtempSync(path.join(path.dirname(options.output), '.meadow-export-'));
  const bundle: SpecRunExport = { version: 1, ...(options.callouts ? { features: { callouts: true } } : {}), runIds: [...options.runIds], ...(changeSetIds.length ? { changeSetIds } : {}), exportedAt: new Date().toISOString(), viewerRevision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: VIEWER_ROOT, encoding: 'utf8' }).trim(), viewerUncommitted: Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: VIEWER_ROOT, encoding: 'utf8' }).trim()), resources: {} };
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not open export reader.');
  const origin = `http://127.0.0.1:${address.port}`;
  mkdirSync(path.join(staging, 'data'));
  const gitWebsite = new GitWebsiteExport(staging);
  const save = (url: string, body: unknown) => {
    const key = exportResourceKey(url);
    const file = `data/${createHash('sha256').update(key).digest('hex')}.json`;
    writeFileSync(path.join(staging, file), JSON.stringify(body));
    bundle.resources[key] = { file, status: 200, contentType: 'application/json' };
  };
  const capture = async <T = unknown>(url: string, required = true): Promise<T | undefined> => {
    const key = exportResourceKey(url);
    if (!bundle.resources[key]) {
      const response = await fetch(origin + url);
      if (response.status >= 500 || (required && !response.ok)) throw new Error(`Cannot export ${url}: HTTP ${response.status} ${await response.text()}`);
      const contentType = response.headers.get('content-type') ?? 'application/octet-stream';
      const extension = contentType.includes('video/') ? 'webm' : contentType.includes('image/png') ? 'png' : 'json';
      const file = `data/${createHash('sha256').update(key).digest('hex')}.${extension}`;
      if (response.body) await pipeline(Readable.fromWeb(response.body as NodeReadableStream), createWriteStream(path.join(staging, file)));
      else writeFileSync(path.join(staging, file), '');
      bundle.resources[key] = { file, status: response.status, contentType };
    }
    const resource = bundle.resources[key];
    return resource.status === 200 && resource.contentType.includes('application/json')
      ? JSON.parse(readFileSync(path.join(staging, resource.file), 'utf8')) as T : undefined;
  };
  const encode = encodeURIComponent;
  interface Commit { commitHash: string }
  interface BranchData { branches: string[]; revisions: { commitHash: string; parentHash?: string }[] }
  try {
    // Validate Change Set dependencies before capturing any evidence.
    const savedChangeSets = changeSetIds.length ? (await (await fetch(origin + '/api/change-sets')).json() as { changeSets: ChangeSetSummary[] }).changeSets : [];
    const changeSets = changeSetIds.map(id => {
      const changeSet = savedChangeSets.find(item => item.id === id);
      if (!changeSet) throw new Error(`Change Set not found: ${id}`);
      if (changeSet.unavailable) throw new Error(`Change Set "${changeSetName(changeSet)}" is unavailable: ${changeSet.unavailable}`);
      for (const runId of [changeSet.beforeRunId, changeSet.afterRunId]) if (!options.runIds.includes(runId)) throw new Error(`Change Set "${changeSetName(changeSet)}" requires run ${runId}; include it.`);
      return changeSet;
    });
    const runs = await capture<{ runId: string }[]>('/api/runs');
    const selectedRuns = runs!.filter(run => options.runIds.includes(run.runId));
    if (selectedRuns.length !== options.runIds.length) throw new Error('Selected runs are not visible to the export reader.');
    save('/api/runs', selectedRuns);
    save('/api/tools', { tools: [] });
    save('/api/agent-runs', []);
    save('/api/scenario-reviews', { version: 1, reviews: [], events: [] });
    const boundaries = options.capturedOnly ? { entries: [] } : await capture<{ entries: { id: string }[] }>('/api/boundaries');
    if (options.capturedOnly) save('/api/boundaries', boundaries);
    const captureDocuments = async (runId?: string) => {
      const selectedRun = runId || (options.capturedOnly ? options.runIds[0] : undefined);
      const query = selectedRun ? `?run=${encode(selectedRun)}` : '';
      const catalog = await capture<{ documents: { id: string }[]; provenance?: string }>(`/api/documents${query}`);
      if (options.capturedOnly && catalog?.provenance !== 'captured') throw new Error('Captured documentation is required for publication.');
      if (!runId && options.capturedOnly) save('/api/documents', catalog);
      for (const endpoint of ['concepts', 'bundle-docs', 'app-areas']) {
        const data = await capture(`/api/${endpoint}${query}`);
        if (!runId && options.capturedOnly) save(`/api/${endpoint}`, data);
      }
      const allConcepts = await capture(`/api/concepts?all=true${selectedRun ? `&run=${encode(selectedRun)}` : ''}`);
      if (!runId && options.capturedOnly) save('/api/concepts?all=true', allConcepts);
      for (const doc of [...catalog!.documents, ...boundaries!.entries]) {
        const url = `/api/concepts/${encode(doc.id)}${query}`;
        const detail = await capture<{ code?: unknown; implementations?: { file: string; line: number; role: string }[] }>(url);
        if (options.capturedOnly && detail) { delete detail.code; detail.implementations = []; save(url, detail); if (!runId) save(`/api/concepts/${encode(doc.id)}`, detail); }
        for (const entry of detail?.implementations ?? []) {
          const query = new URLSearchParams({ file: entry.file, line: String(entry.line), role: entry.role });
          await capture(`/api/concepts/${encode(doc.id)}/implementation?${query}`);
        }
      }
    };
    await captureDocuments();
    let scenariosCaptured = 0;
    options.onScenarioCaptured?.(0, scenarioTotal);
    for (const runId of options.runIds) {
      options.onProgress?.(`Capturing run ${runId}`);
      const scenarios = await capture<{ scenarios: { slug: string }[] }>(`/api/runs/${encode(runId)}`);
      await capture(`/api/runs/${encode(runId)}/health`);
      await capture(`/api/${encode(runId)}/notes`, false);
      await captureDocuments(runId);
      for (const { slug } of scenarios!.scenarios) {
        options.onProgress?.(`Capturing ${slug}`);
        const api = `/api/${encode(runId)}/${encode(slug)}`;
        const manifest = await capture<{ keyFrames?: { filename: string }[] }>(`${api}/manifest`);
        await capture(`${api}/documentation`);
        const source = await capture<{ fixtures?: { name: string }[] }>(`${api}/test-source`);
        for (const fixture of source?.fixtures ?? []) await capture(`${api}/test-source-fixture/${encode(fixture.name)}`, false);
        await capture(`${api}/backend-telemetry`);
        await capture(`${api}/video.webm`, false);
        for (const frame of manifest?.keyFrames ?? []) await capture(`${api}/keyframe-file/${encode(frame.filename)}`);
        const commits = await capture<Commit[]>(`${api}/home-commits`);
        const branches = await capture<BranchData>(`${api}/git-branches`);
        const hashes = new Set(commits?.map(commit => commit.commitHash));
        for (const branch of branches?.branches ?? []) {
          const history = await capture<BranchData>(`${api}/git-branches?branch=${encode(branch)}`);
          for (const revision of history?.revisions ?? []) { hashes.add(revision.commitHash); if (revision.parentHash) hashes.add(revision.parentHash); }
        }
        for (const hash of hashes) {
          const tree = gitWebsite.exportRevision(path.join(runDirectory(runId), slug, 'meadowHome-state-repo'), hash);
          save(`${api}/home-commit/${hash}`, tree.paths);
          (bundle.gitFileTrees ??= {})[`${api}/home-commit/${hash}`] = tree.file;
        }
        const repos = await capture<{ name: string; pathPrefix?: string }[]>(`${api}/state-repos`);
        for (const repo of repos ?? []) {
          const revisions = await capture<Commit[]>(`${api}/state-commits/${encode(repo.name)}`);
          for (const revision of revisions ?? []) save(`${api}/state-commit/${encode(repo.name)}/${revision.commitHash}`,
            gitWebsite.revisionContents(path.join(runDirectory(runId), slug, repo.name), revision.commitHash, repo.pathPrefix ?? '', true));
        }
        const minio = await capture<Commit[]>(`${api}/minio-commits`);
        for (const revision of minio ?? []) save(`${api}/minio-commit/${revision.commitHash}`,
          gitWebsite.revisionContents(path.join(runDirectory(runId), slug, 'minio-state-repo'), revision.commitHash, 'objects/'));
        const uncommitted = await capture<{ path: string }[]>(`${api}/uncommitted`);
        for (const entry of uncommitted ?? []) await capture(`${api}/uncommitted-file/${encode(entry.path)}`, false);
        scenariosCaptured++;
        options.onScenarioCaptured?.(scenariosCaptured, Math.max(scenarioTotal, scenariosCaptured));
      }
    }
    // Comparisons are generated now with the current reporting code, then frozen in the website.
    save('/api/change-sets', { changeSets });
    for (const changeSet of changeSets) {
      options.onProgress?.(`Comparing ${changeSetName(changeSet)}`);
      const view = await capture<ChangeSetView>(`/api/change-sets/${encode(changeSet.id)}`);
      if (!view?.comparison || view.error) throw new Error(`Change Set "${changeSetName(changeSet)}" could not be compared: ${view?.error ?? 'no comparison'}`);
      for (const item of view.comparison.items) {
        if (['added', 'removed', 'modified'].includes(item.status) && (item.before?.viewable || item.after?.viewable)) await capture(`/api/change-sets/${encode(changeSet.id)}/items/${encode(item.changeId)}`);
      }
    }
    // Review history is scoped to the exported runs, never the whole workstation.
    const reviews = await fetch(origin + '/api/scenario-reviews').then(response => response.json()) as ReviewData;
    const events = reviews.events.filter(event => options.runIds.includes(event.runId));
    const reviewIds = new Set(events.map(event => event.reviewId));
    save('/api/scenario-reviews', { ...reviews, events, reviews: reviews.reviews.filter(review => reviewIds.has(review.id)) });
    const legacyApp = options.includeBrowserApp === undefined ? options.browserApp ?? process.env.MEADOW_BROWSER_APP_DIR : undefined;
    if (options.includeBrowserApp || legacyApp) {
      const exporter = new CheckpointWebsiteExport(staging);
      const checkpoints: Record<string, BrowserAppCheckpointEntry> = {};
      const entriesByRun: Record<string, string> = {};
      const built = new Set<string>();
      for (const runId of options.runIds) {
        const dir = runDirectory(runId);
        const commit = readRunOrigin(dir)?.sourceCommit;
        if (!commit && !legacyApp) {
          options.onProgress?.(`Run ${runId} predates source capture. Sharing evidence without browser launch.`);
          continue;
        }
        const packets: Record<string, BrowserAppCheckpointEntry> = {};
        for (const slug of readdirSync(dir)) {
          if (slug.startsWith('__') || !statSync(path.join(dir, slug)).isDirectory()) continue;
          Object.assign(packets, exporter.exportScenario(runId, slug, path.join(dir, slug)));
        }
        if (!Object.keys(packets).length) continue;
        const folder = `browser-app/${commit ?? 'legacy'}`;
        if (!built.has(folder)) {
          const destination = path.join(staging, folder);
          if (commit) {
            options.onProgress?.(`Building the browser app for ${runId} from ${commit}`);
            try { buildBrowserApp(commit, destination); }
            catch (error) { throw new Error(`Cannot build ${runId} from snapshot ${commit}. ${error instanceof Error ? error.message : error}`); }
          } else if (legacyApp) {
            if (!existsSync(path.join(legacyApp, 'sw.js'))) throw new Error(`Browser app directory does not contain a built sw.js: ${legacyApp}`);
            cpSync(legacyApp, destination, { recursive: true });
          }
          built.add(folder);
        }
        entriesByRun[runId] = `${folder}/index.html`;
        Object.assign(checkpoints, packets);
      }
      if (built.size) bundle.browserApp = { entriesByRun, checkpoints };
    }
    await buildWebsiteClient(staging, buildClient);
    const indexPath = path.join(staging, 'index.html');
    const serialized = JSON.stringify(bundle).replace(/</g, '\\u003c');
    writeFileSync(indexPath, readFileSync(indexPath, 'utf8').replace('<head>', `<head><script>window.__MEADOW_SPEC_RUN_EXPORT__=${serialized};</script>`));
    writeFileSync(path.join(staging, 'export-manifest.json'), JSON.stringify(bundle, null, 2));
    renameSync(staging, options.output);
    return bundle;
  } finally {
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
  }
}

async function buildWebsiteClient(staging: string, buildClient?: (directory: string) => Promise<void>) {
    if (buildClient) await buildClient(staging);
    else {
      const [{ build }, { default: tailwind }, { default: autoprefixer }] = await Promise.all([
        import('vite'), import('tailwindcss'), import('autoprefixer'),
      ]);
      const theme: TailwindConfig = (await import(pathToFileURL(path.join(VIEWER_ROOT, 'tailwind.config.js')).href)).default;
      const content = Array.isArray(theme.content) ? theme.content : theme.content.files;
      // Tailwind otherwise resolves its config and globs from the caller's cwd.
      // Exporting from the E2E CLI must build the same CSS as the local viewer.
      await build({ root: VIEWER_ROOT, base: './',
        css: { postcss: { plugins: [tailwind({ ...theme, content: content.map(entry => typeof entry === 'string' ? path.resolve(VIEWER_ROOT, entry) : entry) }), autoprefixer()] } },
        build: { outDir: staging, emptyOutDir: false },
      });
    }
}

/** Upgrade presentation without recapturing a run or loading current workstation documentation. */
export async function refreshWebsite(options: ExportOptions, buildClient?: (directory: string) => Promise<void>): Promise<SpecRunExport> {
  if (!options.refreshFrom) throw new Error('--refresh-viewer is required');
  if (existsSync(options.output)) throw new Error(`Output already exists: ${options.output}`);
  const source = options.refreshFrom;
  const bundle = JSON.parse(readFileSync(path.join(source, 'export-manifest.json'), 'utf8')) as SpecRunExport;
  if (bundle.version !== 1 || !Array.isArray(bundle.runIds) || !bundle.runIds.length || !bundle.resources) throw new Error('Not a complete spec run website export');
  const checkFiles = (directory: string): void => { for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('Export inputs must not contain symbolic links');
    if (entry.isDirectory()) checkFiles(path.join(directory, entry.name));
  } }; checkFiles(source);
  for (const resource of Object.values(bundle.resources)) {
    const file = path.resolve(source, resource.file);
    if (!file.startsWith(path.resolve(source) + path.sep) || !existsSync(file)) throw new Error(`Missing exported resource: ${resource.file}`);
  }
  mkdirSync(path.dirname(options.output), { recursive: true });
  const staging = mkdtempSync(path.join(path.dirname(options.output), '.meadow-export-'));
  try {
    cpSync(source, staging, { recursive: true });
    await buildWebsiteClient(staging, buildClient);
    bundle.features = options.callouts ? { callouts: true } : undefined;
    bundle.viewerRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: VIEWER_ROOT, encoding: 'utf8' }).trim();
    bundle.viewerUncommitted = Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: VIEWER_ROOT, encoding: 'utf8' }).trim());
    const index = path.join(staging, 'index.html');
    writeFileSync(index, readFileSync(index, 'utf8').replace('<head>', `<head><script>window.__MEADOW_SPEC_RUN_EXPORT__=${JSON.stringify(bundle).replace(/</g, '\\u003c')};</script>`));
    writeFileSync(path.join(staging, 'export-manifest.json'), JSON.stringify(bundle, null, 2));
    renameSync(staging, options.output); return bundle;
  } finally { if (existsSync(staging)) rmSync(staging, { recursive: true, force: true }); }
}
