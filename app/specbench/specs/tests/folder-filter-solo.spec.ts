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
import { conceptLink, scenarioSections, filters, folderFilter, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(folderFilter.id, "folder filter")} expands recursive counts and solos a nested folder`);

const description = linkedScenarioDescription(conceptText`Expand the ${conceptLink(folderFilter.id, "folder filter")} and inspect recursive counts. Soloing a nested folder should
show only its pages.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(folderFilter.id, "Folder tree")} expanded with recursive counts.` },
  soloNestedFolder: { type: 'test', text: conceptText`Solo the ${conceptLink(folderFilter.id, "nested folder")}.` },
});
const areas = scenarioAreas([bundleCuration]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '2a6ce90c-a040-4ce7-b989-bba49761e948' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { editor, filterPanel } = await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const filterPanel = new FilterPanelComponent(page, expect);

    await sourceCommand(() => workflows.navigateToBigBundle());
    await sourceCommand(() => filterPanel.expectFilterVisible("Folders"));
    await sourceCommand(() => filterPanel.enableFilter("Folders"));

    await sourceCommand(() => filterPanel.expectFolderCount("t024", 4));
    await sourceCommand(() => filterPanel.expandFolder("t024"));
    await sourceCommand(() => filterPanel.expectFolderVisible("t024/deeper"));
    await sourceCommand(() => filterPanel.expectFolderCount("t024/deeper", 1));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(folderFilter.id, "folder tree")} expanded with recursive counts`, { keyFrames: [folderFilter] }));
    return { editor, filterPanel };
  });

  await test.step(sections.steps.soloNestedFolder, async () => {
    await sourceCommand(() => filterPanel.soloFolder("t024/deeper"));
    await sourceCommand(() => page.waitForTimeout(250));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => expect.poll(() => editor.getListViewPageCount()).toBe(1));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(folderFilter.id, "nested folder")} soloed`, { keyFrames: [filters, folderFilter] }));
  });

  void bigBundle;

  await sourceCommand(() => assertMeadowHomeState());
});
