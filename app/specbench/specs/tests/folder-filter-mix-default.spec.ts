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
import { conceptLink, scenarioSections, filterMixing, folderFilter, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(folderFilter.id, "hidden folders")} are intersected with soloed folders by default`);

const description = linkedScenarioDescription(conceptText`Hide one folder and solo another. The default ${conceptLink(filterMixing.id, "filter mix")} should combine those choices
and show only the expected pages.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The folder counts are visible before ${conceptLink(filterMixing.id, "filtering")}.` },
  hideSoloFolders: { type: 'test', text: conceptText`Hide and solo ${conceptLink(folderFilter.id, "folders")}.` },
  checkResultingList: { type: 'test', text: conceptText`Check the list after combining the ${conceptLink(folderFilter.id, "folder filters")}.` },
});
const areas = scenarioAreas([bundleCuration], { subAreas: [filterMixing] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '4fa68df7-a9cd-48a7-b397-a7138cb61106' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { editor, filterPanel } = await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const filterPanel = new FilterPanelComponent(page, expect);

    await sourceCommand(() => workflows.navigateToBigBundle());
    await sourceCommand(() => filterPanel.enableFilter("Folders"));
    await sourceCommand(() => filterPanel.expectFolderCount("t024", 4));
    await sourceCommand(() => filterPanel.expectFolderCount("t023", 4));

    await sourceCommand(() => checkpoint(conceptText`the folder counts are visible before ${conceptLink(filterMixing.id, "filtering")}`));
    return { editor, filterPanel };
  });

  await test.step(sections.steps.hideSoloFolders, async () => {
    await sourceCommand(() => filterPanel.hideFolder("t024"));
    await sourceCommand(() => filterPanel.soloFolder("t023"));
    await sourceCommand(() => editor.expectGraphViewPageCount(4));
    await sourceCommand(() => filterPanel.expectFilterGroupActive("Folders"));
    await sourceCommand(() => filterPanel.collapseFilterGroup("Folders"));
    await sourceCommand(() => filterPanel.expectFilterGroupActive("Folders"));
    await sourceCommand(() => filterPanel.expectMixFiltersCustomized(false));
    await sourceCommand(() => filterPanel.expectMixFiltersLeftAlignedWithAddCustomFilterOnRight());

    await sourceCommand(() => filterPanel.openMixFilters());
    await sourceCommand(() => filterPanel.expectDefaultHideAndSoloMix({
      hides: ["Folder: t024"],
      solos: ["Folder: t023"],
    }));
    await sourceCommand(() => checkpoint(conceptText`hidden and ${conceptLink(folderFilter.id, "soloed folders")} use the default grouped mix`, { keyFrames: [filterMixing, folderFilter] }));
  });

  await test.step(sections.steps.checkResultingList, async () => {
    await sourceCommand(() => filterPanel.closeMixFilters());

    await sourceCommand(() => editor.switchToListView());
    expect(await sourceCommand(() => editor.getListViewPageCount())).toBe(4);
    await sourceCommand(() => checkpoint(conceptText`only the ${conceptLink(folderFilter.id, "soloed folder")} remains visible`));
  });

  void bigBundle;

  await sourceCommand(() => assertMeadowHomeState());
});
