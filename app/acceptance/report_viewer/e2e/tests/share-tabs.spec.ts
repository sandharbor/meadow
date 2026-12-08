/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';

const run = (runId: string) => ({ runId, sourceId: 'meadow', sourceLabel: 'Meadow', publicationBlockedReason: null, scenarioCount: 1, status: 'passed', createdAt: null, totalDurationSeconds: null, scenarios: [{ slug: 'scenario', status: 'passed', hasIssues: false }] });

test('the Share dialog keeps runs and change sets on separate tabs, and an untitled change set reads as untitled', async ({ page }) => {
  const changeSets = [
    { id: 'cs-named', label: 'Checkout fix', beforeRunId: 'run-a', afterRunId: 'run-b', createdAt: new Date().toISOString() },
    { id: 'cs-untitled', label: '', beforeRunId: 'run-b', afterRunId: 'run-c', createdAt: new Date().toISOString() },
  ];
  const publication = { awsProfile: 'profile', bucket: 'bucket', prefix: 'reports/meadow', publicBaseUrl: 'https://reports.example/meadow/' };
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: ['run-a', 'run-b', 'run-c'].map(run) }));
  await page.route('**/api/change-sets', route => route.fulfill({ json: { changeSets } }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [{ id: 'meadow', label: 'Meadow', publication }], jobs: [], publications: [], operation: null } }));
  await page.goto('/shared');
  await page.getByRole('button', { name: 'Share…' }).click();
  const dialog = page.getByRole('dialog');

  // Runs are the first tab; change sets wait on their own.
  await expect(dialog.getByRole('tab', { name: /^Runs/ })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('tabpanel')).toContainText('run-a');
  await expect(dialog.getByText('Checkout fix')).toHaveCount(0);

  await dialog.getByRole('tab', { name: /^Change sets/ }).click();
  await expect(dialog.getByRole('tabpanel').getByText('Untitled change set')).toBeVisible();
  await dialog.getByRole('tabpanel').getByRole('checkbox').first().check();
  await expect(dialog.getByRole('tab', { name: /^Change sets/ })).toContainText('1 selected');
  // Its two runs come along and show as selected on the Runs tab.
  await expect(dialog.getByRole('tab', { name: /^Runs/ })).toContainText('2 selected');
  await dialog.getByRole('tab', { name: /^Runs/ }).click();
  await expect(dialog.getByRole('tabpanel').getByText('Required by “Checkout fix”')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Publish 2 run(s), 1 change set(s)' })).toBeEnabled();
});

test('a change set can be created before it has a label', async ({ page }) => {
  let created: unknown;
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: ['run-a', 'run-b'].map(run) }));
  await page.route('**/api/change-sets', route => route.fulfill({ json: { changeSets: [] } }));
  await page.route('**/api/report-tooling/change-sets', async route => {
    created = route.request().postDataJSON();
    await route.fulfill({ json: { id: 'cs-new', label: '', beforeRunId: 'run-a', afterRunId: 'run-b', createdAt: new Date().toISOString() } });
  });
  await page.route('**/api/change-sets/cs-new', route => route.fulfill({ json: { changeSet: { id: 'cs-new', label: '', beforeRunId: 'run-a', afterRunId: 'run-b', createdAt: new Date().toISOString() } } }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [], jobs: [], publications: [], operation: null } }));
  await page.goto('/change-sets');
  await page.getByRole('button', { name: 'New change set' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Before' }).click(); await dialog.getByRole('option').filter({ hasText: 'run-a' }).click();
  await dialog.getByRole('combobox', { name: 'After' }).click(); await dialog.getByRole('option').filter({ hasText: 'run-b' }).click();
  await dialog.getByRole('button', { name: 'Create change set' }).click();
  await expect(page.getByRole('heading', { name: 'Untitled change set' })).toBeVisible();
  expect(created).toMatchObject({ label: '', before: 'run-a', after: 'run-b' });
});
