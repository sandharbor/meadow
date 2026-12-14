/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Fixture } from '../src/run/workflows.js';
import { BundleEditorPage, BundleListPage, CreateAndEditBundleModal } from '../src/run/pages/index.js';
import { MeadowBundleArchive, MeadowBundleFiles, MeadowBundleSite, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import {
  publishing,
  scenarioSections, meadowBundleStart, sourcesExport,
  conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas,
  bundles, bundleSourcing, sourceSetupNew,
} from '../../../concepts/index.js';

test.use({ featureFlags: { meadowBundleImport: true } });
test.use({ bundleMode: 'meadow-bundle' });
test.use({ fixtureHome: Fixture.Minimal });

const name = linkedScenarioName(conceptText`A ${conceptLink(meadowBundleStart.id, "Meadow bundle")} imports from a published folder on disk`);
const description = linkedScenarioDescription(conceptText`The same field that accepts a site address accepts local paths. A ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} can come from a copied published-site folder with individual files from ${conceptLink(sourcesExport.id, 'Sources Export')}. A ZIP alone cannot be imported.`);
const sections = scenarioSections({
  rejectFolderWithoutExport: { type: 'setup', text: conceptText`Enter a folder that is not a published site. The import fails while locating the ${conceptLink(sourcesExport.id, 'Sources Export')}, explains how to republish, and offers a retry.` },
  importPublishedFolder: { type: 'test', text: conceptText`Retry with a copied published-site folder. Meadow reads its local ${conceptLink(sourcesExport.id, 'Sources Export')} files.` },
  rememberFolder: { type: 'test', text: conceptText`Create a bundle whose ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} remembers that path for later refreshes.` },
});
const areas = scenarioAreas([bundles, bundleSourcing], { subAreas: [sourceSetupNew] });

test(name.name, { annotation: [
  { type: 'scenario-id', description: 'e5a07c39-6b18-4d2e-a9f4-0c3b8d1e7f52' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }, testInfo) => {
  const bundleFiles = MeadowBundleFiles.canonical();
  const plainFolder = testInfo.outputPath('not-a-site');
  const siteFolder = MeadowBundleSite.writeSiteFolder(bundleFiles, testInfo.outputPath('published-site'));
  MeadowBundleArchive.canonical().writeTo(plainFolder, 'unrelated.zip');

  const { create } = await test.step(sections.steps.rejectFolderWithoutExport, async () => {
    const list = new BundleListPage(page, expect);
    const create = new CreateAndEditBundleModal(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickCreateNewBundle());
    await sourceCommand(() => create.chooseEntryStrategy('A Meadow bundle'));
    await sourceCommand(() => create.importMeadowBundle(plainFolder));
    await sourceCommand(() => create.expectImportStage('Locating bundle', 'failed'));
    await sourceCommand(() => create.expectImportStage('Reading local files', 'pending'));
    await sourceCommand(() => create.expectImportFailure(/Locating bundle failed: .*enable Source files and republish/));
    await sourceCommand(() => create.expectCreateBundleDisabled());
    await sourceCommand(() => checkpoint(conceptText`a folder without a ${conceptLink(sourcesExport.id, "Sources Export")} fails while locating and nothing can be created`, { keyFrames: [sourcesExport] }));
    return { create };
  });

  await test.step(sections.steps.importPublishedFolder, async () => {
    await sourceCommand(() => create.importMeadowBundle(siteFolder));
    await sourceCommand(() => create.expectImportedBundle({ bundleFolderName: bundleFiles.bundleFolderName, fileCount: 11, folders: ['sources/notes', 'sources/reference', 'sources/research'], sourceName: 'multi-source-mixed' }));
    await sourceCommand(() => checkpoint(conceptText`a copied ${conceptLink(publishing.id, "published")}-site folder imports from its individual files`, { keyFrames: [meadowBundleStart] }));
  });

  await test.step(sections.steps.rememberFolder, async () => {
    await sourceCommand(() => create.clickCreateBundle());
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad(bundleFiles.bundleFolderName));
    await sourceCommand(() => editor.waitForSourceCheck());
    const [source] = new MeadowHomeBundleConfig(testServer.configDir, bundleFiles.bundleFolderName, expect).read().sources!;
    expect(source.acquisition).toMatchObject({ kind: 'meadow-bundle', input: siteFolder });
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewDirectory(`file:_mw_sources/${source.id}/sources/research/Incoming.md`, 'sources/research'));
    await sourceCommand(() => checkpoint(conceptText`the bundle keeps the local site folder as its ${conceptLink(meadowBundleStart.id, "Meadow bundle")} input`, { keyFrames: [meadowBundleStart] }));
  });

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [`bundles/${bundleFiles.bundleFolderName}/raw/folder_scope_snapshot.json`],
  }));
});
