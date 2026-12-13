import { currentArtifactsDirectory } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { createWorkflowLanguage } from '../../../../concepts/workflows.ts';
import { reportFilterAddress } from '../pages/reportFilterAddress.ts';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

test('captured documents connect pressure, area, prose, backlinks and explicit scenario evidence', async ({ page, request }, testInfo) => {
  const root = currentArtifactsDirectory();
  mkdirSync(root, { recursive: true });
  const run = mkdtempSync(path.join(root, 'rv-pressure-'));
  const runId = path.basename(run);
  const catalog = await (await request.get('/api/documents')).json();
  const pressureId = 'prevent-accidental-sharing';
  const pressureName = 'Prevent accidental sharing of sensitive material';
  const cases = [
    { scenarioId: 'passed', status: 'passed', appAreaDocIds: ['bundle/sourcing'], designPressureIds: [pressureId] },
    { scenarioId: 'failed', status: 'failed', appAreaDocIds: ['bundle/curation'], designPressureIds: [pressureId] },
    { scenarioId: 'skipped', status: 'skipped', appAreaDocIds: ['bundle/sourcing'], designPressureIds: [pressureId] },
    { scenarioId: 'incidental', status: 'passed', appAreaDocIds: ['bundle/sourcing'], designPressureIds: [] },
  ];
  for (const scenario of cases) {
    const directory = path.join(run, scenario.scenarioId);
    mkdirSync(directory);
    const info = { ...scenario, testName: `Example ${scenario.scenarioId}`, nameText: { segments: [{ kind: 'text', text: `Readable example ${scenario.scenarioId}` }] }, duration: 1, executionSurface: 'browser',
      conceptIds: ['sensitive'], subAreaDocIds: [], bundleDocIds: [], keyFrames: [] };
    writeFileSync(path.join(directory, 'status.txt'), scenario.status);
    writeFileSync(path.join(directory, 'report-meta.json'), JSON.stringify({ version: 1, scenarioInfo: info }));
    writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({ ...info, logs: [], homeCommits: [], homeCommitMeta: [], minioCommitMeta: [], ticks: [], uncommittedEntries: [] }));
  }
  const snapshot = { ...catalog, version: 1, capturedAt: new Date().toISOString(),
    documents: catalog.documents.map((document: { id: string; descriptionText: unknown }) => ({ ...document, description: document.descriptionText,
      ...(document.id === 'sensitive' ? { name: 'Captured sensitive page' } : {}) })),
    scenarios: [...cases, { scenarioId: 'absent', designPressureIds: [pressureId] }].map(scenario => ({ ...scenario,
      testFile: `${scenario.scenarioId}.spec.ts`, conceptIds: ['sensitive'], bundleDocIds: [], subAreaDocIds: [], appAreaDocIds: [] })),
  };
  const { defineWorkflow, defineWorkflowStep } = createWorkflowLanguage<string>();
  const description = { segments: [{ kind: 'text', text: 'Example' }] } as const;
  const step = { appAreaIds: ['bundle/sourcing'], description, actor: description, behavior: description, workflowId: 'example-flow' };
  const start = defineWorkflowStep({ ...step, id: 'example-start', name: 'Start example' });
  const finish = defineWorkflowStep({ ...step, id: 'example-finish', name: 'Finish example' });
  const workflow = defineWorkflow({ id: step.workflowId, name: 'Example workflow', appAreaIds: step.appAreaIds, description,
    purpose: description, trigger: description, participants: description, outcomes: description, steps: [start, finish] });
  const crossStep = defineWorkflowStep({ ...step, id: 'cross-step', name: 'Cross-area step', workflowId: 'cross-flow', appAreaIds: ['bundle/review'] });
  const crossWorkflow = defineWorkflow({ id: crossStep.workflowId, name: 'Cross-area workflow', appAreaIds: ['bundle/curation', 'bundle/review'],
    description, purpose: description, trigger: description, participants: description, outcomes: description, steps: [crossStep] });
  snapshot.documents.push(workflow, finish, start, crossWorkflow, crossStep);
  writeFileSync(path.join(run, 'documents.json'), JSON.stringify(snapshot));
  try {
    await page.goto(`/${runId}?view=details&surface=browser`);
    const row = page.getByRole('region', { name: 'Design pressures', exact: true });
    await expect(row).toBeHidden();
    await page.getByText('Browse docs', { exact: true }).click();
    await page.getByRole('tab', { name: 'Design pressures', exact: true }).click();
    for (const status of ['passed', 'failed', 'skipped']) await expect(row).toContainText(`1 ${status}`);
    await expect(row).toContainText('1 declared, not run');
    const originalUrl = page.url();
    await page.getByRole('tab', { name: 'App areas', exact: true }).click();
    const sourcing = page.getByRole('region', { name: 'Bundle Sourcing documents', exact: true });
    const curation = page.getByRole('region', { name: 'Bundle Curation documents', exact: true });
    await expect(sourcing.getByRole('button', { name: 'Proposal Tracking Sensitivity', exact: true })).toBeVisible();
    await expect(curation.getByRole('button', { name: 'Proposal Tracking Sensitivity', exact: true })).toBeVisible();
    await expect(curation.getByRole('button', { name: 'Captured sensitive page', exact: true })).toBeVisible();
    await expect(sourcing.getByRole('button', { name: 'Captured sensitive page', exact: true })).toHaveCount(0);
    const docs = page.getByRole('tabpanel', { name: 'App areas', exact: true });
    await expect(docs).not.toContainText(/\((workflow|UI) sub-area\)/);
    await expect(sourcing.getByRole('heading')).toHaveText(['Bundle Sourcing', 'Workflows', 'Workflow subareas', 'UI areas', 'Other documents']);
    const tray = sourcing.getByRole('button', { name: 'Changes Tray', exact: true }).locator('..');
    await expect(tray.getByRole('list').getByRole('button', { name: 'Page Changes Panel' })).toBeVisible();
    await expect(tray).not.toContainText('Page Changes Filters');
    await expect(sourcing.getByRole('button', { name: 'Source Review Workspace', exact: true })).toBeVisible();
    await expect(sourcing.getByRole('button', { name: 'Steps for Example workflow' })).toHaveAttribute('aria-expanded', 'false');
    const generation = page.getByRole('region', { name: 'Bundle Generation documents', exact: true });
    const customization = generation.getByRole('button', { name: 'Bundle Customization', exact: true }).locator('..');
    await expect(customization.getByRole('list').getByRole('button')).toHaveText(['Generation Hooks', 'Generated Bundle Search', 'Tag Page Generation']);
    await page.getByRole('tab', { name: 'Workflows', exact: true }).click();
    const lanes = page.getByRole('region', { name: 'Workflow area swim lanes' });
    await expect(lanes).not.toContainText(/Source Review Workspace|Changes Tray|Bundle Customization|Generation Hooks|Publishing/);
    const single = lanes.getByRole('group', { name: 'Example workflow', exact: true });
    const cross = lanes.getByRole('group', { name: 'Cross-area workflow', exact: true });
    await expect(single).toContainText('Bundle Sourcing');
    await expect(cross).toHaveCount(1);
    await expect(cross.locator('[data-applicable="true"]')).toHaveCount(2);
    await expect(cross.locator('[data-area-id="bundle/generation"]')).toHaveAttribute('data-applicable', 'false');
    await expect(lanes.getByRole('list')).toHaveCount(0);
    const toggle = single.getByRole('button', { name: 'Steps for Example workflow' });
    await toggle.click();
    await expect(single.getByRole('list').getByRole('button')).toHaveText(['Start example', 'Finish example']);
    await expect(cross.getByRole('list')).toHaveCount(0);
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(single.getByRole('list')).toHaveCount(0);
    await page.getByRole('tab', { name: 'UI areas', exact: true }).click();
    await page.reload();
    await expect(page.getByRole('tab', { name: 'UI areas', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(tray.getByRole('button', { name: 'Page Changes Panel' })).toBeVisible();
    await expect(sourcing).not.toContainText('Source Review Workspace');
    await expect(generation).toHaveCount(0);
    await page.getByRole('tab', { name: 'Design pressures', exact: true }).click();
    await row.getByRole('button', { name: pressureName, exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Floating concept details', exact: true });
    await expect(panel.getByRole('heading', { name: pressureName, exact: true })).toBeVisible();
    await expect(panel.getByLabel('Document metadata')).toContainText('design pressure');
    await expect(panel.getByLabel('Document metadata').getByRole('link')).toHaveCount(4);
    const areaStrip = panel.getByRole('group', { name: 'Document app areas', exact: true });
    await expect(areaStrip.locator('[data-area-id]')).toHaveText(['Bundles', 'Sourcing', 'Curation', 'Generation', 'Review', 'Sharing']);
    await expect(areaStrip.locator('[data-area-id="bundles"]')).toHaveAttribute('aria-disabled', 'true');
    await expect(areaStrip.locator('[data-area-id="bundle/review"]')).toHaveAttribute('data-applicable', 'false');
    await expect(areaStrip.getByRole('link', { name: 'Generation', exact: true })).toHaveAttribute('href', `/concepts/bundle%2Fgeneration?run=${runId}`);
    await expect(panel).toContainText('Documentation captured with this run.');
    await expect(panel.getByLabel('3 related scenarios')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('design-pressure.png'), fullPage: true });
    await panel.getByText('Related scenarios (3)', { exact: true }).click();
    const evidence = panel.getByRole('region', { name: 'Scenario evidence', exact: true });
    await expect(evidence.getByRole('link', { name: 'Readable example passed', exact: true })).toBeVisible();
    await expect(evidence).toContainText('Not run (skipped)');
    await expect(evidence).toContainText('Declared, not run (1)');
    await panel.getByRole('region', { name: 'How the design responds', exact: true }).getByRole('link', { name: 'Sensitive Bundle Node', exact: true }).click();
    await expect(panel.getByRole('heading', { name: 'Captured sensitive page', exact: true })).toBeVisible();
    await expect(panel.getByLabel('Document metadata').getByRole('link')).toHaveCount(1);
    await expect(panel.getByRole('region', { name: 'Referenced by', exact: true })).toContainText(pressureName);
    await expect(panel.getByLabel('4 related scenarios')).toBeVisible();
    await expect.poll(() => reportFilterAddress(page.url())).toBe(reportFilterAddress(originalUrl));
    const [documentPage] = await Promise.all([page.waitForEvent('popup'), panel.getByRole('link', { name: 'Open in new page', exact: true }).click()]);
    await expect(documentPage).toHaveURL(new RegExp(`run=${runId}`));
    await expect(documentPage.getByRole('heading', { name: 'Captured sensitive page', exact: true })).toBeVisible();
    await documentPage.close();
    await row.getByRole('button', { name: 'Select scenarios (3)', exact: true }).click();
    await expect.poll(() => reportFilterAddress(page.url())).toMatch(/pressure=prevent-accidental-sharing/);
    await expect(page.getByRole('article', { name: 'Example incidental', exact: true })).toHaveCount(0);
    await expect(page.getByRole('article', { name: 'Example passed', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Search documents')).toBeVisible();
    await page.getByRole('tab', { name: 'Design pressures', exact: true }).click();
    await expect(row.getByRole('button', { name: 'Select scenarios (3)', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await row.getByRole('button', { name: pressureName, exact: true }).click();
    await panel.getByRole('link', { name: /Select related scenarios/ }).click();
    await expect.poll(() => reportFilterAddress(page.url())).toMatch(/surface=browser/);
    await expect.poll(() => reportFilterAddress(page.url())).toMatch(/pressure=prevent-accidental-sharing/);
    await expect(page.getByRole('article', { name: 'Example incidental', exact: true })).toHaveCount(0);
    // A corrupt new capture is an error, never a silent substitution of current prose.
    writeFileSync(path.join(run, 'documents.json'), '{broken');
    expect((await request.get(`/api/documents?run=${runId}`)).status()).toBe(500);
    await page.reload();
    await expect(page.getByRole('alert').filter({ hasText: 'Could not read the document catalog' })).toBeVisible();
    // Historical runs remain readable and distinguish unavailable associations from explicit [].
    rmSync(path.join(run, 'documents.json'));
    const legacy = await (await request.get(`/api/documents?run=${runId}`)).json();
    expect(legacy.provenance).toBe('current-fallback');
    await page.goto(`/concepts/sensitive?run=${runId}`);
    await expect(page.getByText('Current documentation · this older run has no captured document catalog.', { exact: true })).toBeVisible();
    const general = catalog.documents.find((document: { documentKind: string; appAreaIds?: string[] }) => document.documentKind === 'fixture' && !document.appAreaIds?.length);
    await page.goto(`/concepts/${general.id}?run=${runId}`);
    await expect(page.getByLabel('Document metadata')).toContainText('App areas: General');
  } finally {
    await page.goto('about:blank');
    rmSync(run, { recursive: true, force: true });
  }
});
