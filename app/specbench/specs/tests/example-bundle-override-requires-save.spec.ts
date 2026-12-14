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
import {
  BundleListPage,
  BundleEditorPage,
  SelectedPageDetailComponent,
  FilterPanelComponent,
} from "../src/run/pages/index.js";
import { Fixture } from "../src/run/workflows.js";
import { conceptLink, bundle, nodeDetails, scenarioSections, bundleConfig, overrides, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, bundleSourcing, sourceReviewWorkspace } from "../../../concepts/index.js";
import { exampleBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

test.use({ fixtureHome: Fixture.Minimal });

const name = linkedScenarioName(conceptText`adding a ${conceptLink(overrides.id, "depth override")} on a child page requires proposal acceptance`);

const description = linkedScenarioDescription(conceptText`Add a ${conceptLink(overrides.id, "depth override")} to a child page. Unlike simple tracking changes, the override
should remain pending until explicitly saved.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(bundle.id, "Example bundle")} loaded.` },
  selectPageWithoutOverride: { type: 'test', text: conceptText`Select a page without an ${conceptLink(overrides.id, "override")}.` },
  selectNonInitialChildPageHasNo: { type: 'test', text: conceptText`Select a non-initial child page that has no existing ${conceptLink(overrides.id, "override")}.` },
  expandPageSDetailsReachOutlinkDepth: { type: 'test', text: conceptText`Expand the page's details to reach the outlink ${conceptLink(overrides.id, "depth override")} controls.` },
  stageTraversalOverrideWithoutChangingAcceptedCuration: { type: 'test', text: conceptText`Stage a traversal ${conceptLink(overrides.id, "override")} without changing accepted curation.` },
  findPageUsingOverrideFilterVerifyOverride: { type: 'test', text: conceptText`Find the page using the ${conceptLink(overrides.id, "override")} filter. Verify the override persisted: the Depth Override filter should now include "First Principles Thinking".` },
});
const areas = scenarioAreas([bundleCuration, bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '37d9c264-c863-4ac7-8b91-402f52ef1ffb' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { editor, filterPanel } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const filterPanel = new FilterPanelComponent(page, expect);

    // Add the example bundle from the empty state
    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => bundleList.clickAddExampleBundleLink());
    await sourceCommand(() => editor.waitForLoad("example-bundle"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundle.id, "example bundle")} loaded`));
    return { editor, filterPanel };
  });

  await test.step(sections.steps.selectPageWithoutOverride, async () => {
    await sourceCommand(() => editor.expectUndoNotVisible());
  });

  await test.step(sections.steps.selectNonInitialChildPageHasNo, async () => {
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => page.waitForTimeout(250));
    await sourceCommand(() => editor.clickListViewRowByExactName("First Principles Thinking"));
    await sourceCommand(() => page.waitForTimeout(500));
  });

  const { detail } = await test.step(sections.steps.expandPageSDetailsReachOutlinkDepth, async () => {
    const detail = new SelectedPageDetailComponent(
      editor.getSelectedPageRoot(),
      expect,
    );
    await sourceCommand(() => detail.openDetails());
    await sourceCommand(() => checkpoint(conceptText`child page selected with ${conceptLink(nodeDetails.id, "details")} open`));
    return { detail };
  });

  await test.step(sections.steps.stageTraversalOverrideWithoutChangingAcceptedCuration, async () => {
    await sourceCommand(() => detail.addOutlinksDepthOverride(0));
    await sourceCommand(() => expect(editor.sourceReview.root).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(overrides.id, "override")} is captured in the sourcing proposal`, { keyFrames: [bundleConfig] }));
    await sourceCommand(() => editor.sourceReview.defer());
    await sourceCommand(() => editor.expectUndoNotVisible());
    await sourceCommand(() => editor.sourceReview.open());
    await sourceCommand(() => editor.sourceReview.accept());
    await sourceCommand(() => checkpoint(conceptText`accepted ${conceptLink(overrides.id, "override")} is now available to curation`));
  });

  await test.step(sections.steps.findPageUsingOverrideFilterVerifyOverride, async () => {
    await sourceCommand(() => filterPanel.enableFilter("Depth Override"));
    await sourceCommand(() => filterPanel.clickSoloOnFilter("Depth Override"));
    await sourceCommand(() => page.waitForTimeout(250));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => page.waitForTimeout(250));

    await sourceCommand(() => editor.expectListViewRowByExactNamePresent("First Principles Thinking"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(overrides.id, "override")} page appears under Depth Override filter`, { keyFrames: [overrides] }));
  });

  void exampleBundle;

  await sourceCommand(() => assertMeadowHomeState());
});
