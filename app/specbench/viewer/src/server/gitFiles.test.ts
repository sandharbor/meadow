/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { linearHistory, gitChangedFiles, gitFileContentAtRevision, gitFilesAtRevision } from './gitFiles.ts';
import { GitWebsiteExport } from './gitWebsiteExport.ts';

test('history readers preserve actual filenames instead of Git display quoting', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'meadow-git-paths-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
    const names = ['tag--café-t018.md', 'a "quoted" file.md', 'tab\tand\nnewline.txt'];
    for (const name of names) writeFileSync(path.join(directory, name), 'before');
    git('add', '--', '.'); git('commit', '-qm', 'initial');
    const before = git('rev-parse', 'HEAD');
    expect(gitFilesAtRevision(directory, before).sort()).toEqual([...names].sort());
    expect(gitChangedFiles(directory, before).sort()).toEqual([...names].sort());
    writeFileSync(path.join(directory, names[0]), 'after');
    git('add', '--', '.'); git('commit', '-qm', 'edit');
    const after = git('rev-parse', 'HEAD');
    expect(gitChangedFiles(directory, after, before)).toEqual([names[0]]);
    git('commit', '--allow-empty', '-qm', 'unchanged');
    git('rm', '--', names[2]); git('commit', '-qm', 'remove');
    const history = linearHistory(directory, 'HEAD')!;
    expect(history.map(item => item.commitMessage)).toEqual(['initial', 'edit', 'unchanged', 'remove']);
    expect(history[0].changedFiles.sort()).toEqual([...names].sort());
    expect(history[1].changedFiles).toEqual([names[0]]);
    expect(history[2].changedFiles).toEqual([]);
    expect(history[3].removedFiles).toEqual([names[2]]);
    expect(gitFileContentAtRevision(directory, after, names[0])).toBe('after');
    const largeContent = 'A'.repeat(2 * 1024 * 1024);
    writeFileSync(path.join(directory, 'large-generated.js'), largeContent);
    git('add', '--', '.'); git('commit', '-qm', 'large asset');
    expect(gitFileContentAtRevision(directory, 'HEAD', 'large-generated.js')).toBe(largeContent);
    const website = path.join(directory, 'website');
    const exporter = new GitWebsiteExport(website);
    const original = exporter.exportRevision(directory, before);
    const originalFiles = JSON.parse(readFileSync(path.join(website, original.file), 'utf8')) as Record<string, string>;
    expect(original.paths.sort()).toEqual([...names].sort());
    expect(readFileSync(path.join(website, originalFiles[names[0]]), 'utf8')).toBe('before');
    exporter.exportRevision(directory, after);
    const current = exporter.exportRevision(directory, git('rev-parse', 'HEAD'));
    const currentFiles = JSON.parse(readFileSync(path.join(website, current.file), 'utf8')) as Record<string, string>;
    expect(readFileSync(path.join(website, currentFiles['large-generated.js']), 'utf8')).toBe(largeContent);
    expect(exporter.revisionContents(directory, git('rev-parse', 'HEAD'), '')['large-generated.js'])
      .toEqual({ blob: currentFiles['large-generated.js'] });
    expect(exporter.revisionContents(directory, after, 'tag--')).toEqual({ 'café-t018.md': 'after' });
    // Three distinct contents across many paths and revisions are stored once.
    expect(readdirSync(path.join(website, 'git')).filter(file => file.endsWith('.txt'))).toHaveLength(3);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
