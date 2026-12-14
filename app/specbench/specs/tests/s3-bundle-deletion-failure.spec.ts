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
import { MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import path from "path";

import { MeadowHomeProviderSettings } from '../src/run/utils/MeadowHomeProviderSettings.js';
import { test, expect } from "../src/run/test-fixtures.js";
import { BundleListPage, PublishToS3Tab } from "../src/run/pages/index.js";
import { Bundle, Workflows } from "../src/run/workflows.js";
import { conceptLink, deletion, publicationRevision, bundle, scenarioSections, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles, bundleSharing } from '../../../concepts/index.js';

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`D04 D05 L02 ${conceptLink(deletion.id, "provider cleanup failure")} preserves the whole local bundle and retry completes`);

const description = linkedScenarioDescription(conceptText`Publish two ${conceptLink(publicationRevision.id, "publication revisions")}, remove S3 credentials, and try deleting the bundle. Failed
cleanup must preserve local files; restoring credentials should make the retry complete.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Two ${conceptLink(publicationRevision.id, "publication revisions")} have remote files.` },
  removeCredentialsTryDeletingBundle: { type: 'test', text: conceptText`Remove credentials and try deleting the ${conceptLink(bundle.id, "bundle")}.` },
  restoreCredentialsRetryDeletion: { type: 'test', text: conceptText`Restore credentials and retry ${conceptLink(deletion.id, "deletion")}.` },
});
const areas = scenarioAreas([bundles, bundleSharing]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'd81c197a-003f-471d-a728-1a6a91d1479c' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
  minioS3,
  testServer,
  expectLogErrors,
}) => {
  const { publishSlug } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => testServer.activateS3Provider());
    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundleShareTab());
    const publishPage = new PublishToS3Tab(page, expect);
    const publishSlug = `${Bundle.Big}-delete-gate`;
    await sourceCommand(() => publishPage.setPublishSlug(publishSlug));
    await sourceCommand(() => publishPage.clickPublish());
    const firstPublishedUrl = await sourceCommand(() => publishPage.expectPublishSuccess());
    const firstVersionId = firstPublishedUrl.match(/-(v[A-Za-z0-9]{6})\//)?.[1];
    expect(firstVersionId).toBeTruthy();
    const bundleApi = `/api/bundles/${encodeURIComponent(Bundle.Big)}`;
    const createResponse = await sourceCommand(() => page.request.post(`${bundleApi}/generation/versions`, {
      data: { confirmedNoGeneratedChanges: true },
    }));
    expect(createResponse.ok()).toBe(true);
    const secondVersionId = ((await sourceCommand(() => createResponse.json())) as { versionId: string }).versionId;
    expect((await sourceCommand(() => page.request.get(`${bundleApi}/review/save-changes`))).ok()).toBe(true);
    const providerApi = `/api/sharing/publishing-providers/S3PublishingProvider/bundles/${encodeURIComponent(Bundle.Big)}`;
    expect((await sourceCommand(() => page.request.post(`${providerApi}/publish`, { data: { versionId: secondVersionId } }))).ok()).toBe(true);
    await sourceCommand(() => minioS3.expectHasFiles(`${publishSlug}-`));
    await sourceCommand(() => minioS3.expectHasFiles(`${publishSlug}-${firstVersionId}/`));
    await sourceCommand(() => minioS3.expectHasFiles(`${publishSlug}-${secondVersionId}/`));

    await sourceCommand(() => checkpoint(conceptText`two ${conceptLink(publicationRevision.id, "publication revisions")} have remote files`));
    return { publishSlug };
  });

  const { bundleDirectory, restoreCredentials, list } = await test.step(sections.steps.removeCredentialsTryDeletingBundle, async () => {
    const bundleDirectory = path.join(testServer.configDir, "bundles", Bundle.Big);
    const sentinelConfig = new MeadowHomeBundleConfig(testServer.configDir, Bundle.Big, expect).readText();
    const restoreCredentials = new MeadowHomeProviderSettings(testServer.configDir, 'S3PublishingProvider').removeS3Credentials();

    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickDeleteBundle(Bundle.Big));
    await sourceCommand(() => list.expectPublishedDeleteWarningVisible());
    const stopExpectedErrors = expectLogErrors(/cleanup failed|credentials are required|local bundle was preserved/i);
    await sourceCommand(() => list.confirmDelete());
    await sourceCommand(() => expect(page.getByText(/credentials are required to confirm remote cleanup/i)).toBeVisible({ timeout: 30_000 }));
    stopExpectedErrors();

    expect(fs.existsSync(bundleDirectory)).toBe(true);
    expect(new MeadowHomeBundleConfig(testServer.configDir, Bundle.Big, expect).readText()).toEqual(sentinelConfig);
    await sourceCommand(() => minioS3.expectHasFiles(`${publishSlug}-`));
    await sourceCommand(() => checkpoint(conceptText`provider cleanup failure preserves every local ${conceptLink(bundle.id, "bundle")} file`));
    return { bundleDirectory, restoreCredentials, list };
  });

  await test.step(sections.steps.restoreCredentialsRetryDeletion, async () => {
    restoreCredentials();
    await sourceCommand(() => list.confirmDelete());
    await sourceCommand(() => list.waitForBundleGone(Bundle.Big));
    expect(fs.existsSync(bundleDirectory)).toBe(false);
    await sourceCommand(() => minioS3.expectEmpty(`${publishSlug}-`));
    await sourceCommand(() => checkpoint(conceptText`cleanup retry succeeds before local ${conceptLink(deletion.id, "bundle deletion")}`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
