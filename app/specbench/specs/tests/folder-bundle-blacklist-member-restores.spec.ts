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
import { conceptLink, folderNode, collectionNode, scenarioSections, blacklist, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { Bundle, Fixture } from "../src/run/workflows.js";

test.use({ bundleMode: "multiple-folders" });
test.use({ fixtureHome: Fixture.FolderStructureMultiple });

const name = linkedScenarioName(conceptText`a ${conceptLink(collectionNode.id, "collection")} member ${conceptLink(folderNode.id, "folder")} can be ${conceptLink(blacklist.id, "blacklisted")} and restored`);

const description = linkedScenarioDescription(conceptText`${conceptLink(blacklist.id, "Blacklist")} the ${conceptLink(folderNode.id, "Alpha folder")} in an ordered ${conceptLink(collectionNode.id, "collection")}. Check that Alpha stays visible while its descendants and the pages reachable only through it disappear. Remove the exclusion and check that all eleven entries return.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Open the ${conceptLink(collectionNode.id, "collection")} containing the ${conceptLink(folderNode.id, "Alpha and Beta folders")} and check for eleven entries.` },
  blacklistAlphaFolder: { type: 'test', text: conceptText`${conceptLink(blacklist.id, "Blacklist")} the ${conceptLink(folderNode.id, "Alpha folder")} and accept the change.` },
  restoreFolder: { type: 'test', text: conceptText`Restore the ${conceptLink(folderNode.id, "folder")} and check that its descendants and linked pages return.` },
});
const areas = scenarioAreas([bundleCuration]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '65e907d8-cdfb-4082-8465-601adb3f75bc' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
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
    await sourceCommand(() => expect.poll(() => editor.getListViewPageCount()).toBe(11));

    await sourceCommand(() => checkpoint(conceptText`The ${conceptLink(collectionNode.id, "collection")} has eleven entries before blacklisting.`));
    return { editor };
  });

  await test.step(sections.steps.blacklistAlphaFolder, async () => {
    await sourceCommand(() => editor.clickListViewRowByNodeKey("folder:Alpha"));
    await sourceCommand(() => editor.expectSelectedPageBadge("folder:Alpha", "Tracked"));
    await sourceCommand(() => editor.rightClickListViewRowByNodeKey("folder:Alpha"));
    await sourceCommand(() => editor.clickContextMenuItem("Blacklist"));
    await sourceCommand(() => expect(editor.sourceReview.root).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`The ${conceptLink(folderNode.id, "Alpha folder")} and the pages affected by its exclusion are ready for review.`));
    await sourceCommand(() => editor.sourceReview.accept());

    await sourceCommand(() => expect.poll(() => editor.getListViewPageCount()).toBe(4));
    await sourceCommand(() => editor.expectSelectedPageBadge("folder:Alpha", "Blacklisted"));
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent("Alpha"));
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent("Beta"));
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent("Beta note"));
    for (const removedTitle of [
      "Alpha note",
      "Visual map",
      "Nested",
      "Nested note",
      "Outside note",
      "Beyond outside",
      "Frontier image",
    ]) {
      await sourceCommand(() => editor.expectListViewRowByExactNameNotPresent(removedTitle));
    }
    await sourceCommand(() => checkpoint(conceptText`The ${conceptLink(blacklist.id, "blacklisted")} ${conceptLink(folderNode.id, "Alpha folder")} remains visible among four entries. Its descendants and the pages reached only through them are gone.`, { keyFrames: [folderNode, blacklist] }));
  });

  await test.step(sections.steps.restoreFolder, async () => {
    await sourceCommand(() => editor.rightClickListViewRowByNodeKey("folder:Alpha"));
    await sourceCommand(() => editor.clickContextMenuItem("Remove from Blacklist"));
    await sourceCommand(() => expect(editor.sourceReview.root).toBeVisible());
    await sourceCommand(() => editor.sourceReview.accept());

    await sourceCommand(() => expect.poll(() => editor.getListViewPageCount()).toBe(11));
    for (const restoredTitle of [
      "Alpha",
      "Alpha note",
      "Visual map",
      "Nested",
      "Nested note",
      "Outside note",
      "Beyond outside",
      "Frontier image",
    ]) {
      await sourceCommand(() => editor.expectListViewRowByExactNamePresent(restoredTitle));
    }
    await sourceCommand(() => checkpoint(conceptText`The restored ${conceptLink(folderNode.id, "Alpha folder")} brings the ${conceptLink(collectionNode.id, "collection")} back to eleven entries.`));
  });

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: ["bundles/ordered-folders/raw/folder_scope_snapshot.json"],
  }));
});
