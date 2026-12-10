import { WASI, File, Directory, OpenFile, PreopenDirectory } from '@bjorn3/browser_wasi_shim';
import fs from './fs.ts';

type Command = 'working_graph_bin' | 'source_page_search_by_title_bin';
const modules = new Map<Command, WebAssembly.Module>();
export const wasmInitialization = { fetchMilliseconds: 0, compileMilliseconds: 0, bytes: 0 };
export const graphRuns: Array<{ milliseconds: number; memoryBytes: number; nodes: number }> = [];
export const searchRuns: Array<{ milliseconds: number; memoryBytes: number; pages: number }> = [];
export async function initializeWasm(input: string | BufferSource, command: Command = 'working_graph_bin') {
  const started = performance.now();
  const response = typeof input === 'string' ? await fetch(input) : undefined;
  if (response && !response.ok) throw new Error(`Could not load ${command}: ${response.status}`);
  const bytes = response ? await response.arrayBuffer() : input as BufferSource;
  const loaded = performance.now();
  modules.set(command, await WebAssembly.compile(bytes));
  if (command === 'working_graph_bin') Object.assign(wasmInitialization, { fetchMilliseconds: loaded - started, compileMilliseconds: performance.now() - loaded, bytes: bytes.byteLength });
}

class SourceFile extends File {
  private modifiedTimeMs: number;
  constructor(contents: Uint8Array, modifiedTimeMs: number) { super(contents); this.modifiedTimeMs = modifiedTimeMs; }
  stat() {
    const stat = super.stat();
    stat.mtim = BigInt(Math.trunc(this.modifiedTimeMs)) * 1_000_000n;
    // browser_wasi_shim 0.4.2 writes timestamps at unaligned offsets (38/46/52).
    // WASI preview1 filestat uses 40/48/56. Preserve source mtimes for ranking.
    stat.write_bytes = (view: DataView, ptr: number) => {
      view.setBigUint64(ptr, stat.dev, true);
      view.setBigUint64(ptr + 8, stat.ino, true);
      view.setUint8(ptr + 16, stat.filetype);
      view.setBigUint64(ptr + 24, stat.nlink, true);
      view.setBigUint64(ptr + 32, stat.size, true);
      view.setBigUint64(ptr + 40, stat.atim, true);
      view.setBigUint64(ptr + 48, stat.mtim, true);
      view.setBigUint64(ptr + 56, stat.ctim, true);
    };
    return stat;
  }
}
function directoryTree(path: string): Map<string, File | Directory> {
  return new Map(fs.readdirSync(path, { withFileTypes: true }).map(item => {
    const child = `${path === '/' ? '' : path}/${item.name}`;
    return [item.name, item.isDirectory() ? new Directory(directoryTree(child)) : new SourceFile(fs.readFileSync(child), Number(fs.statSync(child).mtimeMs))];
  }));
}

/** Production Rust commands share the same isolated WASI filesystem host. */
function runCommand(command: Command, args: string[]) {
  const module = modules.get(command);
  if (!module) throw new Error(`The ${command} WebAssembly module has not loaded`);
  const started = performance.now();
  const stdout = new File([]);
  const stderr = new File([]);
  const decoder = new TextDecoder();
  const wasi = new WASI([command, ...args], [], [
    new OpenFile(new File([])),
    new OpenFile(stdout),
    new OpenFile(stderr),
    new PreopenDirectory('/', directoryTree('/')),
  ], { debug: false });
  const instance = new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi.wasiImport });
  let status: number;
  try { status = wasi.start(instance as Parameters<WASI['start']>[0]); }
  catch (cause) { throw new Error(`${command} WASM failed: ${decoder.decode(stderr.data).trim() || String(cause)}`); }
  const output = decoder.decode(stdout.data);
  const error = decoder.decode(stderr.data);
  if (status !== 0) throw new Error(error.trim() || `${command} WASM exited with status ${status}`);
  return { output, milliseconds: performance.now() - started, memoryBytes: (instance.exports.memory as WebAssembly.Memory).buffer.byteLength };
}

export function runWorkingGraph(args: string[]): string {
  const index = args.includes('--source-index-root') ? [] : ['--source-index-root', '/tmp/source-index'];
  const { output, ...timing } = runCommand('working_graph_bin', [...args, ...index, '--no-cache']);
  const result = JSON.parse(output);
  graphRuns.push({ ...timing, nodes: result.nodes.length });
  if (graphRuns.length > 256) graphRuns.shift();
  return output;
}

export function runSourcePageSearch(args: string[]): string {
  const { output, ...timing } = runCommand('source_page_search_by_title_bin', args);
  searchRuns.push({ ...timing, pages: JSON.parse(output).length });
  if (searchRuns.length > 256) searchRuns.shift();
  return output;
}
