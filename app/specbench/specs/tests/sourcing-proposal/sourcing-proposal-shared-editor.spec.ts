/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent } from '../../src/run/pages/index.js';
import { SelectedPageDetailComponent } from '../../src/run/pages/areas/bundle/curation/SelectedPageDetailComponent.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, sharedSourcingCuration, sourceReviewAcceptance, sourceSnapshot, tracking, scenarioSections, sourceReviewWorkspace, sourceReviewViewState, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, bundleSourcing } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`${conceptLink(sharedSourcingCuration.id, "Sourcing and curation")} share full editor behavior while retaining mode-specific ownership`);

const description = linkedScenarioDescription(conceptText`Use the complete editor in each mode: folder and selection solos, labels, hidden nodes, graph/list
selection, resize and page details. Curation inspects accepted material; sourcing stages tracking
until ${conceptLink(sourceReviewAcceptance.id, "acceptance")}. Unchanged pages retain normal details without a source-change card, and Later
preserves both modes' choices.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The ${conceptLink(sourceSnapshot.id, "accepted graph")} is ready for the common editing tools.` },
  verifyScenarioCurationSuppliesFullGraphList: { type: 'test', text: conceptText`Check that ${conceptLink(bundleCuration.id, "curation")} supplies the full graph list filters details and selection tools.` },
});
const areas = scenarioAreas([bundleCuration, bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '8200e571-3323-4e87-8ca1-817d55a94bee' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, sourceChanges, testServer, checkpoint, assertMeadowHomeState }) => {
  const { editor, filters, sourcing, acceptedConfig } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const filters = new FilterPanelComponent(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);

    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    const acceptedConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText();
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourceSnapshot.id, "accepted graph")} is ready for the common editing tools`));
    return { editor, filters, sourcing, acceptedConfig };
  });

  await test.step(sections.steps.verifyScenarioCurationSuppliesFullGraphList, async () => {
    for (const mode of ['curation', 'sourcing'] as const) {
      if (mode === 'sourcing') {
        // An unrelated source change opens a review of the same graph.
        await sourceCommand(() => sourceChanges.apply('add-review-pages', 'sourcing-review-data'));
        await sourceCommand(() => editor.checkSourceChanges());
        await sourceCommand(() => sourcing.open());
      }
      await sourceCommand(() => filters.expandFilterGroup('Folders'));
      await sourceCommand(() => filters.soloFolder('Routes'));
      await sourceCommand(() => editor.expectGraphNodePresent('file:Routes/Reference.md'));
      await sourceCommand(() => editor.expectGraphNodeNotPresent('file:Leaf.md'));
      await sourceCommand(() => filters.resetFolderFilters());
      await sourceCommand(() => editor.clickGraphNode('file:Routes/Reference.md'));
      const selected = page.getByTestId('selected-page-file:Routes/Reference.md');
      await sourceCommand(() => expect(selected).toBeVisible());
      await sourceCommand(() => page.getByRole('navigation').getByTitle('Show text labels', { exact: true }).click());
      await sourceCommand(() => editor.expectLabelVisible('Reference'));
      await sourceCommand(() => editor.clickSoloSelection());
      await sourceCommand(() => editor.expectGraphViewPageCount(1));
      await sourceCommand(() => editor.switchToListView());
      await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Reference'));
      await sourceCommand(() => editor.expectListViewRowCount(1));
      const detail = new SelectedPageDetailComponent(selected, expect);
      await sourceCommand(() => detail.openDetails());
      await sourceCommand(() => detail.expectFolder('Routes'));
      await sourceCommand(() => detail.openAndCloseTraversalPath());
      await sourceCommand(() => editor.clickSoloSelection());
      await sourceCommand(() => page.getByRole('navigation').getByTitle('Hide', { exact: true }).click());
      await sourceCommand(() => editor.expectListViewRowByExactNameNotPresent('Reference'));
      await sourceCommand(() => page.getByTitle('Show 1 hidden page', { exact: true }).click());
      await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Reference'));
      await sourceCommand(() => editor.clickListViewRowByExactName('Reference'));
      await sourceCommand(() => detail.openDetails());
      const resize = page.getByRole('separator', { name: 'Resize filters sidebar', exact: true });
      const beforeWidth = await sourceCommand(() => resize.getAttribute('aria-valuenow'));
      await sourceCommand(() => resize.focus());
      await sourceCommand(() => page.keyboard.press('ArrowRight'));
      await sourceCommand(() => expect(resize).not.toHaveAttribute('aria-valuenow', beforeWidth!));
      if (mode === 'curation') {
        await sourceCommand(() => expect(page.getByRole('region', { name: 'Source review evidence' })).toHaveCount(0));
        await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleCuration.id, "curation")} supplies the full graph list filters details and selection tools`, { keyFrames: [sourceReviewWorkspace] }));
        await sourceCommand(() => editor.clickSelectNone());
      } else {
        await sourceCommand(() => sourcing.expectNoSelectedSourceChange());
        await sourceCommand(() => sourcing.untrackSelected());
        expect(new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText()).toBe(acceptedConfig);
        await sourceCommand(() => checkpoint(conceptText`sourcing supplies the same editor and isolated ${conceptLink(tracking.id, "tracking")} without change evidence for unchanged pages`, { keyFrames: [sourceReviewWorkspace] }));
      }
    }
    await sourceCommand(() => sourcing.later());
    expect(new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText()).toBe(acceptedConfig);
    await sourceCommand(() => editor.clickListViewRowByExactName('Reference'));
    await sourceCommand(() => expect(page.getByTestId('selected-page-file:Routes/Reference.md').getByText('Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Not Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => sourcing.accept());
    await sourceCommand(() => expect(page.getByTestId('selected-page-file:Routes/Reference.md').getByText('Not Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewAcceptance.id, "acceptance")} applies the sourcing tracking choice to the curation editor`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl'], allowedModified: ['source_graphs/sourcing-review-data/Start.md'] }));
});
