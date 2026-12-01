/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { persistentUpdaterDiagnostics } from '../../../../../hosts/desktop/src/updaterDiagnostics';
import { appLogDirectory } from '../../../../../shared_code/utils/appLog';

const temporary: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  temporary.forEach(dir => fs.rmSync(dir, { recursive: true, force: true }));
  temporary.length = 0;
});

it('persists correlated, redacted updater events across process runs in the shared log', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-log-'));
  temporary.push(directory);
  vi.stubEnv('MEADOW_LOG_DIRECTORY_OVERRIDE', directory);
  const first = persistentUpdaterDiagnostics(() => appLogDirectory(), { runId: 'first', processId: 101, runningVersion: '0.5.61' });
  first('updater.restarting', { targetVersion: '0.5.62', artifactUrl: 'https://user:secret@example.com/app.zip?token=hidden#fragment' });
  const second = persistentUpdaterDiagnostics(() => appLogDirectory(), { runId: 'second', processId: 202, runningVersion: '0.5.62' });
  second('updater.app.ready');
  const lines = fs.readFileSync(path.join(directory, 'meadow.log'), 'utf8');
  expect(lines).toContain('updater.restarting');
  expect(lines).toContain('https://example.com/app.zip');
  expect(lines).toContain('"runId":"first"');
  expect(lines).toContain('"runId":"second"');
  expect(lines).toContain('"runningVersion":"0.5.62"');
  expect(lines).not.toMatch(/secret|hidden|fragment/);
  expect(lines.split('\n').filter(Boolean)).toHaveLength(2);
});

it('a log write failure does not interrupt startup or update reporting', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-log-'));
  temporary.push(directory);
  const file = path.join(directory, 'ordinary-file');
  fs.writeFileSync(file, '');
  const changed = vi.fn();
  const diagnostic = persistentUpdaterDiagnostics(() => file, { runId: 'test' }, changed);
  expect(() => diagnostic('updater.app.ready')).not.toThrow();
  expect(changed).toHaveBeenCalledOnce();
});
