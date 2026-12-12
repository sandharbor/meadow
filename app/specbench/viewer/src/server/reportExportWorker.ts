/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { exportWebsite, type ExportOptions } from './websiteExport.ts';

export type ExportEvent =
  | { task: string; done: number; total: number }
  | { files: string[] }
  | { folder: string }
  | { error: string };

const send = (event: ExportEvent) => process.send!(event);
process.once('message', async (options: ExportOptions) => {
  try {
    await exportWebsite(undefined, {
      ...options, onProgress: message => console.log(message),
      onTask: (task, done, total) => send({ task, done, total }),
      onScenarioCaptured: (done, total) => send({ task: 'Scenario evidence', done, total }),
      onFilesReady: (_, files) => send({ files }),
      onDirectoryReady: (_, folder) => send({ folder }),
    });
  } catch (error) {
    console.error(error);
    send({ error: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  } finally { process.disconnect(); }
});
