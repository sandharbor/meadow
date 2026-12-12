/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toolingProjectRoot } from '../../../../shared_code/shared_dev/toolingConfig.ts';

const linkrange = 'app/runtime/native/working_graph/working_graph_code/linkrange-source';
const snapshotRef = (commit: string) => `refs/specbench/snapshots/${commit}`;

/** Git plumbing only. Neither capture nor materialization writes to the checkout's index or HEAD. */
function withPrivateIndex<T>(root: string, operation: (git: (args: string[], cwd?: string) => string, temp: string) => T): T {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'specbench-source-'));
  let asynchronous = false;
  const cleanup = () => rmSync(temp, { recursive: true, force: true });
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_INDEX_FILE: path.join(temp, 'index') };
    const git = (args: string[], cwd = root) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd, env, encoding: 'utf8',
    }).trim();
    const result = operation(git, temp);
    if (result instanceof Promise) {
      asynchronous = true;
      return result.finally(cleanup) as T;
    }
    return result;
  } finally {
    if (!asynchronous) cleanup();
  }
}

export function captureRunSource(previousCommit?: string, root = toolingProjectRoot) {
  return withPrivateIndex(root, (git, temp) => {
    const gitDir = git(['rev-parse', '--absolute-git-dir']);
    const codeRevision = git(['rev-parse', 'HEAD']);
    // The graph adapter compiles a locally bound Rust library, even when
    // that library lives outside the checkout. Freeze its build inputs too.
    let libraryTree: string | undefined;
    const binding = path.join(root, linkrange);
    if (existsSync(binding)) {
      const source = realpathSync(binding);
      const inputs = ['Cargo.toml', 'src', 'build.rs'].filter(file => existsSync(path.join(source, file)));
      git([`--git-dir=${gitDir}`, `--work-tree=${source}`, 'add', '-f', '--', ...inputs], source);
      libraryTree = git(['write-tree']);
    }
    // Start from a copy so even newly staged files covered by ignore rules
    // are included. add -A takes the actual working bytes, including deletions.
    copyFileSync(path.join(gitDir, 'index'), path.join(temp, 'index'));
    git(['add', '-A', '--', '.']);
    if (libraryTree) git(['read-tree', `--prefix=${linkrange}/`, libraryTree]);
    const tree = git(['write-tree']);
    if (previousCommit) {
      verifyRunSource(previousCommit, root);
      if (git(['rev-parse', `${previousCommit}^{tree}`]) !== tree) throw new Error('The source has changed. Start a new SpecBench run instead of appending to this one.');
      return { codeRevision, sourceCommit: previousCommit };
    }
    // Stable metadata makes repeated captures of the same tree and base share one build.
    const date = git(['show', '-s', '--format=%cI', codeRevision]);
    const sourceCommit = execFileSync('git', ['commit-tree', tree, '-p', codeRevision, '-m', 'SpecBench run source'], {
      cwd: root, encoding: 'utf8', env: { ...process.env,
        GIT_AUTHOR_NAME: 'SpecBench', GIT_COMMITTER_NAME: 'SpecBench',
        GIT_AUTHOR_EMAIL: 'specbench@localhost', GIT_COMMITTER_EMAIL: 'specbench@localhost',
        GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
      },
    }).trim();
    git(['update-ref', snapshotRef(sourceCommit), sourceCommit]);
    return { codeRevision, sourceCommit };
  });
}

/** Only build commits pinned locally by SpecBench. Never run a revision supplied directly by an artifact. */
function verifyRunSource(commit: string, root: string) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid SpecBench source snapshot.');
  const pinned = spawnSync('git', ['show-ref', '--verify', '--hash', snapshotRef(commit)], { cwd: root, encoding: 'utf8' });
  if (pinned.status !== 0 || pinned.stdout.trim() !== commit) {
    throw new Error(`Source snapshot ${commit} is unavailable. Use the original repository or share without the interactive browser app.`);
  }
}

/** Populate a disposable working tree without registering a worktree or running checkout hooks. */
export function withRunSource<T>(commit: string, use: (directory: string) => T, root = toolingProjectRoot): T {
  verifyRunSource(commit, root);
  return withPrivateIndex(root, (git, temp) => {
    const directory = path.join(temp, 'source');
    git(['read-tree', commit]);
    git(['-c', 'checkout.workers=6', 'checkout-index', '--all', `--prefix=${directory}/`]);
    return use(directory);
  });
}
