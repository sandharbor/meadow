/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import path from 'node:path';

import { SourceGraphFiles, GeneratedBundleVersions, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import { test, expect } from '../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, PreviewPublishModal, PublishToS3Tab, PublishedBundlePage } from '../src/run/pages/index.js';
import { SourcesControl } from '../src/run/pages/areas/bundle/sourcing/SourcesControl.js';
import { conceptLink, newerVersionLink, publishing, bundleNodeId, scenarioSections, bundleSource, versioning, publicationRevision, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, bundleSharing, sourceSetupEdit } from '../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });
test.use({ fixtureHome: 'home_fixture_multi_source' });

const name = linkedScenarioName(conceptText`${conceptLink(bundleSource.id, "Multi-source")} publication retains old pages and connects their stable identities through a source rename`);

const description = linkedScenarioDescription(conceptText`Publish a ${conceptLink(bundleSource.id, "multi-source bundle")}, rename a source, and publish a successor. Previously
published pages should remain available and link to their corresponding new pages.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Namesake pages and assets have distinct ${conceptLink(publishing.id, "published")} source paths.` },
  moveSourcePageCreateSuccessor: { type: 'test', text: conceptText`Move a ${conceptLink(bundleSource.id, "source")} page and create its successor.` },
  openOldPublishedPage: { type: 'test', text: conceptText`Open the old ${conceptLink(publishing.id, "published")} page.` },
  followStablePageIdentity: { type: 'test', text: conceptText`Check that the ${conceptLink(newerVersionLink.id, "Newer Version Link")} preserves the ${conceptLink(bundleNodeId.id, "Bundle Node ID")} across the source rename.` },
  openNewerPage: { type: 'test', text: conceptText`Follow the ${conceptLink(newerVersionLink.id, "Newer Version Link")} to the same page at its new path.` },
});
const areas = scenarioAreas([bundleSourcing, bundleSharing], { subAreas: [sourceSetupEdit, publicationRevision] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'ee4a97bf-6cac-45f3-8f0e-a1504a703777' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, minioS3, checkpoint, skipMeadowHomeStateCheck }) => {
  const { slug, editor, authored, originalContent, modal, versions, publish, originalUrl, originalNamespace } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => testServer.activateS3Provider());
    const slug = 'multi-source-page';
    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle(slug));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad(slug));
    await sourceCommand(() => editor.waitForSourceCheck());
    const authored = path.join(testServer.sourceGraphsDir, 'multi-source/notes/Start.md');
    const originalContent = new SourceGraphFiles(path.dirname(authored)).text(path.basename(authored));
    await sourceCommand(() => editor.clickPreview());
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => modal.waitForPreviewComplete());
    await sourceCommand(() => modal.saveChangesIfNeeded());
    const versions = new GeneratedBundleVersions(page, expect, slug);
    const initialVersion = await sourceCommand(() => versions.waitForOnlyVersion());
    await sourceCommand(() => modal.clickShareTab());
    const publish = new PublishToS3Tab(page, expect);
    await sourceCommand(() => publish.expectVisible());
    await sourceCommand(() => publish.setPublishSlug('multi-source-published'));
    await sourceCommand(() => publish.clickPublish());
    const originalUrl = await sourceCommand(() => publish.expectPublishSuccess());
    const originalNamespace = `multi-source-published-${initialVersion.versionId}`;
    const originalKeys = await sourceCommand(() => minioS3.listKeys(`${originalNamespace}/`));
    expect(originalKeys).toContain(`${originalNamespace}/sources/notes/Overview.html`);
    expect(originalKeys).toContain(`${originalNamespace}/sources/research/Overview.html`);
    expect(originalKeys).toContain(`${originalNamespace}/sources/notes/diagram.svg`);
    expect(originalKeys).toContain(`${originalNamespace}/sources/research/diagram.svg`);
    await sourceCommand(() => checkpoint(conceptText`namesake pages and assets have distinct ${conceptLink(publishing.id, "published")} source paths`, { keyFrames: [publicationRevision] }));
    return { slug, editor, authored, originalContent, modal, versions, publish, originalUrl, originalNamespace };
  });

  const { sources } = await test.step(sections.steps.moveSourcePageCreateSuccessor, async () => {
    await sourceCommand(() => modal.closeModal());
    const sources = new SourcesControl(page, expect);
    await sourceCommand(() => sources.open());
    await sourceCommand(() => sources.rename('notes', 'notebook'));
    await sourceCommand(() => expect(page.getByRole('dialog', { name: 'Manage sources', exact: true })).toContainText('we recommend creating a new generated version'));
    await sourceCommand(() => expect(page.getByRole('dialog', { name: 'Manage sources', exact: true })).toContainText('You can keep working without publishing.'));
    await sourceCommand(() => checkpoint(conceptText`source settings explain ${conceptLink(publishing.id, "publication")} path changes before saving the rename`, { keyFrames: [bundleSource] }));
    return { sources };
  });

  const { successorUrl } = await test.step(sections.steps.openOldPublishedPage, async () => {
    await sourceCommand(() => sources.saveWithoutMaterialChanges());
    expect(new SourceGraphFiles(path.dirname(authored)).text(path.basename(authored))).toBe(originalContent);
    const config = new MeadowHomeBundleConfig(testServer.configDir, "multi-source-page", expect).read();
    expect(config.sources!.find((source: { id: string }) => source.id === 'source000001')).toMatchObject({ name: 'notebook', aliases: ['notes'] });
    const other = new MeadowHomeBundleConfig(testServer.configDir, "multi-source-mixed", expect).read();
    expect(other.sources![0].name).toBe('notes');
    const providerApi = `/api/sharing/publishing-providers/S3PublishingProvider/bundles/${slug}`;
    const stateAfterAcceptance = await sourceCommand(() => page.request.get(`${providerApi}/publication-state`));
    expect(stateAfterAcceptance.ok()).toBe(true);
    expect((await sourceCommand(() => stateAfterAcceptance.json())).revisions).toHaveLength(1);
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => modal.waitForPreviewComplete());
    await sourceCommand(() => modal.openCreateNewVersionDialog());
    await sourceCommand(() => modal.createConnectedVersion('Canonical source name changed'));
    const [, successor] = await sourceCommand(() => versions.waitForCount(2));
    await sourceCommand(() => modal.clickChangesTab());
    await sourceCommand(() => modal.clickSaveChanges());
    await sourceCommand(() => modal.waitForSaveComplete());
    await sourceCommand(() => modal.clickShareTab());
    await sourceCommand(() => modal.selectShareVersion(successor.versionId));
    await sourceCommand(() => publish.clickPublish());
    await sourceCommand(() => publish.confirmConnectedRevisionKeepingEarlierFiles());
    const successorUrl = await sourceCommand(() => publish.expectPublishSuccess());
    const successorNamespace = `multi-source-published-${successor.versionId}`;
    await sourceCommand(() => minioS3.expectHasFiles(`${originalNamespace}/`));
    const successorKeys = await sourceCommand(() => minioS3.listKeys(`${successorNamespace}/`));
    expect(successorKeys).toContain(`${successorNamespace}/sources/notebook/Overview.html`);
    expect(successorKeys).not.toContain(`${successorNamespace}/sources/notes/Overview.html`);
    const routeKey = successorKeys.find(key => /\/_mw_assets\/versioning\/routes\./.test(key))!;
    const routes = await sourceCommand(() => minioS3.readerRouteIndex(routeKey));
    expect(routes.routesByBundleNodeId['95b568da6b98']).toBe('sources/notebook/Overview.html');
    await sourceCommand(() => checkpoint(conceptText`a connected successor is ${conceptLink(publishing.id, "published")} while its predecessor remains available`, { keyFrames: [versioning, publicationRevision] }));
    return { successorUrl };
  });

  const { newPageUrl, reader } = await test.step(sections.steps.followStablePageIdentity, async () => {
    const oldPageUrl = new URL('Overview.html', originalUrl).toString();
    const newPageUrl = new URL('Overview.html', successorUrl).toString();
    const reader = new PublishedBundlePage(page, expect);
    await sourceCommand(() => reader.goto(oldPageUrl));
    await sourceCommand(() => reader.expectMainHeadingVisible('Overview'));
    await sourceCommand(() => reader.expectNewerPageLink(newPageUrl));
    await sourceCommand(() => checkpoint(conceptText`The ${conceptLink(newerVersionLink.id, "Newer Version Link")} points to the corresponding page at the new source path.`, { keyFrames: [publicationRevision, newerVersionLink] }));
    return { newPageUrl, reader };
  });

  await test.step(sections.steps.openNewerPage, async () => {
    await sourceCommand(() => reader.openNewerVersion());
    await sourceCommand(() => expect(page).toHaveURL(newPageUrl));
    await sourceCommand(() => reader.expectMainHeadingVisible('Overview'));
    await sourceCommand(() => checkpoint(conceptText`the newer ${conceptLink(versioning.id, "version")} opens the same page at its moved source path`, { keyFrames: [publicationRevision] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
