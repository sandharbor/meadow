import { loadToolingConfig, resolveArtifactRun } from '../../../../shared_code/shared_dev/toolingConfig.ts';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { createHash } from 'node:crypto';
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, fork } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import type { Express } from 'express';
import type { Config as TailwindConfig } from 'tailwindcss';
import { exportResourceKey, type SpecRunExport } from '../staticExport.ts';
import type { ReviewData } from '../scenarioReviews.ts';
import { GitWebsiteExport } from './gitWebsiteExport.ts';
import { interactiveExport, type ExportRun } from './interactiveExport.ts';
import type { ChangeSetSummary, ChangeSetView } from './changeSets.ts';
import { changeSetName } from '../changeSetName.ts';

export interface ExportOptions { runIds: string[];
  /** Saved Change Sets to package; each one's Before and After runs must be among runIds. */
  changeSetIds?: string[]; output: string; artifactsRoot: string; callouts?: boolean; refreshFrom?: string; capturedOnly?: boolean;
  /** Publication always sets this explicitly. A prebuilt app is only for local exports of legacy runs. */
  includeBrowserApp?: boolean;
  onFilesReady?: (root: string, files: string[]) => void;
  onDirectoryReady?: (root: string, folder: string) => void;
  onTask?: (name: string, done: number, total: number) => void;
  /** The publication worker owns a private, temporary output until all uploads finish. */
  privateOutput?: boolean;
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
export async function exportWebsite(app: Express | undefined, options: ExportOptions, buildClient?: (directory: string) => Promise<void>): Promise<SpecRunExport> {
  const changeSetIds = [...new Set(options.changeSetIds ?? [])];
  if (!options.runIds.length && !changeSetIds.length) throw new Error('Select at least one run or Change Set.');
  const config = { ...loadToolingConfig(), artifactsRoot: options.artifactsRoot };
  const runDirectory = (id: string) => resolveArtifactRun(id, config)?.directory ?? path.join(options.artifactsRoot, 'current', id);
  if (existsSync(options.output)) throw new Error(`Output already exists: ${options.output}`);
  const runsToExport: ExportRun[] = [];
  let scenarioTotal = 0;
  for (const runId of options.runIds) {
    if (!/^[A-Za-z0-9_-]+$/.test(runId)) throw new Error(`Invalid run ID: ${runId}`);
    const directory = runDirectory(runId);
    if (!existsSync(directory) || !statSync(directory).isDirectory()) throw new Error(`Run not found: ${runId}`);
    const scenarios = readdirSync(directory).filter(name => !name.startsWith('__') && statSync(path.join(directory, name)).isDirectory());
    if (!scenarios.length || scenarios.some(slug => !existsSync(path.join(directory, slug, 'manifest.json')))) throw new Error(`Run has no complete assembled evidence: ${runId}`);
    runsToExport.push({ runId, directory, scenarios });
    scenarioTotal += scenarios.length;
  }
  mkdirSync(path.dirname(options.output), { recursive: true });
  const staging = options.privateOutput ? options.output : mkdtempSync(path.join(path.dirname(options.output), '.meadow-export-'));
  if (options.privateOutput) mkdirSync(staging);
  const bundle: SpecRunExport = { version: 1, ...(options.callouts ? { features: { callouts: true } } : {}), runIds: [...options.runIds], ...(changeSetIds.length ? { changeSetIds } : {}), exportedAt: new Date().toISOString(), viewerRevision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: VIEWER_ROOT, encoding: 'utf8' }).trim(), viewerUncommitted: Boolean(execFileSync('git', ['status', '--porcelain'], { cwd: VIEWER_ROOT, encoding: 'utf8' }).trim()), resources: {} };
  const background: Promise<void>[] = [];
  let failure: unknown;
  const start = (work: Promise<void>) => background.push(work.catch(error => { failure ??= error; }));
  let server: ReturnType<Express['listen']> | undefined;
  try {
    start(interactiveExport(options, staging, runsToExport).then(browserApp => {
      if (browserApp) bundle.browserApp = browserApp;
    }));
    options.onScenarioCaptured?.(0, scenarioTotal);
    const reader = app ?? (await import('./index.ts')).app;
    server = reader.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => { server!.once('listening', resolve); server!.once('error', reject); });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Could not open export reader.');
    const origin = `http://127.0.0.1:${address.port}`;
    mkdirSync(path.join(staging, 'data'));
    const gitWebsite = new GitWebsiteExport(staging);
    const pending = new Set<string>();
    const save = (url: string, body: unknown) => {
      const key = exportResourceKey(url);
      const file = `data/${createHash('sha256').update(key).digest('hex')}.json`;
      writeFileSync(path.join(staging, file), JSON.stringify(body));
      pending.add(file);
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
        pending.add(file);
        bundle.resources[key] = { file, status: response.status, contentType };
      }
      const resource = bundle.resources[key];
      return resource.status === 200 && resource.contentType.includes('application/json')
        ? JSON.parse(readFileSync(path.join(staging, resource.file), 'utf8')) as T : undefined;
    };
    const encode = encodeURIComponent;
    interface Commit { commitHash: string }
    interface BranchData { branches: string[]; revisions: { commitHash: string; parentHash?: string }[] }
    // Validate Change Set dependencies before capturing any evidence.
    const savedChangeSets = changeSetIds.length ? (await (await fetch(origin + '/api/change-sets')).json() as { changeSets: ChangeSetSummary[] }).changeSets : [];
    const changeSets = changeSetIds.map(id => {
      const changeSet = savedChangeSets.find(item => item.id === id);
      if (!changeSet) throw new Error(`Change Set not found: ${id}`);
      if (changeSet.unavailable) throw new Error(`Change Set "${changeSetName(changeSet)}" is unavailable: ${changeSet.unavailable}`);
      for (const runId of [changeSet.beforeRunId, changeSet.afterRunId]) if (!options.runIds.includes(runId)) throw new Error(`Change Set "${changeSetName(changeSet)}" requires run ${runId}; include it.`);
      return changeSet;
    });
    const list = await fetch(origin + '/api/runs?selected=' + options.runIds.join(','));
    if (!list.ok) throw new Error(`Cannot export /api/runs: HTTP ${list.status}`);
    const runs = await list.json() as { runId: string }[];
    const selectedRuns = runs.filter(run => options.runIds.includes(run.runId));
    if (selectedRuns.length !== options.runIds.length) throw new Error('Selected runs are not visible to the export reader.');
    options.onTask?.('Report viewer', 0, 1);
    const viewer = options.privateOutput ? buildViewerInWorker(staging) : buildWebsiteClient(staging, buildClient);
    start(viewer.then(() => {
      if (existsSync(path.join(staging, 'assets'))) options.onDirectoryReady?.(staging, 'assets');
      options.onTask?.('Report viewer', 1, 1);
    }));
    save('/api/runs', selectedRuns);
    save('/api/tools', { tools: [] });
    save('/api/agent-runs', []);
    save('/api/scenario-reviews', { version: 1, reviews: [], events: [] });
    const boundaries = options.capturedOnly ? { entries: [] } : await capture<{ entries: { id: string }[] }>('/api/boundaries');
    if (options.capturedOnly) save('/api/boundaries', boundaries);
    const alias = (url: string, captured: string) => {
      bundle.resources[exportResourceKey(url)] = { ...bundle.resources[exportResourceKey(captured)], contentType: 'application/json' };
    };
    const captureDocuments = async (runId?: string) => {
      const selectedRun = runId || (options.capturedOnly ? options.runIds[0] : undefined);
      const query = selectedRun ? `?run=${encode(selectedRun)}` : '';
      const catalog = await capture<{ documents: { id: string }[]; provenance?: string }>(`/api/documents${query}`);
      if (options.capturedOnly && catalog?.provenance !== 'captured') throw new Error('Captured documentation is required for publication.');
      if (!runId && options.capturedOnly) alias('/api/documents', `/api/documents${query}`);
      for (const endpoint of ['concepts', 'bundle-docs', 'app-areas']) {
        await capture(`/api/${endpoint}${query}`);
        if (!runId && options.capturedOnly) alias(`/api/${endpoint}`, `/api/${endpoint}${query}`);
      }
      const allConcepts = `/api/concepts?all=true${selectedRun ? `&run=${encode(selectedRun)}` : ''}`;
      await capture(allConcepts);
      if (!runId && options.capturedOnly) alias('/api/concepts?all=true', allConcepts);
      for (const doc of [...catalog!.documents, ...boundaries!.entries]) {
        const url = `/api/concepts/${encode(doc.id)}${query}`;
        const detail = await capture<{ code?: unknown; implementations?: { file: string; line: number; role: string }[] }>(url);
        if (options.capturedOnly && detail) { delete detail.code; detail.implementations = []; save(url, detail); if (!runId) alias(`/api/concepts/${encode(doc.id)}`, url); }
        for (const entry of detail?.implementations ?? []) {
          const query = new URLSearchParams({ file: entry.file, line: String(entry.line), role: entry.role });
          await capture(`/api/concepts/${encode(doc.id)}/implementation?${query}`);
        }
      }
    };
    await captureDocuments();
    // Wait for the selected run list and stripped concept details before releasing any API responses.
    const reviewFile = bundle.resources['/api/scenario-reviews'].file;
    pending.delete(reviewFile);
    const flush = () => {
      options.onFilesReady?.(staging, [...pending, ...gitWebsite.written.splice(0)]);
      pending.clear();
    };
    flush();
    let scenariosCaptured = 0;
    for (const runId of options.runIds) {
      options.onProgress?.(`Capturing run ${runId}`);
      const scenarios = await capture<{ scenarios: { slug: string }[] }>(`/api/runs/${encode(runId)}`);
      await capture(`/api/runs/${encode(runId)}/health`);
      await capture(`/api/${encode(runId)}/notes`, false);
      if (!options.capturedOnly || runId !== options.runIds[0]) await captureDocuments(runId);
      for (const { slug } of scenarios!.scenarios) {
        if (failure) throw failure;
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
        flush();
        scenariosCaptured++;
        options.onScenarioCaptured?.(scenariosCaptured, Math.max(scenarioTotal, scenariosCaptured));
      }
    }
    // Comparisons are generated now with the current reporting code, then frozen in the website.
    save('/api/change-sets', { changeSets });
    let compared = 0;
    if (changeSets.length) options.onTask?.('Change Set comparisons', 0, changeSets.length);
    for (const changeSet of changeSets) {
      options.onProgress?.(`Comparing ${changeSetName(changeSet)}`);
      const view = await capture<ChangeSetView>(`/api/change-sets/${encode(changeSet.id)}`);
      if (!view?.comparison || view.error) throw new Error(`Change Set "${changeSetName(changeSet)}" could not be compared: ${view?.error ?? 'no comparison'}`);
      for (const item of view.comparison.items) {
        if (['added', 'removed', 'modified'].includes(item.status) && (item.before?.viewable || item.after?.viewable)) await capture(`/api/change-sets/${encode(changeSet.id)}/items/${encode(item.changeId)}`);
      }
      flush();
      options.onTask?.('Change Set comparisons', ++compared, changeSets.length);
    }
    // Review history is scoped to the exported runs, never the whole workstation.
    const reviews = await fetch(origin + '/api/scenario-reviews').then(response => response.json()) as ReviewData;
    const events = reviews.events.filter(event => options.runIds.includes(event.runId));
    const reviewIds = new Set(events.map(event => event.reviewId));
    save('/api/scenario-reviews', { ...reviews, events, reviews: reviews.reviews.filter(review => reviewIds.has(review.id)) });
    flush();
    await Promise.all(background);
    if (failure) throw failure;
    const indexPath = path.join(staging, 'index.html');
    const serialized = JSON.stringify(bundle).replace(/</g, '\\u003c');
    writeFileSync(indexPath, readFileSync(indexPath, 'utf8').replace('<head>', `<head><script>window.__MEADOW_SPEC_RUN_EXPORT__=${serialized};</script>`));
    writeFileSync(path.join(staging, 'export-manifest.json'), JSON.stringify(bundle, null, 2));
    if (!options.privateOutput) renameSync(staging, options.output);
    return bundle;
  } finally {
    await Promise.all(background);
    if (server) await new Promise<void>(resolve => { server!.close(() => resolve()); server!.closeAllConnections(); });
    if (!options.privateOutput && existsSync(staging)) rmSync(staging, { recursive: true, force: true });
  }
}

function buildViewerInWorker(staging: string) {
  return new Promise<void>((resolve, reject) => {
    const child = fork(path.join(import.meta.dirname, 'viewerBuildWorker.ts'), [staging], {
      execArgv: ['--import', path.resolve(VIEWER_ROOT, 'node_modules/tsx/dist/loader.mjs')],
    });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`Report viewer build failed (${code}). See the operation log.`)));
  });
}

export async function buildWebsiteClient(staging: string, buildClient?: (directory: string) => Promise<void>) {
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
