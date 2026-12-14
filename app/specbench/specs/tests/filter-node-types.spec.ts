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
import { conceptLink, fileNode, markdownPage, scenarioSections, filters, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`type ${conceptLink(filters.id, "filter")} lists concrete ${conceptLink(fileNode.id, "file types")} and solos ${conceptLink(markdownPage.id, "Markdown")}`);

const description = linkedScenarioDescription(conceptText`Inspect the available ${conceptLink(fileNode.id, "concrete file types")} and solo ${conceptLink(markdownPage.id, "Markdown")}. The graph should retain
only pages of that type.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Type ${conceptLink(filters.id, "filters")} expanded.` },
  soloMarkdownPages: { type: 'test', text: conceptText`Solo ${conceptLink(markdownPage.id, "Markdown pages")}.` },
});
const areas = scenarioAreas([bundleCuration]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '463d5905-356e-4fd4-bbc9-ef4078d3ecba' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { editor, filterPanel, markdownNodeCount } = await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const filterPanel = new FilterPanelComponent(page, expect);

    await sourceCommand(() => workflows.navigateToBigBundle());
    await sourceCommand(() => editor.expectGraphEdgeKindControlsHidden());
    await sourceCommand(() => filterPanel.expandFilterGroup("Types"));
    const markdownNodeCount = await sourceCommand(() => filterPanel.getNodeTypeCount("Markdown"));
    expect(markdownNodeCount).toBeGreaterThan(0);
    for (const typeName of ["HTML", "JavaScript", "CSS", "PNG", "GIF", "SVG", "Excalidraw"]) {
      expect(await sourceCommand(() => filterPanel.getNodeTypeCount(typeName))).toBeGreaterThan(0);
    }
    await sourceCommand(() => checkpoint(conceptText`type ${conceptLink(filters.id, "filters")} expanded`));
    return { editor, filterPanel, markdownNodeCount };
  });

  await test.step(sections.steps.soloMarkdownPages, async () => {
    await sourceCommand(() => filterPanel.soloNodeType("Markdown"));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => expect.poll(() => editor.getListViewPageCount()).toBe(markdownNodeCount));

    const visibleTypes = await sourceCommand(() => editor.getListViewNodeTypes());
    expect(visibleTypes).toHaveLength(markdownNodeCount);
    expect(visibleTypes.every(type => type.trim() === ".md")).toBe(true);
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(markdownPage.id, "Markdown nodes")} soloed`, { keyFrames: [filters, markdownPage] }));
  });

  void bigBundle;

  await sourceCommand(() => assertMeadowHomeState());
});
