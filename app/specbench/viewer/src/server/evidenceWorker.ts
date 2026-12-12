/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { app } from './index.ts';
import { captureScenario } from './scenarioEvidence.ts';
import { GitWebsiteExport } from './gitWebsiteExport.ts';
import type { ScenarioTask } from './scenarioWorkers.ts';

const staging = process.argv[2];
const git = new GitWebsiteExport(staging);
const server = app.listen(0, '127.0.0.1');
process.once('disconnect', () => { server.close(); server.closeAllConnections(); });
server.once('listening', () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not open scenario reader.');
  process.on('message', async (task: ScenarioTask) => {
    const entries = await captureScenario(task, staging, `http://127.0.0.1:${address.port}`, git);
    process.send!({ entries });
  });
});
