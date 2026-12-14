/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { trackAddedPages, trackingSensitivityDialog, changesTray, conceptLink, scenarioSections, pendingProposalRevalidation, sourceReviewSensitivity, sourceReviewConfigurationMerge, sensitive, filterSensitivity, tracking, checkpointViewRestoration, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';
import { scenarioDesignPressures, preventAccidentalSharing } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Deferred proposals ${conceptLink(pendingProposalRevalidation.id, "revalidate")} explicit tracking after accepted ${conceptLink(sensitive.id, "sensitivity")} policy changes`);

const description = linkedScenarioDescription(conceptText`Defer a proposal, change accepted sensitivity policy, and reopen the same capture. Explicit choices block acceptance until the ${conceptLink(trackingSensitivityDialog.id, 'Tracking Sensitivity Dialog')} in the ${conceptLink(changesTray.id, 'Changes Tray')} reconfirms one and removes the other.
Checkpoints preserve the pending decisions and their current sensitivity evidence.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Safe additions have pending explicit ${conceptLink(sourceReviewSensitivity.id, "tracking choices")}.` },
  reopeningMustAssessSavedPolicyAgainstOriginal: { type: 'test', text: conceptText`Reopening must assess ${conceptLink(sourceReviewSensitivity.id, "saved policy")} against the original capture.` },
  exerciseBothDecisionsAgainstCurrentMaterialPolicy: { type: 'test', text: conceptText`Exercise ${conceptLink(sourceReviewSensitivity.id, "both decisions")} against the current material and policy.` },
});
const pressures = scenarioDesignPressures([preventAccidentalSharing]);
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'c540d2c8-9d88-4810-8960-58e8682e9447' }, name.annotation, description.annotation, areas.annotation, pressures.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, assertMeadowHomeState }) => {
  const { editor, sourcing, proposal, filters, captured } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');
    const filters = new FilterPanelComponent(page, expect);

    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourceChanges.apply('add-review-pages', 'sourcing-review-data'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => sourcing.open());
    // This scenario is about explicit tracking choices, so Track added pages is off.
    await sourceCommand(() => sourcing.setTrackAdditions(false));
    for (const name of ['Safe One', 'Safe Two']) {
      await sourceCommand(() => sourcing.select(name));
      await sourceCommand(() => expect(sourcing.selectedPage.getByText('Not Tracked', { exact: true })).toBeVisible());
      await sourceCommand(() => sourcing.trackSelected());
    }
    for (const name of ['Safe One', 'Safe Two']) expect(proposal.current.tracking[`file:Additions/${name}.md`]).toMatchObject({ track: true, origin: 'explicit' });
    const captured = proposal.current.candidateSnapshotId;
    await sourceCommand(() => checkpoint(conceptText`safe additions have pending explicit ${conceptLink(sourceReviewSensitivity.id, "tracking choices")}`));
    return { editor, sourcing, proposal, filters, captured };
  });

  await test.step(sections.steps.reopeningMustAssessSavedPolicyAgainstOriginal, async () => {
    await sourceCommand(() => sourcing.later());
    await sourceCommand(() => filters.clickAddCustomFilter());
    await sourceCommand(() => filters.fillAndSaveCustomFilter({ name: 'Restricted review material', field: 'title', matchType: 'substring', value: 'Safe', markSensitive: true, scope: 'global' }));
    await sourceCommand(() => checkpoint(conceptText`accepted global ${conceptLink(sensitive.id, "sensitivity")} policy changes while the proposal is deferred`));
    await sourceCommand(() => page.reload());
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourcing.open());
    expect(proposal.current.candidateSnapshotId).toBe(captured);
    await sourceCommand(() => expect(sourcing.root.getByRole('button', { name: 'Accept changes', exact: true })).toBeDisabled());
    for (const name of ['Safe One', 'Safe Two']) expect(proposal.current.tracking[`file:Additions/${name}.md`]).toMatchObject({ origin: 'explicit', needsConfirmation: true });
    await sourceCommand(() => sourcing.reviewTrackingChoices(2));
    await sourceCommand(() => expect(sourcing.sensitivityReview).toContainText('Restricted review material'));
    await sourceCommand(() => checkpoint(conceptText`renewed ${conceptLink(sensitive.id, "sensitivity")} review is open with both explicit choices unresolved`, { keyFrames: [sourceReviewSensitivity, trackingSensitivityDialog] }));
  });

  await test.step(sections.steps.exerciseBothDecisionsAgainstCurrentMaterialPolicy, async () => {
    await sourceCommand(() => sourcing.resolveSensitiveTracking('Safe One.md', true));
    await sourceCommand(() => sourcing.resolveSensitiveTracking('Safe Two.md', false));
    await sourceCommand(() => expect(sourcing.sensitivityReview).toContainText('All tracking choices reviewed.'));
    await sourceCommand(() => sourcing.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
    await sourceCommand(() => sourcing.select('Safe One'));
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => sourcing.select('Safe Two'));
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Not Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`one ${conceptLink(sensitive.id, "sensitive page")} is explicitly reconfirmed and the other is left untracked`));
    await sourceCommand(() => sourcing.accept());
    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    expect(nodeConfig.findNode({ bundleNodeName: 'Safe One' })).toBeDefined();
    expect(nodeConfig.findNode({ bundleNodeName: 'Safe Two' })).toBeUndefined();
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Safe One'));
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Safe Two'));
    await sourceCommand(() => filters.expectFilterVisible('Restricted review material'));
    await sourceCommand(() => checkpoint(conceptText`accepted curation contains the reviewed material and the resolved ${conceptLink(sourceReviewSensitivity.id, "tracking choices")}`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl'], allowedModified: ['source_graphs/sourcing-review-data/Start.md'] }));
});
