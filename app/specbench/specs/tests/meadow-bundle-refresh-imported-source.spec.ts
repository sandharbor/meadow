/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Fixture } from '../src/run/workflows.js';
import { ActionButton, BundleEditorPage, BundleListPage, CreateAndEditBundleModal, Pill, SelectedPageDetailComponent } from '../src/run/pages/index.js';
import { AcceptedSourcingState, MeadowBundleFiles, MeadowBundleSite, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import {
  sourcesExport,
  scenarioSections, meadowBundleStart, sourceSnapshot, sourceReviewWorkspace, pendingSourceProposal, trackAddedPages, tracking,
  conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas,
  bundleSourcing, sourceSetupNew,
} from '../../../concepts/index.js';

test.use({ featureFlags: { meadowBundleImport: true } });
test.use({ bundleMode: 'meadow-bundle' });
test.use({ fixtureHome: Fixture.Minimal });

const name = linkedScenarioName(conceptText`${conceptLink(meadowBundleStart.id, "Refreshing")} a Meadow bundle downloads its newer export only when asked`);
const description = linkedScenarioDescription(conceptText`Curate a ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')}, then let its publisher change a page, add a page, and remove a page. Background source checks never download it again. Refresh sources downloads the added and changed pages, and the changes go through ${conceptLink(sourceReviewWorkspace.id, 'Source Review')} like any other source.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Import a published ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')}, create the bundle, and track its start page.` },
  backgroundChecksStayLocal: { type: 'test', text: conceptText`The publisher releases a newer export. Background source checks read only Meadow's own copy of the ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')}, so nothing is downloaded and no changes appear.` },
  refreshDownloadsNewerExport: { type: 'test', text: conceptText`Refresh sources downloads only the added and changed files. ${conceptLink(sourceReviewWorkspace.id, 'Source Review')} shows the changed, added, and removed pages.` },
  deferKeepsAcceptedCopy: { type: 'test', text: conceptText`Keep the ${conceptLink(pendingSourceProposal.id, 'Pending Source Proposal')} for later. The accepted graph still has the removed page and lacks the added one.` },
  acceptNewerExport: { type: 'test', text: conceptText`Accept the newer export with ${conceptLink(trackAddedPages.id, 'Track Added Pages')}. ${conceptLink(tracking.id, 'Tracking')} on the start page survives, the new page is tracked, and ${conceptLink(sourceSnapshot.id, 'Source Snapshot')} history keeps both versions.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceSetupNew, sourceReviewWorkspace] });

const FIELD_LOG = 'sources/notes/Field log.md';
const START = 'sources/notes/Start.md';
const INCOMING = 'sources/research/Incoming.md';

test(name.name, { annotation: [
  { type: 'scenario-id', description: '4d9c0b7e-2a1f-4e63-8f5b-c6a7d3e9f128' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const original = MeadowBundleFiles.canonical();
  const site = await MeadowBundleSite.publish(original, { prefix: '/teams/research/notes/', transferMs: 600 });
  const slug = original.bundleFolderName;
  try {
    const { editor, sourcePath, state, originalSnapshot } = await test.step(sections.steps.setup, async () => {
      await sourceCommand(() => page.clock.install());
      const list = new BundleListPage(page, expect);
      const create = new CreateAndEditBundleModal(page, expect);
      await sourceCommand(() => list.goto());
      await sourceCommand(() => list.clickCreateNewBundle());
      await sourceCommand(() => create.chooseEntryStrategy('A Meadow bundle'));
      await sourceCommand(() => create.importMeadowBundle(site.siteUrl));
      await sourceCommand(() => create.expectImportedBundle({ bundleFolderName: slug, fileCount: 11, sourceName: 'multi-source-mixed' }));
      await sourceCommand(() => create.fillImportedSourceName('field-notes'));
      await sourceCommand(() => create.clickCreateBundle());
      const editor = new BundleEditorPage(page, expect);
      await sourceCommand(() => editor.waitForLoad(slug));
      await sourceCommand(() => editor.waitForSourceCheck());
      const [source] = new MeadowHomeBundleConfig(testServer.configDir, slug, expect).read().sources!;
      const sourcePath = (file: string) => `_mw_sources/${source.id}/${file}`;
      await sourceCommand(() => editor.switchToListView());
      await sourceCommand(() => editor.clickListViewRowByNodeKey(`file:${sourcePath(START)}`));
      const start = new SelectedPageDetailComponent(editor.getSelectedPageRootByNodeKey(`file:${sourcePath(START)}`), expect);
      await sourceCommand(() => start.clickAction(ActionButton.Track, page));
      await sourceCommand(() => start.expectPill(Pill.Tracked));
      const state = new AcceptedSourcingState(testServer.configDir, slug);
      const originalSnapshot = state.acceptedId;
      expect(state.snapshotPaths(originalSnapshot).files).toContain(sourcePath(INCOMING));
      expect(site.manifestRequests).toBe(1);
      await sourceCommand(() => checkpoint(conceptText`the imported start page is ${conceptLink(tracking.id, "tracked")} from the first published export`, { keyFrames: [meadowBundleStart] }));
      return { editor, sourcePath, state, originalSnapshot };
    });

    await test.step(sections.steps.backgroundChecksStayLocal, async () => {
      site.republish(original.withChanges({
        replaceText: { 'sources/notes/Start.md': { before: '[Research report]', after: '[[sources/notes/Field log.md]] records what changed since the first export.\n\n[Research report]' } },
        add: { 'sources/notes/Field log.md': '# Field log\n\nThe second export adds this log and retires the incoming-only page.\n' },
        remove: ['sources/research/Incoming.md'],
      }));
      for (let check = 0; check < 2; check += 1) {
        const backgroundCheck = await sourceCommand(() => editor.letBackgroundSourceCheckRun());
        expect(backgroundCheck.refreshedImportedSources).toBe(false);
      }
      await sourceCommand(() => editor.expectNoSourceChanges());
      expect(site.manifestRequests).toBe(1);
      await sourceCommand(() => checkpoint(conceptText`background checks leave the published ${conceptLink(sourcesExport.id, "export")} alone and find no changes`, { keyFrames: [sourceSnapshot] }));
    });

    const { candidate } = await test.step(sections.steps.refreshDownloadsNewerExport, async () => {
      await sourceCommand(() => editor.checkSourceChanges());
      expect(site.manifestRequests).toBe(2);
      expect(site.downloads.slice(11).sort()).toEqual([FIELD_LOG, START]);
      await sourceCommand(() => editor.sourceReview.open());
      await sourceCommand(() => editor.sourceReview.expectModified(sourcePath(START)));
      await sourceCommand(() => editor.sourceReview.expandDetails(sourcePath(START)));
      await sourceCommand(() => editor.sourceReview.expectAddedContent('[[sources/notes/Field log.md]] records what changed since the first export.'));
      await sourceCommand(() => checkpoint(conceptText`${conceptLink(meadowBundleStart.id, "refresh")} downloads the newer export and review shows the changed start page`, { keyFrames: [sourceReviewWorkspace] }));
      await sourceCommand(() => editor.sourceReview.expectAdded(sourcePath(FIELD_LOG)));
      await sourceCommand(() => editor.sourceReview.expectNoLongerIncluded(sourcePath(INCOMING)));
      const candidate = state.current.candidateId!;
      expect(candidate).toBeTruthy();
      expect(state.acceptedId).toBe(originalSnapshot);
      await sourceCommand(() => checkpoint(conceptText`the added and removed pages from the newer ${conceptLink(sourcesExport.id, "export")} are proposed for review`));
      return { candidate };
    });

    await test.step(sections.steps.deferKeepsAcceptedCopy, async () => {
      await sourceCommand(() => editor.sourceReview.defer());
      await sourceCommand(() => editor.switchToListView());
      await sourceCommand(() => editor.expectListViewNodeVisible(`file:${sourcePath(INCOMING)}`, true));
      await sourceCommand(() => editor.expectListViewNodeVisible(`file:${sourcePath(FIELD_LOG)}`, false));
      expect(state.acceptedId).toBe(originalSnapshot);
      expect(state.current.candidateId).toBe(candidate);
      expect(site.manifestRequests).toBe(2);
      await sourceCommand(() => checkpoint(conceptText`deferring keeps the ${conceptLink(sourceSnapshot.id, "accepted graph")} from the first export`, { keyFrames: [pendingSourceProposal] }));
    });

    await test.step(sections.steps.acceptNewerExport, async () => {
      await sourceCommand(() => editor.sourceReview.open());
      await sourceCommand(() => editor.sourceReview.expectAdded(sourcePath(FIELD_LOG)));
      await sourceCommand(() => editor.sourceReview.setTrackAdditions(true));
      await sourceCommand(() => editor.sourceReview.accept());
      await sourceCommand(() => editor.switchToListView());
      await sourceCommand(() => editor.expectListViewNodeVisible(`file:${sourcePath(INCOMING)}`, false));
      await sourceCommand(() => editor.clickSelectNone());
      await sourceCommand(() => editor.clickListViewRowByNodeKey(`file:${sourcePath(FIELD_LOG)}`));
      await sourceCommand(() => new SelectedPageDetailComponent(editor.getSelectedPageRootByNodeKey(`file:${sourcePath(FIELD_LOG)}`), expect).expectPill(Pill.Tracked));
      await sourceCommand(() => editor.clickListViewRowByNodeKey(`file:${sourcePath(START)}`));
      await sourceCommand(() => new SelectedPageDetailComponent(editor.getSelectedPageRootByNodeKey(`file:${sourcePath(START)}`), expect).expectPill(Pill.Tracked));
      expect(state.acceptedId).toBe(candidate);
      expect(state.snapshotPaths(originalSnapshot).files).toContain(sourcePath(INCOMING));
      expect(state.snapshotPaths(candidate).files).not.toContain(sourcePath(INCOMING));
      await sourceCommand(() => checkpoint(conceptText`accepting the newer export ${conceptLink(tracking.id, "tracks")} the added page and keeps the start page tracked`, { keyFrames: [trackAddedPages, tracking] }));
      const history = await sourceCommand(() => editor.reviewSourceHistory());
      await sourceCommand(() => history.expectSnapshotCount(2));
      await sourceCommand(() => checkpoint(conceptText`source history keeps the captures of both published ${conceptLink(sourcesExport.id, "exports")}`, { keyFrames: [sourceSnapshot] }));
      await sourceCommand(() => history.close());
    });

    expect(site.manifestRequests).toBe(2);
    await sourceCommand(() => assertMeadowHomeState({
      allowedUntracked: [`bundles/${slug}/raw/folder_scope_snapshot.json`],
    }));
  } finally {
    await site.close();
  }
});
