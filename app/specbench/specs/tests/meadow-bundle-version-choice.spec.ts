/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { Fixture } from '../src/run/workflows.js';
import { BundleEditorPage, BundleListPage, CreateAndEditBundleModal } from '../src/run/pages/index.js';
import { MeadowBundleFiles, MeadowBundleSite, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import {
  versioning, pendingProposalRevalidation,
  scenarioSections, meadowBundleStart, publicationRevision, sourceReviewWorkspace, conceptText, conceptLink,
  linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceSetupNew,
} from '../../../concepts/index.js';

test.use({ featureFlags: { meadowBundleImport: true } });
test.use({ bundleMode: 'meadow-bundle' });
test.use({ fixtureHome: Fixture.Minimal });

const name = linkedScenarioName(conceptText`A newer ${conceptLink(meadowBundleStart.id, "Meadow bundle")} stays available until the recipient chooses to switch`);
const description = linkedScenarioDescription(conceptText`When a publisher links a new ${conceptLink(publicationRevision.id, 'Publication Revision')}, keep the current version, reopen the editor and use the reminder to switch. Changes still go through ${conceptLink(sourceReviewWorkspace.id, 'Source Review')}.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Import a versioned site as a ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} and check the saved source address.` },
  decline: { type: 'test', text: conceptText`Refresh after the publisher connects a newer ${conceptLink(publicationRevision.id, 'Publication Revision')}. Keep the current version and check that the reminder survives reopening the bundle.` },
  switchVersion: { type: 'test', text: conceptText`Use the reminder to switch the ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} to the new address. Check that only the changed page downloads and appears in ${conceptLink(sourceReviewWorkspace.id, 'Source Review')}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceSetupNew, sourceReviewWorkspace] });

test(name.name, { annotation: [
  { type: 'scenario-id', description: '15d38c7e-2092-487e-8c47-05d91a084297' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const original = MeadowBundleFiles.canonical();
  const site = await MeadowBundleSite.publish(original, { prefix: '/team/notes-v123456/' });
  const slug = original.bundleFolderName;
  const start = 'sources/notes/Start.md';
  try {
    const { editor, config, source, list } = await test.step(sections.steps.setup, async () => {
      const list = new BundleListPage(page, expect);
      const create = new CreateAndEditBundleModal(page, expect);
      await sourceCommand(() => list.goto());
      await sourceCommand(() => list.clickCreateNewBundle());
      await sourceCommand(() => create.chooseEntryStrategy('A Meadow bundle'));
      await sourceCommand(() => create.importMeadowBundle(site.siteUrl));
      await sourceCommand(() => create.expectImportedBundle({ bundleFolderName: slug, fileCount: 11 }));
      await sourceCommand(() => create.clickCreateBundle());
      const editor = new BundleEditorPage(page, expect);
      await sourceCommand(() => editor.waitForLoad(slug));
      await sourceCommand(() => editor.waitForSourceCheck());
      const config = new MeadowHomeBundleConfig(testServer.configDir, slug, expect);
      const [source] = config.read().sources!;
      expect(source.acquisition?.input).toBe(site.siteUrl);
      await sourceCommand(() => checkpoint(conceptText`the first ${conceptLink(versioning.id, "version")} is the saved source`, { keyFrames: [meadowBundleStart] }));
      return { editor, config, source, list };
    });
    const { newer } = await test.step(sections.steps.decline, async () => {
      const newer = site.linkNewerVersion(original.withChanges({ replaceText: { [start]: { before: '[Research report]', after: 'Second edition. [Research report]' } } }));
      await sourceCommand(() => editor.openBundleVersionChoice(site.siteUrl, newer));
      await sourceCommand(() => checkpoint(conceptText`Meadow offers the publisher’s connected ${conceptLink(versioning.id, "version")}`, { keyFrames: [publicationRevision] }));
      await sourceCommand(() => editor.chooseBundleVersion(false));
      await sourceCommand(() => list.goto());
      await sourceCommand(() => list.clickBundle(slug));
      await sourceCommand(() => editor.waitForLoad(slug));
      await sourceCommand(() => editor.expectNoSourceChanges());
      await sourceCommand(() => editor.expectBundleVersionReminder(true));
      expect(config.read().sources![0].acquisition).toEqual(source.acquisition);
      expect(site.downloads).toHaveLength(11);
      await sourceCommand(() => checkpoint(conceptText`the current ${conceptLink(versioning.id, "version")} is unchanged and the reminder remains visible`, { keyFrames: [meadowBundleStart] }));
      return { newer };
    });
    await test.step(sections.steps.switchVersion, async () => {
      await sourceCommand(() => editor.openBundleVersionChoice(site.siteUrl, newer, true));
      await sourceCommand(() => editor.chooseBundleVersion(true));
      expect(config.read().sources![0]).toMatchObject({ id: source.id, directory: source.directory, acquisition: { input: newer, importId: source.acquisition!.importId } });
      expect(site.downloads.slice(11)).toEqual([start]);
      await sourceCommand(() => editor.sourceReview.open());
      await sourceCommand(() => editor.sourceReview.expectModified(`_mw_sources/${source.id}/${start}`));
      await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(meadowBundleStart.id, "new address")} is saved and the changed page awaits review`, { keyFrames: [sourceReviewWorkspace] }));
      await sourceCommand(() => editor.sourceReview.accept());
      await sourceCommand(() => editor.checkSourceChanges());
      await sourceCommand(() => editor.expectNoSourceChanges());
      await sourceCommand(() => editor.expectBundleVersionReminder(false));
      expect(config.read().sources![0].acquisition?.input).toBe(newer);
      expect(site.downloads.slice(11)).toEqual([start]);
      await sourceCommand(() => checkpoint(conceptText`the next ${conceptLink(pendingProposalRevalidation.id, "refresh")} uses the new location and downloads no unchanged files`, { keyFrames: [meadowBundleStart] }));
    });
    await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: [`bundles/${slug}/raw/folder_scope_snapshot.json`] }));
  } finally { await site.close(); }
});
