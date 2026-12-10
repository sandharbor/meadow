/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { readExtensionTools } from '../../../../shared_code/shared_dev/extensionTools.js';
import { listTools, NOT_RUNNING } from '../../../../shared_code/shared_dev/toolDirectory.js';
import { toolHref } from '../../../../shared_code/shared_dev/toolLinks.js';

const ENSURE_TOOLS = path.resolve(import.meta.dirname, '../../../../../tools/ensure-tools');

function directory(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-directory-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeTools(dir: string, tools: unknown): void {
  fs.writeFileSync(path.join(dir, 'tools.json'), JSON.stringify({ tools }));
}

const notes = { id: 'notes', label: 'Notes', urls: ['http://127.0.0.1:4100/notes/', 'http://127.0.0.1:4101/notes/'], mountedPath: '/notes/', ensure: 'ensure-notes.sh' };
const builtIns = { devToolsUrl: 'http://localhost:5174', reportViewerUrl: 'http://localhost:5175' };

test('without a mounted extension the directory lists only the built-in tools', async t => {
  const missing = path.join(directory(t), 'not-mounted');
  assert.deepEqual(readExtensionTools(missing), []);
  const { tools } = await listTools({ ...builtIns, current: 'dev-tools', extensionDirectory: missing, reachable: async () => true });
  assert.deepEqual(tools, [
    { id: 'dev-tools', label: 'Dev Tools', current: true },
    { id: 'specbench', label: 'SpecBench', current: false, url: 'http://localhost:5175' },
  ]);
});

test('a mounted extension adds its tools at the first candidate URL that answers', async t => {
  const dir = directory(t);
  writeTools(dir, [notes]);
  assert.deepEqual(readExtensionTools(dir), [{ ...notes, ensure: path.join(dir, 'ensure-notes.sh') }]);
  const probed: string[] = [];
  const { tools } = await listTools({
    ...builtIns, current: 'specbench', extensionDirectory: dir,
    reachable: async url => { probed.push(url); return url !== 'http://127.0.0.1:4100/notes/' && url !== builtIns.devToolsUrl; },
  });
  assert.deepEqual(tools, [
    { id: 'dev-tools', label: 'Dev Tools', current: false, unavailableReason: NOT_RUNNING },
    { id: 'specbench', label: 'SpecBench', current: true },
    { id: 'notes', label: 'Notes', current: false, mountedPath: '/notes/', url: 'http://127.0.0.1:4101/notes/' },
  ]);
  assert.ok(!probed.includes(builtIns.reportViewerUrl), 'the current tool is not probed');
});

test('invalid extension entries are reported instead of silently dropped', t => {
  const dir = directory(t);
  const rejects = (tools: unknown, message: RegExp) => { writeTools(dir, tools); assert.throws(() => readExtensionTools(dir), message); };
  rejects([{ ...notes, id: 'dev-tools' }], /built-in tool/);
  rejects([notes, notes], /listed twice/);
  rejects([{ ...notes, id: 'Not Valid' }], /lowercase/);
  rejects([{ ...notes, label: ' ' }], /label/);
  rejects([{ ...notes, urls: [] }], /urls/);
  rejects([{ ...notes, urls: ['file:///etc/passwd'] }], /urls/);
  rejects([{ ...notes, mountedPath: 'notes' }], /mountedPath/);
  rejects([{ ...notes, ensure: '../escape.sh' }], /stay inside/);
  rejects([{ ...notes, ensure: '/bin/sh' }], /relative/);
  fs.writeFileSync(path.join(dir, 'tools.json'), '{');
  assert.throws(() => readExtensionTools(dir), /not valid JSON/);
});

test('menu links are relative on a shared origin and local otherwise', () => {
  const mounted = { id: 'notes', label: 'Notes', current: false, url: 'http://127.0.0.1:4100/notes/', mountedPath: '/notes/' };
  const dev = { id: 'dev-tools', label: 'Dev Tools', current: false, url: 'http://localhost:5174' };
  assert.equal(toolHref(mounted, null), 'http://127.0.0.1:4100/notes/');
  assert.equal(toolHref(mounted, '/specbench'), '/notes/');
  assert.equal(toolHref(dev, '/specbench'), 'http://localhost:5174');
  assert.equal(toolHref({ ...dev, current: true }, null), undefined);
  assert.equal(toolHref({ id: 'notes', label: 'Notes', current: false, unavailableReason: NOT_RUNNING }, null), undefined);
});

function fakeLauncher(dir: string, name: string, log: string, status = 0): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\necho "${name} $* companions=$MEADOW_TOOL_COMPANIONS open=$MEADOW_DEV_NO_OPEN$MEADOW_SPECBENCH_NO_OPEN" >> "${log}"\nexit ${status}\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

test('ensure-tools ensures every other tool once, in the background, and reports failures', t => {
  const dir = directory(t);
  const log = path.join(dir, 'log');
  const env = {
    ...process.env,
    MEADOW_TOOL_EXTENSIONS_DIRECTORY: dir,
    MEADOW_DEV_LAUNCHER: fakeLauncher(dir, 'dev', log),
    MEADOW_SPECBENCH_LAUNCHER: fakeLauncher(dir, 'specbench', log),
  };
  fakeLauncher(dir, 'ensure-notes.sh', log);
  writeTools(dir, [notes]);
  execFileSync(ENSURE_TOOLS, ['--except', 'dev-tools'], { env, stdio: 'pipe' });
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), [
    'specbench --ensure companions=0 open=11',
    'ensure-notes.sh  companions=0 open=11',
  ]);

  fs.rmSync(log);
  fs.rmSync(path.join(dir, 'tools.json'));
  execFileSync(ENSURE_TOOLS, [], { env, stdio: 'pipe' });
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['dev --ensure companions=0 open=11', 'specbench --ensure companions=0 open=11']);

  writeTools(dir, [notes]);
  fakeLauncher(dir, 'ensure-notes.sh', log, 3);
  const failed = spawnSync(ENSURE_TOOLS, ['--except', 'dev-tools', '--except', 'specbench'], { env, encoding: 'utf8' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Notes failed to start \(exit 3\)/);
  assert.match(failed.stderr, /Not running: Notes/);
});
