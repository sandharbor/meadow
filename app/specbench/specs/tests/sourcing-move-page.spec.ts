/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Workflows } from '../src/run/workflows.js';
import { BundleEditorPage } from '../src/run/pages/index.js';
import { sourceReviewAcceptance, pageIdentityPanel, changesTray, scenarioSections, sourceMove, sourceSnapshot, nameOnlyLink, conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewIdentity, sourceReviewWorkspace } from '../../../concepts/index.js';
import { MeadowHomeBundleConfig } from '../src/run/utils/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`Sourcing moves a nested page while preserving its identity and ${conceptLink(nameOnlyLink.id, 'name-only links')}`);

const description = linkedScenarioDescription(conceptText`Move a nested page while leaving ${conceptLink(nameOnlyLink.id, 'name-only links')} unchanged. Review and acceptance should
preserve the page's identity and working links.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Check the ${conceptLink(sourceSnapshot.id, "accepted source")} snapshot before editing files.` },
  moveNestedPage: { type: 'test', text: conceptText`Move the nested page while leaving its incoming ${conceptLink(nameOnlyLink.id, 'name-only link')} unchanged.` },
  acceptSourceUpdate: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Accept the source update")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewIdentity, sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '53c939c8-a8cf-4d90-b52f-b20924e0b6c1' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, bundleConfig, original } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundle());
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForSourceCheck());
    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, 'meadow-test-bundle-big', expect);
    const original = bundleConfig.requireNode({ bundleNodeName: 't001 ---- child 2' });
    expect(original.listType).toBe('whitelist');
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourceSnapshot.id, "accepted source state")} is established before changing files`));
    return { editor, bundleConfig, original };
  });

  await test.step(sections.steps.moveNestedPage, async () => {
    await sourceCommand(() => sourceChanges.apply('move-nested-page'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => editor.sourceReview.open());
    await sourceCommand(() => editor.sourceReview.expectMoveCount(1));
    await sourceCommand(() => editor.sourceReview.expectMove('Moved', 't001/deeper/t001 ---- child 2.md', 'source-changes/moved/t001 ---- child 2.md'));
    await sourceCommand(() => editor.sourceReview.expectMoveListed(original.bundleNodeId));
    await sourceCommand(() => editor.sourceReview.confirmSuggestedIdentities());
    await sourceCommand(() => editor.sourceReview.continueToGraph());
    await sourceCommand(() => editor.sourceReview.orphans.expectNotListed(original.bundleNodeName));
    await sourceCommand(() => checkpoint(conceptText`review identifies the ${conceptLink(sourceMove.id, "move")} through the shared source change`, { keyFrames: [sourceMove] }));
  });

  await test.step(sections.steps.acceptSourceUpdate, async () => {
    await sourceCommand(() => editor.sourceReview.accept());
    expect(bundleConfig.findNode({ bundleNodeId: original.bundleNodeId })).toEqual({ ...original, sourceGraphSubdirectory: 'source-changes/moved' });
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewNodeVisible('file:source-changes/moved/t001 ---- child 2.md', true));
    await sourceCommand(() => editor.expectListViewNodeVisible('file:t001/deeper/t001 ---- child 2.md', false));
    await sourceCommand(() => checkpoint(conceptText`the moved file remains reachable with the same ${conceptLink(sourceReviewIdentity.id, "identity")} and tracking`, { keyFrames: [nameOnlyLink, sourceSnapshot] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
