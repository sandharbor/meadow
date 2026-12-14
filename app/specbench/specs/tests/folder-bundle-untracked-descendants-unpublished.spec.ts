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
import { test, expect } from "../src/run/test-fixtures.js";
import {
  ActionButton,
  BundleEditorPage,
  BundleListPage,
  CreateAndEditBundleModal,
  PreviewPublishModal,
  SelectedPageDetailComponent,
} from "../src/run/pages/index.js";
import { MeadowHomeBundleConfig } from "../src/run/utils/MeadowHomeBundleConfig.js";
import { Fixture } from "../src/run/workflows.js";
import { conceptLink, previewBrowser, startingSelection, folderNode, scenarioSections, callout, folderBundles, tracking, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, bundleGeneration, sourceSetupNew, bundleSourcing } from "../../../concepts/index.js";
import { customBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-folder" });
test.use({ fixtureHome: Fixture.FolderStructureSingle });

const name = linkedScenarioName(conceptText`previews a new ${conceptLink(folderBundles.id, "folder bundle")} without publishing its ${conceptLink(tracking.id, "untracked")} descendants`);

const description = linkedScenarioDescription(conceptText`Create a ${conceptLink(folderBundles.id, "folder bundle")} whose selected folder is also the Notes Root, keeping the
default traversal. Only the folder itself is ${conceptLink(tracking.id, "tracked")}, so preview first explains
that only the starting selection is tracked, and the generated bundle contains
none of the untracked pages or folder names beneath it. Tracking one nested page
then publishes exactly that page.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The new ${conceptLink(folderBundles.id, "folder bundle")} tracks only its ${conceptLink(folderNode.id, "selected folder")}.` },
  previewWhileOnlyStartingFolderTracked: { type: 'test', text: conceptText`Preview while only the ${conceptLink(folderNode.id, "starting folder")} is ${conceptLink(tracking.id, "tracked")}.` },
  previewAnywayNothingBeneathFolderPublished: { type: 'test', text: conceptText`${conceptLink(previewBrowser.id, "Preview")} anyway; nothing beneath the folder is published.` },
  trackOneNestedPagePreviewAgain: { type: 'test', text: conceptText`${conceptLink(tracking.id, "Track")} one nested page and preview again.` },
});
const areas = scenarioAreas([bundleCuration, bundleGeneration, bundleSourcing], { subAreas: [sourceSetupNew] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '51a96f0d-bf07-483a-aa21-c5ca76ab965f' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  testServer,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { editor, previewModal, slug, bundleConfig } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    const createModal = new CreateAndEditBundleModal(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const previewModal = new PreviewPublishModal(page, expect);
    const sourceDir = path.join(testServer.sourceGraphsDir, "folder-structure-test");
    const slug = "folder-structure-test";
    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, slug, expect);

    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => bundleList.clickCreateNewBundle());
    await sourceCommand(() => createModal.selectFolderEntryStrategy());
    await sourceCommand(() => createModal.addFolders([sourceDir]));
    await sourceCommand(() => createModal.changeSourceDirectory(sourceDir));
    await sourceCommand(() => createModal.expectFolderSelectionValid());
    await sourceCommand(() => createModal.clickCreateBundle());
    await sourceCommand(() => editor.waitForLoad(slug));
    expect(bundleConfig.readNodes().map(node => node.bundleNodeKind)).toEqual(["folder"]);
    await sourceCommand(() => checkpoint(conceptText`the new ${conceptLink(folderBundles.id, "folder bundle")} tracks only its ${conceptLink(folderNode.id, "selected folder")}`));
    return { editor, previewModal, slug, bundleConfig };
  });

  await test.step(sections.steps.previewWhileOnlyStartingFolderTracked, async () => {
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => editor.expectStartingSelectionsPreviewWarningVisible());
    await sourceCommand(() => checkpoint(conceptText`preview explains that only the ${conceptLink(folderNode.id, "starting folder")} is ${conceptLink(tracking.id, "tracked")}`, { keyFrames: [callout] }));
  });

  await test.step(sections.steps.previewAnywayNothingBeneathFolderPublished, async () => {
    await sourceCommand(() => editor.clickPreviewAnyway());
    await sourceCommand(() => previewModal.waitForPreviewComplete());
    await sourceCommand(() => previewModal.expectUntrackedPagesWarning());
    await sourceCommand(() => previewModal.generatedBundle.expectSingleHeading(slug, 60_000));
    await sourceCommand(() => previewModal.generatedBundle.expectStructuralChildNames([]));
    await sourceCommand(() => previewModal.generatedBundle.expectStructuralEmptyMessage(
      "No pages in this folder are included in this bundle.",
    ));
    const folderNavigation = previewModal.generatedBundle.folderNavigation;
    await sourceCommand(() => folderNavigation.open());
    await sourceCommand(() => folderNavigation.expectRootFolderNames([]));
    await sourceCommand(() => folderNavigation.expectRootFileNames([]));
    expect(bundleConfig.generatedPreviewPages()).toEqual(["index.html"]);
    await sourceCommand(() => checkpoint(conceptText`the preview contains only the ${conceptLink(startingSelection.id, "starting folder")} page`, { keyFrames: [folderBundles] }));
  });

  await test.step(sections.steps.trackOneNestedPagePreviewAgain, async () => {
    await sourceCommand(() => previewModal.closeModal());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.clickListViewRowByExactName("Nested note"));
    const detail = new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect);
    await sourceCommand(() => detail.clickAction(ActionButton.Track, page));
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => previewModal.waitForPreviewComplete());
    await sourceCommand(() => previewModal.expectUntrackedPagesWarning());
    await sourceCommand(() => previewModal.generatedBundle.expectSingleHeading(slug, 60_000));
    await sourceCommand(() => previewModal.generatedBundle.expectStructuralChildNames(["Nested note"]));
    expect(bundleConfig.generatedPreviewPages()).toEqual([
      "Alpha/Nested/Nested note.html",
      "index.html",
    ]);
    await sourceCommand(() => checkpoint(conceptText`only the explicitly ${conceptLink(tracking.id, "tracked page")} is published`, { keyFrames: [tracking] }));
  });

  void customBundle;

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [
      `bundles/${slug}/build/`,
      `bundles/${slug}/html/`,
      `bundles/${slug}/raw/folder_scope_snapshot.json`,
      `bundles/${slug}/raw/generation_inputs/`,
    ],
  }));
});
