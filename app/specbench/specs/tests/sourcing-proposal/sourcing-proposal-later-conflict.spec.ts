/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { configurationConflictsDialog, changesTray, conceptLink, scenarioSections, pendingSourceProposal, pendingProposalRevalidation, sourceReviewConfigurationMerge, proposalConfigurationDraft, tracking, blacklist, checkpointViewRestoration, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Pending sourcing ${conceptLink(pendingSourceProposal.id, "proposals")} preserve later curation decisions and require ${conceptLink(sourceReviewConfigurationMerge.id, "conflict")} resolution`);

const description = linkedScenarioDescription(conceptText`Untrack two pages in a proposal, defer it, and blacklist the same pages in accepted curation. A separate
tracking edit must survive either resolution. The ${conceptLink(configurationConflictsDialog.id, 'Configuration Conflicts Dialog')} from the ${conceptLink(changesTray.id, 'Changes Tray')} is captured open before choosing, then
one keeps the saved blacklist and the other applies the proposed untrack.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`An unrelated page is available for a later accepted ${conceptLink(tracking.id, "tracking")} edit.` },
  proposalSUntracksRemainIsolatedWhileAccepted: { type: 'test', text: conceptText`The ${conceptLink(pendingSourceProposal.id, "proposal")}'s untracks remain isolated while accepted curation stays editable.` },
  reloadRecomputesConflictsWithoutOverwritingEitherSide: { type: 'test', text: conceptText`Reload recomputes the ${conceptLink(sourceReviewConfigurationMerge.id, "conflicts")} without overwriting either side.` },
  keepSavedBlacklistForLeafApplyProposed: { type: 'test', text: conceptText`Keep the saved ${conceptLink(blacklist.id, "blacklist")} for Leaf and apply the proposed untrack for Retained.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'b5ad609f-77b6-4cbf-9e1f-80ff8d52db07' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const { editor, sourcing, nodeConfig } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);

    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.rightClickRow('Reference'));
    await sourceCommand(() => editor.clickContextMenuItemAndAwaitAutoSave('Untrack'));
    expect(nodeConfig.findNode({ bundleNodeName: 'Reference' })).toBeUndefined();
    await sourceCommand(() => sourcing.openByLink('sourcing-review'));
    await sourceCommand(() => checkpoint(conceptText`an unrelated page is available for a later accepted ${conceptLink(tracking.id, "tracking")} edit`));
    return { editor, sourcing, nodeConfig };
  });

  const { referenceId } = await test.step(sections.steps.proposalSUntracksRemainIsolatedWhileAccepted, async () => {
    for (const name of ['Leaf', 'Retained']) {
      await sourceCommand(() => sourcing.select(name));
      await sourceCommand(() => sourcing.untrackSelected());
    }
    await sourceCommand(() => checkpoint(conceptText`Leaf and Retained have pending ${conceptLink(tracking.id, "untrack")} choices before Later`));
    await sourceCommand(() => sourcing.later());
    await sourceCommand(() => editor.switchToListView());
    for (const name of ['Leaf', 'Retained']) {
      await sourceCommand(() => editor.rightClickRow(name));
      await sourceCommand(() => page.getByRole('button', { name: 'Blacklist', exact: true }).click());
      await sourceCommand(() => expect(page.getByRole('button', { name: 'Undo blacklist change', exact: true })).toBeVisible());
      await sourceCommand(() => expect(sourcing.root).toBeHidden());
    }
    await sourceCommand(() => editor.clickListViewRowByExactName('Reference'));
    await sourceCommand(() => Promise.all([
      page.waitForResponse(response => response.url().includes('/curation/node/track') && response.request().method() === 'POST' && response.ok()),
      page.getByTestId('selected-page-file:Routes/Reference.md').getByRole('button', { name: 'Track', exact: true }).click(),
    ]));
    const referenceId = nodeConfig.requireNode({ bundleNodeName: 'Reference' }).bundleNodeId;
    for (const name of ['Leaf', 'Retained']) expect(nodeConfig.requireNode({ bundleNodeName: name }).listType).toBe('blacklist');
    await sourceCommand(() => checkpoint(conceptText`accepted curation ${conceptLink(blacklist.id, "blacklists")} Leaf and Retained and retains the independent tracked page`));
    return { referenceId };
  });

  const { conflict } = await test.step(sections.steps.reloadRecomputesConflictsWithoutOverwritingEitherSide, async () => {
    await sourceCommand(() => page.reload());
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => expect(sourcing.root.getByRole('button', { name: 'Accept changes', exact: true })).toBeDisabled());
    await sourceCommand(() => sourcing.resolveConflicts(2));
    const conflict = sourcing.conflictReview;
    for (const text of ['Leaf', 'Retained', 'blacklist', 'Removed']) await sourceCommand(() => expect(conflict).toContainText(text));
    await sourceCommand(() => checkpoint(conceptText`both ${conceptLink(sourceReviewConfigurationMerge.id, "conflicts")} are open and unresolved before choosing`, { keyFrames: [sourceReviewConfigurationMerge, configurationConflictsDialog] }));
    return { conflict };
  });

  await test.step(sections.steps.keepSavedBlacklistForLeafApplyProposed, async () => {
    await sourceCommand(() => sourcing.resolveConflict('Leaf', 'saved'));
    await sourceCommand(() => sourcing.resolveConflict('Retained', 'proposed'));
    await sourceCommand(() => expect(conflict).toContainText('All conflicts resolved.'));
    await sourceCommand(() => conflict.getByRole('button', { name: 'Close', exact: true }).click());
    await sourceCommand(() => sourcing.accept());
    expect(nodeConfig.requireNode({ bundleNodeName: 'Reference' }).bundleNodeId).toBe(referenceId);
    expect(nodeConfig.requireNode({ bundleNodeName: 'Leaf' }).listType).toBe('blacklist');
    expect(nodeConfig.findNode({ bundleNodeName: 'Retained' })).toBeUndefined();
    await sourceCommand(() => checkpoint(conceptText`saved and proposed resolutions are accepted with unrelated ${conceptLink(tracking.id, "tracking")} preserved`));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
