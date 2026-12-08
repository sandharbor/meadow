/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
export interface ToolingOperation { token: string; pid: number; label: string; startedAt: string }
const TOKEN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const KIND = 'meadow-tooling-operation';

/** Remove only this lease's uniquely named metadata, never arbitrary directory contents. */
function removeLease(directory: string, token: string): void {
  try { unlinkSync(path.join(directory, token + '.json')); }
  catch (error) { if ((error as { code?: string }).code !== 'ENOENT') throw error; }
  try { rmdirSync(directory); }
  catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as { code?: string }).code || '')) throw error; }
}

export function activeToolingOperation(directory: string): ToolingOperation | null {
  if (!existsSync(directory)) return null;
  let files: string[];
  try { files = readdirSync(directory); }
  catch (error) { if ((error as { code?: string }).code === 'ENOENT') return null; throw error; }
  if (!files.length) return null;
  if (files.length !== 1 || !files[0].endsWith('.json') || !TOKEN.test(files[0].slice(0, -5))) {
    throw new Error(`Unrecognized operation lock directory; its contents were retained: ${directory}`);
  }
  let owner: ToolingOperation & { kind: string };
  try { owner = JSON.parse(readFileSync(path.join(directory, files[0]), 'utf8')); }
  catch (error) { if ((error as { code?: string }).code === 'ENOENT') return activeToolingOperation(directory); throw error; }
  if (owner.kind !== KIND || owner.token + '.json' !== files[0] || !Number.isInteger(owner.pid) || owner.pid < 1 || typeof owner.label !== 'string' || !Number.isFinite(Date.parse(owner.startedAt))) {
    throw new Error(`Invalid operation owner; its metadata was retained: ${directory}`);
  }
  try { process.kill(owner.pid, 0); return owner; }
  catch (error) { if ((error as { code?: string }).code !== 'ESRCH') return owner; }
  // A detached runner may have exited while its children still hold its group.
  // Retain ownership until those children finish as well.
  try { process.kill(-owner.pid, 0); return owner; }
  catch (error) { if ((error as { code?: string }).code !== 'ESRCH') return owner; }
  removeLease(directory, owner.token);
  return activeToolingOperation(directory);
}

export function acquireToolingOperation(label: string, directory: string): { token: string; release: () => void } {
  const active = activeToolingOperation(directory);
  if (active) {
    if (active.token === process.env.MEADOW_TOOLING_OPERATION_TOKEN) return { token: active.token, release() {} };
    throw new Error(`${active.label} is active. Finish or cancel it first.`);
  }
  mkdirSync(path.dirname(directory), { recursive: true });
  const temporary = mkdtempSync(path.join(path.dirname(directory), '.operation-'));
  const token = randomUUID();
  writeFileSync(path.join(temporary, token + '.json'), JSON.stringify({ kind: KIND, token, pid: process.pid, label, startedAt: new Date().toISOString() }));
  try { renameSync(temporary, directory); }
  catch { removeLease(temporary, token); throw new Error('Another tooling operation is starting. Try again shortly.'); }
  return { token, release() { removeLease(directory, token); } };
}
