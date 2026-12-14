/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import { execFileSync } from "child_process";
import path from "path";
import { test, expect } from "../src/run/test-fixtures.js";
import { PreviewPublishModal, ChangesTab, CustomizeTab } from "../src/run/pages/index.js";
import { Workflows, Bundle } from "../src/run/workflows.js";
import { conceptLink, previewBrowser, scenarioSections, customize, sourcesExport, openKnowledgeFormat, changesTab as changesTabDoc, git, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration, bundleReview } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";
import { MeadowHomeGit, seedTrackedAndLinkedFile } from "../src/run/utils/index.js";

const reservedIndexPageName = "index";
const rootLogPageName = "log";
const nestedLogDirectory = "t001";

test.use({ bundleMode: "single-file" });

test.use({
  _preSpawnSeed: async ({}, use) => {
    await use(async ({ configDir }) => {
      seedTrackedAndLinkedFile(configDir, reservedIndexPageName, "Reserved index source page.\n");
      seedTrackedAndLinkedFile(configDir, rootLogPageName, "Root OKF log.\n");
      seedTrackedAndLinkedFile(configDir, rootLogPageName, "Nested OKF log.\n", {
        directory: nestedLogDirectory,
      });
    });
  },
});

const name = linkedScenarioName(conceptText`${conceptLink(openKnowledgeFormat.id, "OKF")}: enable, inspect reserved rename indicator, save, export ZIP, and browse bundle index`);

const description = linkedScenarioDescription(conceptText`Enable ${conceptLink(openKnowledgeFormat.id, "Open Knowledge Format")} and review its reserved-name changes. Save, export a ZIP,
and browse the resulting bundle index.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(previewBrowser.id, "Preview")} loaded.` },
  configureSourcesKnowledgeExports: { type: 'test', text: conceptText`Configure sources and knowledge ${conceptLink(openKnowledgeFormat.id, "exports")}.` },
  saveExportSettings: { type: 'test', text: conceptText`Save the ${conceptLink(openKnowledgeFormat.id, "export")} settings.` },
  waitForPackageGeneration: { type: 'test', text: conceptText`Wait for package ${conceptLink(bundleGeneration.id, "generation")}.` },
  inspectReservedNameHandling: { type: 'test', text: conceptText`Inspect ${conceptLink(openKnowledgeFormat.id, "reserved-name handling")}.` },
  reviewGeneratedFiles: { type: 'test', text: conceptText`Review the ${conceptLink(bundleGeneration.id, "generated")} files.` },
  saveGeneratedVersion: { type: 'test', text: conceptText`Save the ${conceptLink(bundleGeneration.id, "generated")} version.` },
  openReaderDownloadMenu: { type: 'test', text: conceptText`Open the ${conceptLink(openKnowledgeFormat.id, "reader download menu")}.` },
  downloadKnowledgePackage: { type: 'test', text: conceptText`Download the ${conceptLink(openKnowledgeFormat.id, "knowledge package")}.` },
  inspectBrowsePackage: { type: 'test', text: conceptText`Inspect and browse the ${conceptLink(openKnowledgeFormat.id, "package")}.` },
});
const areas = scenarioAreas([bundleGeneration, bundleReview], { subAreas: [customize, changesTabDoc] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '0da48f7e-6325-4dad-879a-53665bd280c7' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
  addKeyFrame,
  testServer,
}) => {
  const { modal, generatedBundle } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundlePreview());
    const modal = new PreviewPublishModal(page, expect);
    const generatedBundle = modal.generatedBundle;
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(previewBrowser.id, "preview")} loaded`));
    return { modal, generatedBundle };
  });

  const { customizeTab, okf } = await test.step(sections.steps.configureSourcesKnowledgeExports, async () => {
    await sourceCommand(() => modal.openCustomizeSidebar());
    const customizeTab = new CustomizeTab(page, expect);
    await sourceCommand(() => customizeTab.generationOptions.enableSourcesExport());
    const okf = await sourceCommand(() => customizeTab.generationOptions.openOpenKnowledgeFormatSettings());
    await sourceCommand(() => okf.expectAutomaticLog(rootLogPageName, "root"));
    await sourceCommand(() => okf.chooseGeneratedIndex());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} settings default to root log`));
    return { customizeTab, okf };
  });

  await test.step(sections.steps.saveExportSettings, async () => {
    await sourceCommand(() => okf.save());
    await sourceCommand(() => checkpoint(conceptText`sources zip and ${conceptLink(openKnowledgeFormat.id, "okf")} enabled`, { keyFrames: [customize] }));
  });

  const { changesTab } = await test.step(sections.steps.waitForPackageGeneration, async () => {
    const changesTab = new ChangesTab(page, expect);
    await sourceCommand(() => changesTab.waitForRegenerationComplete());
    await sourceCommand(() => addKeyFrame(sourcesExport));
    await sourceCommand(() => customizeTab.generationOptions.expectOpenKnowledgeFormatRenameIndicatorVisible(2));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} generation complete with reserved rename indicator`, { keyFrames: [openKnowledgeFormat] }));
    return { changesTab };
  });

  await test.step(sections.steps.inspectReservedNameHandling, async () => {
    await sourceCommand(() => customizeTab.generationOptions.openOpenKnowledgeFormatRenameDetails(2));
    await sourceCommand(() => modal.expectOkfRenameDetails([
      "index.md",
      "index-original.md",
      "t001/log.md",
      "t001/log-original.md",
    ]));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} reserved rename details`));
  });

  await test.step(sections.steps.reviewGeneratedFiles, async () => {
    await sourceCommand(() => modal.closeOkfRenameDetails());

    await sourceCommand(() => modal.clickChangesTab());
    await sourceCommand(() => changesTab.expectFolderCollapsed("_mw_assets"));
    await sourceCommand(() => changesTab.expandFolder("_mw_assets"));
    await sourceCommand(() => changesTab.expectFileInChanges("okf-download-manifest.json"));
    await sourceCommand(() => changesTab.expectFileInChanges("index-original.md"));
    await sourceCommand(() => checkpoint(conceptText`changes include ${conceptLink(openKnowledgeFormat.id, "okf")} files`, { keyFrames: [changesTabDoc] }));
  });

  await test.step(sections.steps.saveGeneratedVersion, async () => {
    await sourceCommand(() => modal.clickBundlePreviewTab());
    await sourceCommand(() => modal.clickSaveChanges());
    await sourceCommand(() => modal.waitForSaveComplete());
    await sourceCommand(() => checkpoint(conceptText`The version with the ${conceptLink(openKnowledgeFormat.id, "Open Knowledge Format")} package is saved.`));
  });

  await test.step(sections.steps.openReaderDownloadMenu, async () => {
    const bundleDir = path.join(testServer.configDir, "bundles", Bundle.Big);
    const meadowGit = new MeadowHomeGit(testServer.configDir, expect);
    await sourceCommand(() => meadowGit.expectDirFullyCommitted(bundleDir));
    await sourceCommand(() => addKeyFrame(git));

    await sourceCommand(() => modal.clickStep1Review());
    await sourceCommand(() => modal.clickBundlePreviewTab());
    await sourceCommand(() => generatedBundle.sources.expectControlsAligned());
    await sourceCommand(() => generatedBundle.sources.openOkfMenuWithoutShiftingPage());
    await sourceCommand(() => generatedBundle.sources.dismissOkfMenu());
    await sourceCommand(() => generatedBundle.sources.openOkfMenu());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} website package menu open`));
  });

  const { okfZipPath } = await test.step(sections.steps.downloadKnowledgePackage, async () => {
    const download = await sourceCommand(() => generatedBundle.sources.downloadOkfZip());
    expect(download.suggestedFilename()).toBe("meadow-test-bundle-big-okf.zip");
    const okfZipPath = await sourceCommand(() => download.path());
    expect(okfZipPath).toBeTruthy();
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} zip downloaded from website button`));
    return { okfZipPath };
  });

  await test.step(sections.steps.inspectBrowsePackage, async () => {
    const zipContents = execFileSync("unzip", ["-l", okfZipPath!], { encoding: "utf8" });
    expect(zipContents).toContain("meadow-test-bundle-big/index.md");
    expect(zipContents).toContain("meadow-test-bundle-big/index-original.md");
    expect(zipContents).toContain("meadow-test-bundle-big/log.md");
    expect(zipContents).toContain("meadow-test-bundle-big/t001/log-original.md");

    await sourceCommand(() => generatedBundle.sources.openOkfBundleIndex());
    await sourceCommand(() => modal.expectPreviewIframeUrlContains("_mw_assets/cust/okf/bundle/index.md"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} bundle index browsed from website button`));
  });

  void bigBundle;

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
