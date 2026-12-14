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
import { BundleEditorPage, BundleListPage } from "../src/run/pages/index.js";
import { conceptLink, scenarioSections, nodeDetails, folderNode, paths, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { Bundle, Fixture } from "../src/run/workflows.js";

test.use({ bundleMode: "multiple-folders" });
test.use({ fixtureHome: Fixture.FolderStructureMultiple });

const name = linkedScenarioName(conceptText`${conceptLink(folderNode.id, "folder context selections")} include structural children and ${conceptLink(paths.id, "deeper paths")}`);

const description = linkedScenarioDescription(conceptText`Select a ${conceptLink(folderNode.id, "folder")}'s direct children, then its ${conceptLink(paths.id, "deeper paths")}. Confirm that structural
descendants and linked pages are selected in the list and graph.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The graph is ready for selection from the ${conceptLink(folderNode.id, "Alpha folder")}.` },
  selectDirectChildren: { type: 'test', text: conceptText`Select the direct children of the ${conceptLink(folderNode.id, "Alpha folder")}.` },
  selectAllDeeperPaths: { type: 'test', text: conceptText`Select ${conceptLink(paths.id, "all deeper paths")}.` },
});
const areas = scenarioAreas([bundleCuration], { subAreas: [nodeDetails] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '7d68931a-2d3c-403f-b1d4-293f0dd5f124' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { editor } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);

    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => bundleList.clickBundle(Bundle.FolderStructureMultiple));
    await sourceCommand(() => editor.waitForLoad(Bundle.FolderStructureMultiple));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => checkpoint(conceptText`the graph is ready for selection from the ${conceptLink(folderNode.id, "Alpha folder")}`));
    return { editor };
  });

  await test.step(sections.steps.selectDirectChildren, async () => {
    await sourceCommand(() => editor.rightClickListViewRowByNodeKey("folder:Alpha"));
    await sourceCommand(() => editor.clickContextMenuItem("Select Children"));

    expect((await sourceCommand(() => editor.getSelectedPageTitles())).sort()).toEqual([
      "Alpha",
      "Alpha note",
      "Nested",
      "Visual map",
    ].sort());
    await sourceCommand(() => checkpoint(conceptText`Select Children includes every direct child of the ${conceptLink(folderNode.id, "Alpha folder")}.`, { keyFrames: [folderNode] }));
  });

  await test.step(sections.steps.selectAllDeeperPaths, async () => {
    await sourceCommand(() => editor.rightClickListViewRowByNodeKey("folder:Alpha"));
    await sourceCommand(() => editor.clickContextMenuItem("Select Deeper Paths from Here"));

    expect((await sourceCommand(() => editor.getSelectedPageTitles())).sort()).toEqual([
      "Alpha",
      "Alpha note",
      "Beyond outside",
      "Frontier image",
      "Nested",
      "Nested note",
      "Outside note",
      "Visual map",
    ].sort());
    await sourceCommand(() => editor.switchToGraphView());
    await sourceCommand(() => editor.expectGraphViewActive());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(paths.id, "Select Deeper Paths")} highlights structural and linked descendants in the graph`, { keyFrames: [paths] }));
  });

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [
      "bundles/ordered-folders/raw/folder_scope_snapshot.json",
"bundles/ordered-folders/raw/"],
  }));
});
