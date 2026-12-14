/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent } from '../src/run/pages/index.js';
import { SourcesControl } from '../src/run/pages/areas/bundle/sourcing/SourcesControl.js';
import { conceptLink, scenarioSections, bundleSource, folderFilter, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, sourceSetupEdit, bundleSourcing } from '../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });
test.use({ fixtureHome: 'home_fixture_multi_source' });

const name = linkedScenarioName(conceptText`${conceptLink(bundleSource.id, "Multi-source")} folder ${conceptLink(folderFilter.id, "filters")} distinguish equal folder names and retain independent settings`);

const description = linkedScenarioDescription(conceptText`Hide one of two equally named folders in different sources, then rename that source. The
${conceptLink(folderFilter.id, "filter")} should keep affecting only the ${conceptLink(bundleSource.id, "original source")} and remain resettable.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Namesake pages and folders display their ${conceptLink(bundleSource.id, "canonical source")}.` },
  changeSourceFolderFilters: { type: 'test', text: conceptText`Change the source-${conceptLink(folderFilter.id, "folder filters")}.` },
  renameFilteredSource: { type: 'test', text: conceptText`Rename the ${conceptLink(bundleSource.id, "filtered source")}.` },
  resetFolderFilters: { type: 'test', text: conceptText`Reset the ${conceptLink(folderFilter.id, "folder filters")}.` },
});
const areas = scenarioAreas([bundleCuration, bundleSourcing], { subAreas: [sourceSetupEdit] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'ed923b4e-3481-433a-91e3-b9adb3190594' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, filters } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('multi-source-page'));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad('multi-source-page'));
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewLocation('file:_mw_sources/source000001/Overview.md', 'notes', '/'));
    await sourceCommand(() => editor.expectListViewLocation('file:_mw_sources/source000002/Overview.md', 'research', '/'));
    const filters = new FilterPanelComponent(page, expect);
    await sourceCommand(() => filters.expandFilterGroup('Folders'));
    await sourceCommand(() => filters.expectFolderCount('notes://', 5));
    await sourceCommand(() => filters.expectFolderCount('research://', 5));
    await sourceCommand(() => filters.expectFolderCount('reference://', 2));
    await sourceCommand(() => filters.expandFolder('notes://'));
    await sourceCommand(() => filters.expandFolder('research://'));
    await sourceCommand(() => filters.expectFolderCount('notes://Same', 1));
    await sourceCommand(() => filters.expectFolderCount('research://Same', 1));
    await sourceCommand(() => checkpoint(conceptText`namesake pages and folders display their ${conceptLink(bundleSource.id, "canonical source")}`, { keyFrames: [bundleSource, folderFilter] }));
    return { editor, filters };
  });

  await test.step(sections.steps.changeSourceFolderFilters, async () => {
    await sourceCommand(() => filters.hideFolder('notes://Same'));
    await sourceCommand(() => editor.expectListViewNodeVisible('file:_mw_sources/source000001/Same/Inside.md', false));
    await sourceCommand(() => editor.expectListViewNodeVisible('file:_mw_sources/source000002/Same/Inside.md', true));
    await sourceCommand(() => checkpoint(conceptText`hiding one namesake folder leaves the ${conceptLink(bundleSource.id, "other source")} visible`));
  });

  await test.step(sections.steps.renameFilteredSource, async () => {
    const sources = new SourcesControl(page, expect);
    await sourceCommand(() => sources.open());
    await sourceCommand(() => sources.rename('notes', 'notebook'));
    await sourceCommand(() => sources.saveWithoutMaterialChanges());
    await sourceCommand(() => editor.expectListViewNodeVisible('file:_mw_sources/source000001/Same/Inside.md', false));
    await sourceCommand(() => editor.expectListViewNodeVisible('file:_mw_sources/source000002/Same/Inside.md', true));
    await sourceCommand(() => editor.expectListViewLocation('file:_mw_sources/source000001/Overview.md', 'notebook', '/'));
    await sourceCommand(() => filters.expectFolderVisible('notebook://Same'));
    await sourceCommand(() => checkpoint(conceptText`the renamed source retains its ${conceptLink(folderFilter.id, "folder filter")}`, { keyFrames: [folderFilter] }));
  });

  await test.step(sections.steps.resetFolderFilters, async () => {
    await sourceCommand(() => filters.resetFolderFilters());
    await sourceCommand(() => editor.expectListViewNodeVisible('file:_mw_sources/source000001/Same/Inside.md', true));
    await sourceCommand(() => editor.expectListViewNodeVisible('file:_mw_sources/source000002/Same/Inside.md', true));
    await sourceCommand(() => checkpoint(conceptText`resetting the ${conceptLink(folderFilter.id, "folder filter")} restores both namesake pages`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
