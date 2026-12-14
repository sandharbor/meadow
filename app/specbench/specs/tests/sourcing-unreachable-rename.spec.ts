/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Workflows } from '../src/run/workflows.js';
import { BundleEditorPage } from '../src/run/pages/index.js';
import { conceptLink, sourceReviewIdentity, sourceMove, sourceReviewAcceptance, bundleConfig as bundleConfigConcept, scenarioSections, orphan, sourceSnapshot, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../concepts/index.js';
import { MeadowHomeBundleConfig } from '../src/run/utils/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`Sourcing does not assign ${conceptLink(sourceReviewIdentity.id, "identity")} to a renamed page whose old link is unchanged`);

const description = linkedScenarioDescription(conceptText`Rename a page without updating the link that reached its old name. Meadow should not
transfer the old ${conceptLink(sourceReviewIdentity.id, "identity")} to the now-unreachable page.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Check the ${conceptLink(sourceSnapshot.id, "accepted source")} snapshot before editing files.` },
  renamePageWithoutUpdatingLinks: { type: 'test', text: conceptText`${conceptLink(sourceMove.id, "Rename")} the page without updating its links.` },
  acceptSourceUpdate: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Accept the source update")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '4d62391e-d0a9-4a82-8713-97881db0498c' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, bundleConfig, original } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundle());
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForSourceCheck());
    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, 'meadow-test-bundle-big', expect);
    const original = bundleConfig.requireNode({ bundleNodeName: 't003 ---- page with section to link to' });
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourceSnapshot.id, "accepted source state")} is established before changing files`));
    return { editor, bundleConfig, original };
  });

  await test.step(sections.steps.renamePageWithoutUpdatingLinks, async () => {
    await sourceCommand(() => sourceChanges.apply('rename-page-without-links'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => editor.sourceReview.open());
    await sourceCommand(() => editor.sourceReview.expectNoRenames());
    await sourceCommand(() => editor.sourceReview.orphans.expectOrphanListed(original.bundleNodeName));
    await sourceCommand(() => editor.sourceReview.orphans.showExplanation(original.bundleNodeName));
    await sourceCommand(() => editor.sourceReview.orphans.expectExplanation(original.bundleNodeName, 'but that file does not exist in the filesystem.'));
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
