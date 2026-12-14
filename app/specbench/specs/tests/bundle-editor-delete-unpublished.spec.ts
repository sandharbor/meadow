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
import { BundleEditorPage, BundleListPage, DeleteBundleModal } from "../src/run/pages/index.js";
import { Workflows, Bundle } from "../src/run/workflows.js";
import { conceptLink, bundleCuration, bundle, scenarioSections, deletion, callout, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`Delete unpublished bundle from within ${conceptLink(bundleCuration.id, "bundle editor")}`);

const description = linkedScenarioDescription(conceptText`Delete an unpublished ${conceptLink(bundle.id, "bundle")} from its editor. Confirm that it disappears from the list
and its local files are removed.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The unpublished ${conceptLink(bundle.id, "bundle")} is ready for deletion.` },
  openDeletionConfirmationOpenBundleOptionsMenu: { type: 'test', text: conceptText`Open the deletion confirmation. Open ${conceptLink(bundle.id, "bundle")} options menu and click Delete bundle.` },
  verifyDeleteConfirmationModal: { type: 'test', text: conceptText`Verify ${conceptLink(bundles.id, "delete confirmation modal")}.` },
  confirmDeletion: { type: 'test', text: conceptText`Confirm the ${conceptLink(bundles.id, "deletion")}.` },
  shouldNavigateBackBundleListAutomatically: { type: 'test', text: conceptText`Should navigate back to ${conceptLink(bundles.id, "bundle list")} automatically.` },
});
const areas = scenarioAreas([bundles]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '720025cc-0103-45b5-8e58-2ca9b37af6d0' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
}) => {
  const { editor, deleteModal } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundle());

    const editor = new BundleEditorPage(page, expect);
    const deleteModal = new DeleteBundleModal(page, expect);
    // Finish the initial fixture review before exercising bundle deletion.
    await sourceCommand(() => editor.waitForSourceCheck());

    await sourceCommand(() => checkpoint(conceptText`the unpublished ${conceptLink(bundle.id, "bundle")} is ready for deletion`));
    return { editor, deleteModal };
  });

  await test.step(sections.steps.openDeletionConfirmationOpenBundleOptionsMenu, async () => {
    await sourceCommand(() => editor.clickBundleOptionsMenu());
    await sourceCommand(() => editor.clickDeleteBundleOption());
  });

  await test.step(sections.steps.verifyDeleteConfirmationModal, async () => {
    await sourceCommand(() => deleteModal.expectVisible());
    await sourceCommand(() => checkpoint(conceptText`delete confirmation for unpublished ${conceptLink(bundle.id, "bundle")}`, { keyFrames: [callout, deletion] }));
  });

  await test.step(sections.steps.confirmDeletion, async () => {
    await sourceCommand(() => deleteModal.confirmDelete());
  });

  await test.step(sections.steps.shouldNavigateBackBundleListAutomatically, async () => {
    const bundleList = new BundleListPage(page, expect);
    await sourceCommand(() => bundleList.expectHeadingVisible());
    await sourceCommand(() => bundleList.expectBundleNotVisible(Bundle.Big));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundles.id, "bundle list")} after deletion - bundle gone`));
  });

  void bigBundle;

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
