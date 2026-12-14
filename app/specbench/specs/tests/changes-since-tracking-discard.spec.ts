/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { AcceptedSourcingState } from '../src/run/utils/index.js';
import { MeadowHomeFilters } from '../src/run/utils/MeadowHomeFilters.js';
import { test, expect } from '../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent, PreviewPublishModal } from '../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { MeadowHomeBundleConfig } from '../src/run/utils/MeadowHomeBundleConfig.js';
import { SourcingProposalState } from '../src/run/state/SourcingProposalState.js';
import { sourceSnapshot, filters as filtersConcept, previewBrowser, bundle, sensitive, tracking, scenarioSections, trackedNodeBecomesSensitive, changesSinceTracking, conceptText, conceptLink,
  linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, bundleCuration,
  bundleGeneration, sourceReviewWorkspace, scenarioDesignPressures, preventAccidentalSharing } from '../../../concepts/index.js';

test.use({ bundleMode: 'mixed-starts' });
test.use({ fixtureHome: 'home_fixture_multi_source' });

const name = linkedScenarioName(conceptText`${conceptLink(changesSinceTracking.id, "Changes since tracking")} remain reviewable after discarding and previewing`);
const description = linkedScenarioDescription(conceptText`Discard the inclusion review while retaining saved policy, then return from a successful preview warning. ${conceptLink(trackedNodeBecomesSensitive.id, 'Tracked Bundle Node Becomes Sensitive')} keeps existing inclusion visible while the user reviews its cause.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Tracked nodes use the ${conceptLink(sourceSnapshot.id, "accepted source capture")}.` },
  applySensitivityPolicyWithoutRefreshingCapturedSources: { type: 'test', text: conceptText`Apply sensitivity policy without refreshing the ${conceptLink(sourceSnapshot.id, "captured sources")}.` },
  discardReviewSavedFilterUnresolvedNodeSurvive: { type: 'test', text: conceptText`Discard review; the saved ${conceptLink(filtersConcept.id, "filter")} and unresolved node survive reopening.` },
  previewAvailableWarningReturnsExactReview: { type: 'test', text: conceptText`${conceptLink(previewBrowser.id, "Preview")} is available, and its warning returns to the exact review.` },
  globalPolicyChangedElsewhereSurfacedOnEntry: { type: 'test', text: conceptText`A global policy changed elsewhere is surfaced on entry to the other ${conceptLink(bundle.id, "bundle")}.` },
});
const areas = scenarioAreas([bundleCuration, bundleSourcing, bundleGeneration], { subAreas: [sourceReviewWorkspace] });
const pressures = scenarioDesignPressures([preventAccidentalSharing]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'd21b76d4-4a7b-47ae-ab11-79fb5ffc16ca' }, name.annotation, description.annotation, areas.annotation, pressures.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, skipMeadowHomeStateCheck }) => {
  const { list, editor, filters, review, preview, proposal, bundleConfig, accepted } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const filters = new FilterPanelComponent(page, expect);
    const review = new SourcingWorkspacePage(page, expect);
    const preview = new PreviewPublishModal(page, expect);
    const proposal = new SourcingProposalState(testServer, 'multi-source-mixed');

    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, 'multi-source-mixed', expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('multi-source-mixed'));
    await sourceCommand(() => editor.waitForLoad('multi-source-mixed'));
    await sourceCommand(() => editor.waitForSourceCheck());
    const accepted = new AcceptedSourcingState(testServer.configDir, "multi-source-mixed").current.acceptedId;
    await sourceCommand(() => checkpoint(conceptText`tracked nodes use the ${conceptLink(sourceSnapshot.id, "accepted source capture")}`));
    return { list, editor, filters, review, preview, proposal, bundleConfig, accepted };
  });

  await test.step(sections.steps.applySensitivityPolicyWithoutRefreshingCapturedSources, async () => {
    await sourceCommand(() => filters.clickAddCustomFilter());
    await sourceCommand(() => filters.fillAndSaveCustomFilter({ name: 'Review existing inclusion', field: 'title', matchType: 'regex', value: '^Incoming$', markSensitive: true, scope: 'global' }));
    await sourceCommand(() => review.expectSensitivityReviewReady());
    await sourceCommand(() => expect(review.sensitivityReview).toContainText('Global filter “Review existing inclusion”'));
    expect(proposal.current.candidateSnapshotId).toBe(accepted);
    await sourceCommand(() => checkpoint(conceptText`the named global policy explains the ${conceptLink(sensitive.id, "sensitivity")} change`, { keyFrames: [trackedNodeBecomesSensitive, changesSinceTracking] }));
  });

  await test.step(sections.steps.discardReviewSavedFilterUnresolvedNodeSurvive, async () => {
    await sourceCommand(() => review.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
    await sourceCommand(() => review.discard());
    const savedFilters = new MeadowHomeFilters(testServer.configDir, 'multi-source-mixed');
    expect(savedFilters.globalFilterNamed('Review existing inclusion')?.enabled).toBe(true);
    await sourceCommand(() => page.reload());
    await sourceCommand(() => review.expectSensitivityReviewReady());
    await sourceCommand(() => review.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
    await sourceCommand(() => review.discard());
    await sourceCommand(() => checkpoint(conceptText`discard and reload preserve the unresolved ${conceptLink(sensitive.id, "sensitivity")} policy`));
  });

  await test.step(sections.steps.previewAvailableWarningReturnsExactReview, async () => {
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => preview.waitForPreviewComplete());
    await sourceCommand(() => expect(page.getByTestId('sensitivity-warning')).toContainText('1 tracked node'));
    expect(bundleConfig.generatedPreviewPages().some(name => name.endsWith('/research/Incoming.html'))).toBe(true);
    await sourceCommand(() => checkpoint(conceptText`preview warns without blocking ${conceptLink(bundleGeneration.id, "generation")}`, { keyFrames: [trackedNodeBecomesSensitive] }));
    await sourceCommand(() => page.getByTestId('sensitivity-warning').getByRole('button', { name: 'Review pages', exact: true }).click());
    await sourceCommand(() => review.expectSensitivityReviewReady());
    await sourceCommand(() => expect(review.sensitivityReview).toContainText('Incoming.md'));
    await sourceCommand(() => review.sensitivityReview.getByRole('button', { name: 'Untrack for now', exact: true }).click());
    await sourceCommand(() => review.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
    await sourceCommand(() => review.accept());
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => preview.waitForPreviewComplete());
    await sourceCommand(() => expect(page.getByTestId('sensitivity-warning')).toHaveCount(0));
    expect(bundleConfig.generatedPreviewPages().some(name => name.endsWith('/research/Incoming.html'))).toBe(false);
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(tracking.id, "untracking")} resolves the issue and preview remains available`));
  });

  await test.step(sections.steps.globalPolicyChangedElsewhereSurfacedOnEntry, async () => {
    await sourceCommand(() => preview.closeModal());
    await sourceCommand(() => editor.clickBackToBundles());
    await sourceCommand(() => list.clickBundle('multi-source-page'));
    await sourceCommand(() => review.expectSensitivityReviewReady());
    await sourceCommand(() => expect(review.sensitivityReview).toContainText('Incoming.md'));
    await sourceCommand(() => expect(review.sensitivityReview).toContainText('Global filter “Review existing inclusion”'));
    await sourceCommand(() => checkpoint(conceptText`opening another ${conceptLink(bundle.id, "bundle")} surfaces policy changed elsewhere`, { keyFrames: [trackedNodeBecomesSensitive] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
