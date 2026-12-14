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

import {
  E2E_S3_ACCESS_KEY_ID,
  E2E_S3_SECRET_ACCESS_KEY,
  test,
  expect,
} from "../src/run/test-fixtures.js";

import { MeadowHomeFiles } from '../src/run/utils/index.js';
import path from "path";
import { PreviewPublishModal, PublishToS3Tab, PublishedBundlePage } from "../src/run/pages/index.js";
import { Workflows, Bundle } from "../src/run/workflows.js";
import { conceptLink, newerVersionLink, bundleSlug, generationRecord, publicationRevision, scenarioSections, publishing, s3, deletion, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSharing } from "../../../concepts/index.js";
import { smallBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`R02 R04 R05 R06 R07 R08 P02 P06 D02 L01 ${conceptLink(s3.id, "S3")} version ${conceptLink(publishing.id, "publication")} and reader awareness lifecycle`);

const description = linkedScenarioDescription(conceptText`${conceptLink(publishing.id, "Publish")} successive generated versions to ${conceptLink(s3.id, "S3")} with different reader connections and
cleanup choices. Check version links, remote files, publication history, and deletion
behavior.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Swap the active provider to S3PublishingProvider before the frontend fetches /api/sharing/${conceptLink(publishing.id, "publishing")}-providers.` },
  choosePublicationSlug: { type: 'test', text: conceptText`Choose a publication ${conceptLink(bundleSlug.id, "slug")}.` },
  publishS3: { type: 'test', text: conceptText`Publish to ${conceptLink(s3.id, "S3")}.` },
  inspectBrowsePublication: { type: 'test', text: conceptText`Inspect and browse the ${conceptLink(publishing.id, "publication")}.` },
  sameSavedGenerationAtSameAddressRemains: { type: 'test', text: conceptText`The same ${conceptLink(generationRecord.id, "saved generation")} at the same address remains one revision.` },
  keepMeadowPageOpenWhileCheckingPublished: { type: 'test', text: conceptText`Keep the Meadow page open while checking the ${conceptLink(publishing.id, "published")} site. Navigating the only app page away correctly closes its browser-session heartbeat, which would make the later authenticated API setup depend on close-grace timing rather than the publication behavior under test.` },
  publishConnectedSuccessor: { type: 'test', text: conceptText`${conceptLink(publishing.id, "Publish")} a connected successor.` },
  checkSuccessorRouteMappingRemoveStableIdentity: { type: 'test', text: conceptText`Move the matching page in the route index and check that the ${conceptLink(newerVersionLink.id, "Newer Version Link")} follows it.` },
  removeMatchingSuccessorPage: { type: 'test', text: conceptText`Remove the page mapping and check that the ${conceptLink(newerVersionLink.id, "Newer Version Link")} opens the newer bundle’s entry page.` },
  deleteSuccessorPublication: { type: 'test', text: conceptText`Delete the successor ${conceptLink(publishing.id, "publication")}.` },
  lookupFailuresAreDeliberatelySilentRecoverWhen: { type: 'test', text: conceptText`Check that an unreadable successor manifest leaves the older page without a ${conceptLink(newerVersionLink.id, "Newer Version Link")}.` },
  publishedButDisconnectedThirdVersionMustNot: { type: 'test', text: conceptText`Publish a disconnected third ${conceptLink(publicationRevision.id, "publication revision")} and check that the second offers no ${conceptLink(newerVersionLink.id, "Newer Version Link")}.` },
  returnAppExerciseSettingsDeletePublishedFlow: { type: 'test', text: conceptText`Return to the app to exercise the Settings → Delete ${conceptLink(publishing.id, "Published")} flow.` },
  confirmRemoteDeletion: { type: 'test', text: conceptText`Confirm remote ${conceptLink(deletion.id, "deletion")}.` },
  checkRetainedHistory: { type: 'test', text: conceptText`Check the ${conceptLink(publicationRevision.id, "retained history")}.` },
});
const areas = scenarioAreas([bundleSharing], { subAreas: [publishing, deletion] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'f133eb45-0c07-4621-bf2a-b753ee1038b7' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
  addKeyFrame,
  artifactDir,
  minioS3,
  testServer,
}) => {
  const { wf, publishPage } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => testServer.activateS3Provider());

    const wf = new Workflows(page, expect);
    // The lifecycle needs stable page identity, not a large publication. Keep
    // every revision and restorable checkpoint inexpensive under parallel load.
    await sourceCommand(() => wf.navigateToSmallBundleShareTab());

    const publishPage = new PublishToS3Tab(page, expect);
    await sourceCommand(() => publishPage.expectVisible());

    await sourceCommand(() => expect(page.getByTestId('s3-config-summary')).toContainText('credentials saved'));
    await sourceCommand(() => page.getByTestId('s3-config-toggle').click());
    await sourceCommand(() => expect(page.getByTestId('s3-access-key-id')).toHaveValue('••••••••'));
    await sourceCommand(() => expect(page.getByTestId('s3-secret-access-key')).toHaveValue('••••••••••••••••'));
    await sourceCommand(() => expect(page.getByText(/saved values cannot be shown/i)).toBeVisible());
    expect(await sourceCommand(() => page.content())).not.toContain(E2E_S3_ACCESS_KEY_ID);
    expect(await sourceCommand(() => page.content())).not.toContain(E2E_S3_SECRET_ACCESS_KEY);
    await sourceCommand(() => checkpoint(conceptText`saved ${conceptLink(s3.id, "S3")} credentials represented only by presence`));
    return { wf, publishPage };
  });

  const { publishSlug } = await test.step(sections.steps.choosePublicationSlug, async () => {
    await sourceCommand(() => page.getByTestId('s3-secret-access-key').scrollIntoViewIfNeeded());
    await sourceCommand(() => addKeyFrame(s3));
    await sourceCommand(() => page.getByTestId('s3-config-toggle').click());

    const publishSlug = `${Bundle.Small}-s3`;
    await sourceCommand(() => publishPage.setPublishSlug(publishSlug));
    await sourceCommand(() => checkpoint(conceptText`S3 publish ${conceptLink(bundleSlug.id, "slug")} saved`));
    return { publishSlug };
  });

  const { publishedUrl } = await test.step(sections.steps.publishS3, async () => {
    await sourceCommand(() => minioS3.expectEmpty(`${publishSlug}-`));

    await sourceCommand(() => publishPage.clickPublish());
    const publishedUrl = await sourceCommand(() => publishPage.expectPublishSuccess());
    await sourceCommand(() => publishPage.expectNoError());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(s3.id, "S3")} publish succeeded`, { keyFrames: [publishing, s3] }));
    return { publishedUrl };
  });

  const { versionId, versionNamespace, successorManifestKey } = await test.step(sections.steps.inspectBrowsePublication, async () => {
    expect(publishedUrl.startsWith("http://localhost")).toBe(true);
    const versionMatch = publishedUrl.match(new RegExp(`/${publishSlug}-(v[A-Za-z0-9]{6})/`));
    expect(versionMatch).not.toBeNull();
    const versionId = versionMatch![1];
    const versionNamespace = `${publishSlug}-${versionId}`;

    await sourceCommand(() => minioS3.expectHasFiles(`${versionNamespace}/`));
    await sourceCommand(() => minioS3.expectHasHtmlFiles(`${versionNamespace}/`));
    const successorManifestKey = `${publishSlug}-versions.json`;
    expect(await sourceCommand(() => minioS3.listKeys(successorManifestKey))).toEqual([successorManifestKey]);
    expect(await sourceCommand(() => minioS3.successorManifest(successorManifestKey))).toEqual({
      schemaVersion: 1,
      successors: {},
    });
    return { versionId, versionNamespace, successorManifestKey };
  });

  const { providerApi } = await test.step(sections.steps.sameSavedGenerationAtSameAddressRemains, async () => {
    await sourceCommand(() => publishPage.expectPublishButtonLabel("Republish"));
    await sourceCommand(() => publishPage.clickPublish());
    expect(await sourceCommand(() => publishPage.expectPublishSuccess())).toBe(publishedUrl);
    const providerApi = `/api/sharing/publishing-providers/S3PublishingProvider/bundles/${encodeURIComponent(Bundle.Small)}`;
    const publicationStateResponse = await sourceCommand(() => page.request.get(`${providerApi}/publication-state?versionId=${versionId}`));
    expect(publicationStateResponse.ok()).toBe(true);
    const publicationState = await sourceCommand(() => publicationStateResponse.json()) as {
      status: { kind: string };
      revisions: Array<{ generatedVersionId: string; publishSlug: string; remoteState: string }>;
    };
    expect(publicationState.status.kind).toBe("published-current");
    expect(publicationState.revisions).toEqual([
      expect.objectContaining({ generatedVersionId: versionId, publishSlug, remoteState: "present" }),
    ]);

    const changedPublishSlug = `${publishSlug}-changed`;
    const changedDestinationResponse = await sourceCommand(() => page.request.put(`${providerApi}/provider-config`, {
      data: {
        publishSlug: changedPublishSlug,
        readerConnectionToPredecessor: "connected",
        predecessorCleanupPolicy: "keep",
      },
    }));
    expect(changedDestinationResponse.ok()).toBe(true);
    const plannedSlugState = await sourceCommand(async () => (await page.request.get(`${providerApi}/publication-state?versionId=${versionId}`)).json()) as {
      pendingRevisionId: string;
      revisions: Array<{ publicationRevisionId: string; generatedVersionId: string; publishSlug: string; remoteState: string }>;
    };
    expect(plannedSlugState.revisions.find(revision => revision.publicationRevisionId === plannedSlugState.pendingRevisionId))
      .toMatchObject({ generatedVersionId: versionId, publishSlug: changedPublishSlug, remoteState: "pending" });
    expect((await sourceCommand(() => page.request.put(`${providerApi}/provider-config`, {
      data: {
        publishSlug,
        readerConnectionToPredecessor: "connected",
        predecessorCleanupPolicy: "keep",
      },
    }))).ok()).toBe(true);
    return { providerApi };
  });

  const { readerPage, publishedBundle } = await test.step(sections.steps.keepMeadowPageOpenWhileCheckingPublished, async () => {
    const readerPage = await sourceCommand(() => page.context().newPage());
    const publishedBundle = new PublishedBundlePage(readerPage, expect);
    await sourceCommand(() => publishedBundle.goto(publishedUrl));
    await sourceCommand(() => publishedBundle.expectMainHeadingVisible());
    await sourceCommand(() => publishedBundle.expectNoNewerVersionNotice());
    await sourceCommand(() => checkpoint(conceptText`browsed ${conceptLink(s3.id, "S3")}-published bundle`));
    return { readerPage, publishedBundle };
  });

  const { successorVersionId, successorUrl, successorNamespace, successorManifest } = await test.step(sections.steps.publishConnectedSuccessor, async () => {
    const createSuccessorResponse = await sourceCommand(() => page.request.post(
      `/api/bundles/${encodeURIComponent(Bundle.Small)}/generation/versions`,
      { data: { notes: "Connected reader successor", confirmedNoGeneratedChanges: true } },
    ));
    expect(createSuccessorResponse.ok()).toBe(true);
    const successorVersionId = (await sourceCommand(() => createSuccessorResponse.json()) as { versionId: string }).versionId;
    const saveSuccessorResponse = await sourceCommand(() => page.request.get(`/api/bundles/${encodeURIComponent(Bundle.Small)}/review/save-changes`));
    expect(saveSuccessorResponse.ok()).toBe(true);
    const publishSuccessorResponse = await sourceCommand(() => page.request.post(`${providerApi}/publish`, {
      data: { versionId: successorVersionId },
    }));
    expect(publishSuccessorResponse.ok()).toBe(true);
    const successorUrl = (await sourceCommand(() => publishSuccessorResponse.json()) as { publishedUrl: string }).publishedUrl;
    const successorNamespace = `${publishSlug}-${successorVersionId}`;
    await sourceCommand(() => minioS3.expectHasHtmlFiles(`${successorNamespace}/`));
    const successorManifest = await sourceCommand(() => minioS3.successorManifest(successorManifestKey)) as {
      successors: Record<string, { versionId: string; versionRoot: string; entryPath: string }>;
    };
    expect(successorManifest.successors[versionId]).toMatchObject({
      versionId: successorVersionId,
      versionRoot: successorNamespace,
    });

    await sourceCommand(() => publishedBundle.goto(publishedUrl));
    await sourceCommand(() => publishedBundle.expectNewerPageLink(successorUrl));
    await sourceCommand(() => checkpoint(conceptText`The older page offers a ${conceptLink(newerVersionLink.id, "Newer Version Link")} to the connected ${conceptLink(publicationRevision.id, "publication revision")}.`));
    return { successorVersionId, successorUrl, successorNamespace, successorManifest };
  });

  const { successorRouteKey, routeIndex } = await test.step(sections.steps.checkSuccessorRouteMappingRemoveStableIdentity, async () => {
    const successorRouteKey = (await sourceCommand(() => minioS3.listKeys(`${successorNamespace}/_mw_assets/versioning/routes.`)))[0];
    expect(successorRouteKey).toBeTruthy();
    const routeIndex = await sourceCommand(() => minioS3.readerRouteIndex(successorRouteKey)) as {
      schemaVersion: 1;
      entryPath: string;
      routesByBundleNodeId: Record<string, string>;
      generatedPagePaths: string[];
    };
    const stableEntry = Object.entries(routeIndex.routesByBundleNodeId)
      .find(([, generatedPath]) => generatedPath === routeIndex.entryPath);
    expect(stableEntry).toBeTruthy();
    const movedPath = "moved-reader-entry.html";
    await sourceCommand(async () => minioS3.putObjectContent(
      `${successorNamespace}/${movedPath}`,
      await minioS3.getObjectContent(`${successorNamespace}/${routeIndex.entryPath}`),
      "text/html",
    ));
    await sourceCommand(() => minioS3.putObjectContent(successorRouteKey, JSON.stringify({
      ...routeIndex,
      routesByBundleNodeId: {
        ...routeIndex.routesByBundleNodeId,
        [stableEntry![0]]: movedPath,
      },
      generatedPagePaths: [...routeIndex.generatedPagePaths, movedPath],
    })));
    const movedUrl = new URL(movedPath, successorUrl).toString();
    await sourceCommand(() => publishedBundle.goto(publishedUrl));
    await sourceCommand(() => publishedBundle.expectNewerPageLink(movedUrl));
    await sourceCommand(() => checkpoint(conceptText`The ${conceptLink(newerVersionLink.id, "Newer Version Link")} follows the matching page to its new path.`));
    return { successorRouteKey, routeIndex };
  });

  await test.step(sections.steps.removeMatchingSuccessorPage, async () => {
    await sourceCommand(() => minioS3.putObjectContent(successorRouteKey, JSON.stringify({
      ...routeIndex,
      routesByBundleNodeId: {},
    })));
    await sourceCommand(() => publishedBundle.goto(publishedUrl));
    await sourceCommand(() => publishedBundle.expectMissingPageNotice(successorUrl));
    await sourceCommand(() => checkpoint(conceptText`The notice explains that the page is missing. The ${conceptLink(newerVersionLink.id, "Newer Version Link")} points to the newer bundle’s entry page.`));
  });

  await test.step(sections.steps.deleteSuccessorPublication, async () => {
    await sourceCommand(() => readerPage.screenshot({
      path: path.join(artifactDir, "missing-page-reader-callout.png"),
      fullPage: true,
    }));
  });

  await test.step(sections.steps.lookupFailuresAreDeliberatelySilentRecoverWhen, async () => {
    await sourceCommand(() => minioS3.putObjectContent(successorManifestKey, "{invalid-json"));
    await sourceCommand(() => publishedBundle.goto(publishedUrl));
    await sourceCommand(() => publishedBundle.expectNoNewerVersionNotice());
    await sourceCommand(() => minioS3.putObjectContent(successorManifestKey, JSON.stringify(successorManifest)));
  });

  await test.step(sections.steps.publishedButDisconnectedThirdVersionMustNot, async () => {
    const createDisconnectedResponse = await sourceCommand(() => page.request.post(
      `/api/bundles/${encodeURIComponent(Bundle.Small)}/generation/versions`,
      {
        data: { notes: "Disconnected reader release", confirmedNoGeneratedChanges: true },
      },
    ));
    expect(createDisconnectedResponse.ok()).toBe(true);
    const disconnectedVersionId = (await sourceCommand(() => createDisconnectedResponse.json()) as { versionId: string }).versionId;
    expect((await sourceCommand(() => page.request.get(`/api/bundles/${encodeURIComponent(Bundle.Small)}/review/save-changes`))).ok()).toBe(true);
    expect((await sourceCommand(() => page.request.post(`${providerApi}/publication-revisions/plan`, {
      data: {
        versionId: disconnectedVersionId,
        readerConnectionToPredecessor: "disconnected",
        predecessorCleanupPolicy: "keep",
      },
    }))).ok()).toBe(true);
    const publishDisconnectedResponse = await sourceCommand(() => page.request.post(`${providerApi}/publish`, {
      data: { versionId: disconnectedVersionId },
    }));
    expect(publishDisconnectedResponse.ok()).toBe(true);
    const disconnectedNamespace = `${publishSlug}-${disconnectedVersionId}`;
    await sourceCommand(() => publishedBundle.goto(successorUrl));
    await sourceCommand(() => publishedBundle.expectNoNewerVersionNotice());
    expect((await sourceCommand(() => page.request.delete(`${providerApi}/published`, {
      data: { versionId: disconnectedVersionId },
    }))).ok()).toBe(true);
    await sourceCommand(() => minioS3.expectEmpty(`${disconnectedNamespace}/`));
  });

  await test.step(sections.steps.returnAppExerciseSettingsDeletePublishedFlow, async () => {
    await sourceCommand(() => wf.navigateToSmallBundleShareTab());
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => modal.selectShareVersion(successorVersionId));
    await sourceCommand(() => publishPage.expectVisible());

    await sourceCommand(() => publishPage.openSettingsDropdown());
    await sourceCommand(() => publishPage.clickDeletePublished());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(s3.id, "S3")} delete confirm shown`));
  });

  await test.step(sections.steps.confirmRemoteDeletion, async () => {
    await sourceCommand(() => publishPage.confirmDelete());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(s3.id, "S3")} published files deleted`, { keyFrames: [deletion] }));
  });

  await test.step(sections.steps.checkRetainedHistory, async () => {
    await sourceCommand(() => minioS3.expectEmpty(`${successorNamespace}/`));
    await sourceCommand(() => minioS3.expectHasFiles(`${versionNamespace}/`));
    expect(await sourceCommand(() => minioS3.successorManifest(successorManifestKey))).toEqual({
      schemaVersion: 1,
      successors: {},
    });

    const alreadyAbsentResponse = await sourceCommand(() => page.request.delete(`${providerApi}/published`, {
      data: { versionId: successorVersionId },
    }));
    expect(alreadyAbsentResponse.ok()).toBe(true);
    expect(await sourceCommand(() => alreadyAbsentResponse.json())).toMatchObject({ success: true, alreadyAbsent: true });
    const deleteOriginalResponse = await sourceCommand(() => page.request.delete(`${providerApi}/published`, {
      data: { versionId },
    }));
    expect(deleteOriginalResponse.ok()).toBe(true);
    await sourceCommand(() => minioS3.expectEmpty(`${versionNamespace}/`));
    const historyAfterDeletion = await sourceCommand(() => page.request.get(`${providerApi}/publication-state?versionId=${successorVersionId}`));
    const deletedState = await sourceCommand(() => historyAfterDeletion.json()) as {
      status: { kind: string };
      revisions: Array<{ remoteState: string }>;
    };
    expect(deletedState.status.kind).toBe("removed");
    expect(deletedState.revisions.map(revision => revision.remoteState)).toEqual(["deleted", "deleted", "deleted"]);

    await sourceCommand(() => expect.poll(() => new MeadowHomeFiles(testServer.configDir).logText())
      .toMatch(/\[operation ([0-9a-f-]+)] \[s3-publish] Started[\s\S]*\[operation \1] \[s3-publish] Published version/));
    void smallBundle;

    await sourceCommand(() => checkpoint(conceptText`the deleted successor retains its history and the older ${conceptLink(publishing.id, "publication")} survives`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
