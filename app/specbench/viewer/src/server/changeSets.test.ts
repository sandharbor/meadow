/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
// @vitest-environment node
import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadToolingConfig } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { REVIEW_SNAPSHOT_FILE } from '../../../specs/src/artifacts/reviewSnapshot.ts';
import { changeSetCaptureFingerprint, computeChangeSet, createChangeSet, deleteChangeSet, listChangeSets, readChangeSet, updateChangeSet } from './changeSets.ts';

const temporary: string[] = [];
afterEach(() => { for (const root of temporary.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'change-sets-')); temporary.push(root);
  const file = path.join(root, 'tooling.json');
  writeFileSync(file, JSON.stringify({ version: 1, id: 'primary', label: 'Primary', allowExtensions: true, artifactsRoot: path.join(root, 'primary'), stateDirectory: path.join(root, 'state'),
    sources: [{ id: 'other', label: 'Other', allowExtensions: false, artifactsRoot: path.join(root, 'other') }] }));
  const config = loadToolingConfig({ MEADOW_TOOLING_CONFIG: file });
  const capture = (sourceId: string, runId: string, assertion: string, executed = true) => {
    const directory = path.join(root, sourceId, 'current', runId); mkdirSync(directory, { recursive: true });
    const source = `test("checks a value", { annotation: [{ type: "scenario-id", description: "scenario-1" }] }, async () => {\n  ${assertion}\n});`;
    writeFileSync(path.join(directory, REVIEW_SNAPSHOT_FILE), JSON.stringify({ version: 1, capturedAt: '2026-12-05T00:00:00.000Z', documentCatalog: 'documents.json',
      scenarios: [{ testFile: 'one.spec.ts', scenarioId: 'scenario-1', testName: 'checks a value', slug: 'checks-a-value', description: '', checkpoints: [], source }] }));
    if (executed) {
      mkdirSync(path.join(directory, 'checks-a-value'));
      writeFileSync(path.join(directory, 'checks-a-value/status.txt'), 'passed');
      writeFileSync(path.join(directory, 'checks-a-value/scenario-identity.json'), JSON.stringify({ scenarioId: 'scenario-1' }));
    }
    return directory;
  };
  return { root, config, capture };
}

it('saves a labeled pair whose runs are fixed while its label and description stay editable', () => {
  const f = fixture(); f.capture('primary', 'run-a', 'expect(1).toBe(1);'); f.capture('other', 'run-b', 'expect(1).toBe(2);');
  expect(() => createChangeSet({ label: 'Same', before: 'run-a', after: 'run-a' }, f.config)).toThrow('two different runs');
  expect(() => createChangeSet({ label: 'x'.repeat(201), before: 'run-a', after: 'other--run-b' }, f.config)).toThrow('under 200');
  expect(() => createChangeSet({ label: 'Missing', before: 'run-a', after: 'nope' }, f.config)).toThrow('not found');
  const created = createChangeSet({ label: '  Tighten   checks ', description: '**Why**\r\n', before: 'run-a', after: 'other--run-b' }, f.config, new Date('2026-12-05T01:02:03.004Z'));
  expect(created).toMatchObject({ label: 'Tighten checks', description: '**Why**', before: { sourceId: 'primary', runId: 'run-a' }, after: { sourceId: 'other', runId: 'run-b' },
    beforeRunId: 'run-a', afterRunId: 'other--run-b' });
  expect(created.id).toMatch(/^cs-2026-12-05T01-02-03-004Z-[0-9a-f]{8}$/);
  const edited = updateChangeSet(created.id, { label: 'Renamed', description: '', before: 'other--run-b' } as never, f.config);
  expect(edited).toMatchObject({ label: 'Renamed', before: { runId: 'run-a' } });
  expect(edited.description).toBeUndefined();
  expect(readChangeSet(created.id, f.config).updatedAt).toBeTruthy();
  expect(() => updateChangeSet('../escape', { label: 'x' }, f.config)).toThrow('Invalid Change Set ID');
  deleteChangeSet(created.id, f.config);
  expect(listChangeSets(f.config)).toEqual([]);
});

it('saves a pair before it has a label, and the label can be added or cleared later', () => {
  const f = fixture(); f.capture('primary', 'run-a', 'expect(1).toBe(1);'); f.capture('other', 'run-b', 'expect(1).toBe(2);');
  expect(createChangeSet({ label: '  ', before: 'run-a', after: 'other--run-b' }, f.config).label).toBe('');
  const { id, label } = createChangeSet({ before: 'run-a', after: 'other--run-b' }, f.config);
  expect(label).toBe('');
  expect(updateChangeSet(id, { label: 'Found the cause' }, f.config).label).toBe('Found the cause');
  expect(updateChangeSet(id, { label: '' }, f.config).label).toBe('');
  expect(() => createChangeSet({ label: 42, before: 'run-a', after: 'other--run-b' }, f.config)).toThrow('must be text');
});

it('computes the comparison from captured snapshots, even for a scenario a run did not execute', () => {
  const f = fixture(); f.capture('primary', 'run-a', 'expect(1).toBe(1);', false); f.capture('other', 'run-b', 'expect(1).toBe(2);');
  const { id } = createChangeSet({ label: 'Compare', before: 'run-a', after: 'other--run-b' }, f.config);
  const view = computeChangeSet(id, f.config);
  expect(view.error).toBeUndefined();
  expect(view.inputs).toMatchObject({ before: { runId: 'run-a', basis: 'review-snapshot' }, after: { runId: 'other--run-b', basis: 'review-snapshot' } });
  const [item] = view.comparison!.items;
  expect(item).toMatchObject({ changeId: 'scenario:scenario-1', status: 'modified', before: { viewable: true }, after: { viewable: true, executed: { status: 'passed' } } });
  expect(item.before!.executed).toBeUndefined();
  expect(view.details!.get(item.changeId)!.after!.rows.filter(row => row.state === 'changed').map(row => row.text.trim())).toEqual(['expect(1).toBe(2);']);
});

it('publication fingerprints follow the description and captured inputs, and damaged captures are reported', () => {
  const f = fixture(); f.capture('primary', 'run-a', 'expect(1).toBe(1);'); const after = f.capture('primary', 'run-b', 'expect(1).toBe(2);');
  const { id } = createChangeSet({ label: 'Compare', before: 'run-a', after: 'run-b' }, f.config);
  const original = changeSetCaptureFingerprint(id, f.config);
  updateChangeSet(id, { label: 'Compare' }, f.config);
  expect(changeSetCaptureFingerprint(id, f.config)).toBe(original);
  updateChangeSet(id, { description: 'Now explained.' }, f.config);
  const described = changeSetCaptureFingerprint(id, f.config);
  expect(described).not.toBe(original);
  writeFileSync(path.join(after, REVIEW_SNAPSHOT_FILE), '{');
  expect(changeSetCaptureFingerprint(id, f.config)).not.toBe(described);
  expect(computeChangeSet(id, f.config).error).toMatch(/run-b: corrupt review snapshot/);
  rmSync(after, { recursive: true });
  expect(listChangeSets(f.config)[0].unavailable).toMatch(/no longer in Primary's current artifacts/);
  expect(existsSync(path.join(f.root, 'state/change-sets', `${id}.json`))).toBe(true);
  expect(JSON.parse(readFileSync(path.join(f.root, 'state/change-sets', `${id}.json`), 'utf8')).description).toBe('Now explained.');
});
