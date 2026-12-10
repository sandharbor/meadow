import { runWorkingGraph, runSourcePageSearch } from './wasi';

function unavailable(command: string): never { throw new Error(`Native operation is unavailable in the browser prototype: ${command}`); }
export function execFile(command: string, args: string[], optionsOrCallback: unknown, callback?: (error: Error | null, stdout: string, stderr: string) => void) {
  const done = typeof optionsOrCallback === 'function' ? optionsOrCallback as NonNullable<typeof callback> : callback!;
  queueMicrotask(() => {
    try {
      const run = command === '/bin/working_graph_bin' ? runWorkingGraph
        : command === '/bin/source_page_search_by_title_bin' ? runSourcePageSearch : undefined;
      if (!run) unavailable(command);
      done(null, run(args), '');
    } catch (error) { done(error as Error, '', (error as Error).message); }
  });
  return { stdin: { end() {} }, on() { return this; } };
}
export function exec(command: string, ...args: any[]) {
  const callback = args.at(-1);
  if (typeof callback === 'function') queueMicrotask(() => callback(new Error(`Native command unavailable: ${command}`), '', ''));
  else unavailable(command);
}
export function execFileSync(command: string): never { return unavailable(command); }
export function spawnSync(command: string): never { return unavailable(command); }
export function spawn(command: string): never { return unavailable(command); }
