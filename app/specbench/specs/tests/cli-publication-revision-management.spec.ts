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

import { conceptLink, bundleSlug, scenarioSections, cli, publicationRevision, publishing, s3, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSharing } from "../../../concepts/index.js";
import { expect, test } from "../src/run/test-fixtures.js";
import { Bundle } from "../src/run/workflows.js";

const PROVIDER_ID = "S3PublishingProvider";

interface Revision {
  publicationRevisionId: string;
  generatedVersionId: string;
  publishSlug: string;
  readerConnectionToPredecessor: string;
  predecessorCleanupPolicy: string;
  remoteState: string;
}

interface PublicationListResult {
  operation: "bundle.publications.list";
  providerId: string;
  state: {
    providerInstanceId: string | null;
    currentRevisionId: string | null;
    pendingRevisionId: string | null;
    revisions: Revision[];
  };
}

test.use({ bundleMode: "single-file" });
test.use({ executionSurface: "cli" });
test.use({ recordVideo: false });

const name = linkedScenarioName(conceptText`${conceptLink(cli.id, "CLI")} manages S3 ${conceptLink(publicationRevision.id, "publication revisions")} including a same-generation slug change`);

const description = linkedScenarioDescription(conceptText`${conceptLink(publishing.id, "Publish")} a saved generation to S3, then plan, cancel, and publish it under a new ${conceptLink(bundleSlug.id, "slug")}.
Check reader connections, predecessor cleanup, and repeatable deletion with retained
history.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The initial generation is ready for ${conceptLink(s3.id, "S3")}.` },
  publishFirstRevision: { type: 'test', text: conceptText`Publish the first ${conceptLink(publicationRevision.id, "publication revision")}.` },
  planNewPublicationSlug: { type: 'test', text: conceptText`Plan a new publication ${conceptLink(bundleSlug.id, "slug")}.` },
  cancelPendingRevision: { type: 'test', text: conceptText`Cancel the pending ${conceptLink(publicationRevision.id, "publication revision")}.` },
  planSuccessorAgain: { type: 'test', text: conceptText`Plan the ${conceptLink(publicationRevision.id, "successor")} again.` },
  changeReaderCleanupChoices: { type: 'test', text: conceptText`Change ${conceptLink(publicationRevision.id, "reader connections")} and cleanup choices.` },
  publishPredecessorCleanup: { type: 'test', text: conceptText`${conceptLink(publishing.id, "Publish")} with predecessor cleanup.` },
  deleteCurrentPublication: { type: 'test', text: conceptText`Delete the current ${conceptLink(publishing.id, "publication")}.` },
  checkPublicationCommandHelp: { type: 'test', text: conceptText`Check ${conceptLink(publishing.id, "publication")} command help.` },
});
const areas = scenarioAreas([bundleSharing], { subAreas: [publicationRevision, publishing] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '6f66d070-98df-4b44-b9cc-464f88a4ff60' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  meadowCli,
  minioS3,
  skipMeadowHomeStateCheck,
  testServer,
  checkpoint,
}) => {
  const { versionId, firstSlug, secondSlug } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => testServer.activateS3Provider());
    const providers = await sourceCommand(() => meadowCli.runJson<{
      operation: string;
      providers: Array<{ manifest: { id: string }; isActive: boolean }>;
    }>(["providers", "list"], { artifactName: "publication-providers-list" }));
    expect(providers.operation).toBe("providers.list");
    expect(providers.providers).toContainEqual(expect.objectContaining({
      manifest: expect.objectContaining({ id: PROVIDER_ID }),
      isActive: true,
    }));

    await sourceCommand(() => meadowCli.runJson(["bundle", "nodes", Bundle.Big, "--scope", "all"], {
      artifactName: "capture-fixture-source-before-generation",
    }));
    const generated = await sourceCommand(() => meadowCli.runJson<{ versionId: string }>([
      "bundle", "generate", Bundle.Big,
    ], { artifactName: "publication-generate-initial" }));
    await sourceCommand(() => meadowCli.runJson([
      "bundle", "save-generation", Bundle.Big, "--version", generated.versionId,
    ], { artifactName: "publication-save-initial" }));
    const versions = await sourceCommand(() => meadowCli.runJson<{ versions: Array<{ versionId: string }> }>([
      "bundle", "versions", "list", Bundle.Big,
    ], { artifactName: "publication-versions-list" }));
    const versionId = versions.versions[0].versionId;
    expect(versionId).toBe(generated.versionId);
    const firstSlug = `${Bundle.Big}-cli-s3`;
    const secondSlug = `${firstSlug}-moved`;

    await sourceCommand(() => checkpoint(conceptText`the initial generation is ready for ${conceptLink(s3.id, "S3")}`));
    return { versionId, firstSlug, secondSlug };
  });

  const { initialRevisionId } = await test.step(sections.steps.publishFirstRevision, async () => {
    const configured = await sourceCommand(() => meadowCli.runJson<{ operation: string; publishSlug: string }>([
      "bundle", "publications", "configure", Bundle.Big,
      "--provider", PROVIDER_ID,
      "--slug", firstSlug,
    ], { artifactName: "publication-configure-initial-slug" }));
    expect(configured).toMatchObject({
      operation: "bundle.publications.configure",
      publishSlug: firstSlug,
    });
    const firstPublish = await sourceCommand(() => meadowCli.runJson<{ provider: { id: string }; url: string }>([
      "bundle", "publish", Bundle.Big,
      "--version", versionId,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-publish-initial" }));
    expect(firstPublish.provider.id).toBe(PROVIDER_ID);
    expect(firstPublish.url).toContain(`${firstSlug}-${versionId}`);

    const initialState = await sourceCommand(() => meadowCli.runJson<PublicationListResult>([
      "bundle", "publications", "list", Bundle.Big,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-list-initial" }));
    expect(initialState.state.revisions).toHaveLength(1);
    const initialRevisionId = initialState.state.revisions[0].publicationRevisionId;
    await sourceCommand(() => checkpoint(conceptText`the first S3 ${conceptLink(publicationRevision.id, "publication revision")} is published`));
    return { initialRevisionId };
  });

  const { pendingRevisionId } = await test.step(sections.steps.planNewPublicationSlug, async () => {
    await sourceCommand(() => meadowCli.runJson([
      "bundle", "publications", "configure", Bundle.Big,
      "--provider", PROVIDER_ID,
      "--slug", secondSlug,
      "--version", versionId,
      "--readers", "connected",
      "--predecessor-files", "delete-after-success",
    ], { artifactName: "publication-configure-successor-slug" }));
    const planned = await sourceCommand(() => meadowCli.runJson<PublicationListResult>([
      "bundle", "publications", "list", Bundle.Big,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-list-pending" }));
    const pendingRevisionId = planned.state.pendingRevisionId!;
    expect(planned.state.revisions).toHaveLength(2);
    expect(planned.state.revisions.find(revision => revision.publicationRevisionId === pendingRevisionId)).toMatchObject({
      generatedVersionId: versionId,
      publishSlug: secondSlug,
      readerConnectionToPredecessor: "connected",
      predecessorCleanupPolicy: "delete-after-success",
      remoteState: "pending",
    });

    await sourceCommand(() => checkpoint(conceptText`the pending ${conceptLink(publicationRevision.id, "publication revision")} connects readers and schedules cleanup`));
    return { pendingRevisionId };
  });

  await test.step(sections.steps.cancelPendingRevision, async () => {
    const cancelled = await sourceCommand(() => meadowCli.runJson<{ operation: string; publishSlug: string }>([
      "bundle", "publications", "cancel", Bundle.Big, pendingRevisionId,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-cancel-pending" }));
    expect(cancelled).toMatchObject({
      operation: "bundle.publications.cancel",
      publishSlug: firstSlug,
    });
    const afterCancellation = await sourceCommand(() => meadowCli.runJson<PublicationListResult>([
      "bundle", "publications", "list", Bundle.Big,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-list-after-cancel" }));
    expect(afterCancellation.state.pendingRevisionId).toBeNull();
    expect(afterCancellation.state.revisions).toHaveLength(1);
    await sourceCommand(() => checkpoint(conceptText`cancellation restores the original publication ${conceptLink(bundleSlug.id, "slug")}`));
  });

  const { replannedRevisionId } = await test.step(sections.steps.planSuccessorAgain, async () => {
    await sourceCommand(() => meadowCli.runJson([
      "bundle", "publications", "configure", Bundle.Big,
      "--provider", PROVIDER_ID,
      "--slug", secondSlug,
      "--version", versionId,
      "--readers", "connected",
      "--predecessor-files", "delete-after-success",
    ], { artifactName: "publication-reconfigure-successor-slug" }));
    const replanned = await sourceCommand(() => meadowCli.runJson<PublicationListResult>([
      "bundle", "publications", "list", Bundle.Big,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-list-replanned" }));
    const replannedRevisionId = replanned.state.pendingRevisionId!;

    await sourceCommand(() => checkpoint(conceptText`a replacement pending ${conceptLink(publicationRevision.id, "publication revision")} is ready`));
    return { replannedRevisionId };
  });

  await test.step(sections.steps.changeReaderCleanupChoices, async () => {
    const updatedPlan = await sourceCommand(() => meadowCli.runJson<{ pendingRevisionId: string }>([
      "bundle", "publications", "plan", Bundle.Big,
      "--provider", PROVIDER_ID,
      "--version", versionId,
      "--readers", "disconnected",
      "--predecessor-files", "keep",
    ], { artifactName: "publication-update-pending" }));
    expect(updatedPlan.pendingRevisionId).toBe(replannedRevisionId);
    const pendingRecord = await sourceCommand(() => meadowCli.runJson<{ revision: Revision }>([
      "bundle", "publications", "get", Bundle.Big, replannedRevisionId,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-get-updated-pending" }));
    expect(pendingRecord.revision).toMatchObject({
      readerConnectionToPredecessor: "disconnected",
      predecessorCleanupPolicy: "keep",
    });
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(publicationRevision.id, "reader connection")} and cleanup choices update independently`));
  });

  await test.step(sections.steps.publishPredecessorCleanup, async () => {
    await sourceCommand(() => meadowCli.runJson([
      "bundle", "publications", "plan", Bundle.Big,
      "--provider", PROVIDER_ID,
      "--version", versionId,
      "--readers", "connected",
      "--predecessor-files", "delete-after-success",
    ], { artifactName: "publication-restore-cleanup-plan" }));
    await sourceCommand(() => meadowCli.runJson([
      "bundle", "publish", Bundle.Big,
      "--version", versionId,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-publish-successor" }));

    const published = await sourceCommand(() => meadowCli.runJson<PublicationListResult>([
      "bundle", "publications", "list", Bundle.Big,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-list-after-successor" }));
    expect(published.state.currentRevisionId).toBe(replannedRevisionId);
    expect(published.state.pendingRevisionId).toBeNull();
    expect(published.state.revisions.find(revision => revision.publicationRevisionId === initialRevisionId)?.remoteState).toBe("deleted");
    expect(published.state.revisions.find(revision => revision.publicationRevisionId === replannedRevisionId)?.remoteState).toBe("present");
    await sourceCommand(() => minioS3.expectEmpty(`${firstSlug}-${versionId}/`));
    await sourceCommand(() => minioS3.expectHasHtmlFiles(`${secondSlug}-${versionId}/`));

    await sourceCommand(() => checkpoint(conceptText`the successor is ${conceptLink(publishing.id, "published")} and predecessor files are removed`));
  });

  await test.step(sections.steps.deleteCurrentPublication, async () => {
    const deleted = await sourceCommand(() => meadowCli.runJson<{ operation: string; alreadyAbsent: boolean }>([
      "bundle", "publications", "delete", Bundle.Big, replannedRevisionId,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-delete-current" }));
    expect(deleted).toMatchObject({ operation: "bundle.publications.delete", alreadyAbsent: false });
    const retriedDelete = await sourceCommand(() => meadowCli.runJson<{ alreadyAbsent: boolean }>([
      "bundle", "publications", "delete", Bundle.Big, replannedRevisionId,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-delete-current-retry" }));
    expect(retriedDelete.alreadyAbsent).toBe(true);
    const deletedRecord = await sourceCommand(() => meadowCli.runJson<{ revision: Revision }>([
      "bundle", "publications", "get", Bundle.Big, replannedRevisionId,
      "--provider", PROVIDER_ID,
    ], { artifactName: "publication-get-deleted" }));
    expect(deletedRecord.revision.remoteState).toBe("deleted");
    await sourceCommand(() => minioS3.expectEmpty(`${secondSlug}-${versionId}/`));

    await sourceCommand(() => checkpoint(conceptText`repeated deletion retains the deleted ${conceptLink(publicationRevision.id, "publication revision")} record`));
  });

  await test.step(sections.steps.checkPublicationCommandHelp, async () => {
    const help = await sourceCommand(() => meadowCli.run(
      ["bundle", "publications", "--help"],
      { artifactName: "publication-help" },
    ));
    expect(help).toContain("--readers <connected|disconnected>");
    expect(help).toContain("retains its deleted history record");
    void cli;
    void publicationRevision;
    void publishing;
    void s3;
    await sourceCommand(() => checkpoint(conceptText`help explains ${conceptLink(publicationRevision.id, "reader connections")} and retained history`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
