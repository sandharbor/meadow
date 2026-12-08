/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';

const runs = [
  { runId: 'run-new', sourceId: 'meadow', sourceLabel: 'Meadow', publicationBlockedReason: null, scenarioCount: 4, status: 'passed', createdAt: new Date(Date.now() - 3_600_000).toISOString(), totalDurationSeconds: 8,
    notes: 'Stripe payment link workflow', scenarios: ['a', 'b', 'c', 'd'].map(slug => ({ slug, status: 'passed', hasIssues: false })) },
  { runId: 'run-old', sourceId: 'meadow', sourceLabel: 'Meadow', publicationBlockedReason: null, scenarioCount: 2, status: 'failed', createdAt: new Date(Date.now() - 7_200_000).toISOString(), totalDurationSeconds: 6,
    notes: 'Stripe checkout restart recovery', scenarios: [{ slug: 'a', status: 'failed', hasIssues: false }, { slug: 'b', status: 'passed', hasIssues: false }] },
];

test('the change set run picker lists each run like the Share dialog, across the whole dialog', async ({ page }) => {
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: runs }));
  await page.route('**/api/change-sets', route => route.fulfill({ json: { changeSets: [] } }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [], jobs: [], publications: [], operation: null } }));
  await page.goto('/change-sets');
  await page.getByRole('button', { name: 'New change set' }).click();
  const dialog = page.getByRole('dialog');
  const before = dialog.getByRole('combobox', { name: 'Before' });
  await expect(before).toHaveText('Choose a run…');

  await before.click();
  const list = dialog.getByRole('listbox', { name: 'Before' });
  const options = list.getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText('run-new');
  await expect(options.first()).toContainText('Stripe payment link workflow');
  await expect(options.first()).toContainText('1 hr ago');
  await expect(options.first()).toContainText('8s');
  await expect(options.nth(1)).toContainText('FAIL');
  const [listBox, dialogBox, triggerBox] = await Promise.all([list.boundingBox(), dialog.boundingBox(), before.boundingBox()]);
  expect(listBox!.width).toBeGreaterThan(triggerBox!.width * 1.8);
  expect(listBox!.width).toBeGreaterThan(dialogBox!.width - 80);
  expect(listBox!.y).toBeGreaterThan(triggerBox!.y + triggerBox!.height - 1);

  await options.nth(1).click();
  await expect(list).toBeHidden();
  await expect(before).toContainText('run-old');
  await expect(dialog.getByText('2 scenarios · 1 passed · 1 failed')).toBeVisible();

  // Keyboard: open, move, choose; Escape closes only the list.
  const after = dialog.getByRole('combobox', { name: 'After' });
  await after.focus(); await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('listbox', { name: 'After' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('listbox', { name: 'After' })).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await expect(after).toContainText('run-new');
});
