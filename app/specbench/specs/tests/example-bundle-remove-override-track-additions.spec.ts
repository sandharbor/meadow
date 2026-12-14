/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Bundle, Fixture } from '../src/run/workflows.js';
import {
  BundleEditorPage, BundleListPage, FilterPanelComponent, Pill, SelectedPageDetailComponent,
} from '../src/run/pages/index.js';
import { conceptLink, sourceReviewAcceptance, tracking, scenarioSections, overrides, sourceSnapshot, bundleNodeKey, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, bundleSourcing, sourceReviewWorkspace } from '../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.Example });

const name = linkedScenarioName(conceptText`Removing the example ${conceptLink(overrides.id, "depth override")} tracks the newly reached pages by default`);

const description = linkedScenarioDescription(conceptText`Remove the example bundle's zero-${conceptLink(overrides.id, "depth override")} and accept the three pages newly
reached by its inherited depth. Track added pages is on, so the newly admitted pages are tracked.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The example bundle is ready with its original ${conceptLink(overrides.id, "depth override")}.` },
  selectOnlyOverriddenPageInGraph: { type: 'test', text: conceptText`Select the only ${conceptLink(overrides.id, "overridden page")} in the graph.` },
  removingOverrideOpensIsolatedComparisonWorkspace: { type: 'test', text: conceptText`Removing the ${conceptLink(overrides.id, "override")} opens the isolated comparison workspace.` },
  acceptSourceUpdateVerifyAdditionsAreTracked: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Accept the source update")} and verify the additions are tracked.` },
});
const areas = scenarioAreas([bundleCuration, bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'b3137f45-5155-4892-9e2e-f3a0a08da7c6' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page, checkpoint, addKeyFrame, assertMeadowHomeState,
}) => {
  const { editor, filterPanel, additions } = await test.step(sections.steps.setup, async () => {
    const editor = new BundleEditorPage(page, expect);
    const bundleList = new BundleListPage(page, expect);
    const filterPanel = new FilterPanelComponent(page, expect);
    const additions = ['Availability Bias', 'Confirmation Bias', 'Survivorship Bias'];
    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => bundleList.clickBundle(Bundle.Example));
    await sourceCommand(() => editor.waitForLoad(Bundle.Example));
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => checkpoint(conceptText`the example bundle is ready with its original ${conceptLink(overrides.id, "depth override")}`));
    return { editor, filterPanel, additions };
  });

  const { detail } = await test.step(sections.steps.selectOnlyOverriddenPageInGraph, async () => {
    await sourceCommand(() => filterPanel.enableFilter('Depth Override'));
    await sourceCommand(() => filterPanel.clickSoloOnFilter('Depth Override'));
    await sourceCommand(() => editor.expectGraphViewPageCount(1));
    await sourceCommand(() => page.getByTestId('graph-page-node').click());
    await sourceCommand(() => expect.poll(() => editor.getSelectedPageTitles()).toEqual(['Cognitive Biases']));
    const detail = new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect);
    await sourceCommand(() => detail.openDetails());
    await sourceCommand(() => detail.expectRemoveOutlinksDepthVisible());
    await sourceCommand(() => checkpoint(conceptText`Cognitive Biases is selected with its zero-${conceptLink(overrides.id, "depth override")}`, { keyFrames: [overrides] }));
    return { detail };
  });

  await test.step(sections.steps.removingOverrideOpensIsolatedComparisonWorkspace, async () => {
    await sourceCommand(() => detail.removeOutlinksDepthOverride());
    await sourceCommand(() => expect(editor.sourceReview.root).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`the inherited boundary and its newly reached pages await ${conceptLink(sourceReviewAcceptance.id, "acceptance")}`, { keyFrames: [overrides] }));

    await sourceCommand(() => editor.sourceReview.expectTrackAdditions(true));
    for (const name of additions) {
      await sourceCommand(() => editor.sourceReview.expectAdded(`${name}.md`));
    }
    await sourceCommand(() => checkpoint(conceptText`all three newly reachable pages are ready for ${conceptLink(sourceReviewAcceptance.id, "acceptance")} and later curation`, { keyFrames: [sourceSnapshot] }));
  });

  await test.step(sections.steps.acceptSourceUpdateVerifyAdditionsAreTracked, async () => {
    await sourceCommand(() => editor.sourceReview.accept());
    await sourceCommand(() => addKeyFrame(sourceSnapshot));
    await sourceCommand(() => expect(page.getByRole('alert').filter({ hasText: 'automatic tracking could not finish' })).not.toBeVisible());
    await sourceCommand(() => expect(page.getByRole('dialog', { name: 'Tracking added pages', exact: true })).not.toBeVisible());
    await sourceCommand(() => filterPanel.clickSoloOnFilter('Depth Override'));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.clickSelectNone());
    for (const name of additions) {
      await sourceCommand(() => editor.clickListViewRowByExactName(name));
      await sourceCommand(() => new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect).expectPill(Pill.Tracked));
      await sourceCommand(() => editor.clickSelectNone());
    }
    await sourceCommand(() => checkpoint(conceptText`all three accepted pages are ${conceptLink(tracking.id, "tracked")}`, { keyFrames: [bundleNodeKey] }));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
