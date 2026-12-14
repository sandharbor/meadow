/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import path from 'node:path';
import { test, expect } from '../src/run/test-fixtures.js';
import { Fixture } from '../src/run/workflows.js';
import { ActionButton, BundleEditorPage, BundleListPage, CreateAndEditBundleModal, Pill, SelectedPageDetailComponent } from '../src/run/pages/index.js';
import { MeadowBundleFiles, MeadowBundleSite, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import {
  fileNode, folderNode, scenarioSections, meadowBundleStart, mixedStartingSelections, collectionNode, bundleSource, tracking,
  conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas,
  bundles, bundleSourcing, sourceSetupNew,
} from '../../../concepts/index.js';

test.use({ featureFlags: { meadowBundleImport: true } });
test.use({ bundleMode: ['meadow-bundle', 'mixed-starts'] });
test.use({ fixtureHome: Fixture.MultiSource });

const name = linkedScenarioName(conceptText`A ${conceptLink(meadowBundleStart.id, "Meadow bundle")} and a local folder combine as separate sources`);
const description = linkedScenarioDescription(conceptText`Combine a local folder with a ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} imported from its site URL, then start from a ${conceptLink(fileNode.id, "page")} in one and a ${conceptLink(folderNode.id, "folder")} in the other with ${conceptLink(mixedStartingSelections.id, 'Mixed Starting Selections')}. Both contain pages with the same names; they stay separate and are curated independently.`);
const sections = scenarioSections({
  registerSources: { type: 'setup', text: conceptText`Under Multiple sources, add a local folder and import a ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} as a second ${conceptLink(bundleSource.id, 'Source')}. Its suggested name stays distinct from the local one.` },
  chooseStarts: { type: 'test', text: conceptText`Order the starts: a page from the local folder, then a folder inside the imported bundle, as ${conceptLink(mixedStartingSelections.id, 'Mixed Starting Selections')}.` },
  createBundle: { type: 'test', text: conceptText`Create the bundle. A ${conceptLink(collectionNode.id, 'Collection Node')} keeps the starts in order, and same-named files from each source appear as separate pages.` },
  curateIndependently: { type: 'test', text: conceptText`${conceptLink(tracking.id, 'Tracking')} an imported page leaves the local page with the same name untouched.` },
});
const areas = scenarioAreas([bundles, bundleSourcing], { subAreas: [sourceSetupNew] });

test(name.name, { annotation: [
  { type: 'scenario-id', description: '8b2e64d1-93a7-4f0c-b5d8-71c4e9a3f206' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const bundleFiles = MeadowBundleFiles.canonical();
  const site = await MeadowBundleSite.publish(bundleFiles, { prefix: '/published/research/', transferMs: 600 });
  const slug = 'combined-notes';
  try {
    const { create } = await test.step(sections.steps.registerSources, async () => {
      const list = new BundleListPage(page, expect);
      const create = new CreateAndEditBundleModal(page, expect);
      await sourceCommand(() => list.goto());
      await sourceCommand(() => list.clickCreateNewBundle());
      await sourceCommand(() => create.chooseEntryStrategy('Multiple sources'));
      await sourceCommand(() => create.fillBundleHomeTitle('Combined notes'));
      await sourceCommand(() => create.addLocalSource(1, 'notebook', path.join(testServer.sourceGraphsDir, 'field-notebook')));
      await sourceCommand(() => create.addMeadowBundleSource(2, site.siteUrl));
      await sourceCommand(() => create.expectImportedBundle({ bundleFolderName: bundleFiles.bundleFolderName, fileCount: 11, folders: ['sources/notes', 'sources/reference', 'sources/research'] }));
      await sourceCommand(() => create.expectSourceName(2, 'multi-source-mixed'));
      await sourceCommand(() => checkpoint(conceptText`a local folder and an imported ${conceptLink(meadowBundleStart.id, "Meadow bundle")} are registered as two sources`, { keyFrames: [meadowBundleStart, bundleSource] }));
      return { create };
    });

    await test.step(sections.steps.chooseStarts, async () => {
      await sourceCommand(() => create.setStartingSelection(1, { source: 'notebook', kind: 'file', query: 'Sta', suggestion: 'Start', path: 'Start.md' }));
      await sourceCommand(() => create.setStartingSelection(2, { source: 'multi-source-mixed', kind: 'folder', query: 'resea', suggestion: 'research', path: 'sources/research' }));
      await sourceCommand(() => checkpoint(conceptText`a local page and an imported folder are ${conceptLink(mixedStartingSelections.id, "ordered starts")}`, { keyFrames: [mixedStartingSelections] }));
    });

    const { editor, importedId, localId } = await test.step(sections.steps.createBundle, async () => {
      await sourceCommand(() => create.clickCreateBundle());
      const editor = new BundleEditorPage(page, expect);
      await sourceCommand(() => editor.waitForLoad(slug));
      await sourceCommand(() => editor.waitForSourceCheck());
      await sourceCommand(() => editor.expectAllReferencedSourcesRegistered());
      const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, slug, expect);
      const config = bundleConfig.read();
      expect(config.sources?.map(source => [source.name, source.acquisition?.kind ?? 'directory'])).toEqual([['notebook', 'directory'], ['multi-source-mixed', 'meadow-bundle']]);
      const [local, imported] = config.sources!;
      const entry = bundleConfig.requireNode({ bundleNodeId: config.entryBundleNodeId });
      expect(entry.bundleNodeKind).toBe('collection');
      expect(entry.bundleNodeKind === 'collection' && entry.memberBundleNodeIds.map(id => {
        const node = bundleConfig.requireNode({ bundleNodeId: id });
        return [node.bundleNodeKind, node.sourceId, node.bundleNodeName];
      })).toEqual([['file', local.id, 'Start'], ['folder', imported.id, 'research']]);
      await sourceCommand(() => editor.switchToListView());
      await sourceCommand(() => editor.expectListViewLocation(`file:_mw_sources/${local.id}/Overview.md`, 'notebook', '/'));
      await sourceCommand(() => editor.expectListViewLocation(`file:_mw_sources/${imported.id}/sources/research/Overview.md`, 'multi-source-mixed', 'sources/research'));
      await sourceCommand(() => editor.expectListViewLocation(`file:_mw_sources/${imported.id}/sources/research/Incoming.md`, 'multi-source-mixed', 'sources/research'));
      await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(collectionNode.id, "collection")} keeps both starts in order and same-named pages stay in their own sources`, { keyFrames: [collectionNode] }));
      return { editor, importedId: imported.id, localId: local.id };
    });

    await test.step(sections.steps.curateIndependently, async () => {
      const importedOverview = `file:_mw_sources/${importedId}/sources/research/Overview.md`;
      const localOverview = `file:_mw_sources/${localId}/Overview.md`;
      const card = (key: string) => new SelectedPageDetailComponent(editor.getSelectedPageRootByNodeKey(key), expect);
      await sourceCommand(() => editor.clickListViewRowByNodeKey(importedOverview));
      await sourceCommand(() => card(importedOverview).clickAction(ActionButton.Track, page));
      await sourceCommand(() => card(importedOverview).expectPill(Pill.Tracked));
      await sourceCommand(() => editor.clickListViewRowByNodeKey(localOverview));
      await sourceCommand(() => card(localOverview).expectPill(Pill.NotTracked));
      await sourceCommand(() => checkpoint(conceptText`${conceptLink(tracking.id, "tracking")} the imported overview leaves the local overview untracked`, { keyFrames: [tracking] }));
    });

    expect(site.manifestRequests).toBe(1);
    await sourceCommand(() => assertMeadowHomeState({
      allowedUntracked: [`bundles/${slug}/raw/folder_scope_snapshot.json`],
    }));
  } finally {
    await site.close();
  }
});
