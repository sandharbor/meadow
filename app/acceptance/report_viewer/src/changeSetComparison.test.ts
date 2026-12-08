/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { expect, test } from 'vitest';
import type { MeadowDocument } from '../../../concepts/documents.js';
import { alignKeys, compareRuns, type InventoryBasis, type InventoryScenario, type RunInventory } from './changeSetComparison';
import { scenarioReviewProjection } from './reviewProjection';

const text = (value: string) => ({ segments: [{ kind: 'text' as const, text: value }] });
const scenario = (scenarioId: string | undefined, body: string, options: { executed?: boolean; captured?: boolean } = {}): InventoryScenario => ({
  ...(scenarioId ? { scenarioId } : {}), testFile: `${scenarioId ?? 'legacy'}.spec.ts`, testName: `scenario ${scenarioId ?? 'legacy'}`,
  ...(options.captured === false ? {} : { projection: scenarioReviewProjection({ source: `test("scenario", async () => {\n  ${body}\n});`, testName: `scenario ${scenarioId ?? 'legacy'}` }) }),
  ...(options.executed === false ? {} : { executed: { slug: `scenario-${scenarioId}`, status: 'passed' } }),
});
const document = (id: string, paragraph: string): MeadowDocument => ({
  id, name: `Document ${id}`, documentKind: 'concept', kind: 'mechanism', description: text(`About ${id}.`),
  sections: [{ id: 'mechanics', heading: 'Mechanics', blocks: [{ kind: 'paragraph', text: text(paragraph) }] }],
});
const run = (runId: string, basis: InventoryBasis, scenarios: InventoryScenario[], documents?: MeadowDocument[]): RunInventory =>
  ({ runId, sourceId: 'primary', sourceLabel: 'Primary', basis, scenarios, ...(documents ? { documents } : {}) });

test('alignment keeps common rows and orders a replacement as removal then addition', () => {
  expect(alignKeys(['a', 'b', 'c'], ['a', 'x', 'c'])).toEqual([
    { type: 'same', b: 0, a: 0 }, { type: 'removed', b: 1 }, { type: 'added', a: 1 }, { type: 'same', b: 2, a: 2 },
  ]);
});

test('complete runs report added, removed, modified, and unchanged scenarios and documents by stable identity', () => {
  const before = run('before', 'review-snapshot', [scenario('kept', 'keep();'), scenario('edited', 'old();'), scenario('gone', 'gone();')],
    [document('same', 'Unchanged.'), document('changed', 'Old text.'), document('deleted', 'Bye.')]);
  const after = run('after', 'review-snapshot', [scenario('edited', 'renewed();'), scenario('kept', 'keep();'), scenario('new', 'fresh();')],
    [document('same', 'Unchanged.'), document('changed', 'New text.'), document('created', 'Hello.')]);
  const { comparison, details } = compareRuns(before, after);
  expect(comparison.complete).toBe(true);
  expect(comparison.notes).toEqual([]);
  const status = Object.fromEntries(comparison.items.map(item => [item.changeId, item.status]));
  expect(status).toEqual({
    'scenario:edited': 'modified', 'scenario:gone': 'removed', 'scenario:kept': 'unchanged', 'scenario:new': 'added',
    'document:changed': 'modified', 'document:created': 'added', 'document:deleted': 'removed', 'document:same': 'unchanged',
  });
  expect(comparison.counts.scenarios).toEqual({ added: 1, removed: 1, modified: 1, unchanged: 1, unavailable: 0 });
  const edited = details.get('scenario:edited')!;
  expect(edited.before!.rows.filter(row => row.state !== 'same').map(row => [row.state, row.text.trim()])).toEqual([['changed', 'old();']]);
  expect(edited.after!.rows.filter(row => row.state !== 'same').map(row => [row.state, row.text.trim()])).toEqual([['changed', 'renewed();']]);
  expect(details.get('scenario:new')!.before).toBeUndefined();
  expect(details.get('scenario:new')!.after!.rows.every(row => row.state === 'added')).toBe(true);
  expect(details.get('document:changed')!.item.notes).toEqual(['Section “Mechanics” edited']);
});

test('a scenario that was declared but not run is still compared from the review snapshot', () => {
  const before = run('before', 'review-snapshot', [scenario('skipped', 'old();', { executed: false })]);
  const after = run('after', 'review-snapshot', [scenario('skipped', 'new();', { executed: false })]);
  const [item] = compareRuns(before, after).comparison.items;
  expect(item).toMatchObject({ status: 'modified', before: { viewable: true }, after: { viewable: true } });
  expect(item.before!.executed).toBeUndefined();
});

test('legacy runs never infer additions, removals, or specifications they did not capture', () => {
  const before = run('before', 'executed-only', [scenario('kept', 'keep();'), scenario(undefined, 'legacy();')]);
  const after = run('after', 'declared-inventory', [scenario('kept', 'keep();', { captured: false, executed: false }), scenario('new', 'fresh();')]);
  const { comparison } = compareRuns(before, after);
  expect(comparison.complete).toBe(false);
  const status = Object.fromEntries(comparison.items.map(item => [item.changeId, item.status]));
  expect(status).toEqual({ 'scenario:kept': 'unavailable', 'scenario:new': 'unavailable', 'scenario:legacy-before:legacy.spec.ts': 'unavailable' });
  expect(comparison.notes.join('\n')).toMatch(/additions and removals cannot be established/);
  expect(comparison.notes.join('\n')).toMatch(/no captured document catalog/);
});

test('duplicate captured scenario identities are reported instead of paired', () => {
  const before = run('before', 'review-snapshot', [scenario('twice', 'a();'), scenario('twice', 'b();')], []);
  const after = run('after', 'review-snapshot', [scenario('twice', 'a();')], []);
  const { comparison } = compareRuns(before, after);
  expect(comparison.items.map(item => item.status)).toEqual(['unavailable']);
  expect(comparison.notes.join('\n')).toMatch(/declares scenario ID twice more than once/);
});
