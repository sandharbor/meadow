/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { expect, test } from 'vitest';
import { reviewRowKey, scenarioReviewProjection, scenarioReviewRows } from './reviewProjection';

const text = (value: string) => ({ segments: [{ kind: 'text' as const, text: value }] });
const sections = [
  { id: 'prepare', type: 'setup' as const, text: text('Prepare the home.') },
  { id: 'review', type: 'test' as const, text: text('Review the result.') },
];
const source = (assertion: string) => [
  "import { test } from '../fixtures';",
  'const sections = scenarioSections({',
  '  prepare: { type: "setup", text: conceptText`Prepare the home.` },',
  '  review: { type: "test", text: conceptText`Review the result.` },',
  '});',
  'test("reviews a result", { annotation: [sections.annotation] }, async ({ checkpoint }) => {',
  '  await test.step(sections.steps.prepare, async () => {',
  '    await sourceCommand(() => sourcing.open());',
  '    await checkpoint("ready");',
  '  });',
  '  await test.step(sections.steps.review, async () => {',
  `    ${assertion}`,
  '  });',
  '});',
].join('\n');
const projection = (assertion = 'expect(result).toBe(true);') => scenarioReviewProjection({
  source: source(assertion), testName: 'reviews a result', description: 'Why it matters.', sections,
  checkpoints: [{ id: 1, message: 'ready', timestamp: '2026-12-05T00:00:00.000Z' }],
});

test('the simplified view hides wrappers and declarations and labels sections like the scenario viewer', () => {
  const view = projection();
  expect(view.simplifies).toBe(true);
  expect(view.displaySource).toContain('await sourcing.open();');
  const visible = view.lines.flatMap((line, index) => line.kind === 'hidden' ? [] : [[index + 1, line.kind === 'code' ? line.text.trim() : line.kind === 'section' ? `${line.label}: ${line.sectionId}` : `checkpoint ${line.message}`]]);
  expect(visible).toEqual([
    [7, 'Setup: prepare'],
    [8, 'await sourcing.open();'],
    [9, 'checkpoint ready'],
    [11, 'Section 1: review'],
    [12, 'expect(result).toBe(true);'],
  ]);
});

test('review rows carry section-scoped anchors that survive edits elsewhere', () => {
  const rows = scenarioReviewRows(projection());
  expect(rows.map(row => [row.anchor, row.kind])).toEqual([
    ['title', 'title'],
    ['description', 'description'],
    ['section:prepare', 'section'],
    ['section:prepare:code:0', 'code'],
    ['section:prepare:checkpoint:0', 'checkpoint'],
    ['section:review', 'section'],
    ['section:review:code:0', 'code'],
  ]);
  const edited = scenarioReviewRows(projection('expect(result, "status").toBe(true);'));
  expect(edited.map(row => row.anchor)).toEqual(rows.map(row => row.anchor));
  expect(edited.map(reviewRowKey).filter((key, index) => key !== reviewRowKey(rows[index]))).toHaveLength(1);
});

test('row identity ignores source locations so moved but unchanged code compares equal', () => {
  const rows = scenarioReviewRows(projection());
  const moved = rows.map(row => ({ ...row, sourceLine: (row.sourceLine ?? 0) + 10 }));
  expect(moved.map(reviewRowKey)).toEqual(rows.map(reviewRowKey));
});

test.each([
  ['const { candidate }', 'return { candidate: candidate! };'],
  ['const { candidate: selected }', 'return { candidate: chooseCandidate() };'],
  ['const [candidate]', 'return [chooseCandidate()];'],
  ['const candidate', 'return await chooseCandidate();'],
])('section prose survives %s while preserving nontrivial value transfers', (binding, returned) => {
  const header = `  ${binding} = await test.step(sections.steps.review, async () => {`;
  const captured = source('expect(result).toBe(true);')
    .replace('  await test.step(sections.steps.review, async () => {', header)
    .replace('    expect(result).toBe(true);', `    const candidate = await capture();\n    expect(candidate).toBeTruthy();\n    ${returned}`);
  const view = scenarioReviewProjection({ source: captured, testName: 'reviews a result', sections });
  const review = view.lines.find(line => line.kind === 'section' && line.sectionId === 'review');
  expect(review).toMatchObject({ kind: 'section', label: 'Section 1', text: sections[1].text, preserveCode: true });
  const rows = scenarioReviewRows(view);
  const code = rows.filter(row => row.group === 'review' && row.kind === 'code').map(row => row.text.trim());
  expect(code).toEqual([header.trim(), 'const candidate = await capture();', 'expect(candidate).toBeTruthy();', returned, '});']);
  expect(rows.find(row => row.anchor === 'section:review')).toMatchObject({ text: 'Review the result.', label: 'Section 1' });
});

test('compact sections retain executable code beneath their section prose', () => {
  const compact = '  await test.step(sections.steps.review, async () => { await verify(); });';
  const captured = source('expect(result).toBe(true);')
    .replace('  await test.step(sections.steps.review, async () => {\n    expect(result).toBe(true);\n  });', compact);
  const view = scenarioReviewProjection({ source: captured, testName: 'reviews a result', sections });
  expect(view.lines.find(line => line.kind === 'section' && line.sectionId === 'review')).toMatchObject({ label: 'Section 1', preserveCode: true });
  expect(scenarioReviewRows(view).filter(row => row.group === 'review' && row.kind === 'code').map(row => row.text.trim())).toEqual([compact.trim()]);
});
