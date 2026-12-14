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

import fs from "fs";
import path from "path";
import { test, expect } from "../src/run/test-fixtures.js";
import { PreviewPublishModal } from "../src/run/pages/index.js";
import { Bundle, Workflows } from "../src/run/workflows.js";
import { conceptLink, htmlGeneration, frozenVersion, versioning, scenarioSections, localExport, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSharing } from '../../../concepts/index.js';

test.use({ bundleMode: "single-file" });

function recursiveFiles(directory: string): string[] {
  return fs.readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter(relativePath => fs.statSync(path.join(directory, relativePath)).isFile());
}

const name = linkedScenarioName(conceptText`D01 E01 E02 E03 selected and All Versions ${conceptLink(localExport.id, "exports")} enforce saved and tombstone boundaries`);

const description = linkedScenarioDescription(conceptText`${conceptLink(localExport.id, "Export")} one saved version and then all versions. Dirty current files should block their
own export, while deleted local versions should remain in the inventory without
misleading output folders.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(localExport.id, "Local export")} offers the selected saved version and All Versions.` },
  exportSelectedVersions: { type: 'test', text: conceptText`${conceptLink(localExport.id, "Export")} the selected versions.` },
  modifyCurrentGeneratedFiles: { type: 'test', text: conceptText`Modify the current ${conceptLink(htmlGeneration.id, "generated files")}.` },
  restoreCurrentFilesDeleteFrozenVersion: { type: 'test', text: conceptText`Restore current files and delete the ${conceptLink(frozenVersion.id, "frozen version")}.` },
});
const areas = scenarioAreas([bundleSharing], { subAreas: [localExport] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '88cdda07-2ad1-4f28-9a3b-ed7ef17a4275' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  artifactDir,
  checkpoint,
  skipMeadowHomeStateCheck,
  testServer,
}) => {
  const { bundleApi, firstVersionId, secondVersionId, modal } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundleShareTab());
    const bundleApi = `/api/bundles/${encodeURIComponent(Bundle.Big)}`;

    const firstState = await sourceCommand(() => page.request.get(`${bundleApi}/review/versions`));
    const firstVersionId = ((await sourceCommand(() => firstState.json())) as { versions: Array<{ versionId: string }> }).versions[0].versionId;
    const createResponse = await sourceCommand(() => page.request.post(`${bundleApi}/generation/versions`, {
      data: {
        notes: "private editorial note that must never be exported",
        confirmedNoGeneratedChanges: true,
      },
    }));
    expect(createResponse.ok()).toBe(true);
    const secondVersionId = ((await sourceCommand(() => createResponse.json())) as { versionId: string }).versionId;
    const saveResponse = await sourceCommand(() => page.request.get(`${bundleApi}/review/save-changes`));
    expect(saveResponse.ok()).toBe(true);

    // Reopen the modal so the common selector and Local Export tab see both versions.
    await sourceCommand(() => wf.navigateToBigBundleShareTab());
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => page.getByRole("button", { name: "Local Export" }).click());
    await sourceCommand(() => expect(page.getByText("All Versions (Rendered Bundle only)", { exact: true })).toBeVisible());
    await sourceCommand(() => modal.expectShareVersionPurpose("export"));
    await sourceCommand(() => modal.expectShareVersionSelected(secondVersionId));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(localExport.id, "local export")} offers the selected saved version and All Versions`));
    return { bundleApi, firstVersionId, secondVersionId, modal };
  });

  const { exportTo } = await test.step(sections.steps.exportSelectedVersions, async () => {
    const exportTo = async (destinationPath: string, body: Record<string, unknown>) => {
      fs.mkdirSync(destinationPath, { recursive: true });
      return page.request.post(`${bundleApi}/sharing/copy-to-directory`, {
        data: { sourceType: "html", destinationPath, ...body },
      });
    };

    const selectedDirectory = path.join(artifactDir, "selected-version-export");
    const selectedResponse = await sourceCommand(() => exportTo(selectedDirectory, { versionId: firstVersionId }));
    expect(selectedResponse.ok(), `${selectedResponse.status()} ${await selectedResponse.text()}`).toBe(true);
    expect(recursiveFiles(selectedDirectory).some(file => file.endsWith(".html"))).toBe(true);
    expect(fs.existsSync(path.join(selectedDirectory, `${Bundle.Big}-${firstVersionId}`))).toBe(false);

    const allDirectory = path.join(artifactDir, "all-versions-export");
    const allResponse = await sourceCommand(() => exportTo(allDirectory, { allVersions: true }));
    expect(allResponse.ok(), `${allResponse.status()} ${await allResponse.text()}`).toBe(true);
    expect(fs.existsSync(path.join(allDirectory, `${Bundle.Big}-${firstVersionId}`))).toBe(true);
    expect(fs.existsSync(path.join(allDirectory, `${Bundle.Big}-${secondVersionId}`))).toBe(true);
    const allManifestPath = path.join(allDirectory, `${Bundle.Big}-versions.json`);
    // e2e-allow-raw-data: Inspect exported manifest bytes to prove private notes and local paths do not leak.
    const allManifestText = fs.readFileSync(allManifestPath, "utf8");
    expect(allManifestText).not.toContain("private editorial note");
    expect(allManifestText).not.toContain(testServer.sourceGraphsDir);

    await sourceCommand(() => checkpoint(conceptText`selected and all-version ${conceptLink(localExport.id, "exports")} contain only shareable data`, { keyFrames: [localExport] }));
    return { exportTo };
  });

  const { currentHtmlPath, savedBytes } = await test.step(sections.steps.modifyCurrentGeneratedFiles, async () => {
    const currentDirectory = path.join(
      testServer.configDir,
      "bundles",
      Bundle.Big,
      "html",
      "generated_bundle_versions",
      secondVersionId,
    );
    const currentHtml = recursiveFiles(currentDirectory).find(file => file.endsWith(".html"));
    expect(currentHtml).toBeTruthy();
    const currentHtmlPath = path.join(currentDirectory, currentHtml!);
    // e2e-allow-raw-data: Retain exact current HTML bytes for restoration after deliberate corruption.
    const savedBytes = fs.readFileSync(currentHtmlPath);
    // e2e-allow-raw-data: Dirty generated HTML is the input to the export refusal contract.
    fs.appendFileSync(currentHtmlPath, "\n<!-- dirty current -->\n");

    expect((await sourceCommand(() => exportTo(path.join(artifactDir, "dirty-current-export"), { versionId: secondVersionId }))).status()).toBe(409);
    expect((await sourceCommand(() => exportTo(path.join(artifactDir, "dirty-all-export"), { allVersions: true }))).status()).toBe(409);
    expect((await sourceCommand(() => exportTo(path.join(artifactDir, "frozen-while-current-dirty"), { versionId: firstVersionId }))).ok()).toBe(true);

    await sourceCommand(() => checkpoint(conceptText`dirty current files block their ${conceptLink(localExport.id, "export")} while frozen files remain exportable`));
    return { currentHtmlPath, savedBytes };
  });

  await test.step(sections.steps.restoreCurrentFilesDeleteFrozenVersion, async () => {
    // e2e-allow-raw-data: Restore the deliberately dirtied HTML before testing tombstone export.
    fs.writeFileSync(currentHtmlPath, savedBytes);
    const deleteLocalResponse = await sourceCommand(() => page.request.delete(`${bundleApi}/review/versions/${firstVersionId}`));
    expect(deleteLocalResponse.ok()).toBe(true);
    const tombstoneDirectory = path.join(artifactDir, "all-versions-with-tombstone");
    expect((await sourceCommand(() => exportTo(tombstoneDirectory, { allVersions: true }))).ok()).toBe(true);
    // e2e-allow-raw-data: Inspect the public exported version manifest after deletion, outside Meadow Home.
    const tombstoneManifest = JSON.parse(
      fs.readFileSync(path.join(tombstoneDirectory, `${Bundle.Big}-versions.json`), "utf8"),
    ) as { versions: Array<{ versionId: string; localFilesState: string }> };
    expect(tombstoneManifest.versions).toContainEqual({ versionId: firstVersionId, localFilesState: "deleted" });
    expect(fs.existsSync(path.join(tombstoneDirectory, `${Bundle.Big}-${firstVersionId}`))).toBe(false);
    expect(fs.existsSync(path.join(tombstoneDirectory, `${Bundle.Big}-${secondVersionId}`))).toBe(true);

    await sourceCommand(() => modal.clickStep1Review());
    await sourceCommand(() => modal.clickVersionsTab());
    await sourceCommand(() => expect(page.getByText("Locally Deleted", { exact: true })).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`local tombstone retained in ${conceptLink(versioning.id, "version")} history`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
