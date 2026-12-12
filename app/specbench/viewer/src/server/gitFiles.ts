/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync } from 'node:child_process';

/** NUL framing preserves Unicode, quotes, tabs, and newlines in captured paths. */
export function gitFilesAtRevision(directory: string, revision: string): string[] {
  return execFileSync('git', ['ls-tree', '-r', '--name-only', '-z', revision, '--'], {
    cwd: directory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  }).split('\0').filter(Boolean);
}

export function gitChangedFiles(directory: string, revision: string, previous?: string | null): string[] {
  if (!previous) return gitFilesAtRevision(directory, revision);
  return execFileSync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', previous, revision, '--'], {
    cwd: directory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  }).split('\0').filter(Boolean);
}

/** Generated bundle assets can exceed Node's default one-megabyte pipe limit. */
export function gitFileContentAtRevision(directory: string, revision: string, file: string): string {
  return execFileSync('git', ['show', `${revision}:${file}`], {
    cwd: directory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Captured histories are usually linear. Read all their deltas in one Git
 * invocation. A merge or shallow history needs the original pairwise reader.
 * The empty field before each header cannot be confused with a filename.
 */
export function linearHistory(directory: string, ref: string) {
  let raw: string;
  try {
    raw = execFileSync('git', ['log', '--reverse', '--format=%x00%H %aI %P%x00%s', '--root', '--no-renames',
      '--name-status', '-z', ref, '--'], {
      cwd: directory, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch { return; }
  const fields = raw.split('\0');
  const revisions: { timestamp: string; commitHash: string; commitMessage: string; parentHash?: string;
    changedFiles: string[]; removedFiles: string[] }[] = [];
  let cursor = 0;
  while (cursor < fields.length - 1) {
    if (fields[cursor++] !== '') return;
    const [commitHash, timestamp, parent, merge] = fields[cursor++].split(' ');
    if (merge || (parent || undefined) !== revisions.at(-1)?.commitHash) return;
    const commitMessage = fields[cursor++];
    const changedFiles: string[] = [], removedFiles: string[] = [];
    while (fields[cursor]) {
      const status = fields[cursor++].trim();
      if (!['A', 'M', 'D', 'T'].includes(status)) return;
      const file = fields[cursor++];
      changedFiles.push(file);
      if (status === 'D') removedFiles.push(file);
    }
    revisions.push({ timestamp, commitHash, commitMessage, parentHash: parent || undefined, changedFiles, removedFiles });
  }
  return revisions;
}
