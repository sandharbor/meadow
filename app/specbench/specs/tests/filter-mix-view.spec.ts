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
import { FilterPanelComponent, BundleEditorPage } from "../src/run/pages/index.js";
import { Workflows } from "../src/run/workflows.js";
import { conceptLink, bundle, tracking, sensitive, scenarioSections, filterMixing, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(filterMixing.id, "mix filters")} intersects soloed untracked and sensitive filters in graph and list views`);

const description = linkedScenarioDescription(conceptText`Solo the untracked and sensitive filters, then ${conceptLink(filterMixing.id, "intersect")} them in Mix Filters. Graph and
list views should show the same intersection.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(bundle.id, "Big bundle")} loaded.` },
  soloUntrackedPages: { type: 'test', text: conceptText`Solo ${conceptLink(tracking.id, "untracked pages")}.` },
  addSensitivePagesMix: { type: 'test', text: conceptText`Add ${conceptLink(sensitive.id, "sensitive pages")} to the mix.` },
  intersectTwoFilters: { type: 'test', text: conceptText`${conceptLink(filterMixing.id, "Intersect")} the two filters.` },
  compareListView: { type: 'test', text: conceptText`Compare the ${conceptLink(bundleCuration.id, "list view")}.` },
  resetFilterMix: { type: 'test', text: conceptText`Reset the ${conceptLink(filterMixing.id, "filter mix")}.` },
});
const areas = scenarioAreas([bundleCuration], { subAreas: [filterMixing] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '388a726c-11f7-42d8-b6a4-8d683cb01277' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    await sourceCommand(() => workflows.navigateToBigBundle());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundle.id, "big bundle")} loaded`));
  });

  const { editor, filterPanel } = await test.step(sections.steps.soloUntrackedPages, async () => {
    const editor = new BundleEditorPage(page, expect);
    const filterPanel = new FilterPanelComponent(page, expect);

    await sourceCommand(() => filterPanel.enableAndSoloFilter("Untracked"));
    await sourceCommand(() => editor.expectGraphViewPageCount(12));
    await sourceCommand(() => filterPanel.expectMixFiltersHidden());
    await sourceCommand(() => checkpoint(conceptText`untracked filter soloed without ${conceptLink(filterMixing.id, "mix filters")}`));
    return { editor, filterPanel };
  });

  await test.step(sections.steps.addSensitivePagesMix, async () => {
    await sourceCommand(() => filterPanel.clickSoloOnFilter("Sensitive"));
    await sourceCommand(() => filterPanel.expectMixFiltersCustomized(false));
    await sourceCommand(() => filterPanel.openMixFilters());
    await sourceCommand(() => filterPanel.moveMixFiltersBy(80, 50));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(filterMixing.id, "mix filters")} defaults to any and can move aside`, { keyFrames: [filterMixing] }));
  });

  await test.step(sections.steps.intersectTwoFilters, async () => {
    await sourceCommand(() => filterPanel.chooseMixOperator("All"));
    await sourceCommand(() => filterPanel.closeMixFilters());
    await sourceCommand(() => filterPanel.expectMixFiltersCustomized(true));
    await sourceCommand(() => editor.expectGraphViewPageCount(1));
    await sourceCommand(() => checkpoint(conceptText`graph view shows sensitive untracked ${conceptLink(filterMixing.id, "intersection")}`));
  });

  await test.step(sections.steps.compareListView, async () => {
    await sourceCommand(() => editor.switchToListView());
    expect(await sourceCommand(() => editor.getListViewPageCount())).toBe(1);
    await sourceCommand(() => checkpoint(conceptText`list view shows the same ${conceptLink(filterMixing.id, "intersection")}`, { keyFrames: [filterMixing] }));
  });

  await test.step(sections.steps.resetFilterMix, async () => {
    await sourceCommand(() => filterPanel.openMixFilters());
    await sourceCommand(() => filterPanel.resetMixFilters());
    await sourceCommand(() => filterPanel.expectMixFiltersCustomized(false));
    await sourceCommand(() => filterPanel.closeMixFilters());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(filterMixing.id, "reset mix")} restores the default view`));
  });

  void bigBundle;

  await sourceCommand(() => assertMeadowHomeState());
});
