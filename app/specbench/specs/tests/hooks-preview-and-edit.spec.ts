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

import { test, expect } from "../src/run/test-fixtures.js";
import { BundleListPage, BundleEditorPage, PreviewPublishModal, CustomizeTab, ChangesTab } from "../src/run/pages/index.js";
import { conceptLink, previewBrowser, bundles, tracking, scenarioSections, customize, htmlGeneration, placementHooks, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundlePlacement, bundleGeneration } from "../../../concepts/index.js";
import { hooksBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

test.use({ fixtureHome: "home_fixture_hooks" });

const name = linkedScenarioName(conceptText`${conceptLink(placementHooks.id, "Hooks")} preview shows normalized title and editing hook updates it`);

const description = linkedScenarioDescription(conceptText`Preview a file path mapping ${conceptLink(placementHooks.id, "hook")}, edit it, and preview again. The generated title should follow
the updated hook.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Navigate to bundle list and click the ${conceptLink(placementHooks.id, "hooks")} test bundle.` },
  openHooksBundle: { type: 'test', text: conceptText`Open the ${conceptLink(placementHooks.id, "hooks")} bundle.` },
  previewBundle: { type: 'test', text: conceptText`${conceptLink(previewBrowser.id, "Preview")} the bundle.` },
  checkHookGeneratedTitleVerifyPreviewIframe: { type: 'test', text: conceptText`Check the ${conceptLink(placementHooks.id, "hook")}-generated title. Verify the preview iframe shows the page title normalized by the hook: "V Dwarkesh and Anthropic CEO in 2023" → "video - Dwarkesh and Anthropic CEO in 2023"` },
  openGlobalHooks: { type: 'test', text: conceptText`Open the global ${conceptLink(placementHooks.id, "hooks")}.` },
  editPageTitleHook: { type: 'test', text: conceptText`Edit the file path mapping ${conceptLink(placementHooks.id, "hook")}.` },
  changeTitleWording: { type: 'test', text: conceptText`Change the ${conceptLink(placementHooks.id, "title wording")}.` },
  saveRegenerateSaveHookThisTriggersPreview: { type: 'test', text: conceptText`Save and regenerate. Save the ${conceptLink(placementHooks.id, "hook")} — this triggers preview regeneration via SSE stream. Response headers mark the start of generation. The updated heading can appear while output is still staging, so also wait for regeneration to finish before teardown captures the generated files.` },
  checkUpdatedTitleVerifyUpdatedHeadingSidebar: { type: 'test', text: conceptText`Check the updated title. Verify the updated heading (sidebar is alongside the ${conceptLink(previewBrowser.id, "preview")}, iframe is already visible)` },
});
const areas = scenarioAreas([bundlePlacement, bundleGeneration], { subAreas: [placementHooks, customize] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '5c38a3bb-fff1-466e-b6fe-a03358542cc4' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, skipMeadowHomeStateCheck }) => {
  const { bundleList } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundles.id, "bundle list")} loaded`));
    return { bundleList };
  });

  const { editor } = await test.step(sections.steps.openHooksBundle, async () => {
    await sourceCommand(() => bundleList.clickBundle("meadow-test-bundle-for-hooks"));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad("meadow-test-bundle-for-hooks"));
    await sourceCommand(() => checkpoint(conceptText`bundle editor loaded - graph view, nothing ${conceptLink(tracking.id, "untracked")}`));
    return { editor };
  });

  const { modal } = await test.step(sections.steps.previewBundle, async () => {
    await sourceCommand(() => editor.clickPreview());
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => modal.waitForPreviewComplete());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(previewBrowser.id, "preview")} completed`));
    return { modal };
  });

  await test.step(sections.steps.checkHookGeneratedTitleVerifyPreviewIframe, async () => {
    await sourceCommand(() => modal.expectPreviewIframeHeading("video - Dwarkesh and Anthropic CEO in 2023"));
    await sourceCommand(() => checkpoint(conceptText`verified page title with video ${conceptLink(placementHooks.id, "hook")}`, { keyFrames: [htmlGeneration] }));
  });

  const { customizeTab } = await test.step(sections.steps.openGlobalHooks, async () => {
    await sourceCommand(() => modal.openCustomizeSidebar());
    const customizeTab = new CustomizeTab(page, expect);
    await sourceCommand(() => customizeTab.hooks.switchScopeToGlobal());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(placementHooks.id, "hooks")} panel in global scope`));
    return { customizeTab };
  });

  const { filePathHook } = await test.step(sections.steps.editPageTitleHook, async () => {
    const filePathHook = customizeTab.hooks.getHook("File Path Mapping");
    await sourceCommand(() => filePathHook.clickEdit());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(placementHooks.id, "hook")} editor opened`));
    return { filePathHook };
  });

  await test.step(sections.steps.changeTitleWording, async () => {
    await sourceCommand(() => filePathHook.modifyContent("'video'", "'vulkan'"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(placementHooks.id, "hook")} content modified`));
  });

  await test.step(sections.steps.saveRegenerateSaveHookThisTriggersPreview, async () => {
    const previewStreamStarted = page.waitForResponse(
      (resp) => resp.url().includes("/preview-stream")
    );
    await sourceCommand(() => filePathHook.save());
    await sourceCommand(() => previewStreamStarted);
    await sourceCommand(() => new ChangesTab(page, expect).waitForRegenerationComplete());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(placementHooks.id, "hook")} saved - preview regenerated`));
  });

  await test.step(sections.steps.checkUpdatedTitleVerifyUpdatedHeadingSidebar, async () => {
    await sourceCommand(() => modal.expectPreviewIframeHeading("vulkan - Dwarkesh and Anthropic CEO in 2023"));
    await sourceCommand(() => checkpoint(conceptText`verified updated page title with vulkan ${conceptLink(placementHooks.id, "hook")}`, { keyFrames: [placementHooks] }));
  });

  void hooksBundle;

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
