import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const browserApp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.resolve(browserApp, '../app');
fs.mkdirSync(path.join(browserApp, 'public'), { recursive: true });
for (const name of ['working_graph', 'source_page_search_by_title']) {
  const crate = path.join(app, `runtime/native/${name}/${name}_code`);
  execFileSync('cargo', ['build', '--locked', '--release', '--target', 'wasm32-wasip1', '--bin', `${name}_bin`], { cwd: crate, stdio: 'inherit' });
  fs.copyFileSync(path.join(crate, `target/wasm32-wasip1/release/${name}_bin.wasm`), path.join(browserApp, `public/${name}.wasm`));
}

const files = {};
function collect(directory, destination, omit = () => false) {
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    if (omit(item.name)) continue;
    const source = path.join(directory, item.name);
    const target = `${destination}/${item.name}`;
    if (item.isDirectory()) collect(source, target, omit);
    else if (item.isFile()) files[target] = fs.readFileSync(source).toString('base64');
  }
}
collect(path.join(app, 'shared_data/home_fixtures/home_fixture_example'), '__HOME__');
collect(path.join(app, 'shared_data/source_graphs/example-bundle-data'), '__HOME__/source_graphs/example-bundle-data', name => name.endsWith('.nodespec.yaml') || name === '.DS_Store');
const generation = 'runtime/service/src/areas/bundle/generation';
for (const directory of ['html/templates', 'html/presets', 'html/shared', 'html/published_bundle_utils']) {
  collect(path.join(app, generation, directory), `/meadow/app/${generation}/${directory}`);
}
files['/assets/highlight.css'] = fs.readFileSync(path.join(app, 'runtime/service/node_modules/highlight.js/styles/github.min.css')).toString('base64');
fs.writeFileSync(path.join(browserApp, 'public/fixture.json'), JSON.stringify({ schemaVersion: 1, files }));
console.log(`Prepared ${Object.keys(files).length} source, fixture, and generation asset files.`);
