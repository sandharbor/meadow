import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';

const exec = promisify(execFile);
const repository = path.resolve(import.meta.dirname, '../..');

test('cold acceptance checks prepare viewer dependencies before sibling consumers and reuse them', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acceptance-order-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin'); await fs.mkdir(bin);
  await fs.mkdir(path.join(root, '_module/scripts'), { recursive: true });
  await fs.copyFile(path.join(repository, 'app/acceptance/_module/scripts/quickcheck'), path.join(root, '_module/scripts/quickcheck'));
  // Simulate an install that temporarily removes dependencies. An overlapping
  // child install would break sibling type-checking, just as on a cold CI host.
  await fs.writeFile(path.join(bin, 'npm'), '#!/bin/sh\nset -e\nbasename "$PWD" >> "$NPM_CALLS"\nrm -rf node_modules\nsleep 0.15\nmkdir node_modules\ntouch node_modules/installed\n', { mode: 0o755 });
  await fs.writeFile(path.join(bin, 'npx'), '#!/bin/sh\nsleep 0.05\n', { mode: 0o755 });
  for (const name of ['e2e', 'agent_evals', 'report_viewer']) {
    const directory = path.join(root, name, '_module/scripts'); await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(root, name, 'package-lock.json'), '{}\n');
    if (name === 'report_viewer') {
      await fs.copyFile(path.join(repository, 'app/acceptance/report_viewer/_module/scripts/quickcheck'), path.join(directory, 'quickcheck'));
    } else {
      await fs.writeFile(path.join(directory, 'quickcheck'), '#!/bin/sh\nset -e\ntest -f ../report_viewer/node_modules/installed\nsleep 0.1\ntest -f ../report_viewer/node_modules/installed\n', { mode: 0o755 });
    }
  }
  await fs.mkdir(path.join(root, 'e2e/scripts'));
  await fs.writeFile(path.join(root, 'e2e/scripts/link-agent-eval-package-views.mjs'), '');
  // The fixture's bin directory is solely command shims, not an acceptance area.
  await fs.rename(bin, `${root}-bin`);
  t.after(() => fs.rm(`${root}-bin`, { recursive: true, force: true }));
  // Keep install observations outside the acceptance root's shape checks too.
  const env = { ...process.env, PATH: `${root}-bin:${process.env.PATH}`, NPM_CALLS: `${root}-npm-calls` };
  t.after(() => fs.rm(env.NPM_CALLS, { force: true }));
  const { stdout } = await exec('bash', ['_module/scripts/quickcheck'], { cwd: root, env });
  assert.match(stdout, /All acceptance checks passed/);
  const calls = (await fs.readFile(env.NPM_CALLS, 'utf8')).trim().split('\n');
  assert.deepEqual(calls, ['e2e', 'report_viewer']);
});
