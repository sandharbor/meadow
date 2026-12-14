/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, CustomizeTab, PreviewPublishModal } from '../src/run/pages/index.js';
import { GeneratedBundleVersions, GeneratedSourcesExport, MeadowBundleFiles, MeadowBundleArchive, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import {
  startingSelection,
  fileNode, folderNode, scenarioSections, mixedStartingSelections, sourcesExport, bundleSource, meadowBundleStart,
  conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas,
  bundleGeneration, bundleReview,
} from '../../../concepts/index.js';

test.use({ featureFlags: { meadowBundleImport: false } });
test.use({ bundleMode: 'mixed-starts' });
test.use({ fixtureHome: 'home_fixture_multi_source' });

const name = linkedScenarioName(conceptText`Mixed ${conceptLink(startingSelection.id, "starting selections")} generate a ${conceptLink(sourcesExport.id, "sources ZIP")} with named source folders and portable links`);
const description = linkedScenarioDescription(conceptText`Generate a ${conceptLink(sourcesExport.id, 'Sources Export')} from a bundle with page and folder starts across three sources. The ZIP keeps same-named pages and assets in separate source folders, rewrites links between sources, and omits material outside the curated selection.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Open a bundle with ${conceptLink(mixedStartingSelections.id, 'Mixed Starting Selections')}: a ${conceptLink(fileNode.id, "page")} in one source and a ${conceptLink(folderNode.id, "folder")} in another, with tracked material spanning three named sources.` },
  generateSourcesZip: { type: 'test', text: conceptText`Generate and save the bundle with ${conceptLink(sourcesExport.id, 'Sources Export')} enabled, producing a ZIP alongside the rendered output.` },
  inspectSourcesZip: { type: 'test', text: conceptText`Inspect the generated ${conceptLink(sourcesExport.id, 'Sources Export')} ZIP itself. Verify its complete file inventory, distinct same-named pages and assets, portable links, and omission of untracked or unrelated files.` },
  matchCanonicalBundle: { type: 'test', text: conceptText`Compare the generated ZIP with the checked-in archive for the same ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} material. The download remains byte-identical.` },
});
const areas = scenarioAreas([bundleGeneration, bundleReview]);

test(name.name, { annotation: [
  { type: 'scenario-id', description: '57b6415d-a6bc-4548-b038-59aa40c0d474' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }, testInfo) => {
  const slug = 'multi-source-mixed';
  const { editor } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle(slug));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad(slug));
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewLocation('file:_mw_sources/source000001/Start.md', 'notes', '/'));
    await sourceCommand(() => editor.expectListViewLocation('file:_mw_sources/source000002/Same/Inside.md', 'research', 'Same'));
    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, slug, expect);
    const config = bundleConfig.read();
    expect(config.sources?.map(source => source.name)).toEqual(['notes', 'research', 'reference']);
    expect(config.generationMarkdownZipEnabled).toBe(true);
    const entry = bundleConfig.requireNode({ bundleNodeId: config.entryBundleNodeId });
    expect(entry.bundleNodeKind).toBe('collection');
    expect(entry.bundleNodeKind === 'collection' && entry.memberBundleNodeIds.map(id => {
      const node = bundleConfig.requireNode({ bundleNodeId: id });
      return [node.bundleNodeKind, node.sourceId, node.bundleNodeName];
    })).toEqual([['file', 'source000001', 'Start'], ['folder', 'source000002', 'Same']]);
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(fileNode.id, "page")} and ${conceptLink(folderNode.id, "folder")} starts combine three named sources`, { keyFrames: [mixedStartingSelections, bundleSource] }));
    return { editor };
  });

  const { archive } = await test.step(sections.steps.generateSourcesZip, async () => {
    await sourceCommand(() => editor.clickPreview());
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => modal.waitForPreviewComplete());
    await sourceCommand(() => modal.openCustomizeSidebar());
    await sourceCommand(() => new CustomizeTab(page, expect).generationOptions.expectSourceFilesHidden());
    await sourceCommand(() => modal.closeCustomizeSidebar());
    await sourceCommand(() => modal.clickSaveChanges());
    await sourceCommand(() => modal.waitForSaveComplete());
    const versions = new GeneratedBundleVersions(page, expect, slug);
    const version = await sourceCommand(() => versions.waitForOnlyVersion());
    expect(MeadowBundleFiles.generatedOutputs(testServer.configDir, slug, version.versionId)).toEqual({ sourceFiles: false, sourcesZip: true });
    const archive = new GeneratedSourcesExport(testServer.configDir, slug, version.versionId);
    expect(archive.downloadFilename).toBe(`${slug}-sources.zip`);
    await sourceCommand(() => modal.clickStep1Review());
    await sourceCommand(() => modal.clickBundlePreviewTab());
    await sourceCommand(() => checkpoint(conceptText`the saved generation includes its ${conceptLink(sourcesExport.id, "sources ZIP")}`, { keyFrames: [sourcesExport] }));
    return { archive };
  });

  await test.step(sections.steps.inspectSourcesZip, async () => {
    const files = archive.files();
    expect(files).toEqual([
      `${slug}/sources/notes/Frontier.md`,
      `${slug}/sources/notes/Overview.md`,
      `${slug}/sources/notes/Same/Inside.md`,
      `${slug}/sources/notes/Start.md`,
      `${slug}/sources/notes/diagram.svg`,
      `${slug}/sources/reference/Appendix.md`,
      `${slug}/sources/reference/Study.md`,
      `${slug}/sources/research/Incoming.md`,
      `${slug}/sources/research/Overview.md`,
      `${slug}/sources/research/Report.html`,
      `${slug}/sources/research/diagram.svg`,
    ].sort());
    expect(archive.text(`${slug}/sources/notes/Overview.md`)).toContain('# Notebook overview');
    expect(archive.text(`${slug}/sources/research/Overview.md`)).toContain('# Research overview');
    expect(archive.text(`${slug}/sources/notes/Start.md`)).toContain('[[sources/research/Overview.md|research overview]]');
    expect(archive.text(`${slug}/sources/notes/Start.md`)).toContain('(../research/Report.html#findings)');
    expect(archive.text(`${slug}/sources/research/Overview.md`)).toContain('[[sources/notes/Start.md]]');
    expect(archive.text(`${slug}/sources/research/Report.html`)).toContain('href="../notes/Overview.md"');
    const notebookDiagram = archive.text(`${slug}/sources/notes/diagram.svg`);
    const researchDiagram = archive.text(`${slug}/sources/research/diagram.svg`);
    expect(notebookDiagram).toContain('Notebook diagram');
    expect(notebookDiagram).toContain('href="Overview.md"');
    expect(researchDiagram).toContain('Research diagram');
    expect(researchDiagram).toContain('href="../notes/Overview.md"');
    expect(files).not.toContain(`${slug}/sources/notes/Unrelated.md`);
    expect(files).not.toContain(`${slug}/sources/research/Same/Inside.md`);
    await sourceCommand(() => testInfo.attach('sources-export-inventory.txt', { body: files.join('\n'), contentType: 'text/plain' }));
    await sourceCommand(() => testInfo.attach('generated-sources.zip', { path: archive.archivePath, contentType: 'application/zip' }));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourcesExport.id, "sources ZIP")} preserves named folders, distinct files, and portable links within the curated selection`));
  });

  await test.step(sections.steps.matchCanonicalBundle, async () => {
    const generated = MeadowBundleArchive.fromFile(archive.archivePath);
    const canonical = MeadowBundleArchive.canonical();
    expect(generated.files()).toEqual(canonical.files());
    expect(generated.matches(canonical), 'Regenerate shared_data/meadow_bundles/multi-source-mixed-sources.zip as its README describes').toBe(true);
    await sourceCommand(() => checkpoint(conceptText`the generated sources ZIP is byte-identical to the ${conceptLink(meadowBundleStart.id, "Meadow bundle")} fixture`, { keyFrames: [meadowBundleStart] }));
  });

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [`bundles/${slug}/raw/folder_scope_snapshot.json`],
  }));
});
