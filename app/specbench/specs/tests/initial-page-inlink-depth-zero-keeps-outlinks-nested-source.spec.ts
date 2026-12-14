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

import path from "path";
import { cpSync, rmSync } from "fs";
import { test, expect } from "../src/run/test-fixtures.js";
import {
  BundleListPage,
  BundleEditorPage,
  CreateAndEditBundleModal,
  SelectedPageDetailComponent,
} from "../src/run/pages/index.js";
import { Fixture } from "../src/run/workflows.js";
import { conceptLink, bundleConfig, startingSelection, scenarioSections, excalidraw, images, initialPage, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, sourceSetupNew, bundleSourcing } from "../../../concepts/index.js";
import { customBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

test.use({ fixtureHome: Fixture.Minimal });

/**
 * Variant of `initial-page-inlink-depth-zero-keeps-outlinks` that points the
 * bundle at a *wrapper* directory which itself contains the
 * `meadow-test-bundles-data` folder, instead of pointing directly at
 * `meadow-test-bundles-data`. The traversal should produce the same result —
 * depth-1 outlink media still visible after Inlink Depth → 0 — because
 * nesting the source graph one level deeper shouldn't change anything the
 * graph builder cares about.
 */
const name = linkedScenarioName(conceptText`setting initial-page ${conceptLink(bundleConfig.id, "inlink depth")} to 0 keeps the depth-1 outlink media visible (nested source dir)`);

const description = linkedScenarioDescription(conceptText`Set the ${conceptLink(startingSelection.id, "starting page")}'s incoming-link depth to zero in a nested source directory. Its
depth-one outgoing media should remain visible.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Editor loaded with t006 - embedded media as ${conceptLink(initialPage.id, "initial page")}.` },
  selectInitialPageUseListViewReliably: { type: 'test', text: conceptText`Select the ${conceptLink(initialPage.id, "initial page")}. Use list view to reliably pick the initial-page row, then return to graph view so the recorded video shows the visual change when inlink depth is reduced.` },
  removeIncomingTraversal: { type: 'test', text: conceptText`Remove ${conceptLink(bundleConfig.id, "incoming traversal")}.` },
  checkOutgoingMediaDepthOutlinkMediaShould: { type: 'test', text: conceptText`Check the outgoing media. The depth-1 outlink media should still be present — switch to ${conceptLink(bundleCuration.id, "list view")} and assert each file type the user cares about is still in the graph. Titles in list view drop the extension (the file type lives in its own cell), so match by title + file-type cell.` },
});
const areas = scenarioAreas([bundleCuration, bundleSourcing], { subAreas: [sourceSetupNew] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'f6510873-acc2-4902-a532-b60aff409868' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  testServer,
  checkpoint,
  assertMeadowHomeState,
  expectLogErrors,
}) => {

  // Same Excalidraw worker fallback warning as the unwrapped variant.
  const releaseWorkerWarning = expectLogErrors(
    /Failed to use workers for subsetting, falling back to the main thread/,
  );

  // Build wrapper-around-meadow-test-bundles-data/meadow-test-bundles-data/ from
  // the shared source graph. Idempotent: clear any leftover wrapper from a
  // prior run before copying.
  const wrapperDir = path.join(testServer.sourceGraphsDir, "wrapper-around-meadow-test-bundles-data");
  rmSync(wrapperDir, { recursive: true, force: true });
  cpSync(
    path.join(testServer.sourceGraphsDir, "meadow-test-bundles-data"),
    path.join(wrapperDir, "meadow-test-bundles-data"),
    {
      recursive: true,
      filter: (src) => !src.includes(".DS_Store"),
    },
  );

  try {
    const { editor } = await test.step(sections.steps.setup, async () => {
      const bundleList = new BundleListPage(page, expect);
      const editor = new BundleEditorPage(page, expect);
      const createModal = new CreateAndEditBundleModal(page, expect);

      // Empty home → click "create a bundle" in the empty-state callout
      await sourceCommand(() => bundleList.goto());
      await sourceCommand(() => bundleList.expectCalloutVisible("Turn your notes into bundles"));
      await sourceCommand(() => bundleList.clickCreateBundleLink());

      // Point the new bundle at the *wrapper* directory and pick "t006 - embedded
      // media" as the initial page.
      const sourceDir = path.join(testServer.sourceGraphsDir, "wrapper-around-meadow-test-bundles-data");
      await sourceCommand(() => createModal.fillSourceDirectory(sourceDir));
      await sourceCommand(() => createModal.typeInitialPageTitle("t006 - embedded media"));
      await sourceCommand(() => createModal.selectSuggestion("t006 - embedded media"));
      await sourceCommand(() => createModal.clickCreateBundle());

      // Slug is derived from the title via lowercase → spaces+dashes collapse.
      await sourceCommand(() => editor.waitForLoad("t006-embedded-media"));
      await sourceCommand(() => checkpoint(conceptText`editor loaded with t006 - embedded media as ${conceptLink(initialPage.id, "initial page")}`));
      return { editor };
    });

    await test.step(sections.steps.selectInitialPageUseListViewReliably, async () => {
      await sourceCommand(() => editor.switchToListView());
      await sourceCommand(() => page.waitForTimeout(250));
      await sourceCommand(() => editor.clickListViewRowByExactName("t006 - embedded media"));
      await sourceCommand(() => page.waitForTimeout(250));
      await sourceCommand(() => editor.switchToGraphView());
      await sourceCommand(() => page.waitForTimeout(250));
      await sourceCommand(() => checkpoint(conceptText`initial node selected in ${conceptLink(bundleCuration.id, "graph view")}, inlinks visible`, { keyFrames: [initialPage] }));
    });

    await test.step(sections.steps.removeIncomingTraversal, async () => {
      const detail = new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect);
      await sourceCommand(() => detail.setInlinksDepth(0));
      await sourceCommand(() => page.waitForTimeout(1000));
      await sourceCommand(() => checkpoint(conceptText`after setting ${conceptLink(bundleConfig.id, "inlink depth")} to 0`));
    });

    await test.step(sections.steps.checkOutgoingMediaDepthOutlinkMediaShould, async () => {
      await sourceCommand(() => editor.switchToListView());
      await sourceCommand(() => page.waitForTimeout(250));
      await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t006 --- meadow", "png"));
      await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t006 --- meadow-flower", "svg"));
      await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t006 --- meadow-flower", "excalidraw"));
      await sourceCommand(() => checkpoint(conceptText`depth-1 outlink media still present in ${conceptLink(bundleCuration.id, "list view")}`, { keyFrames: [images, excalidraw] }));
      await sourceCommand(() => editor.sourceReview.accept());
      await sourceCommand(() => checkpoint(conceptText`accepted incoming-${conceptLink(bundleConfig.id, "depth")} change preserves the outgoing media`));

      void customBundle;

      releaseWorkerWarning();
    });
  } finally {
    // Always remove the wrapper so we don't pollute the shared source_graphs
    // directory between runs.
    rmSync(wrapperDir, { recursive: true, force: true });
  }

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: [],
  }));
});
