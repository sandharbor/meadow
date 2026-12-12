/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { fork } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';
import path from 'node:path';
import { CHECKPOINT_REPO_DIRECTORY, checkpointCompatibility, listCheckpoints } from '../../../../tooling/local_services/src/checkpoints.ts';
import type { BrowserAppExport } from '../staticExport.ts';
import { buildBrowserApp } from './browserBuild.ts';
import { readRunOrigin } from './runOrigin.ts';
import type { ExportOptions } from './websiteExport.ts';

export interface ScenarioTask { runId: string; slug: string; directory: string }
export interface ExportRun { runId: string; directory: string; scenarios: string[] }

export async function interactiveExport(options: ExportOptions, staging: string, runs: ExportRun[]): Promise<BrowserAppExport | undefined> {
  const legacy = options.includeBrowserApp === undefined ? options.browserApp ?? process.env.MEADOW_BROWSER_APP_DIR : undefined;
  if (!options.includeBrowserApp && !legacy) return;
  const tasks: ScenarioTask[] = [];
  const checkpoints: BrowserAppExport['checkpoints'] = {};
  const entriesByRun: Record<string, string> = {};
  const builds = new Map<string, string>();
  for (const { runId, directory, scenarios } of runs) {
    const commit = readRunOrigin(directory)?.sourceCommit;
    if (!commit && !legacy) {
      options.onProgress?.(`Run ${runId} predates source capture. Sharing evidence without browser launch.`);
      continue;
    }
    if (!scenarios.some(slug => listCheckpoints(path.join(directory, slug, CHECKPOINT_REPO_DIRECTORY)).some(item => checkpointCompatibility(item.metadata).openable))) continue;
    for (const slug of scenarios) tasks.push({ runId, slug, directory: path.join(directory, slug) });
    const revision = commit ?? 'legacy';
    builds.set(revision, runId);
    entriesByRun[runId] = `browser-app/${revision}/index.html`;
  }
  if (!builds.size) return;
  let built = 0, captured = 0;
  const total = tasks.length;
  const buildApps = async () => {
    options.onTask?.('Browser app', 0, builds.size);
    for (const [revision, runId] of builds) {
      const folder = `browser-app/${revision}`;
      const destination = path.join(staging, folder);
      if (revision !== 'legacy') {
        options.onProgress?.(`Building the browser app for ${runId} from ${revision}`);
        try { await buildBrowserApp(revision, destination, () => options.onDirectoryReady?.(staging, folder)); }
        catch (error) { throw new Error(`Cannot build ${runId} from snapshot ${revision}. ${error instanceof Error ? error.message : error}`); }
      } else if (legacy) {
        if (!existsSync(path.join(legacy, 'sw.js'))) throw new Error(`Browser app directory does not contain a built sw.js: ${legacy}`);
        cpSync(legacy, destination, { recursive: true });
      }
      if (legacy) options.onDirectoryReady?.(staging, folder);
      options.onTask?.('Browser app', ++built, builds.size);
    }
  };
  options.onTask?.('Checkpoint scenarios', 0, total);
  const workers = Array.from({ length: Math.min(4, total) }, () => checkpointWorker(staging, tasks, result => {
    if ('files' in result) return options.onFilesReady?.(staging, result.files);
    Object.assign(checkpoints, result.entries);
    options.onTask?.('Checkpoint scenarios', ++captured, total);
  }));
  const failure = (await Promise.allSettled([buildApps(), ...workers])).find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  return { entriesByRun, checkpoints };
}

type Result = { entries: BrowserAppExport['checkpoints'] } | { files: string[] }

// Git extraction is synchronous. Keep it off the HTTP reader and reuse workers across scenarios.
function checkpointWorker(staging: string, tasks: ScenarioTask[], accept: (result: Result) => void) {
  return new Promise<void>((resolve, reject) => {
    const worker = fork(path.join(import.meta.dirname, 'checkpointWorker.ts'), [staging], {
      execArgv: ['--import', path.resolve(import.meta.dirname, '../../node_modules/tsx/dist/loader.mjs')],
    });
    let finished = false;
    const next = () => {
      const task = tasks.shift();
      if (task) worker.send(task);
      else { finished = true; worker.disconnect(); }
    };
    worker.on('message', (result: Result) => {
      try { accept(result); if ('entries' in result) next(); }
      catch (error) { worker.disconnect(); reject(error); }
    });
    worker.on('error', reject);
    worker.on('exit', code => code === 0 && finished ? resolve() : reject(new Error(`Checkpoint export stopped (${code}). See the operation log.`)));
    next();
  });
}
