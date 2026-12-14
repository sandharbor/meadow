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

import path from "path";
import type { Page } from "@playwright/test";
import { test, expect } from "../src/run/test-fixtures.js";
import { BundleEditorPage, PreviewPublishModal, ChangesTab, CustomizeTab } from "../src/run/pages/index.js";
import { Workflows, Bundle } from "../src/run/workflows.js";
import { MeadowHomeGit } from "../src/run/utils/index.js";
import { conceptLink, previewBrowser, tracking, bundle, scenarioSections, customize, sourcesExport, changesTab as changesTabDoc, filters, git, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration, bundleReview } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

async function applyGenerationOptionAndWait(page: Page, action: () => Promise<void>) {
  const previewResponse = page.waitForResponse(response => response.url().includes("/preview-stream"));
  await action();
  await previewResponse;
}

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(sourcesExport.id, "Sources export ZIP")}: saved export can be disabled without hiding changed HTML`);

const description = linkedScenarioDescription(conceptText`Enable and save a ${conceptLink(sourcesExport.id, "source ZIP")} export, then disable it. The saved export should become
unavailable while generated HTML changes remain reviewable.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(previewBrowser.id, "Preview")} loaded.` },
  enableSourceExportUseWrappedGeneratedPage: { type: 'test', text: conceptText`Enable ${conceptLink(sourcesExport.id, "source export")}. Use the wrapped generated-page layout that exposed the section-diff bug, then enable Sources ZIP at bundle level.` },
  saveGeneratedVersion: { type: 'test', text: conceptText`Save the ${conceptLink(bundleGeneration.id, "generated")} version.` },
  checkCommittedFilesVerifyBundleDirectoryIn: { type: 'test', text: conceptText`Check the committed files. Verify the bundle directory in MeadowHome is fully committed — no ${conceptLink(tracking.id, "untracked")} or uncommitted files under the bundle (including build/sources_export/).` },
  disableSourceExportInspectDiffReopenReview: { type: 'test', text: conceptText`Disable source export and inspect the diff. Reopen Review, disable the saved Sources ZIP setting, and inspect the resulting HTML changes through the ${conceptLink(filters.id, "filter")} dropdown.` },
});
const areas = scenarioAreas([bundleGeneration, bundleReview], { subAreas: [customize, changesTabDoc] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '0ec721cf-af7a-4c07-8787-42294412e324' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page, checkpoint, skipMeadowHomeStateCheck, testServer,
}) => {
  const { modal, editor } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundlePreview());
    const modal = new PreviewPublishModal(page, expect);
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(previewBrowser.id, "preview")} loaded`));
    return { modal, editor };
  });

  const { customizeTab, changesTab } = await test.step(sections.steps.enableSourceExportUseWrappedGeneratedPage, async () => {
    await sourceCommand(() => modal.openCustomizeSidebar());
    const customizeTab = new CustomizeTab(page, expect);
    const changesTab = new ChangesTab(page, expect);
    await sourceCommand(() => applyGenerationOptionAndWait(page, () => customizeTab.generationOptions.enableFolderNavigation()));
    await sourceCommand(() => changesTab.waitForRegenerationComplete());
    await sourceCommand(() => applyGenerationOptionAndWait(page, () => customizeTab.generationOptions.enableSourcesExport()));
    await sourceCommand(() => changesTab.waitForRegenerationComplete());
    await sourceCommand(() => checkpoint(conceptText`regeneration complete with ${conceptLink(sourcesExport.id, "sources export")}`, { keyFrames: [customize, sourcesExport] }));
    return { customizeTab, changesTab };
  });

  await test.step(sections.steps.saveGeneratedVersion, async () => {
    await sourceCommand(() => modal.clickBundlePreviewTab());
    await sourceCommand(() => modal.clickSaveChanges());
    await sourceCommand(() => modal.waitForSaveComplete());
    await sourceCommand(() => checkpoint(conceptText`The version with the ${conceptLink(sourcesExport.id, "Sources Export ZIP")} is saved.`));
  });

  await test.step(sections.steps.checkCommittedFilesVerifyBundleDirectoryIn, async () => {
    const bundleDir = path.join(testServer.configDir, "bundles", Bundle.Big);
    const meadowGit = new MeadowHomeGit(testServer.configDir, expect);
    await sourceCommand(() => meadowGit.expectDirFullyCommitted(bundleDir));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundle.id, "bundle")} directory fully committed`, { keyFrames: [git] }));
  });

  await test.step(sections.steps.disableSourceExportInspectDiffReopenReview, async () => {
    await sourceCommand(() => modal.closeModal());
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => modal.waitForPreviewComplete());
    await sourceCommand(() => modal.expectUntrackedPagesWarning());
    await sourceCommand(() => modal.openCustomizeSidebar());
    await sourceCommand(() => applyGenerationOptionAndWait(page, () => customizeTab.generationOptions.disableSourcesExport()));
    await sourceCommand(() => changesTab.waitForRegenerationComplete());
    await sourceCommand(() => modal.clickChangesTab());
    await sourceCommand(() => changesTab.openHtmlSectionChangesFilter());

    const modifiedCount = await sourceCommand(() => changesTab.getChangeTypeCount("Modified"));
    expect(modifiedCount).toBeGreaterThan(0);
    await sourceCommand(() => changesTab.expectChangeTypeCount("Added", 0));
    await sourceCommand(() => changesTab.expectChangeTypeCount("Deleted", 2));
    await sourceCommand(() => changesTab.expectChangeTypesChecked(["Added", "Modified", "Deleted"]));
    await sourceCommand(() => changesTab.expectOnlySectionsWithChanges(["<header>"]));
    await sourceCommand(() => changesTab.expectSectionCount("<header>", modifiedCount));
    await sourceCommand(() => changesTab.expectNoHiddenFilesByFilter());
    await sourceCommand(() => checkpoint(conceptText`all ${conceptLink(sourcesExport.id, "sources zip")} HTML changes remain visible`, { keyFrames: [changesTabDoc, filters] }));
  });

  void bigBundle;

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
