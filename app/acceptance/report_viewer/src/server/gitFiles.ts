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
