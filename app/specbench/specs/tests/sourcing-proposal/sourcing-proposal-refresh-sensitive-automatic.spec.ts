/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, scenarioSections, pendingProposalRevalidation, sourceChangesDuringReview, sourceReviewSensitivity, sensitive, filterSensitivity, tracking, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';
import { scenarioDesignPressures, preventAccidentalSharing } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`${conceptLink(pendingProposalRevalidation.id, "Refreshing")} source material stops tracking additions that become ${conceptLink(sensitive.id, "sensitive")}`);

const description = linkedScenarioDescription(conceptText`Review additions that Track added pages tracks, then ${conceptLink(pendingProposalRevalidation.id, "refresh")} after their content starts matching ${conceptLink(sensitive.id, "sensitivity")} policy. The
newly sensitive additions become untracked without requiring explicit confirmation, and are listed as skipped.
Checkpoints preserve the pending decisions and their current sensitivity evidence.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Safe additions are ${conceptLink(tracking.id, "tracked")} by Track added pages.` },
  refreshIncorporatesChangedBytesRevalidatesExistingTracking: { type: 'test', text: conceptText`${conceptLink(pendingProposalRevalidation.id, "Refresh")} incorporates changed bytes and revalidates the existing tracking decisions.` },
});
const pressures = scenarioDesignPressures([preventAccidentalSharing]);
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '63b363d7-248b-4c3b-a136-7cc5dffb7754' }, name.annotation, description.annotation, areas.annotation, pressures.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, assertMeadowHomeState }) => {
  const { editor, sourcing, proposal, filters, captured } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');
    const filters = new FilterPanelComponent(page, expect);

    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => filters.clickAddCustomFilter());
    await sourceCommand(() => filters.fillAndSaveCustomFilter({ name: 'Restricted review material', field: 'content', matchType: 'substring', value: 'review-sensitive', markSensitive: true }));
    await sourceCommand(() => sourceChanges.apply('add-review-pages', 'sourcing-review-data'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => sourcing.open());
    for (const name of ['Safe One', 'Safe Two']) {
      await sourceCommand(() => sourcing.select(name));
      await sourceCommand(() => expect(sourcing.selectedPage.getByText('Tracked', { exact: true })).toBeVisible());
    }
    for (const name of ['Safe One', 'Safe Two']) expect(proposal.current.tracking[`file:Additions/${name}.md`]).toMatchObject({ track: true, origin: 'additions' });
    const captured = proposal.current.candidateSnapshotId;
    await sourceCommand(() => checkpoint(conceptText`safe additions are ${conceptLink(tracking.id, "tracked")} by Track added pages`));
    return { editor, sourcing, proposal, filters, captured };
  });

  await test.step(sections.steps.refreshIncorporatesChangedBytesRevalidatesExistingTracking, async () => {
    await sourceCommand(() => sourceChanges.apply('mark-review-pages-sensitive', 'sourcing-review-data'));
    const comparisonResponse = page.waitForResponse(response => response.url().includes('/sourcing/proposal/graph?') && response.ok());
    await sourceCommand(() => sourcing.updateSources());
    const comparison = await sourceCommand(async () => (await comparisonResponse).json());
    expect(comparison.graph.nodes.find((node: { bundleNodeName: string }) => node.bundleNodeName === 'Safe One').body).toContain('review-sensitive');
    expect(proposal.current.candidateSnapshotId).not.toBe(captured);
    for (const name of ['Safe One', 'Safe Two']) {
      await sourceCommand(() => sourcing.select(name));
      await sourceCommand(() => expect(sourcing.selectedPage.getByText('Not Tracked', { exact: true })).toBeVisible());
      await sourceCommand(() => expect(sourcing.selectedPage.getByText('Sensitive', { exact: true })).toBeVisible());
      expect(proposal.current.tracking[`file:Additions/${name}.md`]).toBeUndefined();
    }
    await sourceCommand(() => sourcing.expectNoTrackingConfirmations());
    await sourceCommand(() => expect(sourcing.root.getByTestId('track-additions-sensitive')).toContainText('sensitive skipped'));
    await sourceCommand(() => checkpoint(conceptText`newly ${conceptLink(sensitive.id, "sensitive additions")} are untracked without an explicit-choice confirmation`, { keyFrames: [sourceReviewSensitivity] }));
    await sourceCommand(() => sourcing.accept());
    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    expect(nodeConfig.findNode({ bundleNodeName: 'Safe One' })).toBeUndefined();
    expect(nodeConfig.findNode({ bundleNodeName: 'Safe Two' })).toBeUndefined();
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Safe One'));
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Safe Two'));
    await sourceCommand(() => filters.expectFilterVisible('Restricted review material'));
    await sourceCommand(() => checkpoint(conceptText`accepted curation contains the reviewed material and the resolved ${conceptLink(sourceReviewSensitivity.id, "tracking choices")}`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl'], allowedModified: ['source_graphs/sourcing-review-data/Start.md', 'source_graphs/sourcing-review-data/Additions/Safe One.md', 'source_graphs/sourcing-review-data/Additions/Safe Two.md'] }));
});
