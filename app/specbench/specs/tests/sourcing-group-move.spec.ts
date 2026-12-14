/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Workflows } from '../src/run/workflows.js';
import { BundleEditorPage } from '../src/run/pages/index.js';
import { conceptLink, sourceContentChange, pageIdentityPanel, changesTray, scenarioSections, sourceMove, sourceSnapshot, sourceChange, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewIdentity, sourceReviewWorkspace } from '../../../concepts/index.js';
import { MeadowHomeBundleConfig } from '../src/run/utils/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`Sourcing classifies a ${conceptLink(sourceMove.id, "renamed")} linked group once and keeps its pages out of orphan cleanup`);

const description = linkedScenarioDescription(conceptText`${conceptLink(sourceMove.id, "Rename")} a linked group of pages and review it. Meadow should classify the group once and
avoid treating its members as unrelated orphans.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Check the ${conceptLink(sourceSnapshot.id, "accepted source")} snapshot before editing files.` },
  renameLinkedGroup: { type: 'test', text: conceptText`${conceptLink(sourceMove.id, "Rename")} the linked group.` },
  inspectUpdatedLinks: { type: 'test', text: conceptText`Inspect the ${conceptLink(sourceContentChange.id, "updated links")}.` },
  acceptSourceUpdate: { type: 'test', text: conceptText`Accept the ${conceptLink(sourceChange.id, "source update")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewIdentity, sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '107cf0b5-3e9e-4e5d-a0c8-23764a050e6c' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, sourceChanges, testServer, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, bundleConfig, original } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundle());
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForSourceCheck());
    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, 'meadow-test-bundle-big', expect);
    const original = bundleConfig.readNodes().filter(node => node.bundleNodeName.startsWith('t001 ---- child'));
    expect(original).toHaveLength(3);
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourceSnapshot.id, "accepted source state")} is established before changing files`));
    return { editor, bundleConfig, original };
  });

  const { review } = await test.step(sections.steps.renameLinkedGroup, async () => {
    await sourceCommand(() => sourceChanges.apply('rename-linked-group'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => editor.expectSourceOrphanCount(13));
    await sourceCommand(() => expect(page.getByRole('button', { name: '17 source changes available – Review', exact: true })).toBeVisible());
    const review = editor.sourceReview;
    await sourceCommand(() => review.open());
    await sourceCommand(() => review.expectMoveCount(3));
    await sourceCommand(() => review.expectDirectoryGroupCollapsed('t001', 't101', 3));
    await sourceCommand(() => checkpoint(conceptText`a collapsed overview summarizes the ${conceptLink(sourceContentChange.id, "shared change")} for three files`, { keyFrames: [sourceMove] }));
    for (const node of original) {
      await sourceCommand(() => review.expectMoveListed(node.bundleNodeId));
    }
    await sourceCommand(() => review.confirmSuggestedIdentities());
    await sourceCommand(() => review.continueToGraph());
    for (const node of original) await sourceCommand(() => review.orphans.expectNotListed(node.bundleNodeName));
    await sourceCommand(() => review.orphans.expectSummaryCount(13));
    await sourceCommand(() => checkpoint(conceptText`three linked ${conceptLink(sourceMove.id, "moves")} form review items while existing unrelated orphans remain separate`, { keyFrames: [sourceMove] }));
    return { review };
  });

  await test.step(sections.steps.inspectUpdatedLinks, async () => {
    await sourceCommand(() => review.expandDetails('t001 - deeply nested.md'));
    await sourceCommand(() => review.expectInlineChanges('t001 - deeply nested.md', ['0', '0', '0'], ['1', '1', '1']));
    await sourceCommand(() => checkpoint(conceptText`minor ${conceptLink(sourceContentChange.id, "link")} edits highlight only the changed digits`, { keyFrames: [sourceChange] }));
  });

  await test.step(sections.steps.acceptSourceUpdate, async () => {
    await sourceCommand(() => review.accept());
    await sourceCommand(() => editor.expectSourceOrphanCount(0));
    const updated = bundleConfig.readNodes();
    for (const node of original) {
      expect(updated.find(item => item.bundleNodeId === node.bundleNodeId)?.bundleNodeName).toBe(node.bundleNodeName.replace('t001', 't101'));
    }
    await sourceCommand(() => checkpoint(conceptText`the group preserves all three ${conceptLink(sourceReviewIdentity.id, "identities")} after accepting the source update`, { keyFrames: [sourceSnapshot] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
