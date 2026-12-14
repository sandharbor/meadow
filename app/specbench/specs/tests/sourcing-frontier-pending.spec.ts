/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '../src/run/test-fixtures.js';
import { Workflows } from '../src/run/workflows.js';
import { BundleEditorPage, FilterPanelComponent } from '../src/run/pages/index.js';
import { conceptLink, pageIdentityPanel, changesTray, scenarioSections, frontier, frontierPendingSources, frontierDismissal, frontierLiveDiscovery, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`newer source changes pause sourcing ${conceptLink(frontier.id, "frontier")} discovery until the reviewed capture is updated`);

const description = linkedScenarioDescription(conceptText`${conceptLink(frontier.id, "Frontier")} discovery uses the reviewed core capture. Newer source links remain unavailable until an explicit update.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(frontier.id, "Frontier")} exploration uses the current reviewed capture.` },
  verifyScenarioNewerLiveLinksCannotBe: { type: 'test', text: conceptText`Check that ${conceptLink(frontierPendingSources.id, "newer live links")} cannot be combined with the existing capture.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '334554e6-7b1c-4ae2-bcc1-3710e807b936' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, sourceChanges, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, review, filters } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundle());
    const editor = new BundleEditorPage(page, expect);
    const review = editor.sourceReview;
    const filters = new FilterPanelComponent(page, expect);
    await sourceCommand(() => review.open());
    await sourceCommand(() => filters.enableFilter('Frontier'));
    await sourceCommand(() => editor.expectGraphNodePresent('file:t016 ---- level 5.md'));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(frontier.id, "frontier")} exploration uses the current reviewed capture`, { keyFrames: [frontier, frontierLiveDiscovery] }));
    return { editor, review, filters };
  });

  await test.step(sections.steps.verifyScenarioNewerLiveLinksCannotBe, async () => {
    await sourceCommand(() => sourceChanges.apply('rename-page-with-links'));
    await sourceCommand(() => filters.setFilterThresholdValue('Frontier', 2));
    const notice = page.getByText('Update sources to explore the frontier of the newer material. Your reviewed capture has been kept.', { exact: true });
    await sourceCommand(() => expect(notice).toBeVisible());
    await sourceCommand(() => editor.expectGraphNodeNotPresent('file:t016 ---- level 5.md'));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(frontierPendingSources.id, "newer live links")} cannot be combined with the existing capture`, { keyFrames: [frontierPendingSources] }));
    await sourceCommand(() => filters.disableFilter('Frontier'));
    await sourceCommand(() => expect(notice).not.toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`disabling exploration preserves the ${conceptLink(frontierPendingSources.id, "pending capture")}`, { keyFrames: [frontierDismissal] }));
    await sourceCommand(() => review.checkAgain());
    await sourceCommand(() => review.confirmSuggestedIdentities());
    await sourceCommand(() => review.continueToGraph());
    await sourceCommand(() => filters.enableFilter('Frontier'));
    await sourceCommand(() => editor.expectGraphNodePresent('file:t016 ---- level 5.md'));
    await sourceCommand(() => expect(notice).not.toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`explicit capture and identity confirmation restore ${conceptLink(frontier.id, "frontier")} exploration`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
