/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '../src/run/test-fixtures.js';
import { Fixture } from '../src/run/workflows.js';
import { ActionButton, BundleEditorPage, BundleListPage, CreateAndEditBundleModal, Pill, SelectedPageDetailComponent } from '../src/run/pages/index.js';
import { MeadowBundleFiles, MeadowBundleSite, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import {
  publishing, localExport,
  scenarioSections, meadowBundleStart, sourcesExport, bundleSource, tracking,
  conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas,
  bundles, bundleSourcing, sourceSetupNew,
} from '../../../concepts/index.js';

test.use({ featureFlags: { meadowBundleImport: true } });
test.use({ bundleMode: 'meadow-bundle' });
test.use({ fixtureHome: Fixture.Minimal });

const name = linkedScenarioName(conceptText`A ${conceptLink(publishing.id, "published")} Meadow site becomes a curated folder source`);
const description = linkedScenarioDescription(conceptText`Start a bundle from a ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} by pasting the address of a published Meadow site. Meadow finds the site's ${conceptLink(sourcesExport.id, 'Sources Export')}, shows its download as it happens, and keeps its own copy as one folder you curate.`);
const sections = scenarioSections({
  locateAndDownload: { type: 'setup', text: conceptText`Paste a published site address below a path prefix. The ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} import locates the export beside the site and shows real download progress.` },
  confirmImport: { type: 'test', text: conceptText`Review what the ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} contains and name its ${conceptLink(bundleSource.id, 'Source')} before creating anything.` },
  createBundle: { type: 'test', text: conceptText`Create the bundle. The imported ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} folder is the only start, and every page in it, nested or unlinked, is discovered without being tracked.` },
  curateImportedPages: { type: 'test', text: conceptText`Choose pages from the ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} through ${conceptLink(tracking.id, 'Tracking')}. Links between the original source folders resolve inside the imported copy.` },
});
const areas = scenarioAreas([bundles, bundleSourcing], { subAreas: [sourceSetupNew] });

test(name.name, { annotation: [
  { type: 'scenario-id', description: 'c3f1a8e2-5d47-4b9e-9a61-2e8d7f04b6c1' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const bundleFiles = MeadowBundleFiles.canonical();
  const site = await MeadowBundleSite.publish(bundleFiles, { prefix: '/teams/research/notes/', transferMs: 1500, pauseMidTransfer: true });
  try {
    const { create } = await test.step(sections.steps.locateAndDownload, async () => {
      const list = new BundleListPage(page, expect);
      const create = new CreateAndEditBundleModal(page, expect);
      await sourceCommand(() => list.goto());
      await sourceCommand(() => list.clickCreateNewBundle());
      await sourceCommand(() => create.chooseEntryStrategy('A Meadow bundle'));
      await sourceCommand(() => create.importMeadowBundle(site.siteUrl));
      await sourceCommand(() => site.transferPaused());
      await sourceCommand(() => create.expectImportStage('Locating bundle', 'done'));
      await sourceCommand(() => create.expectImportStage('Downloading', 'active'));
      await sourceCommand(() => create.expectImportStage('Preparing sources', 'pending'));
      await sourceCommand(() => create.expectTransferInProgress());
      await sourceCommand(() => checkpoint(conceptText`the published site is located and its ${conceptLink(localExport.id, "export")} is partway downloaded`, { keyFrames: [meadowBundleStart] }));
      site.resumeTransfer();
      return { create };
    });

    await test.step(sections.steps.confirmImport, async () => {
      await sourceCommand(() => create.expectImportedBundle({
        bundleFolderName: bundleFiles.bundleFolderName,
        fileCount: 11,
        folders: ['sources/notes', 'sources/reference', 'sources/research'],
        sourceName: 'multi-source-mixed',
      }));
      expect(site.manifestRequests).toBe(1);
      expect(site.downloads).toHaveLength(11);
      await sourceCommand(() => create.fillImportedSourceName('field-notes'));
      await sourceCommand(() => create.expectImportedBundle({ bundleFolderName: bundleFiles.bundleFolderName, fileCount: 11, sourceName: 'field-notes' }));
      await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(meadowBundleStart.id, "imported bundle")} is summarized and named before anything is created`, { keyFrames: [bundleSource] }));
    });

    const { editor, sourceId } = await test.step(sections.steps.createBundle, async () => {
      await sourceCommand(() => create.clickCreateBundle());
      const editor = new BundleEditorPage(page, expect);
      await sourceCommand(() => editor.waitForLoad(bundleFiles.bundleFolderName));
      await sourceCommand(() => editor.waitForSourceCheck());
      const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, bundleFiles.bundleFolderName, expect);
      const config = bundleConfig.read();
      expect(config.sources).toHaveLength(1);
      const [source] = config.sources!;
      expect(source.name).toBe('field-notes');
      expect(source.acquisition).toMatchObject({ kind: 'meadow-bundle', input: site.siteUrl });
      expect(source.directory).toBe(path.join(fs.realpathSync(testServer.configDir), 'imported_sources', source.acquisition!.importId, 'bundle'));
      const entry = bundleConfig.requireNode({ bundleNodeId: config.entryBundleNodeId });
      expect(entry.bundleNodeKind).toBe('folder');
      await sourceCommand(() => editor.switchToListView());
      const key = (file: string) => `file:_mw_sources/${source.id}/${file}`;
      await sourceCommand(() => editor.expectListViewDirectory(key('sources/research/Incoming.md'), 'sources/research'));
      await sourceCommand(() => editor.expectListViewDirectory(key('sources/notes/Same/Inside.md'), 'sources/notes/Same'));
      await sourceCommand(() => editor.clickListViewRowByNodeKey(key('sources/research/Incoming.md')));
      const card = (file: string) => new SelectedPageDetailComponent(editor.getSelectedPageRootByNodeKey(key(file)), expect);
      await sourceCommand(() => card('sources/research/Incoming.md').expectPill(Pill.NotTracked));
      await sourceCommand(() => editor.clickListViewRowByNodeKey(key('sources/notes/Same/Inside.md')));
      await sourceCommand(() => card('sources/notes/Same/Inside.md').expectPill(Pill.NotTracked));
      await sourceCommand(() => checkpoint(conceptText`the imported folder is the start and its nested and unlinked pages are discovered ${conceptLink(tracking.id, "untracked")}`, { keyFrames: [meadowBundleStart] }));
      return { editor, sourceId: source.id };
    });

    await test.step(sections.steps.curateImportedPages, async () => {
      const key = (file: string) => `file:_mw_sources/${sourceId}/${file}`;
      const card = (file: string) => new SelectedPageDetailComponent(editor.getSelectedPageRootByNodeKey(key(file)), expect);
      await sourceCommand(() => editor.clickListViewRowByNodeKey(key('sources/notes/Start.md')));
      await sourceCommand(() => card('sources/notes/Start.md').expectPill(Pill.NotTracked));
      await sourceCommand(() => card('sources/notes/Start.md').clickAction(ActionButton.Track, page));
      await sourceCommand(() => card('sources/notes/Start.md').expectPill(Pill.Tracked));
      await sourceCommand(() => editor.clickListViewRowByNodeKey(key('sources/research/Overview.md')));
      await sourceCommand(() => card('sources/research/Overview.md').clickAction(ActionButton.Track, page));
      await sourceCommand(() => card('sources/research/Overview.md').expectPill(Pill.Tracked));
      await sourceCommand(() => card('sources/research/Overview.md').openDetails());
      await sourceCommand(() => card('sources/research/Overview.md').expectLinkCounts(3, 2));
      await sourceCommand(() => card('sources/research/Incoming.md').openDetails());
      await sourceCommand(() => card('sources/research/Incoming.md').expectLinkCounts(0, 2));
      await sourceCommand(() => checkpoint(conceptText`chosen imported pages are tracked and links between the ${conceptLink(bundleSource.id, "original source")} folders resolve`, { keyFrames: [tracking] }));
    });

    expect(site.manifestRequests).toBe(1);
    await sourceCommand(() => assertMeadowHomeState({
      allowedUntracked: [`bundles/${bundleFiles.bundleFolderName}/raw/folder_scope_snapshot.json`],
    }));
  } finally {
    await site.close();
  }
});
