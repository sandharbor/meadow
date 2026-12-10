import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import vfs from '../src/host/fs.ts';
import { initializeWasm, runSourcePageSearch, searchRuns } from '../src/host/wasi.ts';

const lab = path.resolve(import.meta.dirname, '..');
const crate = path.resolve(lab, '../app/runtime/native/source_page_search_by_title/source_page_search_by_title_code');
execFileSync('cargo', ['build', '--locked', '--release', '--bin', 'source_page_search_by_title_bin'], { cwd: crate, stdio: 'inherit' });
const binary = path.join(crate, 'target/release/source_page_search_by_title_bin');
await initializeWasm(fs.readFileSync(path.join(lab, 'public/source_page_search_by_title.wasm')), 'source_page_search_by_title_bin');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-search-wasm-'));
const root = '/notes with spaces "quotes" $literal';
const nativeRoot = path.join(scratch, root.slice(1));
const fixture = JSON.parse(fs.readFileSync(path.join(lab, 'public/fixture.json'), 'utf8'));
const prefix = '__HOME__/source_graphs/example-bundle-data/';
const examples = Object.fromEntries(Object.entries(fixture.files).filter(([name]) => name.startsWith(prefix))
  .map(([name, content]) => [name.slice(prefix.length), Buffer.from(content, 'base64')]));
const cases = [
  ['example source graph', examples],
  ['mixed types, duplicate titles, block references, Unicode and timestamps', {
    'First.md': '# First', 'nested/First.md': '# Duplicate', 'Café#^abc.MD': '# Block',
    'Drawing.excalidraw.md': '---\nexcalidraw-plugin: parsed\n---\n# Drawing',
    'Ordinary.excalidraw.md': '# Ordinary markdown',
    'web/Page.HTML': '<h1>Web</h1>', 'web/style.css': 'body {}', 'web/script.js': 'void 0;',
    'ignored.json': '{}', 'ignored.png': 'PNG',
  }],
];
try {
  for (const [name, files] of cases) {
    fs.rmSync(nativeRoot, { recursive: true, force: true });
    vfs.rmSync(root, { recursive: true, force: true });
    let index = 0;
    for (const [relative, contents] of Object.entries(files)) {
      const modified = new Date(1_700_000_000_000 + index++ * 2000);
      for (const [host, directory] of [[fs, nativeRoot], [vfs, root]]) {
        const target = path.join(directory, relative);
        host.mkdirSync(path.dirname(target), { recursive: true });
        host.writeFileSync(target, contents);
        host.utimesSync(target, modified, modified);
      }
    }
    const actual = JSON.parse(runSourcePageSearch(['--root', root]));
    const expected = JSON.parse(execFileSync(binary, ['--root', nativeRoot], { encoding: 'utf8' }));
    assert.deepEqual(actual, expected, name);
    assert.ok(actual.length > 0);
    if (name.startsWith('mixed')) {
      assert.equal(actual.length, 8);
      assert.equal(actual.find(page => page.title === 'Drawing').file_type, 'excalidraw');
      assert.equal(actual.find(page => page.title === 'Café').fullPath, 'Café#^abc.MD');
    }
    console.log(`${name}: native/WASM match, ${actual.length} pages; ${JSON.stringify(searchRuns.at(-1))}`);
  }
  assert.throws(() => runSourcePageSearch(['--root', '/missing']), /Failed to resolve root directory/);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
