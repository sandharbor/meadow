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
import { ChangesTab, CustomizeTab, PreviewPublishModal } from "../src/run/pages/index.js";
import { GeneratedBundleVersions } from "../src/run/utils/index.js";
import { Bundle, Workflows } from "../src/run/workflows.js";
import { conceptLink, scenarioSections, changesTab as changesTabDoc, customize, versioning, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration, bundleReview, bundleSharing } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });
test.use({ serialGroup: "generated-bundle-versioning" });

const name = linkedScenarioName(conceptText`V06 ${conceptLink(versioning.id, "generated version")} connected successor freezes its predecessor and supports comparison`);

const description = linkedScenarioDescription(conceptText`Change a saved generation and create a connected successor. The predecessor should
freeze, the unsaved successor should show only its differences from the predecessor's
saved generation, and sharing should warn when an older ${conceptLink(versioning.id, "version")} is selected.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The initial ${conceptLink(versioning.id, "generated version")} is saved.` },
  changeGenerationOptions: { type: 'test', text: conceptText`Change the ${conceptLink(bundleGeneration.id, "generation")} options.` },
  reviewChangedOutput: { type: 'test', text: conceptText`Review the ${conceptLink(versioning.id, "changed output")}.` },
  createConnectedVersion: { type: 'test', text: conceptText`Create a connected ${conceptLink(versioning.id, "version")}.` },
  unsavedSuccessorComparesPredecessorSSavedGeneration: { type: 'test', text: conceptText`The unsaved successor compares with its predecessor's saved ${conceptLink(bundleGeneration.id, "generation")}.` },
  compareSharingOldNewVersions: { type: 'test', text: conceptText`Compare sharing the old and ${conceptLink(versioning.id, "new versions")}.` },
  returnNewVersion: { type: 'test', text: conceptText`Return to the ${conceptLink(versioning.id, "new version")}.` },
});
const areas = scenarioAreas([bundleGeneration, bundleReview, bundleSharing], { subAreas: [changesTabDoc, customize] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '74ff8663-eed7-4380-b7d6-bfd3ded60fda' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
}) => {
  const { modal, changesTab, versions, initialVersion } = await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    await sourceCommand(() => workflows.navigateToBigBundlePreview());

    const modal = new PreviewPublishModal(page, expect);
    const changesTab = new ChangesTab(page, expect);
    const versions = new GeneratedBundleVersions(page, expect, Bundle.Big);
    const initialVersion = await sourceCommand(() => versions.waitForOnlyVersion());

    await sourceCommand(() => modal.clickSaveChanges());
    await sourceCommand(() => modal.waitForSaveComplete());
    await sourceCommand(() => modal.clickStep1Review());

    await sourceCommand(() => checkpoint(conceptText`the initial ${conceptLink(versioning.id, "generated version")} is saved`));
    return { modal, changesTab, versions, initialVersion };
  });

  await test.step(sections.steps.changeGenerationOptions, async () => {
    await sourceCommand(() => modal.openCustomizeSidebar());
    const customizeTab = new CustomizeTab(page, expect);
    await sourceCommand(() => customizeTab.generationOptions.disableBreadcrumbs());
    await sourceCommand(() => checkpoint(conceptText`breadcrumbs disabled for ${conceptLink(versioning.id, "successor")}`));
  });

  await test.step(sections.steps.reviewChangedOutput, async () => {
    await sourceCommand(() => changesTab.waitForRegenerationComplete());
    await sourceCommand(() => changesTab.expectBadgeVisible());
    await sourceCommand(() => modal.clickChangesTab());
    await sourceCommand(() => changesTab.expectOnlyModifiedFiles());
    await sourceCommand(() => changesTab.clickFirstHtmlFile());
    await sourceCommand(() => changesTab.fileDetails.ensureOnDiffTab());
    await sourceCommand(() => changesTab.fileDetails.clickCodeSubTab());
    await sourceCommand(() => changesTab.fileDetails.expectChangesHeader());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(versioning.id, "pending successor")} contains modified files`, { keyFrames: [customize, changesTabDoc] }));
  });

  const { predecessor, successor } = await test.step(sections.steps.createConnectedVersion, async () => {
    await sourceCommand(() => modal.openCreateNewVersionDialog());
    await sourceCommand(() => modal.createConnectedVersion("Breadcrumb-free reader version"));
    await sourceCommand(() => modal.expectVersionsTabActive());
    await sourceCommand(() => modal.expectVersionCreatedMessageHidden());

    const [predecessor, successor] = await sourceCommand(() => versions.waitForCount(2));
    expect(predecessor).toMatchObject({
      versionId: initialVersion.versionId,
      displayState: "frozen",
    });
    expect(successor).toMatchObject({
      displayState: "unsaved",
      notes: "Breadcrumb-free reader version",
    });

    await sourceCommand(() => modal.clickVersionsTab());
    await sourceCommand(() => expect(page.getByText("Frozen", { exact: true })).toBeVisible());
    await sourceCommand(() => expect(page.getByText("Unsaved", { exact: true })).toBeVisible());
    await sourceCommand(() => expect(page.getByText("Breadcrumb-free reader version", { exact: true })).toBeVisible());
    await sourceCommand(() => modal.expectCreateNewVersionDisabledForUnsavedVersion());
    await sourceCommand(() => modal.expectVersionCardsNewestFirst(successor.versionId, predecessor.versionId));
    await sourceCommand(() => expect(page.getByRole("heading", { name: "Compare generated files" })).toBeVisible());
    await sourceCommand(() => expect(page.getByText("modified", { exact: true }).first()).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(versioning.id, "connected successor")} created and compared`, { keyFrames: [versioning] }));
    return { predecessor, successor };
  });

  await test.step(sections.steps.unsavedSuccessorComparesPredecessorSSavedGeneration, async () => {
    await sourceCommand(() => modal.clickChangesTab());
    await sourceCommand(() => changesTab.expectComparisonBaseline("Compared with the saved generation of the previous version"));
    await sourceCommand(() => changesTab.expectOnlyModifiedFiles());
    await sourceCommand(() => changesTab.expectNoIdentityNotice());
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(versioning.id, "unsaved successor")} shows its differences from the frozen predecessor`));
  });

  await test.step(sections.steps.compareSharingOldNewVersions, async () => {
    await sourceCommand(() => modal.clickSaveChanges());
    await sourceCommand(() => modal.waitForSaveComplete());
    await sourceCommand(() => modal.expectShareVersionPurpose("publish"));
    await sourceCommand(() => modal.expectShareVersionSelected(successor.versionId, "v2"));
    await sourceCommand(() => modal.expectShareVersionOptionsNewestFirst(successor.versionId, predecessor.versionId));
    await sourceCommand(() => modal.selectShareVersion(predecessor.versionId));
    await sourceCommand(() => modal.expectOlderShareVersionWarning("v1", "v2"));
    await sourceCommand(() => checkpoint(conceptText`publish identifies the selected ${conceptLink(versioning.id, "generated version")} and warns before using an older one`, { keyFrames: [versioning] }));
  });

  await test.step(sections.steps.returnNewVersion, async () => {
    await sourceCommand(() => modal.selectShareVersion(successor.versionId));

    void bigBundle;
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(versioning.id, "connected successor")} is selected for sharing`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
