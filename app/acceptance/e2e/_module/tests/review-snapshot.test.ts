/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureReviewSnapshot, declaredScenarioReviews, readReviewSnapshot, REVIEW_SNAPSHOT_FILE } from '../../src/artifacts/reviewSnapshot.js';

const spec = (assertion: string) => [
  "import { conceptLink as link, conceptText as text, linkedScenarioName, scenarioSections } from '../../concepts/index.js';",
  "import { localServices } from '../../concepts/index.js';",
  "const name = linkedScenarioName(text`${link(localServices.id, 'Local Services')} start once`);",
  'const sections = scenarioSections({',
  '  prepare: { type: "setup", text: text`Prepare.` },',
  '  verify: { type: "test", text: text`Verify ${link("checkpoint", "Checkpoints")}.` },',
  '});',
  'test(name.name, { annotation: [name.annotation, sections.annotation, { type: "scenario-id", description: "scenario-1" }] }, async ({ checkpoint }) => {',
  '  await test.step(sections.steps.prepare, async () => { await checkpoint("ready"); });',
  `  await test.step(sections.steps.verify, async () => { ${assertion} });`,
  '});',
].join('\n');
const ids = new Map([['localServices', 'local-services']]);

test('a declared scenario is read from source alone with the runtime prose encoding', () => {
  const [scenario] = declaredScenarioReviews(spec('expect(1).toBe(1);'), 'area/one.spec.ts', ids);
  assert.equal(scenario.scenarioId, 'scenario-1');
  assert.equal(scenario.testName, 'Local Services start once');
  assert.equal(scenario.slug, 'local-services-start-once');
  assert.deepEqual(scenario.nameText, { segments: [{ kind: 'concept-link', conceptId: 'local-services', label: 'Local Services' }, { kind: 'text', text: ' start once' }] });
  assert.deepEqual(scenario.sections?.map(section => [section.id, section.type]), [['prepare', 'setup'], ['verify', 'test']]);
  assert.deepEqual(scenario.sections?.[1].text.segments[1], { kind: 'concept-link', conceptId: 'checkpoint', label: 'Checkpoints' });
  assert.deepEqual(scenario.checkpoints, [{ line: 9, message: 'ready' }]);
  assert.equal(scenario.unresolvedLinks, undefined);
});

test('unresolvable prose is recorded instead of guessed', () => {
  const [scenario] = declaredScenarioReviews(spec('').replace("localServices.id", 'somethingElse.id'), 'one.spec.ts', ids);
  assert.deepEqual(scenario.unresolvedLinks, ['somethingElse.id']);
});

test('the snapshot covers the whole declared suite once, and only a missing snapshot reads as legacy', () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'review-snapshot-'));
  try {
    const tests = path.join(root, 'tests'), run = path.join(root, 'run');
    mkdirSync(path.join(tests, 'area'), { recursive: true });
    writeFileSync(path.join(tests, 'area/one.spec.ts'), spec('expect(1).toBe(1);'));
    writeFileSync(path.join(tests, 'two.spec.ts'), spec('expect(2).toBe(2);').replace('scenario-1', 'scenario-2'));
    assert.equal(readReviewSnapshot(run), undefined);
    const first = captureReviewSnapshot(run, ids, tests);
    assert.deepEqual(first.scenarios.map(scenario => [scenario.testFile, scenario.scenarioId]), [['area/one.spec.ts', 'scenario-1'], ['two.spec.ts', 'scenario-2']]);
    // A later worker sees the run's original declared suite, not today's edits.
    writeFileSync(path.join(tests, 'two.spec.ts'), spec('expect(3).toBe(3);'));
    assert.deepEqual(captureReviewSnapshot(run, ids, tests), first);
    assert.match(readFileSync(path.join(run, REVIEW_SNAPSHOT_FILE), 'utf8'), /expect\(2\)/);
    writeFileSync(path.join(run, REVIEW_SNAPSHOT_FILE), '{');
    assert.throws(() => readReviewSnapshot(run), /not valid JSON/);
    writeFileSync(path.join(run, REVIEW_SNAPSHOT_FILE), JSON.stringify({ ...first, version: 99 }));
    assert.throws(() => readReviewSnapshot(run), /Unsupported review snapshot version 99/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
