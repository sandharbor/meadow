/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, scopeExclusion, sourceReviewIdentity, scenarioSections, sourceReviewCleanup, pendingSourceProposal, blacklist, overrides, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Reversing pending ${conceptLink(scopeExclusion.id, "scope exclusions")} restores saved page configuration before acceptance`);

const description = linkedScenarioDescription(conceptText`Reduce a bridge's depth, defer and reload, then reverse the boundary. Repeat with a ${conceptLink(blacklist.id, "blacklist")}.
Excluded pages retain their saved identity, tracking and traversal settings throughout the pending
${conceptLink(pendingSourceProposal.id, "proposal")}, and both reversal paths restore those settings before anything is accepted.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Configured pages are present before either ${conceptLink(scopeExclusion.id, "provisional exclusion")}.` },
  verifyScenarioReducedDepthLeavesExcludedPage: { type: 'test', text: conceptText`Check that the reduced depth leaves excluded page configuration in the ${conceptLink(pendingSourceProposal.id, "pending proposal")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '3edbe143-aa65-47b7-bdec-8422d2c3d888' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const { editor, sourcing, proposal, saved, original } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));

    const saved = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText();
    const original = new MeadowHomeBundleConfig(testServer.configDir, 'sourcing-review', expect).nodeNamed('Departing');
    await sourceCommand(() => sourcing.openByLink('sourcing-review'));
    await sourceCommand(() => checkpoint(conceptText`configured pages are present before either ${conceptLink(scopeExclusion.id, "provisional exclusion")}`));
    return { editor, sourcing, proposal, saved, original };
  });

  await test.step(sections.steps.verifyScenarioReducedDepthLeavesExcludedPage, async () => {
    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.setSelectedOutlinkDepth(0));
    await sourceCommand(() => sourcing.select('Departing'));
    await sourceCommand(() => sourcing.expectSelectedRemovalReason('Not reachable'));
    expect(proposal.current.proposed.nodes.find((node: { bundleNodeName: string }) => node.bundleNodeName === 'Departing')).toEqual(original);
    await sourceCommand(() => checkpoint(conceptText`the reduced depth leaves excluded page configuration in the ${conceptLink(pendingSourceProposal.id, "pending proposal")}`));
    await sourceCommand(() => sourcing.later());
    await sourceCommand(() => page.reload());
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => sourcing.select('Departing'));
    await sourceCommand(() => expect(sourcing.changeKind).toHaveText('Remove'));
    await sourceCommand(() => checkpoint(conceptText`reopening restores the excluded page and its pending ${conceptLink(sourceReviewCleanup.id, "cleanup")} evidence`));
    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.setSelectedOutlinkDepth(3));
    await sourceCommand(() => sourcing.select('Departing'));
    await sourceCommand(() => sourcing.expectNoSelectedSourceChange());
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Tracked', { exact: true })).toBeVisible());
    expect(proposal.current.proposed.nodes.find((node: { bundleNodeName: string }) => node.bundleNodeName === 'Departing')).toEqual(original);

    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.setSelectedBlacklisted(true));
    await sourceCommand(() => sourcing.select('Departing'));
    await sourceCommand(() => expect(sourcing.changeKind).toHaveText('Remove'));
    await sourceCommand(() => sourcing.later());
    await sourceCommand(() => page.reload());
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.setSelectedBlacklisted(false));
    await sourceCommand(() => sourcing.select('Departing'));
    await sourceCommand(() => sourcing.expectNoSelectedSourceChange());
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Tracked', { exact: true })).toBeVisible());
    expect(proposal.current.proposed.nodes.find((node: { bundleNodeName: string }) => node.bundleNodeName === 'Departing')).toEqual(original);
    expect(new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText()).toBe(saved);
    await sourceCommand(() => checkpoint(conceptText`reversing both exclusions restores the saved ${conceptLink(sourceReviewIdentity.id, "identity")} tracking and depth settings`, { keyFrames: [sourceReviewCleanup] }));
    await sourceCommand(() => sourcing.discard());
    await sourceCommand(() => expect(sourcing.root).toBeHidden());
  });

  await sourceCommand(() => assertMeadowHomeState());
});
