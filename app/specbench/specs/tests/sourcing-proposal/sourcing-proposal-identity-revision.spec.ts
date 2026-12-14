/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, pendingSourceProposal, pageIdentityPanel, trackingSensitivityDialog, changesTray, scenarioSections, sourceReviewIdentity, pendingProposalRevalidation, sourceReviewAcceptance, sourceMove, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Sourcing ${conceptLink(sourceReviewIdentity.id, "identity choices")} remain revisable only while the proposal is pending`);

const description = linkedScenarioDescription(conceptText`Confirm a rename, untrack that ${conceptLink(sourceReviewIdentity.id, "identity")}, then revise the match to separate pages. The dependent
tracking choice needs review against the new identity. Later preserves that revised decision;
${conceptLink(sourceReviewAcceptance.id, "acceptance")} records immutable identity evidence and a subsequent review starts a new proposal.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`A confirmed renamed ${conceptLink(sourceReviewIdentity.id, "identity")} has an explicit pending untrack choice.` },
  revisingIdentityKeepsOldNewPagesSeparate: { type: 'test', text: conceptText`Revising ${conceptLink(sourceReviewIdentity.id, "identity")} keeps the old and new pages separate and revalidates the dependent choice.` },
  explicitConfirmationTracksNewFileFreshIdentity: { type: 'test', text: conceptText`Explicit confirmation tracks the new file with a fresh ${conceptLink(sourceReviewIdentity.id, "identity")}.` },
  completedDecisionsRemainVisibleAsHistoryCannot: { type: 'test', text: conceptText`Completed decisions remain visible as history, and cannot reopen the finished ${conceptLink(pendingSourceProposal.id, "proposal")}.` },
  acceptanceClosedProposalSoThereNothingLeft: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Acceptance")} closed the proposal, so there is nothing left to reopen.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewIdentity, sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '0724132a-c64b-45a4-b38f-84ec951f6b49' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, assertMeadowHomeState }) => {
  const { editor, sourcing, proposal, pendingId } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');

    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => sourceChanges.apply('rename-review-pages', 'sourcing-review-data'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => sourcing.acceptAllIdentitySuggestions());
    await sourceCommand(() => sourcing.chooseIdentity('100000000002', 'Routes/Branch/Gateway.md'));
    await sourceCommand(() => sourcing.chooseIdentity('100000000003', 'Routes/Independent.md'));
    await sourceCommand(() => sourcing.chooseIdentity('100000000006', 'Retained One.md'));
    await sourceCommand(() => sourcing.continueToGraph());
    const pendingId = proposal.current.id;
    await sourceCommand(() => sourcing.select('Gateway'));
    await sourceCommand(() => sourcing.untrackSelected());
    await sourceCommand(() => sourcing.expectSelectedRename('Routes/Branch/Bridge.md', 'Routes/Branch/Gateway.md'));
    await sourceCommand(() => sourcing.expectNodeVisible('Bridge', false));
    await sourceCommand(() => checkpoint(conceptText`a confirmed renamed ${conceptLink(sourceReviewIdentity.id, "identity")} has an explicit pending untrack choice`));
    return { editor, sourcing, proposal, pendingId };
  });

  await test.step(sections.steps.revisingIdentityKeepsOldNewPagesSeparate, async () => {
    await sourceCommand(() => sourcing.reviewIdentities());
    await sourceCommand(() => sourcing.chooseIdentity('100000000002', null));
    await sourceCommand(() => sourcing.continueToGraph());
    await sourceCommand(() => sourcing.select('Gateway'));
    await sourceCommand(() => expect(sourcing.changeKind).toHaveText('Add'));
    await sourceCommand(() => sourcing.expectNodeVisible('Bridge'));
    await sourceCommand(() => expect(sourcing.root.getByRole('button', { name: 'Accept changes', exact: true })).toBeDisabled());
    await sourceCommand(() => sourcing.reviewTrackingChoices(1));
    await sourceCommand(() => expect(sourcing.sensitivityReview).toContainText('The page identity changed'));
    await sourceCommand(() => checkpoint(conceptText`revised ${conceptLink(sourceReviewIdentity.id, "identity")} exposes an unresolved dependent tracking choice`, { keyFrames: [sourceReviewIdentity] }));
  });

  await test.step(sections.steps.explicitConfirmationTracksNewFileFreshIdentity, async () => {
    await sourceCommand(() => sourcing.sensitivityReview.getByRole('button', { name: 'Confirm tracking current page', exact: true }).click());
    await sourceCommand(() => expect(sourcing.sensitivityReview).toContainText('All tracking choices reviewed.'));
    await sourceCommand(() => sourcing.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
    const newId = proposal.current.tracking['file:Routes/Branch/Gateway.md'].bundleNodeId;
    expect(newId).not.toBe('100000000002');
    await sourceCommand(() => sourcing.later());
    await sourceCommand(() => page.reload());
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourcing.open());
    expect(proposal.current.id).toBe(pendingId);
    expect(proposal.current.identities['100000000002']).toBe(null);
    expect(proposal.current.tracking['file:Routes/Branch/Gateway.md'].bundleNodeId).toBe(newId);
    await sourceCommand(() => checkpoint(conceptText`the revised ${conceptLink(sourceReviewIdentity.id, "identity")} and renewed tracking survive Later and reload`));
    await sourceCommand(() => sourcing.accept());
    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    expect(nodeConfig.findNode({ bundleNodeId: '100000000002' })).toBeUndefined();
    expect(nodeConfig.requireNode({ bundleNodeName: 'Gateway' }).bundleNodeId).toBe(newId);
  });

  await test.step(sections.steps.completedDecisionsRemainVisibleAsHistoryCannot, async () => {
    await sourceCommand(() => editor.reviewSourceHistory());
    const history = page.getByRole('dialog', { name: 'Source snapshots', exact: true });
    await sourceCommand(() => history.getByText('Accepted identity decisions', { exact: true }).click());
    await sourceCommand(() => expect(history).toContainText('Routes/Branch/Bridge.md'));
    await sourceCommand(() => expect(history).toContainText('Different files; old configuration removed'));
    await sourceCommand(() => expect(history.getByRole('radio')).toHaveCount(0));
    await sourceCommand(() => checkpoint(conceptText`accepted ${conceptLink(sourceReviewIdentity.id, "identity")} evidence is inspectable as read-only history`, { keyFrames: [sourceReviewAcceptance] }));
    await sourceCommand(() => history.getByRole('button', { name: 'Close source snapshots', exact: true }).click());
  });

  await test.step(sections.steps.acceptanceClosedProposalSoThereNothingLeft, async () => {
    expect(proposal.exists).toBe(false);
    await sourceCommand(() => expect(page.getByTestId('sourcing-status').getByRole('button', { name: /source changes? available.*Review/ })).toHaveCount(0));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewAcceptance.id, "acceptance")} leaves no proposal in which accepted decisions could be edited`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl', 'source_graphs/sourcing-review-data/Petal.md', 'source_graphs/sourcing-review-data/Retained One.md', 'source_graphs/sourcing-review-data/Retained Twin.md', 'source_graphs/sourcing-review-data/Routes/Branch/Gateway.md', 'source_graphs/sourcing-review-data/Routes/Independent.md'], allowedModified: ['source_graphs/sourcing-review-data/Start.md', 'source_graphs/sourcing-review-data/Leaf.md', 'source_graphs/sourcing-review-data/Retained.md', 'source_graphs/sourcing-review-data/Routes/Branch/Bridge.md', 'source_graphs/sourcing-review-data/Routes/Reference.md'] }));
});
