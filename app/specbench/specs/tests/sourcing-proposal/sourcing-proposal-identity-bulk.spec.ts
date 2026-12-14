/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, pageIdentityPanel, changesTray, scenarioSections, sourceReviewIdentity, sourceMove, bundleNodeId, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Sourcing bulk-confirms unambiguous ${conceptLink(sourceMove.id, "rename")} suggestions while ambiguous matches require choices`);

const description = linkedScenarioDescription(conceptText`Inspect every similarity criterion, save the likely ${conceptLink(sourceMove.id, "rename")}, then decide uncertain and competing ${conceptLink(sourceReviewIdentity.id, "identities")} separately. A rejected match stays two comparison nodes; confirmed moves retain one identity and both paths.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Accepted ${conceptLink(sourceReviewIdentity.id, "identities")} are configured before the rename batch.` },
  verifyScenarioLikelyRenamesArePreselectedFor: { type: 'test', text: conceptText`Check that likely ${conceptLink(sourceMove.id, "renames")} are preselected for review before they are saved.` },
  uncertainFilesShowEvidenceChoicesWithoutSuggested: { type: 'test', text: conceptText`${conceptLink(sourceReviewIdentity.id, "Uncertain files")} show evidence and choices without a suggested choice.` },
  savingSuggestionsKeepsIndividualDecisionLeavesUncertain: { type: 'test', text: conceptText`Saving the ${conceptLink(sourceReviewIdentity.id, "suggestions")} keeps an individual decision and leaves the uncertain files to choose.` },
  chooseUncertainMatchesReviseConfirmedSuggestionSelect: { type: 'test', text: conceptText`Choose the ${conceptLink(sourceReviewIdentity.id, "uncertain matches")}, revise the confirmed suggestion, and select the competing destination.` },
  petalStartsFreshAsNewFileTracked: { type: 'test', text: conceptText`Petal starts fresh as a new file, tracked as an addition rather than taking Leaf's ${conceptLink(sourceReviewIdentity.id, "identity")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewIdentity, sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '92083d13-2373-432c-8fd9-600e73c0c653' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, addKeyFrame, assertMeadowHomeState }) => {
  const { editor, sourcing, proposal, saved } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');

    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    const saved = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText();
    await sourceCommand(() => checkpoint(conceptText`accepted ${conceptLink(sourceReviewIdentity.id, "identities")} are configured before the rename batch`));
    return { editor, sourcing, proposal, saved };
  });

  const { gateway, competing } = await test.step(sections.steps.verifyScenarioLikelyRenamesArePreselectedFor, async () => {
    await sourceCommand(() => sourceChanges.apply('rename-review-pages', 'sourcing-review-data'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => expect(sourcing.identities).toBeVisible());
    await sourceCommand(() => expect(sourcing.identityButton('Confirm')).toBeDisabled());
    await sourceCommand(() => expect(sourcing.root.getByRole('button', { name: 'List View', exact: true })).toHaveCount(0));
    const gateway = sourcing.identityRow('100000000002');
    const competing = sourcing.identityRow('100000000006');
    await sourceCommand(() => expect(sourcing.identitySection('Likely renamed').getByTestId('source-move-100000000007')).toBeVisible());
    await sourceCommand(() => sourcing.expectIdentityDecision('100000000007', 'Same file'));
    expect(proposal.current.identities).toEqual({});
    await sourceCommand(() => checkpoint(conceptText`likely ${conceptLink(sourceMove.id, "renames")} are preselected for review before they are saved`, { keyFrames: [sourceMove] }));
    return { gateway, competing };
  });

  await test.step(sections.steps.uncertainFilesShowEvidenceChoicesWithoutSuggested, async () => {
    const choose = sourcing.identitySection('Choose a match');
    for (const id of ['100000000002', '100000000003', '100000000006']) await sourceCommand(() => expect(choose.getByTestId(`source-move-${id}`)).toBeVisible());
    await sourceCommand(() => sourcing.expectIdentityDecision('100000000002', 'Undecided'));
    await sourceCommand(() => sourcing.expectChoicesAlignedWithSummary('100000000002'));
    await sourceCommand(() => sourcing.expectPickRequired('100000000006'));
    await sourceCommand(() => expect(competing.getByRole('radio')).toHaveCount(3));
    await sourceCommand(() => addKeyFrame(sourceReviewIdentity));
    await sourceCommand(() => sourcing.toggleIdentitySimilarity('100000000002'));
    await sourceCommand(() => expect(gateway).toContainText('not a probability'));
    await sourceCommand(() => expect(gateway.getByText('Identical non-blank file contents', { exact: true })).toBeVisible());
    await sourceCommand(() => expect(gateway.getByText('Substantial blocks', { exact: true })).toBeVisible());
    await sourceCommand(() => expect(gateway.getByText('Shared folder move', { exact: true })).toBeVisible());
    await sourceCommand(() => expect(gateway).toContainText('Not applicable'));
    await sourceCommand(() => addKeyFrame(sourceReviewIdentity));
    await sourceCommand(() => sourcing.toggleIdentitySimilarity('100000000002'));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewIdentity.id, "uncertain files")} retain similarity and traversal evidence without a suggested choice`));
  });

  await test.step(sections.steps.savingSuggestionsKeepsIndividualDecisionLeavesUncertain, async () => {
    await sourceCommand(() => sourcing.chooseInputIdentity('100000000002', null));
    await sourceCommand(() => sourcing.expectInputIdentity('100000000002', null));
    await sourceCommand(() => sourcing.acceptAllIdentitySuggestions());
    expect(proposal.current.identities['100000000007']).toBe('Petal.md');
    await sourceCommand(() => sourcing.expectInputIdentity('100000000002', null));
    await sourceCommand(() => expect(sourcing.identityButton('Confirm')).toBeDisabled());
    expect(proposal.current.identities['100000000006']).toBeUndefined();
    expect(proposal.current.identities['100000000003']).toBeUndefined();
    await sourceCommand(() => checkpoint(conceptText`saving ${conceptLink(sourceReviewIdentity.id, "suggestions")} preserves the saved rejection and unresolved uncertain files`));
  });

  const { nodeConfig } = await test.step(sections.steps.chooseUncertainMatchesReviseConfirmedSuggestionSelect, async () => {
    await sourceCommand(() => sourcing.chooseInputIdentity('100000000002', 'Routes/Branch/Gateway.md'));
    await sourceCommand(() => sourcing.expectInputIdentity('100000000002', 'Routes/Branch/Gateway.md'));
    await sourceCommand(() => sourcing.chooseIdentity('100000000003', 'Routes/Independent.md'));
    await sourceCommand(() => sourcing.chooseCompactIdentity('100000000007', 'Different'));
    await sourceCommand(() => sourcing.expectCompactIdentity('100000000007', 'Different'));
    await sourceCommand(() => sourcing.chooseInputIdentity('100000000006', 'Retained One.md'));
    await sourceCommand(() => sourcing.expectInputIdentity('100000000006', 'Retained One.md'));
    await sourceCommand(() => sourcing.continueToGraph());
    await sourceCommand(() => sourcing.select('Gateway'));
    await sourceCommand(() => sourcing.expectSelectedRename('Routes/Branch/Bridge.md', 'Routes/Branch/Gateway.md'));
    await sourceCommand(() => sourcing.expectNodeVisible('Bridge', false));
    await sourceCommand(() => sourcing.expectNodeVisible('Leaf'));
    await sourceCommand(() => sourcing.expectNodeVisible('Petal'));
    await sourceCommand(() => sourcing.select('Leaf'));
    await sourceCommand(() => sourcing.expectSelectedRemovalReason('Source missing'));
    await sourceCommand(() => sourcing.select('Petal'));
    await sourceCommand(() => expect(sourcing.changeKind).toHaveText('Add'));
    expect(new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText()).toBe(saved);
    await sourceCommand(() => checkpoint(conceptText`resolved ${conceptLink(sourceReviewIdentity.id, "identities")} are visible in the comparison without accepting the sources`));
    await sourceCommand(() => sourcing.accept());
    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    expect(nodeConfig.requireNode({ bundleNodeId: '100000000002' }).bundleNodeName).toBe('Gateway');
    expect(nodeConfig.findNode({ bundleNodeId: '100000000007' })).toBeUndefined();
    return { nodeConfig };
  });

  await test.step(sections.steps.petalStartsFreshAsNewFileTracked, async () => {
    expect(nodeConfig.findNode({ bundleNodeName: 'Petal' })?.bundleNodeId).not.toBe('100000000007');
    await sourceCommand(() => checkpoint(conceptText`acceptance preserves confirmed ${conceptLink(sourceReviewIdentity.id, "identities")} and removes the rejected old configuration`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl', 'source_graphs/sourcing-review-data/Petal.md', 'source_graphs/sourcing-review-data/Retained One.md', 'source_graphs/sourcing-review-data/Retained Twin.md', 'source_graphs/sourcing-review-data/Routes/Branch/Gateway.md', 'source_graphs/sourcing-review-data/Routes/Independent.md'], allowedModified: ['source_graphs/sourcing-review-data/Start.md', 'source_graphs/sourcing-review-data/Leaf.md', 'source_graphs/sourcing-review-data/Retained.md', 'source_graphs/sourcing-review-data/Routes/Branch/Bridge.md', 'source_graphs/sourcing-review-data/Routes/Reference.md'] }));
});
