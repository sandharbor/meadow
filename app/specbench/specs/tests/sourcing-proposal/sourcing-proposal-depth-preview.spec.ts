/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, SelectedPageDetailComponent } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, sourceSnapshot, bundleConfig, scenarioSections, pendingSourceProposal, sourceReviewTrigger, sourceReviewWorkspace, overrides, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, bundleSourcing } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.Example });

const name = linkedScenarioName(conceptText`Sourcing depth edits preview the ${conceptLink(pendingSourceProposal.id, "proposal")} while accepted curation stays stable`);

const description = linkedScenarioDescription(conceptText`Increase a page's traversal depth from curation and enter sourcing. Inspect newly admitted nodes
immediately, the staged depth in the header summary, and the unchanged accepted settings. Choose
Later, reload, and verify accepted curation still uses the old scope and reopening restores the
proposed depth. Required checkpoints: accepted baseline; expanded candidate; reopened deferred
${conceptLink(pendingSourceProposal.id, "proposal")}.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(sourceSnapshot.id, "Accepted scope")} excludes the pages behind the Cognitive Biases stop.` },
  expandStopInspectCapturedProposalWithoutChanging: { type: 'test', text: conceptText`Expand the stop and inspect the captured ${conceptLink(pendingSourceProposal.id, "proposal")} without changing accepted settings.` },
  laterReloadRetainOriginalCurationGraphDurable: { type: 'test', text: conceptText`Later and reload retain the original curation graph and the durable ${conceptLink(pendingSourceProposal.id, "proposal")}.` },
  discardLeavesAcceptedFixtureExactlyAsIt: { type: 'test', text: conceptText`Discard leaves the ${conceptLink(sourceSnapshot.id, "accepted fixture")} exactly as it was.` },
});
const areas = scenarioAreas([bundleCuration, bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '75df4c30-b7f7-4342-9330-77af9f6eca5d' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const { editor, detail, saved } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('example-bundle'));
    await sourceCommand(() => editor.waitForLoad('example-bundle'));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNameNotPresent('Availability Bias'));
    await sourceCommand(() => editor.clickListViewRowByExactName('Cognitive Biases'));
    const detail = new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect);
    await sourceCommand(() => detail.openDetails());

    const saved = new MeadowHomeBundleConfig(testServer.configDir, "example-bundle", expect).readNodesText();
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceSnapshot.id, "accepted scope")} excludes the pages behind the Cognitive Biases stop`));
    return { editor, detail, saved };
  });

  const { sourcing, workspace } = await test.step(sections.steps.expandStopInspectCapturedProposalWithoutChanging, async () => {
    await sourceCommand(() => editor.getSelectedPageRoot().getByTitle('Edit outlink depth override', { exact: true }).click());
    await sourceCommand(() => detail.setOutlinksDepth(1));
    const sourcing = new SourcingWorkspacePage(page, expect);
    const workspace = sourcing.root;
    await sourceCommand(() => expect(workspace).toBeVisible());
    await sourceCommand(() => expect(workspace.getByRole('button', { name: 'Accept changes', exact: true })).toBeEnabled());
    await sourceCommand(() => workspace.getByRole('button', { name: 'List View', exact: true }).click());
    await sourceCommand(() => sourcing.expectNodeVisible('Availability Bias'));
    expect(new MeadowHomeBundleConfig(testServer.configDir, "example-bundle", expect).readNodesText()).toBe(saved);
    await sourceCommand(() => checkpoint(conceptText`expanded candidate includes Availability Bias while accepted ${conceptLink(bundleConfig.id, "configuration")} stays unchanged`, { keyFrames: [sourceReviewWorkspace] }));
    return { sourcing, workspace };
  });

  await test.step(sections.steps.laterReloadRetainOriginalCurationGraphDurable, async () => {
    await sourceCommand(() => sourcing.later());
    await sourceCommand(() => page.reload());
    await sourceCommand(() => editor.waitForLoad('example-bundle'));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNameNotPresent('Availability Bias'));
    await sourceCommand(() => page.getByTestId('sourcing-status').getByRole('button', { name: /source changes? available.*Review/i }).click());
    await sourceCommand(() => expect(workspace).toBeVisible());
    await sourceCommand(() => workspace.getByRole('button', { name: 'List View', exact: true }).click());
    await sourceCommand(() => sourcing.expectNodeVisible('Availability Bias'));
    expect(new MeadowHomeBundleConfig(testServer.configDir, "example-bundle", expect).readNodesText()).toBe(saved);
    await sourceCommand(() => checkpoint(conceptText`reopened deferred ${conceptLink(pendingSourceProposal.id, "proposal")} retains the expanded capture and staged depth`));
  });

  await test.step(sections.steps.discardLeavesAcceptedFixtureExactlyAsIt, async () => {
    await sourceCommand(() => sourcing.discard());
    await sourceCommand(() => expect(workspace).toBeHidden());
    expect(new MeadowHomeBundleConfig(testServer.configDir, "example-bundle", expect).readNodesText()).toBe(saved);
    await sourceCommand(() => checkpoint(conceptText`discard returned to the unchanged ${conceptLink(sourceSnapshot.id, "accepted scope")}`));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
