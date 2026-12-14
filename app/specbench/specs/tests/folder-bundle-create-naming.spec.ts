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
import { BundleListPage, BundleEditorPage, CreateAndEditBundleModal, PreviewPublishModal } from "../src/run/pages/index.js";
import { Fixture } from "../src/run/workflows.js";
import { conceptLink, publishing, bundle, previewBrowser, bundleSource, folderNode, scenarioSections, folderBundles, bundleSlug, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles, bundleGeneration, sourceSetupNew, bundleSourcing } from "../../../concepts/index.js";
import { customBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-folder" });
test.use({ fixtureHome: Fixture.FolderStructureSingle });

const name = linkedScenarioName(conceptText`choose folders before naming a bundle and its ${conceptLink(publishing.id, "published")} home page`);

const description = linkedScenarioDescription(conceptText`Select folders before naming a bundle and its home page. Check invalid source roots, an
independently chosen ${conceptLink(bundleSlug.id, "slug")}, and the resulting preview title.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The ${conceptLink(folderNode.id, "selected folder")} supplies the initial name.` },
  trySourceRootOutsideSelectedFolder: { type: 'test', text: conceptText`Try a source root outside the ${conceptLink(folderNode.id, "selected folder")}.` },
  nameBundleTwoFolders: { type: 'test', text: conceptText`Name a ${conceptLink(bundle.id, "bundle")} with two folders.` },
  createFolderBundle: { type: 'test', text: conceptText`Create the ${conceptLink(folderBundles.id, "folder bundle")}.` },
  reopenPreviewNamedBundle: { type: 'test', text: conceptText`Reopen and ${conceptLink(previewBrowser.id, "preview")} the named bundle.` },
});
const areas = scenarioAreas([bundles, bundleGeneration, bundleSourcing], { subAreas: [sourceSetupNew] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '0c8889cc-f2c8-4006-ba40-06d83037b3b9' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  testServer,
  checkpoint,
  assertMeadowHomeState,
  addKeyFrame,
}) => {
  const { bundleList, createModal, editor, previewModal, sourceDir } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    const createModal = new CreateAndEditBundleModal(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const previewModal = new PreviewPublishModal(page, expect);
    const sourceDir = path.join(testServer.sourceGraphsDir, "folder-structure-test");

    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => bundleList.clickCreateNewBundle());
    await sourceCommand(() => createModal.selectFolderEntryStrategy());
    await sourceCommand(() => createModal.expectFolderSelectionBeforeNaming());
    await sourceCommand(() => createModal.addFolders([path.join(sourceDir, "Alpha")]));
    expect(await sourceCommand(() => createModal.getSlugDisplayText())).toBe("alpha");
    await sourceCommand(() => createModal.expectFolderSelectionValid());

    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(folderNode.id, "selected folder")} supplies the initial name`, { keyFrames: [folderBundles] }));
    return { bundleList, createModal, editor, previewModal, sourceDir };
  });

  await test.step(sections.steps.trySourceRootOutsideSelectedFolder, async () => {
    await sourceCommand(() => createModal.changeSourceDirectory(path.join(sourceDir, "Beta")));
    await sourceCommand(() => createModal.expectFolderOutsideRoot(path.join(sourceDir, "Alpha")));
    await sourceCommand(() => addKeyFrame(folderBundles));
    await sourceCommand(() => createModal.expectCreateDisabledTooltip());
    await sourceCommand(() => addKeyFrame(folderBundles));
    await sourceCommand(() => createModal.changeSourceDirectory(sourceDir));
    await sourceCommand(() => createModal.expectFolderSelectionValid());

    await sourceCommand(() => checkpoint(conceptText`restoring the ${conceptLink(bundleSource.id, "source root")} makes the selection valid`));
  });

  await test.step(sections.steps.nameBundleTwoFolders, async () => {
    await sourceCommand(() => createModal.addFolders([path.join(sourceDir, "Beta")]));
    await sourceCommand(() => createModal.fillFolderHomePageTitle("Collected Notes"));
    expect(await sourceCommand(() => createModal.getSlugDisplayText())).toBe("collected-notes");
    await sourceCommand(() => createModal.clickEditSlug());
    await sourceCommand(() => createModal.fillSlug("reading-room"));
    await sourceCommand(() => checkpoint(conceptText`the home title and ${conceptLink(bundleSlug.id, "bundle slug")} are chosen independently`, { keyFrames: [bundleSlug] }));
  });

  await test.step(sections.steps.createFolderBundle, async () => {
    await sourceCommand(() => createModal.clickCreateBundle());
    await sourceCommand(() => editor.waitForLoad("reading-room"));
    await sourceCommand(() => editor.expectGraphViewHasPages());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(folderBundles.id, "folder bundle")} created with a separate list name and home title`));
  });

  await test.step(sections.steps.reopenPreviewNamedBundle, async () => {
    await sourceCommand(() => editor.clickBackToBundles());
    await sourceCommand(() => bundleList.clickBundle("reading-room"));
    await sourceCommand(() => editor.waitForLoad("reading-room"));
    await sourceCommand(() => editor.trackAllReachablePages());
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => previewModal.waitForPreviewComplete());
    await sourceCommand(() => previewModal.generatedBundle.expectSingleHeading("Collected Notes", 60_000));
    await sourceCommand(() => previewModal.generatedBundle.expectStructuralChildNames(["Alpha", "Beta"]));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(publishing.id, "published")} home uses the chosen title and folder order`, { keyFrames: [folderBundles] }));
  });

  void customBundle;

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [
      "bundles/reading-room/build/",
      "bundles/reading-room/config/generated_bundle_versions.yaml",
      "bundles/reading-room/html/",
      "bundles/reading-room/raw/folder_scope_snapshot.json",
      "bundles/reading-room/raw/generation_inputs/",
    ],
  }));
});
