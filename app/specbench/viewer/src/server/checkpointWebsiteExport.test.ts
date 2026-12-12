/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { captureCheckpoint, CHECKPOINT_REPO_DIRECTORY } from '../../../../tooling/local_services/src/checkpoints.ts';
import { CheckpointWebsiteExport, type BrowserCheckpointPacket } from './checkpointWebsiteExport.ts';

it('relocates only the captured home and keeps the correct source history across packets', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'browser-packet-test-'));
  try {
    const output = path.join(root, 'site');
    const home = path.join(root, 'home');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: home, encoding: 'utf8' }).trim();
    const bundle = path.join(home, 'bundles/example');
    const snapshots = path.join(bundle, 'raw/sourcing/snapshots/accepted');
    mkdirSync(path.join(bundle, 'config'), { recursive: true });
    mkdirSync(snapshots, { recursive: true });
    git('init', '-q');
    writeFileSync(path.join(home, 'source.txt'), 'original');
    git('add', 'source.txt');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'source');
    const commit = git('rev-parse', 'HEAD');
    writeFileSync(path.join(snapshots, 'snapshot.json'), JSON.stringify({ git: { commit }, files: {} }));
    writeFileSync(path.join(bundle, 'config/bundle_config.yaml'), 'sourceDirectory: ' + JSON.stringify(path.join(home, 'sources')) + '\n');
    for (const state of ['first', 'second']) {
      writeFileSync(path.join(home, 'source.txt'), state);
      await captureCheckpoint({
        repo: path.join(root, CHECKPOINT_REPO_DIRECTORY), homeDirectory: home, message: state,
        parts: [], containers: {}, ports: {}, partition: 'test', fixtureHome: '', scenario: 'example',
        codeRevision: 'a'.repeat(40), uncommittedCode: false,
      });
    }
    rmSync(home, { recursive: true });
    const entries = new CheckpointWebsiteExport(output).exportScenario('run', 'example', root);
    expect(Object.keys(entries)).toHaveLength(2);
    for (const { packet, message } of Object.values(entries)) {
      const filename = path.join(output, packet);
      const { files } = JSON.parse(readFileSync(filename, 'utf8')) as BrowserCheckpointPacket;
      const read = (name: string) => readFileSync(path.resolve(path.dirname(filename), files[name]), 'utf8');
      expect(read('/meadow-home/source.txt')).toBe(message);
      expect(read('/meadow-home/bundles/example/config/bundle_config.yaml')).toContain('/meadow-home/sources');
      expect(read(`/source-history/${commit}/source/source.txt`)).toBe('original');
      expect(Object.keys(files).some(name => name.startsWith('/meadow-home/.git/'))).toBe(false);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 15_000);
