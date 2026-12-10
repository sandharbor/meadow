import { currentArtifactsDirectory } from '../../../../shared_code/shared_dev/toolingConfig.ts';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const text = (value: string) => ({ segments: [{ kind: 'text', text: value }] });
const section = (id: string, heading: string, value: string) => ({ id, heading, blocks: [{ kind: 'paragraph', text: text(value) }] });
const workflow = { id: 'demo-flow', name: 'Demo Flow', documentKind: 'workflow', description: text('A two-step demonstration.'), stepIds: ['demo-flow/begin', 'demo-flow/finish'],
  sections: [section('purpose', 'Purpose and boundaries', 'Show steps.'), section('trigger', 'Trigger and inputs', 'A request.'),
    section('participants', 'Participants', 'The author and the service.'), section('outcomes', 'Outcomes', 'Done.')] };
const step = (id: string, name: string) => ({ id, name, documentKind: 'workflow-step', workflowId: workflow.id, description: text(`${name} the flow.`),
  sections: [section('actor', 'Who acts', 'The author.'), section('behavior', 'What happens', `${name}s.`)] });

test('step indicators reflect run evidence, open step and workflow details, and link back to exact checks', async ({ page, request }) => {
  const root = currentArtifactsDirectory();
  mkdirSync(root, { recursive: true });
  const run = mkdtempSync(path.join(root, 'rv-workflow-steps-'));
  const runId = path.basename(run);
  const source = [
    'test("demo", async ({ demonstrateStep }) => {',
    '  await demonstrateStep(beginStep, () => page.expectBegun());',
    '  await demonstrateStep(finishStep, () => page.expectFinished());',
    '});',
  ].join('\n');
  const checks = [{ stepId: 'demo-flow/begin', workflowId: workflow.id, line: 2, endLine: 2 }, { stepId: 'demo-flow/finish', workflowId: workflow.id, line: 3, endLine: 3 }];
  const cases = [
    { scenarioId: 'passed', status: 'passed', workflowStepEvidence: [{ stepId: 'demo-flow/begin', line: 2, status: 'passed' }] },
    { scenarioId: 'failed', status: 'failed', workflowStepEvidence: [{ stepId: 'demo-flow/begin', line: 2, status: 'passed' }, { stepId: 'demo-flow/finish', line: 3, status: 'failed' }] },
    { scenarioId: 'skipped', status: 'skipped', workflowStepEvidence: undefined },
  ];
  for (const scenario of cases) {
    const directory = path.join(run, scenario.scenarioId);
    mkdirSync(directory);
    const info = { ...scenario, testName: `Example ${scenario.scenarioId}`, duration: 1, executionSurface: 'browser', conceptIds: [], appAreaDocIds: [], subAreaDocIds: [], bundleDocIds: [],
      designPressureIds: [], workflowStepChecks: checks, keyFrames: [] };
    writeFileSync(path.join(directory, 'status.txt'), scenario.status);
    writeFileSync(path.join(directory, 'report-meta.json'), JSON.stringify({ version: 1, scenarioInfo: info }));
    writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify({ ...info, testSource: source, logs: [], homeCommits: [], homeCommitMeta: [], minioCommitMeta: [], ticks: [], uncommittedEntries: [] }));
  }
  const catalog = await (await request.get('/api/documents')).json();
  writeFileSync(path.join(run, 'documents.json'), JSON.stringify({ ...catalog, version: 1, capturedAt: new Date().toISOString(),
    documents: [...catalog.documents.map((document: { descriptionText: unknown }) => ({ ...document, description: document.descriptionText })),
      workflow, step('demo-flow/begin', 'Begin'), step('demo-flow/finish', 'Finish')],
    scenarios: [...cases, { scenarioId: 'absent' }].map(scenario => ({ scenarioId: scenario.scenarioId, testFile: `${scenario.scenarioId}.spec.ts`,
      conceptIds: [], bundleDocIds: [], appAreaDocIds: [], subAreaDocIds: [], designPressureIds: [], workflowStepChecks: checks })),
  }));
  try {
    await page.goto(`/${runId}/passed?tab=test-code`);
    const begin = page.getByRole('button', { name: 'Workflow step Begin, Passed', exact: true });
    await expect(begin).toHaveAttribute('title', /Demo Flow — step 1 of 2: Begin/);
    // A declared check that never ran is not shown as verified.
    await expect(page.getByRole('button', { name: 'Workflow step Finish, Not reached', exact: true })).toHaveAttribute('data-step-status', 'not-reached');

    await begin.click();
    const panel = page.getByRole('dialog', { name: 'Floating concept details', exact: true });
    await expect(panel.getByRole('heading', { name: 'Begin', exact: true })).toBeVisible();
    const position = panel.getByRole('navigation', { name: 'Workflow position', exact: true });
    await expect(position).toContainText('Step 1 of 2 in Demo Flow');
    const evidence = panel.getByRole('region', { name: 'Step evidence', exact: true });
    await expect(evidence.getByRole('listitem')).toHaveCount(4);
    await expect(evidence.getByRole('listitem').filter({ hasText: 'Example passed' })).toContainText('Passed');
    await expect(evidence.getByRole('listitem').filter({ hasText: 'Example failed' })).toContainText('Passed');
    await expect(evidence.getByRole('listitem').filter({ hasText: 'Example skipped' })).toContainText('Scenario skipped');

    await position.getByRole('link', { name: 'Finish', exact: true }).click();
    await expect(panel.getByRole('heading', { name: 'Finish', exact: true })).toBeVisible();
    await expect(evidence.getByRole('listitem').filter({ hasText: 'Example passed' })).toContainText('Not reached');
    await expect(evidence.getByRole('listitem').filter({ hasText: 'Example failed' })).toContainText('Failed');
    await expect(evidence.getByRole('listitem').filter({ hasText: 'absent.spec.ts' })).toContainText('Not run in this run');

    await position.getByRole('link', { name: 'Demo Flow', exact: true }).click();
    const steps = panel.getByRole('region', { name: 'Steps', exact: true });
    await expect(steps.getByRole('listitem')).toHaveCount(2);
    await expect(steps.getByRole('listitem').first()).toContainText('2 passed');
    await expect(steps.getByRole('listitem').first()).toContainText('1 scenario skipped');
    await expect(steps.getByRole('listitem').last()).toContainText('1 failed');
    await expect(steps.getByRole('listitem').last()).toContainText('1 not reached');

    await steps.getByRole('link', { name: 'Finish', exact: true }).click();
    await evidence.getByRole('link', { name: 'Example failed', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${runId}/failed\\?.*line=3`));
    await expect(page.locator('[data-source-linked]')).toHaveAttribute('data-source-line', '3');
    await expect(page.getByRole('button', { name: 'Workflow step Finish, Failed', exact: true })).toBeVisible();
  } finally {
    await page.goto('about:blank');
    rmSync(run, { recursive: true, force: true });
  }
});
