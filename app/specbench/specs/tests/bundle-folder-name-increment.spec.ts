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
import { BundleListPage, BundleEditorPage, CreateAndEditBundleModal } from "../src/run/pages/index.js";
import { Workflows, Bundle } from "../src/run/workflows.js";
import { conceptLink, bundleSlug, bundle, scenarioSections, bundleConfig, callout, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles as bundlesArea, sourceSetupNew, bundleSourcing } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";
import { bundles } from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`creating a second bundle from the same source page auto-increments the ${conceptLink(bundleSlug.id, "folder name")}`);

const description = linkedScenarioDescription(conceptText`Create two ${conceptLink(bundles.id, "bundles")} from the same source page. The second should receive a distinct
folder name without overwriting the first.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The source page is selected for ${conceptLink(sourceSetupNew.id, "bundle creation")}.` },
  createFirstBundleBundleListFindIn: { type: 'test', text: conceptText`Create the first bundle. ${conceptLink(bundles.id, "Bundle list")} with find-in-bundles filter active — create first bundle.` },
  shouldNavigateNewBundleEditorSlugT001: { type: 'test', text: conceptText`Should navigate to the ${conceptLink(sourceSetupNew.id, "new bundle")} editor (slug: t001-deeply-nested)` },
  createAnotherBundleSamePage: { type: 'test', text: conceptText`Create another ${conceptLink(bundle.id, "bundle")} from the same page.` },
  openCreateModalSlugShouldAlreadyBe: { type: 'test', text: conceptText`Open create modal — ${conceptLink(bundleSlug.id, "slug")} should already be auto-incremented.` },
  verifySlugAlreadyUniqueT001DeeplyNested: { type: 'test', text: conceptText`Verify the ${conceptLink(bundleSlug.id, "slug")} is already unique (t001-deeply-nested-1)` },
  tryOccupiedFolderName: { type: 'test', text: conceptText`Try the ${conceptLink(bundleSlug.id, "occupied folder name")}.` },
  shouldShowConflictErrorDisableCreateBundle: { type: 'test', text: conceptText`Should show a conflict error and disable the ${conceptLink(sourceSetupNew.id, "Create Bundle")} button.` },
  restoreAvailableNameCreate: { type: 'test', text: conceptText`Restore the ${conceptLink(bundleSlug.id, "available name")} and create.` },
  createSecondBundleShouldSucceedIncrementedSlug: { type: 'test', text: conceptText`Create the second bundle — should succeed with the incremented ${conceptLink(bundleSlug.id, "slug")}.` },
});
const areas = scenarioAreas([bundlesArea, bundleSourcing], { subAreas: [sourceSetupNew] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'c43f1ffb-20a7-473e-9fe7-d6e3bc027e52' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { bundleList, editor, createModal } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    const bundleList = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const createModal = new CreateAndEditBundleModal(page, expect);

    // Navigate to the big bundle and use find-in-bundles for a page
    await sourceCommand(() => wf.navigateToBigBundle());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => page.waitForTimeout(250));
    await sourceCommand(() => editor.rightClickRow("t001 - deeply nested"));
    await sourceCommand(() => editor.clickFindInBundles());
    await sourceCommand(() => page.waitForTimeout(500));

    await sourceCommand(() => checkpoint(conceptText`the source page is selected for ${conceptLink(sourceSetupNew.id, "bundle creation")}`));
    return { bundleList, editor, createModal };
  });

  await test.step(sections.steps.createFirstBundleBundleListFindIn, async () => {
    await sourceCommand(() => bundleList.expectFindInBundlesFilterActive("t001 - deeply nested"));
    await sourceCommand(() => bundleList.clickCreateBundleForPage());
    await sourceCommand(() => createModal.clickCreateBundle());
  });

  await test.step(sections.steps.shouldNavigateNewBundleEditorSlugT001, async () => {
    await sourceCommand(() => editor.waitForLoad("t001-deeply-nested"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundle.id, "first bundle")} created`));
  });

  await test.step(sections.steps.createAnotherBundleSamePage, async () => {
    await sourceCommand(() => editor.clickBackToBundles());
    await sourceCommand(() => bundleList.expectHeadingVisible());
    await sourceCommand(() => bundleList.clickBundle(Bundle.Big));
    await sourceCommand(() => editor.waitForLoad(Bundle.Big));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => page.waitForTimeout(250));
    await sourceCommand(() => editor.rightClickRow("t001 - deeply nested"));
    await sourceCommand(() => editor.clickFindInBundles());
    await sourceCommand(() => page.waitForTimeout(500));
  });

  await test.step(sections.steps.openCreateModalSlugShouldAlreadyBe, async () => {
    await sourceCommand(() => bundleList.expectFindInBundlesFilterActive("t001 - deeply nested"));
    await sourceCommand(() => bundleList.clickCreateBundleForPage());
    await sourceCommand(() => createModal.showDetails());
  });

  await test.step(sections.steps.verifySlugAlreadyUniqueT001DeeplyNested, async () => {
    const slugText = await sourceCommand(() => createModal.getSlugDisplayText());
    expect(slugText).toBe("t001-deeply-nested-1");
    await sourceCommand(() => checkpoint(conceptText`second create modal shows incremented ${conceptLink(bundleSlug.id, "slug")}`, { keyFrames: [bundleConfig] }));
  });

  await test.step(sections.steps.tryOccupiedFolderName, async () => {
    await sourceCommand(() => createModal.clickEditSlug());
    await sourceCommand(() => createModal.fillSlug("t001-deeply-nested"));
  });

  await test.step(sections.steps.shouldShowConflictErrorDisableCreateBundle, async () => {
    await sourceCommand(() => createModal.expectSlugConflictError('already exists'));
    await sourceCommand(() => createModal.expectCreateBundleDisabled());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleSlug.id, "slug")} conflict error shown`, { keyFrames: [callout] }));
  });

  await test.step(sections.steps.restoreAvailableNameCreate, async () => {
    await sourceCommand(() => createModal.fillSlug("t001-deeply-nested-1"));
    await sourceCommand(() => page.waitForTimeout(100));
  });

  await test.step(sections.steps.createSecondBundleShouldSucceedIncrementedSlug, async () => {
    await sourceCommand(() => createModal.clickCreateBundle());
    await sourceCommand(() => editor.waitForLoad("t001-deeply-nested-1"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundle.id, "second bundle")} created with incremented folder name`));
  });

  void bigBundle;
  void bundles;

  await sourceCommand(() => assertMeadowHomeState());
});
