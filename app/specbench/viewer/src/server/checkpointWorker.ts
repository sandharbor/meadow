/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { CheckpointWebsiteExport } from './checkpointWebsiteExport.ts';
import type { ScenarioTask } from './interactiveExport.ts';

const exporter = new CheckpointWebsiteExport(process.argv[2], files => process.send!({ files }));
process.on('message', (task: ScenarioTask) => {
  const entries = exporter.exportScenario(task.runId, task.slug, task.directory);
  process.send!({ entries });
});
