/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveArtifactRun, type ToolingConfig } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { readRunOrigin } from './runOrigin.ts';

const filename = 'run-display.json';
interface RunDisplay { displayName?: string; notes?: string }

/** An editable overlay travels with an archived run. Preserve the original capture notes. */
export function readRunDisplay(directory: string): RunDisplay {
  const file = path.join(directory, filename);
  if (existsSync(file)) {
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof value?.displayName === 'string' && typeof value?.notes === 'string') {
        return { displayName: value.displayName, notes: value.notes };
      }
    } catch { /* A damaged overlay should not hide the captured run. */ }
  }
  const notes = path.join(directory, 'notes.md');
  return existsSync(notes) ? { notes: readFileSync(notes, 'utf8') } : {};
}

export function saveRunDisplay(id: string, input: { displayName?: unknown; notes?: unknown }, config: ToolingConfig) {
  const run = resolveArtifactRun(id, config);
  if (!run) throw new Error('Run not found.');
  if (readRunOrigin(run.directory)?.state === 'running') throw new Error('Wait for this run to finish.');
  if (typeof input?.displayName !== 'string' || typeof input.notes !== 'string') throw new Error('Name and description must be text.');
  const displayName = input.displayName.trim().replace(/\s+/g, ' ');
  const notes = input.notes.trim();
  if (displayName.length > 200 || notes.length > 20000) throw new Error('Use up to 200 characters for the name and 20,000 for the description.');
  const file = path.join(run.directory, filename);
  const temporary = file + '.' + randomUUID();
  try {
    writeFileSync(temporary, JSON.stringify({ displayName, notes }), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, file);
  } finally { rmSync(temporary, { force: true }); }
  return { displayName, notes };
}
