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
import { conceptLink, bundles, bundle, scenarioSections, linkGap, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(linkGap.id, "inlink gap filter")} auto-calculates threshold and selects correct pages`);

const description = linkedScenarioDescription(conceptText`Enable the incoming-${conceptLink(linkGap.id, "link gap")} filter. Check its calculated threshold and the pages
selected by that threshold.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(bundles.id, "Bundle list")} loaded.` },
  openBigBundle: { type: 'test', text: conceptText`Open the ${conceptLink(bundle.id, "big bundle")}.` },
  enableInlinkGapFilter: { type: 'test', text: conceptText`Enable the ${conceptLink(linkGap.id, "inlink-gap filter")}.` },
  checkAutomaticThreshold: { type: 'test', text: conceptText`Check the ${conceptLink(linkGap.id, "automatic threshold")}.` },
  soloMatchingPages: { type: 'test', text: conceptText`Solo the ${conceptLink(linkGap.id, "matching pages")}.` },
  selectVisiblePages: { type: 'test', text: conceptText`Select the pages shown by the ${conceptLink(linkGap.id, "in-link gap filter")}.` },
  checkSelection: { type: 'test', text: conceptText`Check which pages meet the ${conceptLink(linkGap.id, "in-link gap")} threshold.` },
});
const areas = scenarioAreas([bundleCuration]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '80a06cf6-e286-4a89-926f-16bc96b26deb' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, assertMeadowHomeState }) => {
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

  const { filterPanel } = await test.step(sections.steps.enableInlinkGapFilter, async () => {
    const filterPanel = new FilterPanelComponent(page, expect);
    await sourceCommand(() => filterPanel.enableFilter("Inlink Gap"));
    await sourceCommand(() => page.waitForTimeout(250));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(linkGap.id, "inlink gap filter")} enabled`));
    return { filterPanel };
  });

  await test.step(sections.steps.checkAutomaticThreshold, async () => {
    const threshold = await sourceCommand(() => filterPanel.getFilterThresholdValue("Inlink Gap"));
    expect(threshold).toBe(3);
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(linkGap.id, "inlink gap")} threshold is 3`, { keyFrames: [linkGap] }));
  });

  await test.step(sections.steps.soloMatchingPages, async () => {
    await sourceCommand(() => filterPanel.clickSoloOnFilter("Inlink Gap"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(linkGap.id, "inlink gap filter")} soloed`));
  });

  await test.step(sections.steps.selectVisiblePages, async () => {
    await sourceCommand(() => editor.clickSelectAll());
    await sourceCommand(() => checkpoint(conceptText`All pages shown by the ${conceptLink(linkGap.id, "in-link gap filter")} are selected.`));
  });

  await test.step(sections.steps.checkSelection, async () => {
    const titles = await sourceCommand(() => editor.getSelectedPageTitles());
    expect(titles.length).toBe(1);
    await sourceCommand(() => checkpoint(conceptText`verified one page selected with ${conceptLink(linkGap.id, "inlink gap")}`));
  });

  void bigBundle;

  await sourceCommand(() => assertMeadowHomeState());
});
