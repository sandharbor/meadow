/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '../../src/run/test-fixtures.js';
import { startReportViewer } from '../../src/run/reportViewer.js';
import { BundleListPage } from '../../src/run/pages/index.js';
import { conceptLink, scenarioSections, conceptImplementationNavigation, conceptRoleValidation, sourceSnapshot, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas } from '../../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });
test.use({ executionSurfaces: ['browser'] });

const name = linkedScenarioName(conceptText`Concept pages derive implemented-by navigation from exact inline participation ${conceptLink(conceptImplementationNavigation.id, "identities")}`);

const description = linkedScenarioDescription(conceptText`Open a canonical concept from a real report and follow its derived role/symbol/location link.
The highlighted source line must name the production function, and two concepts sharing a
role name must retain separate ${conceptLink(conceptImplementationNavigation.id, "identities")}. Concepts without participants show no invented links.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The canonical concept lists exact inline role symbol and location ${conceptLink(conceptImplementationNavigation.id, "identities")}.` },
  navigateActualImplementationRatherThanMetadataTuple: { type: 'test', text: conceptText`Navigate to the ${conceptLink(conceptImplementationNavigation.id, "actual implementation")} rather than the metadata tuple that describes it.` },
  pageSurvivesReloadRelatedConceptNavigationPreserves: { type: 'test', text: conceptText`The page survives reload and related-concept navigation preserves exact ${conceptLink(conceptImplementationNavigation.id, "identities")}.` },
});
const areas = scenarioAreas([]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '646aabe1-ce31-4123-a574-b9cd8ca878da' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, assertMeadowHomeState }, testInfo) => {

  await sourceCommand(() => new BundleListPage(page, expect).goto());
  const viewer = await sourceCommand(() => startReportViewer(expect));

  try {
    const { implementations } = await test.step(sections.steps.setup, async () => {
      await sourceCommand(() => page.goto(`${viewer.url}/concepts/${sourceSnapshot.id}`));
      await sourceCommand(() => expect(page.getByRole('heading', { name: 'Source Snapshot', exact: true })).toBeVisible());
      const implementations = page.getByRole('region', { name: 'Implemented by', exact: true });
      await sourceCommand(() => expect(implementations.getByRole('link', { name: /capture · captureSourceSnapshot/ })).toBeVisible());
      await sourceCommand(() => expect(implementations.getByRole('link', { name: /accept · acceptSourceSnapshot/ })).toBeVisible());
      await sourceCommand(() => checkpoint(conceptText`the canonical concept lists exact inline role symbol and location ${conceptLink(conceptImplementationNavigation.id, "identities")}`));
      return { implementations };
    });

    const { source } = await test.step(sections.steps.navigateActualImplementationRatherThanMetadataTuple, async () => {
      await sourceCommand(() => implementations.getByRole('link', { name: /capture · captureSourceSnapshot/ }).click());
      const source = page.getByRole('region', { name: 'Implementation source', exact: true });
      await sourceCommand(() => expect(source).toContainText('export async function captureSourceSnapshot'));
      const address = new URL(page.url());
      const file = address.searchParams.get('file')!;
      const line = Number(address.searchParams.get('line'));
      expect(file).toBe('runtime/service/src/shared/source-snapshot/sourceSnapshots.ts');
      // e2e-allow-raw-data: Verify a navigated concept implementation link against the actual source line.
      const actual = fs.readFileSync(path.resolve(import.meta.dirname, '../../../..', file), 'utf8').split('\n')[line - 1];
      expect(actual).toContain('export async function captureSourceSnapshot');
      await sourceCommand(() => expect(page.getByText(actual.trim(), { exact: false }).last()).toBeVisible());
      await sourceCommand(() => checkpoint(conceptText`the selected participation opens the source at its ${conceptLink(conceptImplementationNavigation.id, "real implementation declaration")}`, { keyFrames: [conceptImplementationNavigation] }));
      return { source };
    });

    await test.step(sections.steps.pageSurvivesReloadRelatedConceptNavigationPreserves, async () => {
      await sourceCommand(() => page.reload());
      await sourceCommand(() => expect(source).toContainText('export async function captureSourceSnapshot'));
      await sourceCommand(() => page.getByRole('navigation', { name: 'Related concepts', exact: true }).getByRole('link', { name: 'Source Changes During Review', exact: true }).click());
      await sourceCommand(() => expect(page.getByRole('heading', { name: 'Source Changes During Review', exact: true })).toBeVisible());
      await sourceCommand(() => expect(implementations).toHaveCount(0));
      await sourceCommand(() => expect(page.getByText('No implementation declared.', { exact: true })).toBeVisible());
      await sourceCommand(() => checkpoint(conceptText`a concept without ${conceptLink(conceptImplementationNavigation.id, "declared participants")} makes no implementation claims`, { keyFrames: [conceptRoleValidation] }));
    });
  } finally {
    await sourceCommand(() => page.goto('about:blank'));
    await sourceCommand(() => viewer.stop());
    await sourceCommand(() => testInfo.attach('report-viewer.log', { body: viewer.logs(), contentType: 'text/plain' }));
  }

  await sourceCommand(() => assertMeadowHomeState());
});
