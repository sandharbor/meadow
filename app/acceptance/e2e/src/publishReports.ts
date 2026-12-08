/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { startReportJob, readJobs } from '../../report_viewer/src/server/reportJobs.ts';
import { planPublication } from '../../report_viewer/src/server/reportPublication.ts';
import { loadToolingConfig } from '../../../shared_code/shared_dev/toolingConfig.ts';
const args = process.argv.slice(2);
const config = loadToolingConfig();
const runIds: string[] = [], changeSetIds: string[] = []; let source = config.defaultPublicationSourceId || config.id; let execute = false;
for (let index = 0; index < args.length; index++) {
  if (args[index] === '--run' && args[index + 1]) runIds.push(args[++index]);
  else if (args[index] === '--change-set' && args[index + 1]) changeSetIds.push(args[++index]);
  else if (args[index] === '--source' && args[index + 1]) source = args[++index];
  else if (args[index] === '--publish') execute = true;
  else throw new Error('Usage: publish:reports -- [--run RUN ...] [--change-set ID ...] [--source SOURCE] [--publish]');
}
const plan = planPublication(runIds, source, config, undefined, changeSetIds);
console.log(JSON.stringify(plan, null, 2));
if (execute) {
  const job = startReportJob('publish', plan);
  console.log(`Background publication: ${job.id}`);
  let current = job;
  while (['starting', 'running'].includes(current.state)) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    current = readJobs().find(item => item.id === job.id)!;
  }
  if (current.state !== 'complete') throw new Error(current.error || current.state);
  console.log(plan.url);
}
