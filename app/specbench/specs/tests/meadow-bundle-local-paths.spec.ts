/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Fixture } from '../src/run/workflows.js';
import { BundleEditorPage, BundleListPage, CreateAndEditBundleModal } from '../src/run/pages/index.js';
import { MeadowBundleArchive, MeadowBundleSite, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import {
  scenarioSections, meadowBundleStart, sourcesExport,
  conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas,
  bundles, bundleSourcing, sourceSetupNew,
} from '../../../concepts/index.js';

test.use({ featureFlags: { meadowBundleImport: true } });
test.use({ bundleMode: 'meadow-bundle' });
test.use({ fixtureHome: Fixture.Minimal });

const name = linkedScenarioName(conceptText`A Meadow bundle imports from a published folder or ZIP file on disk`);
const description = linkedScenarioDescription(conceptText`The same field that accepts a site address accepts local paths. A ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} can come from a copied published-site folder or from its ${conceptLink(sourcesExport.id, 'Sources Export')} ZIP, and a folder without an export fails clearly before anything is created.`);
const sections = scenarioSections({
  rejectFolderWithoutExport: { type: 'setup', text: conceptText`Enter a folder that is not a published site. The import fails while locating the ${conceptLink(sourcesExport.id, 'Sources Export')}, says where it looked, and offers a retry.` },
  importPublishedFolder: { type: 'test', text: conceptText`Retry with a copied published-site folder. Meadow reads its local ${conceptLink(sourcesExport.id, 'Sources Export')} archive instead of downloading it.` },
  importZipFile: { type: 'test', text: conceptText`Import a different bundle from the ZIP file itself, then create a bundle whose ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} remembers that path for later refreshes.` },
});
const areas = scenarioAreas([bundles, bundleSourcing], { subAreas: [sourceSetupNew] });

test(name.name, { annotation: [
  { type: 'scenario-id', description: 'e5a07c39-6b18-4d2e-a9f4-0c3b8d1e7f52' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }, testInfo) => {
  const archive = MeadowBundleArchive.canonical();
  const plainFolder = testInfo.outputPath('not-a-site');
  const siteFolder = MeadowBundleSite.writeSiteFolder(archive, testInfo.outputPath('published-site'));
  const zipPath = archive.writeTo(testInfo.outputPath('downloads'));
  archive.writeTo(plainFolder, 'unrelated.zip');

  const { create } = await test.step(sections.steps.rejectFolderWithoutExport, async () => {
    const list = new BundleListPage(page, expect);
    const create = new CreateAndEditBundleModal(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickCreateNewBundle());
    await sourceCommand(() => create.chooseEntryStrategy('A Meadow bundle'));
    await sourceCommand(() => create.importMeadowBundle(plainFolder));
    await sourceCommand(() => create.expectImportStage('Locating bundle', 'failed'));
    await sourceCommand(() => create.expectImportStage('Reading local archive', 'pending'));
    await sourceCommand(() => create.expectImportFailure(`Locating bundle failed: This folder has no Sources Export. Expected ${plainFolder}/_mw_assets/cust/sources-export/sources-export-manifest.json.`));
    await sourceCommand(() => create.expectCreateBundleDisabled());
    await sourceCommand(() => checkpoint('a folder without a Sources Export fails while locating and nothing can be created', { keyFrames: [sourcesExport] }));
    return { create };
  });

  await test.step(sections.steps.importPublishedFolder, async () => {
    await sourceCommand(() => create.importMeadowBundle(siteFolder));
    await sourceCommand(() => create.expectImportedBundle({ bundleFolderName: archive.bundleFolderName, fileCount: 11, folders: ['sources/notes', 'sources/reference', 'sources/research'], sourceName: 'multi-source-mixed' }));
    await sourceCommand(() => checkpoint('a copied published-site folder imports from its local archive', { keyFrames: [meadowBundleStart] }));
  });

  await test.step(sections.steps.importZipFile, async () => {
    await sourceCommand(() => create.importDifferentMeadowBundle());
    await sourceCommand(() => create.importMeadowBundle(zipPath));
    await sourceCommand(() => create.expectImportedBundle({ bundleFolderName: archive.bundleFolderName, fileCount: 11, sourceName: 'multi-source-mixed' }));
    await sourceCommand(() => create.clickCreateBundle());
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad(archive.bundleFolderName));
    await sourceCommand(() => editor.waitForSourceCheck());
    const [source] = new MeadowHomeBundleConfig(testServer.configDir, archive.bundleFolderName, expect).read().sources!;
    expect(source.acquisition).toMatchObject({ kind: 'meadow-bundle', input: zipPath });
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewDirectory(`file:_mw_sources/${source.id}/sources/research/Incoming.md`, 'sources/research'));
    await sourceCommand(() => checkpoint('the bundle created from a ZIP file keeps that path as its Meadow bundle input', { keyFrames: [meadowBundleStart] }));
  });

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [`bundles/${archive.bundleFolderName}/raw/folder_scope_snapshot.json`],
  }));
});
