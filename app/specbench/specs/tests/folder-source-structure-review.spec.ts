/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, SelectedPageDetailComponent, Pill } from '../src/run/pages/index.js';
import { AcceptedSourcingState, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import { Bundle, Fixture } from '../src/run/workflows.js';
import {
  sourceReviewAcceptance,
  folderNode, scenarioSections, folderBundles, sourceSnapshot, sourceReviewWorkspace, pendingSourceProposal,
  conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas,
  bundleSourcing, bundleCuration,
} from '../../../concepts/index.js';

test.use({ bundleMode: 'single-folder' });
test.use({ fixtureHome: Fixture.FolderStructureSingle });

const name = linkedScenarioName(conceptText`A ${conceptLink(folderNode.id, "folder start")} reviews an unlinked page in a new ${conceptLink(folderNode.id, "subfolder")} before accepting its ${conceptLink(sourceSnapshot.id, "source snapshot")}`);
const description = linkedScenarioDescription(conceptText`Add an unlinked page beneath a new ${conceptLink(folderNode.id, "subfolder")} of a ${conceptLink(folderBundles.id, 'Folder-Derived Bundle')}. Source review discovers it through the folder structure. Deferring preserves the accepted graph; accepting admits the page while the previous ${conceptLink(sourceSnapshot.id, 'Source Snapshot')} retains its original inventory.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Open a ${conceptLink(folderBundles.id, 'Folder-Derived Bundle')} rooted at one folder. Record its accepted source snapshot before adding any material.` },
  reviewFolderAddition: { type: 'test', text: conceptText`Add a page inside a new ${conceptLink(folderNode.id, "subfolder")} without editing any links. Inspect both additions and verify the page's folder location, zero incoming and outgoing links, and captured content in the ${conceptLink(sourceReviewWorkspace.id, 'Source Review Workspace')}.` },
  deferFolderAddition: { type: 'test', text: conceptText`Keep the ${conceptLink(pendingSourceProposal.id, 'Pending Source Proposal')} for later. The accepted graph and snapshot still omit the new ${conceptLink(folderNode.id, "folder")} and page.` },
  acceptFolderAddition: { type: 'test', text: conceptText`Reopen and accept the captured ${conceptLink(sourceSnapshot.id, 'Source Snapshot')}. The new ${conceptLink(folderNode.id, "folder")} and its tracked page now appear in curation, while the previous capture stays unchanged.` },
  inspectSnapshotHistory: { type: 'test', text: conceptText`Open ${conceptLink(sourceSnapshot.id, 'Source Snapshot')} history and verify that the original and newly accepted captures remain available, with one current snapshot.` },
});
const areas = scenarioAreas([bundleSourcing, bundleCuration], { subAreas: [sourceReviewWorkspace] });

test(name.name, { annotation: [
  { type: 'scenario-id', description: '2bc7d19a-6f50-43eb-8df0-bd916641ab7b' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, assertMeadowHomeState }) => {
  const slug = Bundle.FolderStructureSingle;
  const addedPage = 'Alpha/Research/Unlinked field note.md';
  const { editor, state, config, originalSnapshot, originalInventory } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle(slug));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad(slug));
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Nested note'));
    await sourceCommand(() => editor.expectListViewNodeVisible('folder:Alpha/Research', false));
    await sourceCommand(() => editor.expectListViewNodeVisible(`file:${addedPage}`, false));
    const state = new AcceptedSourcingState(testServer.configDir, slug);
    const config = new MeadowHomeBundleConfig(testServer.configDir, slug, expect);
    expect(config.requireNode({ bundleNodeId: config.read().entryBundleNodeId }).bundleNodeKind).toBe('folder');
    const originalSnapshot = state.acceptedId;
    const originalInventory = state.snapshotPaths(originalSnapshot);
    expect(originalInventory.files).not.toContain(addedPage);
    expect(originalInventory.directories).not.toContain('Alpha/Research');
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourceSnapshot.id, "accepted folder graph")} has no Research subfolder or unlinked field note`, { keyFrames: [folderBundles] }));
    return { editor, state, config, originalSnapshot, originalInventory };
  });

  const { candidate } = await test.step(sections.steps.reviewFolderAddition, async () => {
    await sourceCommand(() => sourceChanges.apply('add-unlinked-subfolder-page', 'folder-structure-test'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => editor.sourceReview.open());
    const candidate = state.current.candidateId;
    expect(candidate).toBeTruthy();
    expect(state.acceptedId).toBe(originalSnapshot);
    expect(state.snapshotPaths(candidate!).files).toContain(addedPage);
    expect(state.snapshotPaths(candidate!).directories).toContain('Alpha/Research');
    await sourceCommand(() => editor.sourceReview.select('Research'));
    await sourceCommand(() => expect(editor.sourceReview.changeKind).toHaveText('Add'));
    await sourceCommand(() => editor.sourceReview.expectAdded(addedPage));
    const detail = new SelectedPageDetailComponent(editor.sourceReview.selectedPage, expect);
    await sourceCommand(() => detail.openDetails());
    await sourceCommand(() => detail.expectFolder('Alpha/Research'));
    await sourceCommand(() => detail.expectLinkCounts(0, 0));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewWorkspace.id, "source review")} proposes the new ${conceptLink(folderNode.id, "folder")} and its page despite the page having no semantic links`, { keyFrames: [sourceReviewWorkspace] }));
    await sourceCommand(() => editor.sourceReview.expandDetails(addedPage));
    await sourceCommand(() => editor.sourceReview.expectAddedContent('This unlinked page was discovered through the selected folder structure.'));
    await sourceCommand(() => checkpoint(conceptText`the proposed ${conceptLink(sourceSnapshot.id, "source snapshot")} contains the unlinked page content`, { keyFrames: [sourceSnapshot] }));
    return { candidate: candidate! };
  });

  await test.step(sections.steps.deferFolderAddition, async () => {
    await sourceCommand(() => editor.sourceReview.defer());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewNodeVisible('folder:Alpha/Research', false));
    await sourceCommand(() => editor.expectListViewNodeVisible(`file:${addedPage}`, false));
    expect(state.acceptedId).toBe(originalSnapshot);
    expect(state.current.candidateId).toBe(candidate);
    expect(state.snapshotPaths(originalSnapshot)).toEqual(originalInventory);
    expect(config.findNode({ bundleNodeName: 'Unlinked field note' })).toBeUndefined();
    await sourceCommand(() => checkpoint(conceptText`deferring keeps the new ${conceptLink(folderNode.id, "folder")} and page pending while accepted ${conceptLink(bundleCuration.id, "curation")} remains unchanged`, { keyFrames: [pendingSourceProposal] }));
  });

  await test.step(sections.steps.acceptFolderAddition, async () => {
    await sourceCommand(() => editor.sourceReview.open());
    await sourceCommand(() => editor.sourceReview.expectAdded(addedPage));
    await sourceCommand(() => editor.sourceReview.setTrackAdditions(true));
    await sourceCommand(() => editor.sourceReview.accept());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewNodeVisible('folder:Alpha/Research', true));
    await sourceCommand(() => editor.expectListViewNodeVisible(`file:${addedPage}`, true));
    await sourceCommand(() => editor.clickListViewRowByNodeKey(`file:${addedPage}`));
    await sourceCommand(() => new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect).expectPill(Pill.Tracked));
    expect(state.acceptedId).toBe(candidate);
    expect(state.current.candidateId).toBeUndefined();
    expect(state.snapshotPaths(candidate).files).toContain(addedPage);
    expect(state.snapshotPaths(originalSnapshot)).toEqual(originalInventory);
    expect(config.requireNode({ bundleNodeName: 'Unlinked field note' }).sourceGraphSubdirectory).toBe('Alpha/Research');
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewAcceptance.id, "acceptance")} admits the new ${conceptLink(folderNode.id, "folder")} and tracked page without changing the original capture`, { keyFrames: [folderBundles, sourceSnapshot] }));
  });

  await test.step(sections.steps.inspectSnapshotHistory, async () => {
    const history = await sourceCommand(() => editor.reviewSourceHistory());
    await sourceCommand(() => history.expectSnapshotCount(2));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceSnapshot.id, "source history")} retains both captures and marks the accepted folder expansion current`, { keyFrames: [sourceSnapshot] }));
    await sourceCommand(() => history.close());
  });

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [
      `bundles/${slug}/raw/folder_scope_snapshot.json`,
      'source_graphs/.source-changes.jsonl',
      'source_graphs/folder-structure-test/Alpha/Research/',
    ],
  }));
});
