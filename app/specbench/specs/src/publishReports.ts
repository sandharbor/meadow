/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { startReportJob, readJobs } from '../../viewer/src/server/reportJobs.ts';
import { planPublication } from '../../viewer/src/server/reportPublication.ts';
import { loadToolingConfig } from '../../../shared_code/shared_dev/toolingConfig.ts';
const args = process.argv.slice(2);
const config = loadToolingConfig();
const runIds: string[] = [], changeSetIds: string[] = []; let source = config.defaultPublicationSourceId || config.id; let execute = false; let repeat = 1;
for (let index = 0; index < args.length; index++) {
  if (args[index] === '--run' && args[index + 1]) runIds.push(args[++index]);
  else if (args[index] === '--change-set' && args[index + 1]) changeSetIds.push(args[++index]);
  else if (args[index] === '--source' && args[index + 1]) source = args[++index];
  else if (args[index] === '--repeat' && args[index + 1]) {
    repeat = Number(args[++index]);
    if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error('--repeat requires a positive integer.');
  }
  else if (args[index] === '--publish') execute = true;
  else throw new Error('Usage: publish:reports -- [--run RUN ...] [--change-set ID ...] [--source SOURCE] [--publish [--repeat COUNT]]');
}
const times: number[] = [];
if (repeat > 1 && !execute) throw new Error('--repeat requires --publish. Each iteration creates a separate public report.');
for (let index = 0; index < repeat; index++) {
  const plan = planPublication(runIds, source, config, undefined, changeSetIds);
  console.log(JSON.stringify(plan, null, 2));
  if (!execute) break;
  const job = startReportJob('publish', plan);
  console.log(`Background publication ${index + 1} of ${repeat}: ${job.id}`);
  let current = job;
  while (['starting', 'running'].includes(current.state)) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    current = readJobs().find(item => item.id === job.id)!;
  }
  if (current.state !== 'complete') throw new Error(current.error || current.state);
  times.push(current.elapsedMs!);
  console.log(`Shared in ${(current.elapsedMs! / 1000).toFixed(3)}s  ${plan.url}`);
}
if (times.length > 1) {
  times.sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  const median = (times[middle] + times[Math.floor((times.length - 1) / 2)]) / 2;
  console.log(`Median sharing time over ${times.length} publications was ${(median / 1000).toFixed(3)}s.`);
}
