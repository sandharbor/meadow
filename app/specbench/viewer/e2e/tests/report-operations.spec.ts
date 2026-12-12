/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';

test('share permits eligible runs from either source at the selected destination', async ({ page }) => {
  const runs = [
    { runId: 'run-a', sourceId: 'extended', sourceLabel: 'Extended', publicationBlockedReason: null, scenarioCount: 1, status: 'failed', scenarios: [{ slug: 'scenario', status: 'failed', hasIssues: false }] },
    { runId: 'meadow--run-b', sourceId: 'meadow', sourceLabel: 'Meadow', publicationBlockedReason: null, scenarioCount: 1, status: 'passed', scenarios: [{ slug: 'scenario', status: 'passed', hasIssues: false }] },
    { runId: 'unknown', sourceId: 'extended', sourceLabel: 'Extended', publicationBlockedReason: 'Run origin is unknown', scenarioCount: 0, status: 'unknown', scenarios: [] },
  ];
  const publication = { awsProfile: 'explicit-developer', bucket: 'report-bucket', prefix: 'reports/extended', publicBaseUrl: 'https://reports.example/extended/' };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Extended Application', controlUrl: 'http://localhost:17475/workspace/' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: runs }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', defaultPublicationSourceId: 'meadow', profile: { id: 'extended', label: 'Extended' }, sources: [{ id: 'extended', label: 'Extended', publication }, { id: 'meadow', label: 'Meadow', publication: { ...publication, prefix: 'reports/meadow' } }], jobs: [], publications: [], operation: null } }));
  await page.route('**/api/report-tooling/plan', async route => {
    expect(route.request().postDataJSON()).toEqual({ runIds: ['run-a'], changeSetIds: [], sourceId: 'extended', includeBrowserApp: true });
    await route.fulfill({ json: { id: 'snapshot', sourceId: 'extended', label: 'Extended', runIds: ['run-a'], ...publication, prefix: 'reports/extended/snapshot', url: 'https://reports.example/extended/snapshot/' } });
  });
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Switch environment/ })).toBeVisible();
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByRole('button', { name: 'Share…' })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'SpecBench runs' }).getByRole('link', { name: 'Shared' }).click();
  await expect(page).toHaveURL(/\/shared$/);
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Share…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox')).toHaveValue('meadow');
  await dialog.getByRole('combobox').selectOption('extended');
  await expect(dialog.getByText('AWS profile: explicit-developer')).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /Include interactive browser app/ })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: /meadow--run-b/ })).toBeEnabled();
  await expect(dialog.getByRole('checkbox', { name: /Run origin is unknown/ })).toBeDisabled();
  await page.route('**/api/report-tooling/start', async route => {
    expect(route.request().postDataJSON()).toMatchObject({ kind: 'publish', selection: { id: 'snapshot', prefix: 'reports/extended/snapshot', description: '' } });
    await route.fulfill({ json: { id: 'background-job' } });
  });
  await expect(dialog.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /run-a/ }).check();
  await dialog.getByRole('button', { name: 'Publish 1 run(s)' }).click();
  await expect(dialog).toBeHidden();
});

test('publishing stays in the dialog and explains why when the runs cannot be planned', async ({ page }) => {
  const runs = [{ runId: 'run-a', sourceId: 'meadow', sourceLabel: 'Meadow', publicationBlockedReason: null, scenarioCount: 1, status: 'passed', scenarios: [{ slug: 'scenario', status: 'passed', hasIssues: false }] }];
  const publication = { awsProfile: 'profile', bucket: 'bucket', prefix: 'reports/meadow', publicBaseUrl: 'https://reports.example/meadow/' };
  let started = false;
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: runs }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [{ id: 'meadow', label: 'Meadow', publication }], jobs: [], publications: [], operation: null } }));
  await page.route('**/api/report-tooling/plan', route => route.fulfill({ status: 400, json: { error: 'Error: run-a: The run changed after it was captured.' } }));
  await page.route('**/api/report-tooling/start', async route => { started = true; await route.fulfill({ json: {} }); });
  await page.goto('/shared');
  await page.getByRole('button', { name: 'Share…' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: /run-a/ }).check();
  await dialog.getByRole('button', { name: 'Publish 1 run(s)' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('run-a: The run changed after it was captured.');
  await expect(dialog).toBeVisible();
  expect(started).toBe(false);
});

test('empty runs still offer full-suite execution and standalone tools have no environment switch', async ({ page }) => {
  await page.route('**/api/runs', route => route.fulfill({ json: [] }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [], jobs: [], publications: [], operation: null } }));
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.goto('/'); await expect(page.getByRole('button', { name: 'Run specs' })).toBeEnabled();
  await expect(page.getByRole('link', { name: /Switch environment/ })).toHaveCount(0);
  await page.route('**/api/report-tooling/start', async route => { expect(route.request().postDataJSON()).toEqual({ kind: 'e2e' }); await route.fulfill({ json: { id: 'background-job' } }); });
  await page.getByRole('button', { name: 'Run specs' }).click();
});

test('publications match source-prefixed runs whether or not the record kept the prefix', async ({ page }) => {
  const runs = [
    { runId: 'meadow--run-b', sourceId: 'meadow', sourceLabel: 'Meadow', publicationBlockedReason: null, scenarioCount: 1, status: 'passed', scenarios: [{ slug: 'scenario', status: 'passed', hasIssues: false }], createdAt: null, totalDurationSeconds: null },
    { runId: 'run-c', sourceId: 'extended', sourceLabel: 'Extended', publicationBlockedReason: null, scenarioCount: 1, status: 'passed', scenarios: [{ slug: 'scenario', status: 'passed', hasIssues: false }], createdAt: null, totalDurationSeconds: null },
  ];
  const publication = { id: 'snapshot', sourceId: 'meadow', label: 'Meadow', runIds: ['run-b', 'gone'], captures: {}, bucket: 'bucket', awsProfile: 'profile', prefix: 'reports/meadow/snapshot', url: 'https://reports.example/meadow/snapshot/', createdAt: '2026-12-03T00:00:00.000Z' };
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: runs }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'extended', label: 'Extended' }, sources: [], jobs: [], publications: [publication], operation: null } }));
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Shared ↗' })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Shared ↗' })).toHaveAttribute('href', publication.url);
  await page.getByRole('navigation', { name: 'SpecBench runs' }).getByRole('link', { name: /Shared/ }).click();
  const history = page.getByRole('list', { name: 'Publication history' });
  await expect(history.getByRole('link', { name: 'run-b' })).toHaveAttribute('href', '/meadow--run-b');
  await expect(history.getByRole('link', { name: 'gone' })).toHaveCount(0);
  await expect(history.getByText('gone')).toBeVisible();
});

test('a running publication shows its step and how far it has counted', async ({ page }) => {
  const plan = { id: 'snapshot', sourceId: 'meadow', label: 'Meadow', runIds: ['run-b'], captures: {}, bucket: 'bucket', awsProfile: 'profile', prefix: 'reports/meadow/snapshot', url: 'https://reports.example/meadow/snapshot/', createdAt: new Date().toISOString() };
  const job = { id: 'publish-job', kind: 'publish', state: 'running', createdAt: new Date().toISOString(), plan, progress: { step: 'Uploading files', stepNumber: 3, stepCount: 4, done: 3750, total: 15000 } };
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: [] }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [], jobs: [job], publications: [], operation: null } }));
  await page.goto('/shared');
  await expect(page.getByText('Publishing 1 run(s) to Meadow')).toBeVisible();
  await expect(page.getByText('Step 3 of 4: Uploading files')).toBeVisible();
  await expect(page.getByText('3,750 / 15,000 · 25%')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Uploading files' })).toHaveAttribute('aria-valuenow', '3750');
});

test('sharing details expand and collapse while several tasks make progress', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const plan = { id: 'snapshot', sourceId: 'meadow', label: 'Meadow', runIds: ['run-b'] };
  const tasks = [
    { name: 'Scenario evidence', done: 2, total: 5, complete: false },
    { name: 'Browser app', done: 0, total: 1, complete: false },
    { name: 'S3 uploads', done: 300, total: 840, complete: false },
  ];
  const job = { id: 'publishing', kind: 'publish', state: 'running', createdAt: new Date().toISOString(), plan,
    progress: { step: 'Preparing reports', stepNumber: 1, stepCount: 3, done: 0, total: 3, tasks } };
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: [] }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { profile: { id: 'meadow', label: 'Meadow' }, sources: [], jobs: [job], publications: [], operation: null } }));
  await page.goto('/shared');
  const toggle = page.getByText('Sharing details');
  await expect(page.getByText('Browser app')).toBeHidden();
  await toggle.click();
  await expect(page.getByText('Browser app')).toBeVisible();
  await expect(page.getByText('300 / 840')).toBeVisible();
  tasks[2].done = 400;
  await expect(page.getByText('400 / 840')).toBeVisible();
  expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(390);
  await toggle.click();
  await expect(page.getByText('400 / 840')).toBeHidden();
  await expect(page.getByRole('progressbar', { name: 'Preparing reports' })).toBeVisible();
});

test('a live timing dialog follows the share through verification and reopens from history', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const plan = { id: 'snapshot', sourceId: 'meadow', label: 'Meadow', runIds: ['run-b'], createdAt: new Date().toISOString(), url: 'https://reports.example/snapshot/' };
  const tasks = [
    { name: 'Browser app', done: 1, total: 1, complete: true, startMs: 500, endMs: 6500 },
    { name: 'S3 uploads', done: 30, total: 30, complete: true, startMs: 2000, endMs: 8000 },
  ];
  let complete = false;
  const job = { id: 'share', kind: 'publish', state: 'running', createdAt: plan.createdAt, plan, elapsedMs: 8100,
    progress: { step: 'Verifying the public URL', stepNumber: 3, stepCount: 3, done: 2, total: 3, tasks } };
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: [] }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { profile: { id: 'meadow', label: 'Meadow' }, sources: [],
    jobs: complete ? [] : [job], publications: complete ? [{ ...plan, timing: { elapsedMs: 9000, tasks, copied: 10 } }] : [], operation: null } }));
  await page.goto('/shared');
  await page.getByRole('button', { name: '8.10s elapsed' }).click();
  const dialog = page.getByRole('dialog', { name: 'Time to share' });
  await expect(dialog.getByText('so far')).toBeVisible();
  complete = true;
  await expect(dialog.getByText(/S3 copied 10/)).toBeVisible();
  await expect(dialog.getByText('6.00s')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Shared in 9.00s' }).click();
  await expect(dialog.getByRole('list', { name: 'Sharing timeline' })).toBeVisible();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('shares carry a description that can be edited, and deletion offers remote and local', async ({ page }) => {
  const runs = [{ runId: 'run-a', sourceId: 'meadow', sourceLabel: 'Meadow', publicationBlockedReason: null, scenarioCount: 1, status: 'passed', scenarios: [{ slug: 'scenario', status: 'passed', hasIssues: false }] }];
  const destination = { awsProfile: 'profile', bucket: 'bucket', prefix: 'reports/meadow', publicBaseUrl: 'https://reports.example/meadow/' };
  const shared = { id: 'snapshot', sourceId: 'meadow', label: 'Meadow', runIds: ['run-a'], captures: {}, bucket: 'bucket', awsProfile: 'profile', prefix: 'reports/meadow/snapshot', url: 'https://reports.example/meadow/snapshot/', createdAt: new Date().toISOString(), description: 'Release candidate check' };
  const gone = { ...shared, id: 'gone', prefix: 'reports/meadow/gone', url: 'https://reports.example/meadow/gone/', description: 'Old share', remoteDeletedAt: new Date().toISOString() };
  const requests: Record<string, unknown> = {};
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: runs }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [{ id: 'meadow', label: 'Meadow', publication: destination }], jobs: [], publications: [shared, gone], operation: null } }));
  await page.route('**/api/report-tooling/plan', route => route.fulfill({ json: { ...shared, id: 'next', description: undefined } }));
  await page.route(/\/api\/report-tooling\/(start|publications\/.*)$/, async route => { requests[new URL(route.request().url()).pathname] = route.request().postDataJSON(); await route.fulfill({ json: { ok: true } }); });
  await page.goto('/shared');

  const list = page.getByRole('list', { name: 'Publication history' });
  await expect(list.getByText('Release candidate check')).toBeVisible();
  await expect(list.getByText('Files deleted')).toBeVisible();
  await expect(list.getByRole('button', { name: 'Copy link' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Share…' }).click();
  await page.getByRole('dialog').getByLabel(/Description/).fill('Nightly for review');
  await page.getByRole('dialog').getByRole('checkbox', { name: /run-a/ }).check();
  await page.getByRole('button', { name: 'Publish 1 run(s)' }).click();
  await expect.poll(() => requests['/api/report-tooling/start']).toMatchObject({ kind: 'publish', selection: { id: 'next', description: 'Nightly for review' } });

  await page.getByRole('button', { name: 'More actions for Release candidate check' }).click();
  await page.getByRole('menuitem', { name: 'Edit description' }).click();
  await expect(page.getByRole('dialog').getByLabel(/Description/)).toHaveValue('Release candidate check');
  await page.getByRole('dialog').getByLabel(/Description/).fill('Approved release candidate');
  await page.getByRole('button', { name: 'Save' }).click();
  expect(requests['/api/report-tooling/publications/meadow/snapshot/description']).toEqual({ description: 'Approved release candidate' });

  await page.getByRole('button', { name: 'More actions for Release candidate check' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  const remote = page.getByRole('checkbox', { name: /Remote/ }); const local = page.getByRole('checkbox', { name: /Local/ });
  await expect(remote).toBeChecked(); await expect(local).toBeChecked();
  await remote.uncheck(); await local.uncheck();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();
  await remote.check();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  expect(requests['/api/report-tooling/publications/meadow/snapshot/delete']).toEqual({ remote: true, local: false });

  await page.getByRole('button', { name: 'More actions for Old share' }).click();
  await page.getByRole('menuitem', { name: 'Delete…' }).click();
  await expect(page.getByRole('checkbox', { name: /Remote/ })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: /Remote/ })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Local/ })).toBeChecked();
});

test('a failed share can be retried from its row, and the retry replaces it', async ({ page }) => {
  const plan = { id: 'snapshot', sourceId: 'meadow', label: 'Meadow', runIds: ['run-b'], captures: {}, bucket: 'bucket', awsProfile: 'profile', prefix: 'reports/meadow/snapshot', url: 'https://reports.example/meadow/snapshot/', createdAt: new Date().toISOString() };
  const failed = { id: 'failed-job', kind: 'publish', state: 'failed', createdAt: new Date().toISOString(), plan, error: 'The AWS sign-in for profile profile has expired.' };
  let jobs: object[] = [failed];
  let retry: { token?: string } | null = null;
  await page.route('**/api/tooling-profile', route => route.fulfill({ json: { label: 'Meadow' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: [] }));
  await page.route('**/api/report-tooling', route => route.fulfill({ json: { mutationToken: 'token', profile: { id: 'meadow', label: 'Meadow' }, sources: [], jobs, publications: [], operation: null } }));
  await page.route('**/api/report-tooling/retry/failed-job', async route => {
    retry = { token: route.request().headers()['x-meadow-token'] };
    const next = { id: 'retry-job', kind: 'publish', state: 'running', createdAt: new Date().toISOString(), plan: { ...plan, id: 'retry' } };
    jobs = [next, { ...failed, retriedAs: next.id }];
    await route.fulfill({ json: next });
  });
  await page.goto('/shared');
  await expect(page.getByText('Publication failed: 1 run(s) to Meadow')).toBeVisible();
  await expect(page.getByText('The AWS sign-in for profile profile has expired.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => retry).toEqual({ token: 'token' });
  await expect(page.getByText('Publishing 1 run(s) to Meadow')).toBeVisible();
  await expect(page.getByText('Publication failed: 1 run(s) to Meadow')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});
