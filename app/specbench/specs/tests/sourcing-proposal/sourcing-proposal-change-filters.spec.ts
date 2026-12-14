/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { sourceReviewIdentity, trackAddedPages, pendingSourceProposal, pageIdentityPanel, changesTray, pageChangesFilters, conceptLink, scenarioSections, sourceContentChange, sourceMissingRemoval, sourceUnreachableRemoval, sourceReviewWorkspace, sourceReviewFiltering, sourceReviewAcceptance, orphan, sourceMove, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Source-change ${conceptLink(pageChangesFilters.id, "filters")} alter only presentation and expose removal reasons and evidence`);

const description = linkedScenarioDescription(conceptText`One capture includes additions, modifications, a rename, missing and unreachable departures, and
unchanged context. Orphans overlap the departures rather than inflating their count. ${conceptLink(pageChangesFilters.id, 'Page Changes Filters')} and
folder solos/hides affect only the view; acceptance still installs the entire reviewed proposal.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Accepted material contains the original routes and ${conceptLink(sourceReviewIdentity.id, "identities")}.` },
  verifyScenarioCapturedEvidenceDistinguishesMissingFile: { type: 'test', text: conceptText`Check that captured evidence distinguishes a ${conceptLink(sourceMissingRemoval.id, "missing file")} from the removed route.` },
  soloHideCanCombineFolderFiltersWithout: { type: 'test', text: conceptText`Solo and hide can combine with folder ${conceptLink(pageChangesFilters.id, "filters")} without changing any proposal decisions.` },
  safeOneAdditionTrackedByTrackAdded: { type: 'test', text: conceptText`Safe One is an addition, tracked by ${conceptLink(trackAddedPages.id, "Track added pages")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'cf10d7e1-184d-4c62-b964-54361693c518' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, addKeyFrame, assertMeadowHomeState }) => {
  const { editor, filters, sourcing, proposal } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const filters = new FilterPanelComponent(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');

    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => checkpoint(conceptText`accepted material contains the original routes and ${conceptLink(sourceReviewIdentity.id, "identities")}`));
    return { editor, filters, sourcing, proposal };
  });

  const { reviewed } = await test.step(sections.steps.verifyScenarioCapturedEvidenceDistinguishesMissingFile, async () => {
    await sourceCommand(() => sourceChanges.apply('review-mixed-changes', 'sourcing-review-data'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => sourcing.chooseIdentity('100000000003', 'Routes/Reference Renamed.md'));
    await sourceCommand(() => sourcing.continueToGraph());
    await sourceCommand(() => filters.expandFilterGroup('Remove'));
    for (const [name, count] of [['Add', 1], ['Rename', 1], ['Modify', 2], ['Remove', 3], ['Source missing', 1], ['Not reachable', 2], ['Disconnected', 0], ['Unchanged', 1]] as const) {
      await sourceCommand(() => filters.expectSourceChangeCount(name, count));
    }
    await sourceCommand(() => sourcing.select('Leaf'));
    await sourceCommand(() => sourcing.expectSelectedChangeSummary('Leaf', 'Remove'));
    await sourceCommand(() => sourcing.expectRemovedLineCount(4));
    await sourceCommand(() => addKeyFrame(sourceMissingRemoval));
    await sourceCommand(() => sourcing.seePreviousContent('Excluding this page has no effect on any other page.'));
    await sourceCommand(() => sourcing.closeComparison());
    await sourceCommand(() => sourcing.expectSelectedRemovalReason('Source missing'));
    await sourceCommand(() => sourcing.expectSelectedRoute(['Start', 'Leaf']));
    await sourceCommand(() => sourcing.expectNodeExplanation('Leaf', /source was missing/));
    await sourceCommand(() => sourcing.select('Departing'));
    await sourceCommand(() => sourcing.expectSelectedRemovalReason('Not reachable'));
    await sourceCommand(() => sourcing.expectSelectedRoute(['Start', 'Bridge', 'Departing']));
    await sourceCommand(() => addKeyFrame(sourceUnreachableRemoval));
    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.expectSelectedChangeSummary('Bridge', 'Modify'));
    await sourceCommand(() => sourcing.expectSelectedLineCounts(1, 1));
    await sourceCommand(() => addKeyFrame(sourceContentChange));
    await sourceCommand(() => sourcing.compare('Bridge'));
    await sourceCommand(() => sourcing.expectAddedContent('The route to Departing is no longer included.'));
    await sourceCommand(() => checkpoint(conceptText`captured evidence distinguishes a ${conceptLink(sourceMissingRemoval.id, "missing file")} from the removed route`));
    await sourceCommand(() => sourcing.closeComparison());
    await sourceCommand(() => sourcing.select('Reference Renamed'));
    await sourceCommand(() => sourcing.expectSelectedChangeSummary('Reference Renamed', 'Rename'));
    await sourceCommand(() => sourcing.expectSelectedLineCounts(0, 0));
    await sourceCommand(() => sourcing.expectSelectedRename('Routes/Reference.md', 'Routes/Reference Renamed.md'));
    await sourceCommand(() => sourcing.expectNodeVisible('Reference', false));
    await sourceCommand(() => addKeyFrame(sourceReviewWorkspace));
    await sourceCommand(() => sourcing.select('Safe One'));
    await sourceCommand(() => sourcing.expectSelectedChangeSummary('Safe One', 'Add'));
    await sourceCommand(() => addKeyFrame(sourceReviewWorkspace));
    await sourceCommand(() => sourcing.clearSelection());
    const reviewed = proposal.current;
    await sourceCommand(() => checkpoint(conceptText`each category has an exact count and the confirmed ${conceptLink(sourceMove.id, "rename")} is one comparison node`, { keyFrames: [sourceReviewFiltering, pageChangesFilters] }));
    return { reviewed };
  });

  const { nodeConfig } = await test.step(sections.steps.soloHideCanCombineFolderFiltersWithout, async () => {
    await sourceCommand(() => filters.clickSoloOnFilter('Remove'));
    await sourceCommand(() => editor.expectListViewRowCount(3));
    await sourceCommand(() => filters.clickSoloOnFilter('Remove'));
    await sourceCommand(() => filters.expandFilterGroup('Folders'));
    await sourceCommand(() => filters.expandFolder('Routes'));
    await sourceCommand(() => filters.soloFolder('Routes'));
    await sourceCommand(() => filters.clickSoloOnFilter('Modify'));
    await sourceCommand(() => filters.hideFolder('Routes/Branch'));
    await sourceCommand(() => sourcing.expectNodeVisible('Reference Renamed'));
    await sourceCommand(() => sourcing.expectNodeVisible('Bridge', false));
    await sourceCommand(() => sourcing.expectNodeVisible('Leaf', false));
    expect(proposal.current).toEqual(reviewed);
    await sourceCommand(() => checkpoint(conceptText`combined category and folder presentation leaves the complete ${conceptLink(pendingSourceProposal.id, "proposal")} unchanged`));
    await sourceCommand(() => sourcing.accept());
    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    for (const name of ['Leaf', 'Departing', 'Outside', 'Reference']) expect(nodeConfig.findNode({ bundleNodeName: name })).toBeUndefined();
    expect(nodeConfig.findNode({ bundleNodeName: 'Reference Renamed' })?.bundleNodeId).toBe('100000000003');
    return { nodeConfig };
  });

  await test.step(sections.steps.safeOneAdditionTrackedByTrackAdded, async () => {
    expect(nodeConfig.findNode({ bundleNodeName: 'Safe One' })).toBeDefined();
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Safe One'));
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Reference Renamed'));
    await sourceCommand(() => editor.expectListViewRowByExactNameNotPresent('Leaf'));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewAcceptance.id, "acceptance")} applies hidden additions modifications rename and all cleanup`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl', 'source_graphs/sourcing-review-data/Routes/Reference Renamed.md'], allowedModified: ['source_graphs/sourcing-review-data/Start.md', 'source_graphs/sourcing-review-data/Routes/Branch/Bridge.md', 'source_graphs/sourcing-review-data/Routes/Reference.md', 'source_graphs/sourcing-review-data/Leaf.md'] }));
});
