/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { BundleEditorPage } from '../src/run/pages/index.js';
import { PreviewPublishModal } from '../src/run/pages/shared/PreviewPublishModal.js';
import { Workflows } from '../src/run/workflows.js';
import { conceptLink, bundle, previewBrowser, sourceMove, sourceMissingRemoval, pageIdentityPanel, changesTray, scenarioSections, sourceSnapshot, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace, sourceReviewIdentity } from '../../../concepts/index.js';

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(bundleSourcing.id, "Sourcing")} quietly checks every thirty seconds and updates the change count without replacing the toolbar button`);

const description = linkedScenarioDescription(conceptText`Change source files and let the ${conceptLink(bundleSourcing.id, "background check")} discover them. The count should update
quietly while the toolbar keeps its normal review action.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Automatic source checks are isolated and the ${conceptLink(bundle.id, "bundle")} has no pending changes.` },
  checkAutomaticScanningDuringPreview: { type: 'test', text: conceptText`Check automatic scanning during ${conceptLink(previewBrowser.id, "preview")}.` },
  checkAutomaticScanningDuringHistoryReview: { type: 'test', text: conceptText`Check ${conceptLink(bundleSourcing.id, "automatic scanning")} during history review.` },
  letAutomaticScanRun: { type: 'test', text: conceptText`Let the ${conceptLink(bundleSourcing.id, "automatic scan")} run.` },
  renamePageLinks: { type: 'test', text: conceptText`${conceptLink(sourceMove.id, "Rename")} the page and its links.` },
  deleteNestedPage: { type: 'test', text: conceptText`${conceptLink(sourceMissingRemoval.id, "Delete the nested page")}.` },
  checkScanningWhileReviewOpen: { type: 'test', text: conceptText`Check that automatic scanning pauses during ${conceptLink(sourceReviewWorkspace.id, "source review")}.` },
  decisionSurvivesBackgroundCheckIdentityReviewReopens: { type: 'test', text: conceptText`The decision survives the background check; ${conceptLink(sourceReviewIdentity.id, "identity review")} reopens from its chip to show it.` },
  resumeManualAutomaticScanning: { type: 'test', text: conceptText`Resume ${conceptLink(bundleSourcing.id, "manual and automatic scanning")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace, sourceReviewIdentity] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '59b627f9-402c-4727-862e-678bb47b084e' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, sourceChanges, addKeyFrame, checkpoint, skipMeadowHomeStateCheck }) => {
  let release!: () => void;

  let gate = new Promise<void>(resolve => { release = resolve; });

  let scans = 0;

  const { status, editor, sourceReview, update } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => page.clock.install());
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundle());
    const status = page.getByTestId('sourcing-status');
    await sourceCommand(() => expect(status.getByRole('button', { name: '13 source changes available – Review', exact: true })).toBeVisible());
    const editor = new BundleEditorPage(page, expect);
    const sourceReview = editor.sourceReview;
    await sourceCommand(() => sourceReview.open());
    await sourceCommand(() => sourceReview.applyOrphanRemovals());
    const update = status.getByRole('button', { name: 'Refresh sources', exact: true });
    await sourceCommand(() => expect(update).toBeVisible());
    await sourceCommand(() => page.clock.pauseAt(Date.now() + 1000));

    await sourceCommand(() => page.route('**/bundles/meadow-test-bundle-big/sourcing/scan', async route => {
      scans += 1;
      const waiting = gate;
      const response = await route.fetch();
      await waiting;
      await route.fulfill({ response });
    }));

    await sourceCommand(() => checkpoint(conceptText`automatic source checks are isolated and the ${conceptLink(bundle.id, "bundle")} has no pending changes`));
    return { status, editor, sourceReview, update };
  });

  const { preview } = await test.step(sections.steps.checkAutomaticScanningDuringPreview, async () => {
    await sourceCommand(() => editor.clickPreview());
    const preview = new PreviewPublishModal(page, expect);
    await sourceCommand(() => preview.waitForPreviewComplete());
    await sourceCommand(() => preview.expectUntrackedPagesWarning());
    await sourceCommand(() => page.clock.fastForward(60000));
    expect(scans).toBe(0);
    await sourceCommand(() => checkpoint(conceptText`automatic source checks pause while ${conceptLink(previewBrowser.id, "preview")} is open`, { keyFrames: [sourceSnapshot] }));
    return { preview };
  });

  await test.step(sections.steps.checkAutomaticScanningDuringHistoryReview, async () => {
    await sourceCommand(() => preview.closeModal());

    const history = await sourceCommand(() => editor.reviewSourceHistory());
    await sourceCommand(() => page.clock.fastForward(60000));
    expect(scans).toBe(0);
    await sourceCommand(() => history.close());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleSourcing.id, "source history")} also pauses automatic checks`));
  });

  await test.step(sections.steps.letAutomaticScanRun, async () => {
    await sourceCommand(() => page.clock.fastForward(30000));
    await sourceCommand(() => expect(update.getByTestId('source-background-progress')).toBeVisible());
    await sourceCommand(() => editor.expectSourceRefreshSpinning(false));
    await sourceCommand(() => expect(update).toHaveText('Refresh sources'));
    await sourceCommand(() => expect(status.getByText('Refreshing sources', { exact: true })).not.toBeVisible());
    await sourceCommand(() => addKeyFrame(sourceSnapshot));
    release();
    await sourceCommand(() => expect(status.getByTestId('source-background-progress')).not.toBeVisible());
    await sourceCommand(() => expect(update).toBeVisible());
    await sourceCommand(() => expect(status.getByText('No changes', { exact: true })).not.toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`an ${conceptLink(bundleSourcing.id, "automatic no-change check")} only animates the button underline`));
  });

  const { review } = await test.step(sections.steps.renamePageLinks, async () => {
    await sourceCommand(() => sourceChanges.apply('rename-page-with-links'));
    gate = new Promise<void>(resolve => { release = resolve; });
    await sourceCommand(() => page.clock.fastForward(30000));
    await sourceCommand(() => expect(update.getByTestId('source-background-progress')).toBeVisible());
    release();
    const review = status.getByRole('button', { name: /source changes? available.*Review/i });
    await sourceCommand(() => expect(review).toHaveText('2 source changes available – Review'));
    await sourceCommand(() => checkpoint(conceptText`one ${conceptLink(sourceMove.id, "move")} and its updated incoming link count as two source changes`, { keyFrames: [sourceSnapshot] }));
    return { review };
  });

  await test.step(sections.steps.deleteNestedPage, async () => {
    await sourceCommand(() => sourceChanges.apply('delete-nested-page'));
    gate = new Promise<void>(resolve => { release = resolve; });
    await sourceCommand(() => page.clock.fastForward(30000));
    await sourceCommand(() => expect(review.getByTestId('source-background-progress')).toBeVisible());
    await sourceCommand(() => editor.expectSourceRefreshSpinning(false));
    await sourceCommand(() => expect(review).toHaveText('2 source changes available – Review'));
    await sourceCommand(() => expect(status.getByText('Refreshing sources', { exact: true })).not.toBeVisible());
    await sourceCommand(() => addKeyFrame(sourceSnapshot));
    release();
    await sourceCommand(() => expect(review).toHaveText('3 source changes available – Review'));
    await sourceCommand(() => checkpoint(conceptText`a later ${conceptLink(bundleSourcing.id, "background check")} preserves the review button while updating its count`, { keyFrames: [sourceSnapshot] }));
  });

  const { rename } = await test.step(sections.steps.checkScanningWhileReviewOpen, async () => {
    await sourceCommand(() => sourceReview.open());
    const rename = await sourceCommand(() => sourceReview.moveFrom('t003 ---- page with section to link to.md'));
    await sourceCommand(() => rename.keepSeparate());
    await sourceCommand(() => sourceReview.continueToGraph());
    await sourceCommand(() => expect(sourceReview.root.getByRole('button', { name: 'Accept changes', exact: true })).toBeEnabled());
    await sourceCommand(() => sourceChanges.apply('remove-incoming-link'));
    gate = new Promise<void>(resolve => { release = resolve; });
    await sourceCommand(() => page.clock.fastForward(60000));
    expect(scans).toBe(3);
    await sourceCommand(() => expect(status.getByTestId('source-background-progress')).not.toBeVisible());
    return { rename };
  });

  await test.step(sections.steps.decisionSurvivesBackgroundCheckIdentityReviewReopens, async () => {
    await sourceCommand(() => sourceReview.openIdentities());
    await sourceCommand(() => rename.expectSeparateSelected());
    await sourceCommand(() => sourceReview.identityButton('Cancel').click());
    await sourceCommand(() => expect(sourceReview.identities).toBeHidden());
    await sourceCommand(() => expect(sourceReview.root.getByRole('status')).toContainText('Newer sources available'));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewWorkspace.id, "source review")} discovers newer material without replacing the reviewed capture or its decisions`));
  });

  await test.step(sections.steps.resumeManualAutomaticScanning, async () => {
    release();
    await sourceCommand(() => page.clock.resume());
    await sourceCommand(() => sourceReview.checkAgain());
    expect(scans).toBe(3);
    await sourceCommand(() => Promise.all([
      page.waitForResponse(response => response.url().endsWith('/sourcing/scan') && response.ok()),
      sourceReview.close(),
    ]));
    await sourceCommand(() => expect(update).toBeVisible());
    expect(scans).toBe(4);
    await sourceCommand(() => expect(status.getByTestId('source-background-progress')).not.toBeVisible());
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => page.clock.fastForward(30000));
    await sourceCommand(() => expect.poll(() => scans).toBe(5));
    await sourceCommand(() => expect(status.getByTestId('source-background-progress')).not.toBeVisible());
    await sourceCommand(() => page.clock.resume());
    await sourceCommand(() => checkpoint(conceptText`manual rechecking and later ${conceptLink(bundleSourcing.id, "automatic checks")} resume after review closes`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
