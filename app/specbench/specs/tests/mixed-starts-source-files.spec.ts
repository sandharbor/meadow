/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, CustomizeTab, PreviewPublishModal } from '../src/run/pages/index.js';
import { GeneratedBundleVersions, MeadowBundleFiles, MeadowBundleSite } from '../src/run/utils/index.js';
import {
  scenarioSections, mixedStartingSelections, sourcesExport, meadowBundleStart, conceptText, conceptLink,
  linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration,
} from '../../../concepts/index.js';

test.use({ bundleMode: 'mixed-starts' });
test.use({ fixtureHome: 'home_fixture_multi_source' });
test.use({ featureFlags: { meadowBundleImport: true } });

const name = linkedScenarioName(conceptText`Source files default on and match the published folder used for ${conceptLink(meadowBundleStart.id, "Meadow bundle")} imports`);
const description = linkedScenarioDescription(conceptText`With import enabled, generate the individual ${conceptLink(sourcesExport.id, 'Sources Export')} files from three sources. Compare the saved folder with the site served to ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} import scenarios.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Preview the bundle with ${conceptLink(mixedStartingSelections.id, 'Mixed Starting Selections')} and open its generation options.` },
  exportFiles: { type: 'test', text: conceptText`Confirm that the bundle inherits the enabled Source files option. Turn off the ZIP and save the individual ${conceptLink(sourcesExport.id, 'Sources Export')} files.` },
  compare: { type: 'test', text: conceptText`Compare every path and byte, including the manifest, with the canonical site used for ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} imports.` },
});
const areas = scenarioAreas([bundleGeneration]);

test(name.name, { annotation: [
  { type: 'scenario-id', description: 'ac8e9067-f97d-47ba-8f8e-45e91177264c' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }, testInfo) => {
  const slug = 'multi-source-mixed';
  const { modal, options } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle(slug));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad(slug));
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => editor.clickPreview());
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => modal.waitForPreviewComplete());
    await sourceCommand(() => modal.openCustomizeSidebar());
    const options = new CustomizeTab(page, expect).generationOptions;
    await sourceCommand(() => options.expectOptionsHeading());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleGeneration.id, "generation")} options are open for the mixed-start bundle`, { keyFrames: [mixedStartingSelections] }));
    return { modal, options };
  });
  const { version } = await test.step(sections.steps.exportFiles, async () => {
    await sourceCommand(() => options.expectSourceFilesDefault());
    await sourceCommand(() => options.disableSourcesExport());
    await sourceCommand(() => options.expectSourceFilesDefault());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourcesExport.id, "individual source files")} stay enabled when the ZIP is off`, { keyFrames: [sourcesExport] }));
    await sourceCommand(() => modal.closeCustomizeSidebar());
    await sourceCommand(() => modal.saveChangesIfNeeded());
    const versions = new GeneratedBundleVersions(page, expect, slug);
    const version = await sourceCommand(() => versions.waitForOnlyVersion());
    return { version };
  });
  await test.step(sections.steps.compare, async () => {
    expect(MeadowBundleFiles.generatedOutputs(testServer.configDir, slug, version.versionId)).toEqual({ sourceFiles: true, sourcesZip: false });
    const generated = MeadowBundleFiles.generated(testServer.configDir, slug, version.versionId);
    MeadowBundleSite.writeSiteFolder(generated, testInfo.outputPath(slug));
    const canonical = MeadowBundleFiles.canonical();
    expect([...generated.entries.keys()].sort()).toEqual([...canonical.entries.keys()].sort());
    for (const [relative, bytes] of canonical.entries) expect(generated.entries.get(relative), relative).toEqual(bytes);
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourcesExport.id, "saved files and manifest")} match the import fixture byte for byte`, { keyFrames: [sourcesExport] }));
  });
  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: [`bundles/${slug}/raw/folder_scope_snapshot.json`] }));
});
