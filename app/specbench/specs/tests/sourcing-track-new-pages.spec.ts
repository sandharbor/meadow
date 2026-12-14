/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Workflows } from '../src/run/workflows.js';
import { BundleEditorPage, Pill, SelectedPageDetailComponent } from '../src/run/pages/index.js';
import { tracking, sourceReviewAcceptance, trackAddedPages, changesTray, conceptLink, scenarioSections, sourceSnapshot, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../concepts/index.js';

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`Sourcing tracks safe additions by default and ${conceptLink(trackAddedPages.id, "Track added pages")} can be turned off`);

const description = linkedScenarioDescription(conceptText`Add a reachable page and review the source changes. ${conceptLink(trackAddedPages.id, 'Track Added Pages')} in the ${conceptLink(changesTray.id, 'Changes Tray')} starts on, so the
page is counted among the tracking changes and arrives tracked. Turning it off leaves the page untracked until it is
turned back on; acceptance applies whichever choice is current.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Check the ${conceptLink(sourceSnapshot.id, "accepted source")} snapshot before editing files.` },
  addLinkedPageTrackAddedPagesStarts: { type: 'test', text: conceptText`Add a linked page; ${conceptLink(trackAddedPages.id, "Track added pages")} starts on and counts it.` },
  turningItOffLeavesPageUntrackedTurning: { type: 'test', text: conceptText`Turning it off leaves the page ${conceptLink(tracking.id, "untracked")}; turning it back on tracks it again.` },
  acceptSourceUpdate: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Accept the source update")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '7437de34-d543-4c52-950b-c3d7c192ee15' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, sourceChanges, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, review } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundle());
    const editor = new BundleEditorPage(page, expect);
    const review = editor.sourceReview;
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourceSnapshot.id, "accepted source state")} is established before changing files`));
    return { editor, review };
  });

  await test.step(sections.steps.addLinkedPageTrackAddedPagesStarts, async () => {
    await sourceCommand(() => sourceChanges.apply('add-linked-page'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => review.open());
    await sourceCommand(() => review.expectTrackAdditions(true));
    await sourceCommand(() => expect(review.acceptedChange('1 tracking change')).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`the added page is ${conceptLink(tracking.id, "tracked")} by default`, { keyFrames: [sourceSnapshot, changesTray, trackAddedPages] }));
  });

  await test.step(sections.steps.turningItOffLeavesPageUntrackedTurning, async () => {
    await sourceCommand(() => review.setTrackAdditions(false));
    await sourceCommand(() => expect(review.acceptedChange(/tracking changes?$/)).toHaveCount(0));
    await sourceCommand(() => review.setTrackAdditions(true));
    await sourceCommand(() => expect(review.acceptedChange('1 tracking change')).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(trackAddedPages.id, "Track added pages")} can be turned off and on before acceptance`));
  });

  await test.step(sections.steps.acceptSourceUpdate, async () => {
    await sourceCommand(() => review.accept());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.clickListViewRowByExactName('added field notes'));
    await sourceCommand(() => new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect).expectPill(Pill.Tracked));
    await sourceCommand(() => checkpoint(conceptText`the accepted addition is ${conceptLink(tracking.id, "tracked")} in curation`, { keyFrames: [sourceSnapshot] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
