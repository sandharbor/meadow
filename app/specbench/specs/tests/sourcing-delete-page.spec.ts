/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Workflows } from '../src/run/workflows.js';
import { BundleEditorPage } from '../src/run/pages/index.js';
import { conceptLink, sourceMissingRemoval, sourceReviewAcceptance, bundleConfig as bundleConfigConcept, scenarioSections, orphan, sourceSnapshot, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../concepts/index.js';
import { MeadowHomeBundleConfig } from '../src/run/utils/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`Sourcing reviews a deleted leaf as missing and removes its ${conceptLink(orphan.id, "orphaned configuration")} on acceptance`);

const description = linkedScenarioDescription(conceptText`Delete a captured leaf page and review why it is missing. Accepting the change should
remove its ${conceptLink(orphan.id, "orphaned configuration")}.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Check the ${conceptLink(sourceSnapshot.id, "accepted source")} snapshot before editing files.` },
  deleteNestedPage: { type: 'test', text: conceptText`${conceptLink(sourceMissingRemoval.id, "Delete the nested page")}.` },
  acceptSourceUpdate: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Accept the source update")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '4561dd3b-dd74-49b1-9aed-37e33efabe7d' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, bundleConfig, original } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundle());
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForSourceCheck());
    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, 'meadow-test-bundle-big', expect);
    const original = bundleConfig.requireNode({ bundleNodeName: 't001 ---- child 2' });
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourceSnapshot.id, "accepted source state")} is established before changing files`));
    return { editor, bundleConfig, original };
  });

  await test.step(sections.steps.deleteNestedPage, async () => {
    await sourceCommand(() => sourceChanges.apply('delete-nested-page'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => editor.sourceReview.open());
    await sourceCommand(() => editor.sourceReview.expectNoRenames());
    await sourceCommand(() => editor.sourceReview.orphans.expectOrphanListed(original.bundleNodeName));
    await sourceCommand(() => editor.sourceReview.orphans.showExplanation(original.bundleNodeName));
    await sourceCommand(() => editor.sourceReview.orphans.expectExplanation(original.bundleNodeName, 'does not exist in the filesystem.'));
    expect(bundleConfig.findNode({ bundleNodeId: original.bundleNodeId })).toEqual(original);
    await sourceCommand(() => checkpoint(conceptText`the missing page keeps its accepted ${conceptLink(bundleConfigConcept.id, "configuration")} until review is accepted`, { keyFrames: [orphan] }));
  });

  await test.step(sections.steps.acceptSourceUpdate, async () => {
    await sourceCommand(() => editor.sourceReview.accept());
    expect(bundleConfig.findNode({ bundleNodeId: original.bundleNodeId })).toBeUndefined();
    await sourceCommand(() => editor.expectSourceOrphanCount(0));
    await sourceCommand(() => checkpoint(conceptText`acceptance removes the ${conceptLink(orphan.id, "orphaned configuration")}`, { keyFrames: [sourceSnapshot] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
