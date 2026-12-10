/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect, type Page } from '@playwright/test';
import { compareRows } from '../../src/changeSetComparison.ts';

const paragraphs = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => ({ anchor: `${prefix}${index}`, kind: 'paragraph' as const, group: 'body', text: `${prefix} paragraph ${index}` }));
// Before drops two paragraphs where After adds twelve, so a plain shared scrollTop would drift by ten rows.
const compared = compareRows(
  [...paragraphs('p', 40), ...paragraphs('old', 2), ...paragraphs('q', 40)],
  [...paragraphs('p', 40), ...paragraphs('new', 12), ...paragraphs('q', 40)],
);
const side = { title: 'Guide', viewable: true };
const item = { changeId: 'document:guide', kind: 'document', identity: 'guide', status: 'modified', title: 'Guide', before: side, after: side, notes: [] };
const counts = { added: 0, removed: 0, modified: 0, unchanged: 0, unavailable: 0 };
const view = {
  changeSet: { id: 'cs-scroll', label: 'Guide rewrite', description: '', beforeRunId: 'run-before', afterRunId: 'run-after', createdAt: new Date().toISOString() },
  comparison: { schema: 1, projectionSchema: 1, before: { documentCount: 1 }, after: { documentCount: 1 }, complete: true, notes: [], counts: { scenarios: counts, documents: { ...counts, modified: 1 } }, items: [item] },
};

const pane = (page: Page, which: 'before' | 'after') => page.locator(`[data-view-id="cmp-${which}-scroll"]`);
/** How far a row sits below its pane's top edge. */
async function rowTop(page: Page, which: 'before' | 'after', anchor: string) {
  const [row, box] = await Promise.all([page.locator(`[data-view-id="cmp:${which}:${anchor}"]`).boundingBox(), pane(page, which).boundingBox()]);
  return Math.round(row!.y - box!.y);
}
/** Scroll one pane so the row sits a third of the way down, as a reader would. */
async function scrollPane(page: Page, which: 'before' | 'after', anchor: string) {
  const [top, box] = await Promise.all([rowTop(page, which, anchor), pane(page, which).boundingBox()]);
  await pane(page, which).evaluate((node, delta) => { node.scrollTop += delta; }, top - box!.height / 3);
}

test('side by side, the Before and After panes scroll as one and keep unchanged rows level', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 700 });
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: [] }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [], jobs: [], publications: [], operation: null } }));
  await page.route('**/api/change-sets/cs-scroll', route => route.fulfill({ json: view }));
  await page.route('**/api/change-sets/cs-scroll/items/**', route => route.fulfill({ json: { item, before: { rows: compared.before }, after: { rows: compared.after } } }));
  await page.goto('/change-sets/cs-scroll');
  await page.getByRole('button', { name: 'Compare' }).click();
  const comparison = page.getByRole('dialog', { name: 'Guide' });
  await expect(comparison.getByRole('region', { name: 'After version' }).locator('[data-row-state="added"]').first()).toBeInViewport();

  // Opening reveals the first change on both sides.
  await expect(comparison.getByRole('region', { name: 'Before version' }).locator('[data-row-state="changed"]').first()).toBeInViewport();

  // Scrolling Before past the change brings After along, with the shared rows level.
  await scrollPane(page, 'before', 'q20');
  await expect.poll(async () => Math.abs(await rowTop(page, 'before', 'q20') - await rowTop(page, 'after', 'q20'))).toBeLessThanOrEqual(2);

  // And the other way round, back above the change.
  await scrollPane(page, 'after', 'p10');
  await expect.poll(async () => Math.abs(await rowTop(page, 'before', 'p10') - await rowTop(page, 'after', 'p10'))).toBeLessThanOrEqual(2);
});
