/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import path from 'node:path';

export interface ScenarioTask { runId: string; slug: string; directory: string }

/** The readers use synchronous Git calls. Keep a bounded number of workers busy across both runs. */
export async function scenarioWorkers<T>(kind: 'checkpoint' | 'evidence', staging: string, tasks: ScenarioTask[],
  accept: (result: T, task: ScenarioTask) => void, ready?: (files: string[]) => void) {
  const limit = kind === 'checkpoint' ? 4 : 6;
  const count = Math.min(limit, Math.max(1, Math.floor(availableParallelism() / 2)), tasks.length);
  let failure: unknown;
  const work = () => new Promise<void>((resolve, reject) => {
    const worker = fork(path.join(import.meta.dirname, kind + 'Worker.ts'), [staging], {
      execArgv: ['--preserve-symlinks', '--import', path.resolve(import.meta.dirname, '../../node_modules/tsx/dist/loader.mjs')],
    });
    let current: ScenarioTask | undefined;
    const next = () => {
      current = failure ? undefined : tasks.shift();
      if (current) worker.send(current);
      else worker.disconnect();
    };
    worker.on('message', (message: { files: string[] } | { entries: T }) => {
      try {
        if ('files' in message) ready?.(message.files);
        else {
          accept(message.entries, current!);
          next();
        }
      } catch (error) {
        failure ??= error;
        if (worker.connected) worker.disconnect();
      }
    });
    worker.on('error', error => { failure ??= error; reject(error); });
    worker.on('exit', code => {
      if (code !== 0 || current) failure ??= new Error(`Scenario ${kind} export stopped (${code}). See the operation log.`);
      resolve();
    });
    next();
  });
  const results = await Promise.allSettled(Array.from({ length: count }, work));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  if (failure) throw failure;
}
