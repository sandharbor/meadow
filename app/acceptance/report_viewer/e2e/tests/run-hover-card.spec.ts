/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect, type Page } from '@playwright/test';

const startedAt = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
const runs = [
  { runId: 'run-before', sourceId: 'meadow', sourceLabel: 'Meadow', scenarioCount: 2, status: 'failed', createdAt: startedAt, totalDurationSeconds: 42, notes: 'Before the checkout fix',
    scenarios: [{ slug: 'one', status: 'failed', hasIssues: false }, { slug: 'two', status: 'passed', hasIssues: false }] },
  { runId: 'run-after', sourceId: 'meadow', sourceLabel: 'Meadow', scenarioCount: 2, status: 'passed', createdAt: startedAt, totalDurationSeconds: 37, notes: 'With the checkout fix',
    scenarios: [{ slug: 'one', status: 'passed', hasIssues: false }, { slug: 'two', status: 'passed', hasIssues: false }] },
];
const changeSet = { id: 'cs-checkout', label: 'Checkout fix', beforeRunId: 'run-before', afterRunId: 'run-after', createdAt: new Date().toISOString() };

async function mockViewer(page: Page) {
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: runs }));
  await page.route('**/api/change-sets', route => route.fulfill({ json: { changeSets: [changeSet] } }));
  await page.route('**/api/change-sets/cs-checkout', route => route.fulfill({ json: { changeSet } }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [], jobs: [], operation: null,
    publications: [{ id: 'pub-1', sourceId: 'meadow', label: 'Meadow', runIds: ['run-before', 'run-gone'], url: 'https://reports.example/pub-1/', createdAt: new Date().toISOString() }] } }));
}

const card = (page: Page) => page.getByRole('tooltip');

test('hovering a run identifier on the change set pages shows that run\'s summary', async ({ page }) => {
  await mockViewer(page);
  await page.goto('/change-sets');
  await page.getByText('After run-after').hover();
  await expect(card(page)).toContainText('run-after');
  await expect(card(page)).toContainText('With the checkout fix');
  await expect(card(page)).toContainText('3 hr ago');
  await expect(card(page)).toContainText('37s');
  await page.mouse.move(0, 0);
  await expect(card(page)).toHaveCount(0);

  // The change set's own page, reached by keyboard as well as by pointer.
  await page.goto('/change-sets/cs-checkout');
  await page.getByRole('link', { name: 'Before run-before' }).focus();
  await expect(card(page)).toContainText('Before the checkout fix');
  await expect(card(page)).toContainText('42s');
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
});

test('hovering a shared run shows its summary; a run no longer stored locally has none', async ({ page }) => {
  await mockViewer(page);
  await page.goto('/shared');
  const history = page.getByRole('list', { name: 'Publication history' });
  await history.getByRole('link', { name: 'run-before' }).hover();
  await expect(card(page)).toContainText('Before the checkout fix');
  const box = await card(page).boundingBox();
  expect(box!.width).toBeGreaterThan(500);

  await history.getByText('run-gone').hover();
  await expect(card(page)).toHaveCount(0);
});
