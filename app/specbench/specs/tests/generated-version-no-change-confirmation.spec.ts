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

import { MeadowHomeFiles, GeneratedBundleVersions } from '../src/run/utils/index.js';
import { test, expect } from "../src/run/test-fixtures.js";
import { ChangesTab, PreviewPublishModal } from "../src/run/pages/index.js";
import { Bundle, Workflows } from "../src/run/workflows.js";
import { conceptLink, scenarioSections, versioning, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });
test.use({ serialGroup: "generated-bundle-versioning" });

const name = linkedScenarioName(conceptText`V07 L01 ${conceptLink(versioning.id, "generated version")} no-change creation requires confirmation and correlated logs`);

const description = linkedScenarioDescription(conceptText`Request another ${conceptLink(versioning.id, "version")} when generated files have not changed. Creation should require
explicit confirmation and produce a complete, correlated operation log.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The ${conceptLink(versioning.id, "saved version")} has no generated changes.` },
  requestAnotherVersion: { type: 'test', text: conceptText`Request another ${conceptLink(versioning.id, "version")}.` },
  confirmIntentionalDuplicate: { type: 'test', text: conceptText`Confirm the ${conceptLink(versioning.id, "intentional duplicate")}.` },
  checkRecordedVersionOperation: { type: 'test', text: conceptText`Check the recorded ${conceptLink(versioning.id, "version")} operation.` },
});
const areas = scenarioAreas([bundleGeneration]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'ec53dab3-2953-40e2-b863-b06d10357ea1' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
  testServer,
}) => {
  const { modal, versions, initialVersion } = await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    await sourceCommand(() => workflows.navigateToBigBundlePreview());

    const modal = new PreviewPublishModal(page, expect);
    const changesTab = new ChangesTab(page, expect);
    const versions = new GeneratedBundleVersions(page, expect, Bundle.Big);
    const initialVersion = await sourceCommand(() => versions.waitForOnlyVersion());

    await sourceCommand(() => modal.clickSaveChanges());
    await sourceCommand(() => modal.waitForSaveComplete());
    await sourceCommand(() => modal.clickStep1Review());
    await sourceCommand(() => modal.clickChangesTab());
    await sourceCommand(() => changesTab.expectNoChangedFiles());

    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(versioning.id, "saved version")} has no generated changes`));
    return { modal, versions, initialVersion };
  });

  await test.step(sections.steps.requestAnotherVersion, async () => {
    await sourceCommand(() => modal.openCreateNewVersionDialog());
    await sourceCommand(() => modal.expectReaderConnectionCopy());
    await sourceCommand(() => modal.expectNoChangeVersionConfirmationRequired());
    await sourceCommand(() => checkpoint(conceptText`no-change ${conceptLink(versioning.id, "version")} requires explicit confirmation`, { keyFrames: [versioning] }));
  });

  await test.step(sections.steps.confirmIntentionalDuplicate, async () => {
    await sourceCommand(() => modal.confirmNoChangeVersionCreation());
    await sourceCommand(() => modal.submitConfirmedNoChangeVersion("No-change checkpoint"));
    await sourceCommand(() => modal.expectVersionsTabActive());
    await sourceCommand(() => modal.expectVersionCreatedMessageHidden());

    const [predecessor, successor] = await sourceCommand(() => versions.waitForCount(2));
    expect(predecessor).toMatchObject({
      versionId: initialVersion.versionId,
      displayState: "frozen",
    });
    expect(successor).toMatchObject({
      displayState: "unsaved",
      notes: "No-change checkpoint",
    });

    await sourceCommand(() => expect(page.getByText("No-change checkpoint", { exact: true })).toBeVisible());
    await sourceCommand(() => expect(page.getByText("Unsaved", { exact: true })).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`confirmed no-change ${conceptLink(versioning.id, "version")} created`));
  });

  await test.step(sections.steps.checkRecordedVersionOperation, async () => {

    await sourceCommand(() => expect.poll(() => new MeadowHomeFiles(testServer.configDir).logText())
      .toMatch(/\[operation ([0-9a-f-]+)] \[version-create] Started[\s\S]*\[operation \1] \[version-create] Created version/));

    void bigBundle;
    await sourceCommand(() => checkpoint(conceptText`the confirmed duplicate ${conceptLink(versioning.id, "version")} has a complete operation log`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
