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
import { BundleListPage, BundleEditorPage, FilterPanelComponent } from "../src/run/pages/index.js";
import { conceptLink, bundles, bundle, scenarioSections, filters, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(filters.id, "filter")} custom inlink title substring selects expected pages`);

const description = linkedScenarioDescription(conceptText`Create a ${conceptLink(filters.id, "custom filter")} using part of an incoming page title. Verify that it selects the
expected linked pages.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(bundles.id, "Bundle list")} loaded.` },
  openBigBundle: { type: 'test', text: conceptText`Open the ${conceptLink(bundle.id, "big bundle")}.` },
  createCustomFilter: { type: 'test', text: conceptText`Create a ${conceptLink(filters.id, "custom filter")}.` },
  matchTitlesContainingInlink: { type: 'test', text: conceptText`Match ${conceptLink(filters.id, "titles")} containing inlink.` },
  soloMatchingPages: { type: 'test', text: conceptText`Solo the ${conceptLink(filters.id, "matching pages")}.` },
  selectVisiblePages: { type: 'test', text: conceptText`Select the pages shown by the ${conceptLink(filters.id, "custom filter")}.` },
  checkTheirTitles: { type: 'test', text: conceptText`Check the titles of the pages matched by the ${conceptLink(filters.id, "filter")}.` },
});
const areas = scenarioAreas([bundleCuration], { subAreas: [filters] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '12868fe8-be7a-4880-b45e-3ed0f10a2e54' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, skipMeadowHomeStateCheck }) => {
  const { bundleList } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundles.id, "bundle list")} loaded`));
    return { bundleList };
  });

  const { editor } = await test.step(sections.steps.openBigBundle, async () => {
    await sourceCommand(() => bundleList.clickBundle("meadow-test-bundle-big"));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad("meadow-test-bundle-big"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleCuration.id, "bundle editor")} loaded`));
    return { editor };
  });

  const { filterPanel } = await test.step(sections.steps.createCustomFilter, async () => {
    const filterPanel = new FilterPanelComponent(page, expect);
    await sourceCommand(() => filterPanel.clickAddCustomFilter());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(filters.id, "custom filter")} modal open`));
    return { filterPanel };
  });

  await test.step(sections.steps.matchTitlesContainingInlink, async () => {
    await sourceCommand(() => filterPanel.fillAndSaveCustomFilter({
      name: "inlink in title",
      field: "title",
      matchType: "substring",
      value: "inlink",
    }));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(filters.id, "custom filter")} saved`));
  });

  await test.step(sections.steps.soloMatchingPages, async () => {
    await sourceCommand(() => page.waitForTimeout(250));

    await sourceCommand(() => filterPanel.clickSoloOnFilter("inlink in title"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(filters.id, "filter")} soloed`, { keyFrames: [filters] }));
  });

  await test.step(sections.steps.selectVisiblePages, async () => {
    await sourceCommand(() => editor.clickSelectAll());
    await sourceCommand(() => checkpoint(conceptText`All pages shown by the ${conceptLink(filters.id, "custom filter")} are selected.`));
  });

  await test.step(sections.steps.checkTheirTitles, async () => {
    const titles = await sourceCommand(() => editor.getSelectedPageTitles());
    expect(titles.length).toBe(7);
    for (const title of titles) {
      expect(title.toLowerCase()).toContain("inlink");
    }
    await sourceCommand(() => checkpoint(conceptText`verified ${conceptLink(filters.id, "selected page titles")}`));
  });

  void bigBundle;

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
