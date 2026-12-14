/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig, AcceptedSourcingState, SourceGraphFiles } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';

import { MeadowHomeFilters } from '../../src/run/utils/MeadowHomeFilters.js';
import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, pendingProposalRevalidation, filters as filtersConcept, changesTray, scenarioSections, pendingSourceProposal, proposalConfigurationDraft, sourceReviewConfigurationMerge, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Sourcing preserves node and ${conceptLink(proposalConfigurationDraft.id, "filter drafts")} on Later and discards them together`);

const description = linkedScenarioDescription(conceptText`Stage traversal, tracking, a bundle filter and a global filter, then choose Later. Other bundles
retain their saved policy. A later accepted global filter and an external source change survive
reopening and discarding the original ${conceptLink(pendingSourceProposal.id, "proposal")}; only that proposal's isolated ${conceptLink(proposalConfigurationDraft.id, "drafts")} disappear.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The new ${conceptLink(pendingSourceProposal.id, "proposal")} begins with the saved node and filter configuration.` },
  headerKeepsRefreshExitAcceptUnchangedReview: { type: 'test', text: conceptText`The header keeps ${conceptLink(pendingProposalRevalidation.id, "refresh")}, Exit and Accept; an unchanged review has nothing to accept yet.` },
  stageChanges: { type: 'test', text: conceptText`Stage ${conceptLink(proposalConfigurationDraft.id, "changes")}.` },
  exitAsksWhetherKeepOrDiscardChanges: { type: 'test', text: conceptText`Exit asks whether to keep or discard the changes; Cancel stays in review, and Keep leaves the ${conceptLink(pendingSourceProposal.id, "proposal")} intact.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'c4ae489a-82e5-46c2-b64e-64e07f42afdb' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, addKeyFrame, assertMeadowHomeState }) => {
  const { list, editor, sourcing, proposal, filters, savedNodes, savedGlobal } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');
    const filters = new FilterPanelComponent(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));

    const savedNodes = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText();

    const savedGlobal = new MeadowHomeFilters(testServer.configDir, 'sourcing-review').globalText();
    await sourceCommand(() => sourcing.openByLink('sourcing-review'));
    await sourceCommand(() => checkpoint(conceptText`the new ${conceptLink(pendingSourceProposal.id, "proposal")} begins with the saved node and filter configuration`));
    return { list, editor, sourcing, proposal, filters, savedNodes, savedGlobal };
  });

  await test.step(sections.steps.headerKeepsRefreshExitAcceptUnchangedReview, async () => {
    await sourceCommand(() => sourcing.expectMainReviewActions());
    await sourceCommand(() => sourcing.expectAcceptedChanges([]));
  });

  const { staged } = await test.step(sections.steps.stageChanges, async () => {
    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.setSelectedOutlinkDepth(0));
    await sourceCommand(() => sourcing.select('Reference'));
    await sourceCommand(() => sourcing.untrackSelected());
    await sourceCommand(() => filters.clickAddCustomFilter());
    await sourceCommand(() => filters.fillAndSaveCustomFilter({ name: 'Draft bridge', field: 'title', matchType: 'substring', value: 'Bridge' }));
    await sourceCommand(() => filters.clickAddCustomFilter());
    await sourceCommand(() => filters.fillAndSaveCustomFilter({ name: 'Draft shared emphasis', field: 'title', matchType: 'substring', value: 'Retained', scope: 'global' }));
    const staged = proposal.current;
    expect(staged.proposed.bundleFilters.some((filter: { name: string }) => filter.name === 'Draft bridge')).toBe(true);
    expect(staged.proposed.globalFilters.some((filter: { name: string }) => filter.name === 'Draft shared emphasis')).toBe(true);
    expect(new MeadowHomeFilters(testServer.configDir, 'sourcing-review').globalText()).toBe(savedGlobal);
    expect(new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText()).toBe(savedNodes);
    await sourceCommand(() => checkpoint(conceptText`node tracking bundle-filter and global-${conceptLink(proposalConfigurationDraft.id, "filter drafts")} accumulate in one proposal`, { keyFrames: [proposalConfigurationDraft] }));
    return { staged };
  });

  const { rediscovered } = await test.step(sections.steps.exitAsksWhetherKeepOrDiscardChanges, async () => {
    await sourceCommand(() => sourcing.exitButton.click());
    await sourceCommand(() => expect(sourcing.exitReview.getByRole('button', { name: /^(Cancel|Discard changes|Keep changes)$/ })).toHaveText(['Cancel', 'Discard changes', 'Keep changes']));
    await sourceCommand(() => addKeyFrame(pendingSourceProposal));
    await sourceCommand(() => sourcing.exitReview.getByRole('button', { name: 'Cancel', exact: true }).click());
    await sourceCommand(() => expect(sourcing.exitReview).toBeHidden());
    await sourceCommand(() => expect(sourcing.root).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`exit asks whether to keep or discard ${conceptLink(proposalConfigurationDraft.id, "changes")} and Cancel stays in review`));
    await sourceCommand(() => sourcing.later());
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-folders'));
    await sourceCommand(() => editor.waitForLoad('sourcing-folders'));
    await sourceCommand(() => expect(page.getByRole('checkbox', { name: /Draft shared emphasis/ })).toHaveCount(0));
    await sourceCommand(() => filters.clickAddCustomFilter());
    await sourceCommand(() => filters.fillAndSaveCustomFilter({ name: 'Accepted later emphasis', field: 'title', matchType: 'substring', value: 'Reference', scope: 'global' }));
    await sourceCommand(() => sourceChanges.apply('remove-leaf-link', 'sourcing-review-data'));
    const acceptedLaterGlobal = new MeadowHomeFilters(testServer.configDir, 'sourcing-review').globalText();
    await sourceCommand(() => checkpoint(conceptText`another bundle uses saved policy and receives an independent accepted ${conceptLink(filtersConcept.id, "global filter")}`));

    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => page.reload());
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => expect(page.getByRole('checkbox', { name: /Draft bridge/ })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('checkbox', { name: /Draft shared emphasis/ })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('checkbox', { name: /Accepted later emphasis/ })).toBeVisible());
    expect(proposal.current.candidateSnapshotId).toBe(staged.candidateSnapshotId);
    expect(proposal.current.proposed).toEqual(staged.proposed);
    await sourceCommand(() => sourcing.select('Reference'));
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Not Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`reopening restores all ${conceptLink(proposalConfigurationDraft.id, "drafts")} alongside the independent saved filter`));
    await sourceCommand(() => Promise.all([
      page.waitForResponse(response => response.url().endsWith('/sourcing/scan') && response.ok()),
      sourcing.discard(),
    ]));
    await sourceCommand(() => expect(sourcing.root).toBeHidden());
    expect(proposal.exists).toBe(false);
    expect(new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText()).toBe(savedNodes);
    expect(new MeadowHomeFilters(testServer.configDir, 'sourcing-review').globalText()).toBe(acceptedLaterGlobal);
    expect(new SourceGraphFiles(testServer.sourceGraphsDir).text('sourcing-review-data/Start.md')).toContain('The former leaf link has been removed.');
    await sourceCommand(() => expect(page.getByRole('checkbox', { name: /Draft shared emphasis/ })).toHaveCount(0));
    await sourceCommand(() => expect(page.getByRole('checkbox', { name: /Accepted later emphasis/ })).toBeVisible());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Leaf'));
    const rediscovered = new AcceptedSourcingState(testServer.configDir, "sourcing-review").current;
    expect(rediscovered.candidateId).toBeTruthy();
    expect(rediscovered.candidateId).not.toBe(staged.candidateSnapshotId);
    await sourceCommand(() => checkpoint(conceptText`discard removes only the ${conceptLink(proposalConfigurationDraft.id, "proposal drafts")} and preserves later accepted edits and external files`));
    // The later accepted filter retains its existing curation persistence behavior, and discovery
    // records a new candidate for the external edit after the discarded proposal has been removed.
    return { rediscovered };
  });

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: ['source_graphs/.source-changes.jsonl', 'bundles/sourcing-folders/raw/folder_scope_snapshot.json', `bundles/sourcing-review/raw/sourcing/snapshots/${rediscovered.candidateId}/`],
    allowedModified: ['source_graphs/sourcing-review-data/Start.md', 'app/global_custom_filters.json', 'bundles/sourcing-review/raw/sourcing/state.json'],
  }));
});
