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
import { AppPlace, BundleListPage, BundleEditorPage, PreviewPublishModal } from "../src/run/pages/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";
import { conceptLink, previewBrowser, bundle, bundleCuration, scenarioSections, appPlace, bundles, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas } from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`navigate from ${conceptLink(bundles.id, "bundle list")} to bundle and see graph view`);

const description = linkedScenarioDescription(conceptText`Open a bundle from the list and inspect its graph. The editor should show the bundle's
pages and navigation controls. Each page's menu opens its dialogs, which close
without leaving the page. Opening ${conceptLink(previewBrowser.id, "Preview")} adds a history entry, so browser Back
closes Preview, then returns to the list, and Forward replays both.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(bundles.id, "Bundle list")} loaded.` },
  openCloseBundleSDialogsList: { type: 'test', text: conceptText`Open and close the ${conceptLink(bundle.id, "bundle")}'s dialogs from the list.` },
  openBigBundle: { type: 'test', text: conceptText`Open the ${conceptLink(bundle.id, "big bundle")}.` },
  openCloseBundleSDialogsOptions: { type: 'test', text: conceptText`Open and close the ${conceptLink(bundle.id, "bundle")}'s dialogs from its options.` },
  openPreviewThenStepThroughHistory: { type: 'test', text: conceptText`Open ${conceptLink(previewBrowser.id, "Preview")}, then step through history.` },
  letPreviewFinishGeneratingSoClosingIt: { type: 'test', text: conceptText`Let the ${conceptLink(previewBrowser.id, "preview")} finish generating, so closing it does not cancel the run.` },
});
const areas = scenarioAreas([bundles]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '0db228c5-345b-459d-8ff0-27b5ef0acc87' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, assertMeadowHomeState }) => {
  const { bundleList } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundles.id, "bundle list")} loaded`));
    return { bundleList };
  });

  const { places } = await test.step(sections.steps.openCloseBundleSDialogsList, async () => {
    const places = new AppPlace(page, expect);
    await sourceCommand(() => bundleList.openAndCloseBundleAction("meadow-test-bundle-big", "Edit bundle details", "Edit Bundle Details"));
    await sourceCommand(() => bundleList.openAndCloseBundleAction("meadow-test-bundle-big", "Rename bundle", "Rename bundle"));
    await sourceCommand(() => places.expectCurrent("/"));
    await sourceCommand(() => checkpoint(conceptText`the list's ${conceptLink(bundle.id, "bundle")} dialogs open and close`));
    return { places };
  });

  const { editor } = await test.step(sections.steps.openBigBundle, async () => {
    await sourceCommand(() => bundleList.clickBundle("meadow-test-bundle-big"));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad("meadow-test-bundle-big"));

    await sourceCommand(() => editor.expectGraphViewActive());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleCuration.id, "graph view")} visible`));
    return { editor };
  });

  await test.step(sections.steps.openCloseBundleSDialogsOptions, async () => {
    await sourceCommand(() => editor.openAndCloseBundleOption("Edit bundle details", "Edit Bundle Details"));
    await sourceCommand(() => editor.openAndCloseBundleOption("Rename bundle", "Rename bundle"));
    await sourceCommand(() => editor.openAndCloseBundleOption("Bundle logs", "Bundle logs"));
    await sourceCommand(() => places.expectCurrent("/bundle/meadow-test-bundle-big"));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(bundle.id, "bundle")}'s option dialogs open and close`));
  });

  const { preview } = await test.step(sections.steps.openPreviewThenStepThroughHistory, async () => {
    const preview = page.getByRole("dialog", { name: "Preview and publish" });
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => expect(preview).toBeVisible());
    await sourceCommand(() => places.expectUrlMatching(/^\/bundle\/meadow-test-bundle-big\?surface=preview&step=review&tab=bundle-preview/));
    return { preview };
  });

  await test.step(sections.steps.letPreviewFinishGeneratingSoClosingIt, async () => {
    await sourceCommand(() => new PreviewPublishModal(page, expect).waitForPreviewComplete());
    await sourceCommand(() => new PreviewPublishModal(page, expect).expectUntrackedPagesWarning());
    await sourceCommand(() => places.back());
    await sourceCommand(() => expect(preview).toBeHidden());
    await sourceCommand(() => places.expectCurrent("/bundle/meadow-test-bundle-big"));
    await sourceCommand(() => places.back());
    await sourceCommand(() => places.expectCurrent("/"));
    await sourceCommand(() => places.forward());
    await sourceCommand(() => places.expectCurrent("/bundle/meadow-test-bundle-big"));
    await sourceCommand(() => places.forward());
    await sourceCommand(() => expect(preview).toBeVisible());
    await sourceCommand(() => places.expectCurrentMatching(/^\/bundle\/meadow-test-bundle-big\?surface=preview&step=review&tab=bundle-preview/));
    await sourceCommand(() => new PreviewPublishModal(page, expect).waitForPreviewComplete());
    await sourceCommand(() => new PreviewPublishModal(page, expect).expectUntrackedPagesWarning());
    await sourceCommand(() => checkpoint(conceptText`Back and Forward move through the ${conceptLink(bundles.id, "bundle list")}, the bundle, and Preview`));
  });

  void bigBundle;
  void bundles;
  void appPlace;

  // Opening Preview generates the bundle.
  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [
      "bundles/meadow-test-bundle-big/build/",
      "bundles/meadow-test-bundle-big/config/generated_bundle_versions.yaml",
      "bundles/meadow-test-bundle-big/html/",
      "bundles/meadow-test-bundle-big/raw/generation_inputs/",
      "bundles/meadow-test-bundle-big/raw/tracked_page_content/",
    ],
  }));
});
