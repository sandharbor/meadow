/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { captureRunSource, withRunSource } from '../../../specs/src/artifacts/sourceSnapshot.ts';

it('pins working bytes and bound Rust source without changing HEAD, branch or index', async () => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'run-source-test-'));
  const root = path.join(temp, 'repo');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (file: string, value: string) => writeFileSync(path.join(root, file), value);
  try {
    mkdirSync(root);
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    write('app.ts', 'initial');
    write('deleted.ts', 'obsolete');
    write('.gitignore', 'ignored\nlinkrange-source\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const head = git('rev-parse', 'HEAD');
    write('app.ts', 'staged');
    write('staged.ts', 'new');
    git('add', '.');
    write('app.ts', 'working');
    write('new file.ts', 'untracked');
    write('ignored', 'private');
    rmSync(path.join(root, 'deleted.ts'));
    const binding = 'app/runtime/native/working_graph/working_graph_code/linkrange-source';
    mkdirSync(path.dirname(path.join(root, binding)), { recursive: true });
    mkdirSync(path.join(temp, 'library/src'), { recursive: true });
    writeFileSync(path.join(temp, 'library/src/lib.rs'), 'local library');
    symlinkSync(path.join(temp, 'library'), path.join(root, binding), 'dir');
    const index = () => readFileSync(path.join(root, '.git/index'));
    const before = index();
    const capture = captureRunSource(undefined, root);
    expect(capture.codeRevision).toBe(head);
    expect(captureRunSource(undefined, root)).toEqual(capture);
    expect(captureRunSource(capture.sourceCommit, root)).toEqual(capture);
    expect(git('rev-parse', `${capture.sourceCommit}^`)).toBe(head);
    write('app.ts', 'later');
    writeFileSync(path.join(temp, 'library/src/lib.rs'), 'later library');
    expect(() => captureRunSource(capture.sourceCommit, root)).toThrow('source has changed');
    expect(captureRunSource(undefined, root).sourceCommit).not.toBe(capture.sourceCommit);
    expect(git('branch', '--show-current')).toBe('main');
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(index()).toEqual(before);
    expect(git('show', ':app.ts')).toBe('staged');
    expect(() => withRunSource(head, () => {}, root)).toThrow('unavailable');
    expect(() => withRunSource('HEAD', () => {}, root)).toThrow('Invalid');
    let disposable = '';
    expect(() => withRunSource(capture.sourceCommit, directory => {
      disposable = directory;
      const read = (file: string) => readFileSync(path.join(directory, file), 'utf8');
      expect(read('app.ts')).toBe('working');
      expect(read('staged.ts')).toBe('new');
      expect(read('new file.ts')).toBe('untracked');
      expect(read(`${binding}/src/lib.rs`)).toBe('local library');
      expect(existsSync(path.join(directory, 'deleted.ts'))).toBe(false);
      expect(existsSync(path.join(directory, 'ignored'))).toBe(false);
      throw new Error('failed build');
    }, root)).toThrow('failed build');
    expect(existsSync(disposable)).toBe(false);
    await expect(withRunSource(capture.sourceCommit, async directory => {
      disposable = directory;
      await Promise.resolve();
      expect(readFileSync(path.join(directory, 'app.ts'), 'utf8')).toBe('working');
      throw new Error('async failure');
    }, root)).rejects.toThrow('async failure');
    expect(existsSync(disposable)).toBe(false);
    expect(index()).toEqual(before);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
