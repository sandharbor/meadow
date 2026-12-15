/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadToolingConfig } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { readRunDisplay, saveRunDisplay } from './runDisplay.ts';
import { runInputFingerprint } from './changeSetInputs.ts';

it('edits the selected run without changing its capture, original notes or comparison fingerprint', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'run-display-'));
  try {
    const config = loadToolingConfig({ MEADOW_SPECBENCH_ARTIFACTS_ROOT: root });
    const directory = path.join(root, 'current', 'run-a');
    mkdirSync(directory, { recursive: true });
    const ref = { sourceId: config.id, runId: 'run-a' };
    writeFileSync(path.join(directory, 'notes.md'), 'Original');
    const origin = path.join(directory, 'run-origin.json');
    const capture = { version: 1, sourceId: config.id, extensions: [], codeRevision: 'a'.repeat(40) };
    writeFileSync(origin, JSON.stringify({ ...capture, state: 'running' }));
    const input = { displayName: '  First   run ', notes: 'A description\non two lines' };
    expect(() => saveRunDisplay(ref.runId, input, config)).toThrow('finish');
    writeFileSync(origin, JSON.stringify({ ...capture, state: 'complete' }));
    const fingerprint = runInputFingerprint(ref, config);
    expect(readRunDisplay(directory)).toEqual({ notes: 'Original' });
    saveRunDisplay(ref.runId, input, config);
    expect(readRunDisplay(directory)).toEqual({ displayName: 'First run', notes: input.notes });
    expect(runInputFingerprint(ref, config)).toBe(fingerprint);
    expect(readFileSync(path.join(directory, 'notes.md'), 'utf8')).toBe('Original');
    expect(() => saveRunDisplay('../run-a', input, config)).toThrow('not found');
    expect(() => saveRunDisplay(ref.runId, { ...input, displayName: 'x'.repeat(201) }, config)).toThrow('200');
    saveRunDisplay(ref.runId, { displayName: '', notes: '' }, config);
    expect(readRunDisplay(directory)).toEqual({ displayName: '', notes: '' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
