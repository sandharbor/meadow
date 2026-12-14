/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';
import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, pendingSourceProposal, bundleConfig, proposalConfigurationDraft, scenarioSections, sourceReviewTrigger, pendingProposalRevalidation, sourceChangesDuringReview, overrides, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.Example });

const name = linkedScenarioName(conceptText`Cancelling a depth change that needs newer sources preserves the ${conceptLink(pendingSourceProposal.id, "reviewed proposal")}`);

const description = linkedScenarioDescription(conceptText`Stage an untrack decision, then change live links behind a traversal stop. Increasing depth asks
whether to incorporate that ${conceptLink(sourceChangesDuringReview.id, "newer material")}. Cancel and check that the captured identity, displayed
bytes, depth, and existing tracking choice remain unchanged, including after Later and reopening.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The reviewed capture retains its ${conceptLink(bundleConfig.id, "depth")} stop and a staged untrack choice.` },
  changingLiveLinksMustNotBeSilently: { type: 'test', text: conceptText`Changing live links must not be silently folded into a ${conceptLink(bundleConfig.id, "depth")} edit.` },
  cancelPreservesOldCaptureDisplayedDepthAs: { type: 'test', text: conceptText`Cancel preserves the old capture and the displayed depth as well as the durable ${conceptLink(proposalConfigurationDraft.id, "draft")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'aac78272-d544-432b-ad5d-9945ba2c6515' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, sourceChanges, testServer, checkpoint, assertMeadowHomeState, expectLogErrors }) => {
  const { sourcing, proposal, before } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'example-bundle');
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('example-bundle'));
    await sourceCommand(() => editor.waitForLoad('example-bundle'));
    await sourceCommand(() => sourcing.openByLink('example-bundle'));
    await sourceCommand(() => sourcing.select('Inversion'));
    await sourceCommand(() => sourcing.untrackSelected());
    await sourceCommand(() => sourcing.select('Cognitive Biases'));
    const before = proposal.current;
    await sourceCommand(() => checkpoint(conceptText`the reviewed capture retains its ${conceptLink(bundleConfig.id, "depth")} stop and a staged untrack choice`));
    return { sourcing, proposal, before };
  });

  const { confirmation } = await test.step(sections.steps.changingLiveLinksMustNotBeSilently, async () => {
    await sourceCommand(() => sourceChanges.apply('redirect-biases-link', 'example-bundle-data'));
    const endConsentErrors = expectLogErrors(/This boundary change needs newer source material|server responded with a status of 409/);
    await sourceCommand(() => sourcing.setSelectedOutlinkDepth(1));
    const confirmation = page.getByRole('dialog', { name: 'Update sources for this change?', exact: true });
    await sourceCommand(() => expect(confirmation).toBeVisible());
    endConsentErrors();
    await sourceCommand(() => expect(confirmation).toContainText('Newer source material is available'));
    expect(proposal.current.candidateSnapshotId).toBe(before.candidateSnapshotId);
    expect(proposal.current.proposed).toEqual(before.proposed);
    await sourceCommand(() => checkpoint(conceptText`the depth ${conceptLink(pendingProposalRevalidation.id, "refresh")} confirmation is open with the original proposal preserved`, { keyFrames: [sourceChangesDuringReview] }));
    return { confirmation };
  });

  await test.step(sections.steps.cancelPreservesOldCaptureDisplayedDepthAs, async () => {
    await sourceCommand(() => confirmation.getByRole('button', { name: 'Cancel', exact: true }).click());
    await sourceCommand(() => expect(confirmation).toBeHidden());
    expect(proposal.current.proposed).toEqual(before.proposed);
    expect(proposal.current.tracking).toEqual(before.tracking);
    await sourceCommand(() => sourcing.select('Inversion'));
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Not Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => sourcing.select('Cognitive Biases'));
    await sourceCommand(() => sourcing.expectNoSelectedSourceChange());
    await sourceCommand(() => sourcing.later());
    const graphResponse = page.waitForResponse(response => response.url().includes('/sourcing/proposal/graph?') && response.ok());
    await sourceCommand(() => sourcing.open());
    const comparison = await sourceCommand(async () => (await graphResponse).json());
    const displayed = comparison.graph.nodes.find((node: { bundleNodeName: string }) => node.bundleNodeName === 'Cognitive Biases');
    expect(displayed.body).toContain('**[[Availability Bias]]**: Overweighting information');
    expect(displayed.body).not.toContain('**[[Confirmation Bias]]**: Overweighting information');
    expect(proposal.current.candidateSnapshotId).toBe(before.candidateSnapshotId);
    expect(proposal.current.proposed).toEqual(before.proposed);
    expect(proposal.current.tracking).toEqual(before.tracking);
    await sourceCommand(() => checkpoint(conceptText`cancelled ${conceptLink(bundleConfig.id, "depth")} and the earlier untrack decision survive deferral`));

    // The pending proposal and the two external source edits intentionally remain for manual review.
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: [proposal.relativePath, 'source_graphs/.source-changes.jsonl'],
    allowedModified: ['source_graphs/example-bundle-data/Cognitive Biases.md', 'source_graphs/example-bundle-data/Confirmation Bias.md'] }));
});
