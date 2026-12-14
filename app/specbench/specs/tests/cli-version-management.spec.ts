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
import { conceptLink, frozenVersion, restoringFrozenVersion, scenarioSections, cli, versioning, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration } from "../../../concepts/index.js";
import { expect, test } from "../src/run/test-fixtures.js";
import { Bundle } from "../src/run/workflows.js";

interface VersionRecord {
  versionId: string;
  notes: string;
  localFilesState: "present" | "deleted";
  displayState: string;
}

interface VersionListResult {
  operation: "bundle.versions.list";
  slug: string;
  versions: VersionRecord[];
}

function findGeneratedHtmlFile(directory: string): string {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const candidate = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = findGeneratedHtmlFile(candidate);
      if (nested) return nested;
    } else if (entry.isFile() && entry.name.endsWith(".html")) {
      return candidate;
    }
  }
  return "";
}

test.use({ bundleMode: "single-file" });
test.use({ executionSurface: "cli" });
test.use({ recordVideo: false });

const name = linkedScenarioName(conceptText`${conceptLink(cli.id, "CLI")} manages ${conceptLink(versioning.id, "generated versions")} through create read update restore cancel and delete`);

const description = linkedScenarioDescription(conceptText`Create and save ${conceptLink(versioning.id, "generated versions")} through the ${conceptLink(cli.id, "CLI")}. Edit notes, cancel a temporary
successor, restore damaged frozen files, and delete local files while retaining version
history.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The initial ${conceptLink(bundleGeneration.id, "generation")} is saved.` },
  editVersionNotes: { type: 'test', text: conceptText`Edit ${conceptLink(versioning.id, "version")} notes.` },
  createCancelTemporarySuccessor: { type: 'test', text: conceptText`Create and cancel a ${conceptLink(versioning.id, "temporary successor")}.` },
  saveDurableSuccessor: { type: 'test', text: conceptText`Save a ${conceptLink(versioning.id, "durable successor")}.` },
  damageRestoreFrozenVersion: { type: 'test', text: conceptText`Damage and restore the frozen ${conceptLink(versioning.id, "version")}.` },
  deleteFrozenLocalFiles: { type: 'test', text: conceptText`Delete the ${conceptLink(frozenVersion.id, "frozen local files")}.` },
  checkVersionCommandHelp: { type: 'test', text: conceptText`Check ${conceptLink(versioning.id, "version")} command help.` },
});
const areas = scenarioAreas([bundleGeneration]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '8b742038-6302-4432-851c-241d7446a677' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  assertMeadowHomeState,
  meadowCli,
  testServer,
  checkpoint,
}) => {
  const { originalVersionId } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => meadowCli.runJson(["bundle", "nodes", Bundle.Big, "--scope", "all"], {
      artifactName: "capture-fixture-source-before-generation",
    }));
    const generated = await sourceCommand(() => meadowCli.runJson<{ versionId: string }>([
      "bundle", "generate", Bundle.Big,
    ], { artifactName: "versions-generate-initial" }));
    await sourceCommand(() => meadowCli.runJson([
      "bundle", "save-generation", Bundle.Big, "--version", generated.versionId,
    ], { artifactName: "versions-save-initial" }));
    const initial = await sourceCommand(() => meadowCli.runJson<VersionListResult>([
      "bundle", "versions", "list", Bundle.Big,
    ], { artifactName: "versions-list-initial" }));
    expect(initial).toMatchObject({ operation: "bundle.versions.list", slug: Bundle.Big });
    expect(initial.versions).toHaveLength(1);
    const originalVersionId = initial.versions[0].versionId;
    expect(originalVersionId).toBe(generated.versionId);

    await sourceCommand(() => checkpoint(conceptText`the initial ${conceptLink(bundleGeneration.id, "generation")} is saved`));
    return { originalVersionId };
  });

  await test.step(sections.steps.editVersionNotes, async () => {
    const updated = await sourceCommand(() => meadowCli.runJson<{ operation: string; notes: string }>([
      "bundle", "versions", "update", Bundle.Big, originalVersionId,
      "--notes", "Original CLI-managed generation",
    ], { artifactName: "versions-update-note" }));
    expect(updated).toMatchObject({
      operation: "bundle.versions.update",
      notes: "Original CLI-managed generation",
    });
    const original = await sourceCommand(() => meadowCli.runJson<{ operation: string; version: VersionRecord }>([
      "bundle", "versions", "get", Bundle.Big, originalVersionId,
    ], { artifactName: "versions-get-original" }));
    expect(original.version).toMatchObject({
      versionId: originalVersionId,
      notes: "Original CLI-managed generation",
      localFilesState: "present",
    });

    await sourceCommand(() => checkpoint(conceptText`${conceptLink(versioning.id, "version")} notes persist`));
  });

  await test.step(sections.steps.createCancelTemporarySuccessor, async () => {
    const firstSuccessor = await sourceCommand(() => meadowCli.runJson<{ operation: string; versionId: string }>([
      "bundle", "versions", "create", Bundle.Big,
      "--notes", "Disposable successor",
      "--confirm-no-changes",
    ], { artifactName: "versions-create-disposable" }));
    expect(firstSuccessor.operation).toBe("bundle.versions.create");
    expect(firstSuccessor.versionId).not.toBe(originalVersionId);
    const cancelled = await sourceCommand(() => meadowCli.runJson<{ operation: string; currentVersionId: string }>([
      "bundle", "versions", "cancel-current", Bundle.Big,
    ], { artifactName: "versions-cancel-current" }));
    expect(cancelled).toMatchObject({
      operation: "bundle.versions.cancel-current",
      currentVersionId: originalVersionId,
    });

    await sourceCommand(() => checkpoint(conceptText`cancellation restores the original ${conceptLink(versioning.id, "version")}`));
  });

  await test.step(sections.steps.saveDurableSuccessor, async () => {
    const successor = await sourceCommand(() => meadowCli.runJson<{ operation: string; versionId: string }>([
      "bundle", "versions", "create", Bundle.Big,
      "--notes", "Durable CLI successor",
      "--confirm-no-changes",
    ], { artifactName: "versions-create-successor" }));
    await sourceCommand(() => meadowCli.runJson([
      "bundle", "save-generation", Bundle.Big, "--version", successor.versionId,
    ], { artifactName: "versions-save-successor" }));

    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(versioning.id, "successor")} is saved`));
  });

  const { frozenVersionDirectory } = await test.step(sections.steps.damageRestoreFrozenVersion, async () => {
    const frozenVersionDirectory = path.join(
      testServer.configDir,
      "bundles",
      Bundle.Big,
      "html",
      "generated_bundle_versions",
      originalVersionId,
    );
    const frozenIndexPath = findGeneratedHtmlFile(frozenVersionDirectory);
    expect(frozenIndexPath).not.toBe("");
    // e2e-allow-raw-data: Retain the original frozen HTML bytes to prove repair restores them exactly.
    const frozenIndex = fs.readFileSync(frozenIndexPath, "utf8");
    // e2e-allow-raw-data: Inject accidental edits into frozen HTML to exercise integrity repair.
    fs.appendFileSync(frozenIndexPath, "\n<!-- simulated accidental edit -->\n", "utf8");
    const restored = await sourceCommand(() => meadowCli.runJson<{ operation: string; success: boolean }>([
      "bundle", "versions", "restore", Bundle.Big, originalVersionId,
    ], { artifactName: "versions-restore-frozen" }));
    expect(restored).toMatchObject({ operation: "bundle.versions.restore", success: true });
    // e2e-allow-raw-data: Repair must restore the exact original frozen HTML bytes.
    expect(fs.readFileSync(frozenIndexPath, "utf8")).toBe(frozenIndex);

    await sourceCommand(() => checkpoint(conceptText`${conceptLink(restoringFrozenVersion.id, "restoration")} recovers the original content`));
    return { frozenVersionDirectory };
  });

  await test.step(sections.steps.deleteFrozenLocalFiles, async () => {
    const deleted = await sourceCommand(() => meadowCli.runJson<{ operation: string; success: boolean }>([
      "bundle", "versions", "delete", Bundle.Big, originalVersionId,
    ], { artifactName: "versions-delete-frozen" }));
    expect(deleted).toMatchObject({ operation: "bundle.versions.delete", success: true });
    const tombstone = await sourceCommand(() => meadowCli.runJson<{ version: VersionRecord }>([
      "bundle", "versions", "get", Bundle.Big, originalVersionId,
    ], { artifactName: "versions-get-tombstone" }));
    expect(tombstone.version).toMatchObject({
      versionId: originalVersionId,
      localFilesState: "deleted",
      displayState: "locally-deleted",
    });
    expect(fs.existsSync(frozenVersionDirectory)).toBe(false);

    await sourceCommand(() => checkpoint(conceptText`local deletion retains ${conceptLink(versioning.id, "version")} history`));
  });

  await test.step(sections.steps.checkVersionCommandHelp, async () => {
    const help = await sourceCommand(() => meadowCli.run(
      ["bundle", "versions", "--help"],
      { artifactName: "versions-help" },
    ));
    expect(help).toContain("Create a new unsaved version");
    expect(help).toContain("cancel-current");
    expect(help).toContain("Local deletion never deletes publication records");
    void cli;
    void versioning;
    await sourceCommand(() => checkpoint(conceptText`help explains ${conceptLink(versioning.id, "version")} creation cancellation and deletion`));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
