import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import YAML from 'yaml';
import vfs from '../src/host/fs.ts';
import { initializeWasm, runWorkingGraph, graphRuns } from '../src/host/wasi.ts';

const lab = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.resolve(lab, '../app');
const crate = path.join(app, 'runtime/native/working_graph/working_graph_code');
execFileSync('cargo', ['build', '--locked', '--release', '--bin', 'working_graph_bin'], { cwd: crate, stdio: 'inherit' });
const binary = path.join(crate, 'target/release/working_graph_bin');
const fixture = JSON.parse(fs.readFileSync(path.join(lab, 'public/fixture.json'), 'utf8'));
for (const [filename, base64] of Object.entries(fixture.files)) {
  if (!filename.startsWith('__HOME__')) continue;
  const target = filename.replace('__HOME__', '/home');
  vfs.mkdirSync(path.dirname(target), { recursive: true });
  vfs.writeFileSync(target, Buffer.from(base64, 'base64'));
}
vfs.mkdirSync('/tmp', { recursive: true });
await initializeWasm(fs.readFileSync(path.join(lab, 'public/working_graph.wasm')));
const settings = '/home/bundles/example-bundle/config/bundle_node_config.yaml';
const baseline = vfs.readFileSync(settings, 'utf8');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-wasm-parity-'));
const args = ['--graph-root', '/home/source_graphs/example-bundle-data', '--bundle-node-config', settings,
  '--entry-bundle-node-id', '7fe9ab3fa811', '--default-traversal-bundle-node-id', '7fe9ab3fa811'];
const cases = [
  { name: 'depth zero', depth: 0, count: 1 },
  { name: 'depth one', depth: 1, count: 15 },
  { name: 'depth three', depth: 3, count: 32 },
  { name: 'inlinks', depth: 1, inlinks: 1 },
  { name: 'changed exclusion', depth: 3, exclude: 'First Principles Thinking' },
];
try {
  for (const item of cases) {
    const config = YAML.parse(baseline);
    if (item.exclude) config.nodes.find(node => node.bundleNodeName === item.exclude).listType = 'blacklist';
    const contents = YAML.stringify(config);
    vfs.writeFileSync(settings, contents);
    const nativeSettings = path.join(scratch, 'bundle_node_config.yaml');
    fs.writeFileSync(nativeSettings, contents);
    const query = [...args, '--default-outlinks-depth', String(item.depth), '--default-inlinks-depth', String(item.inlinks ?? 0)];
    const actual = JSON.parse(runWorkingGraph(query));
    const nativeArgs = query.map(value => value === args[1] ? path.join(app, 'shared_data/source_graphs/example-bundle-data') : value === settings ? nativeSettings : value);
    const expected = JSON.parse(execFileSync(binary, nativeArgs, { encoding: 'utf8' }));
    assert.deepEqual(actual, expected, item.name);
    if (item.count !== undefined) assert.equal(actual.nodes.length, item.count);
    console.log(`${item.name}: native/WASM match, ${actual.nodes.length} nodes; ${JSON.stringify(graphRuns.at(-1))}`);
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
