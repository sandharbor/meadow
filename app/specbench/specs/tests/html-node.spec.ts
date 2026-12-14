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
import { test, expect } from "../src/run/test-fixtures.js";
import {
  BundleEditorPage,
  BundleListPage,
  CreateAndEditBundleModal,
  PreviewPublishModal,
} from "../src/run/pages/index.js";
import { customBundle } from "../src/bundle-docs/index.js";
import { conceptLink, tracking, htmlGeneration, markdownPage, scenarioSections, htmlNode, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration, sourceSetupNew, bundleSourcing } from "../../../concepts/index.js";
import { Fixture } from "../src/run/workflows.js";

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.Minimal });

const name = linkedScenarioName(conceptText`tracks and browses a native ${conceptLink(htmlNode.id, "HTML node")} graph`);

const description = linkedScenarioDescription(conceptText`Track a native HTML page and explore its linked graph. ${conceptLink(bundleGeneration.id, "Generate")} the bundle and verify
that the HTML content is browsable.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(htmlNode.id, "HTML node")} - source graph nodes selected.` },
  trackPreviewHTMLPages: { type: 'test', text: conceptText`${conceptLink(tracking.id, "Track")} and preview the HTML pages.` },
  followLinkSecondHTMLPage: { type: 'test', text: conceptText`Follow the link to the second ${conceptLink(htmlGeneration.id, "HTML page")}.` },
  followLinkIntoMarkdown: { type: 'test', text: conceptText`Follow the link from the ${conceptLink(htmlNode.id, "HTML node")} into ${conceptLink(markdownPage.id, "Markdown")}.` },
});
const areas = scenarioAreas([bundleGeneration, bundleSourcing], { subAreas: [sourceSetupNew] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '721b46f5-299e-4185-a676-d773b7b95308' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  testServer,
  checkpoint,
  skipMeadowHomeStateCheck,
}) => {
  const { editor, previewModal, generatedBundle } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const createModal = new CreateAndEditBundleModal(page, expect);
    const previewModal = new PreviewPublishModal(page, expect);
    const generatedBundle = previewModal.generatedBundle;

    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => bundleList.clickCreateBundleLink());

    const sourceDir = path.join(testServer.sourceGraphsDir, "meadow-test-bundles-data");
    await sourceCommand(() => createModal.fillSourceDirectory(sourceDir));
    await sourceCommand(() => createModal.typeInitialPageTitle("t026 - HTML node"));
    await sourceCommand(() => createModal.selectSuggestion("t026 - HTML node"));
    await sourceCommand(() => createModal.fillDefaultTraversalDepths(3, 0));
    await sourceCommand(() => createModal.clickCreateBundle());

    await sourceCommand(() => editor.waitForLoad("t026-html-node"));
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t026 ---- first HTML page", "html"));
    await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t026 ---- second HTML page", "html"));
    await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t026 ---- shared style", "css"));
    await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t026 ---- shared behavior", "js"));
    await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t026 ---- shared image", "svg"));
    await sourceCommand(() => editor.expectListViewRowByTitleAndFileTypePresent("t026 ---- nested markdown", "md"));

    await sourceCommand(() => editor.clickSelectAll());
    await sourceCommand(() => page.waitForTimeout(500));
    await sourceCommand(() => editor.clickDeselectSensitivePagesIfVisible());
    await sourceCommand(() => page.waitForTimeout(250));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(htmlNode.id, "HTML node")} - source graph nodes selected`, { keyFrames: [htmlNode] }));
    return { editor, previewModal, generatedBundle };
  });

  await test.step(sections.steps.trackPreviewHTMLPages, async () => {
    await sourceCommand(() => editor.clickTrackAll());
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => previewModal.waitForPreviewComplete());

    await sourceCommand(() => generatedBundle.expectHeading("t026 - HTML node", 30_000));
    await sourceCommand(() => generatedBundle.clickPageLink("Open the first HTML page"));
    await sourceCommand(() => generatedBundle.expectHeading("First HTML page"));

    await sourceCommand(() => generatedBundle.expectNativeHtmlCardColor("rgb(251, 249, 255)"));
    await sourceCommand(() => generatedBundle.expectNativeHtmlSharedImageVisible());
    await sourceCommand(() => generatedBundle.expectNativeHtmlSharedScriptLoaded());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(htmlNode.id, "HTML node")} - first generated page`, { keyFrames: [htmlNode] }));
  });

  await test.step(sections.steps.followLinkSecondHTMLPage, async () => {
    await sourceCommand(() => generatedBundle.clickPageLink("Continue to the second HTML page"));
    await sourceCommand(() => generatedBundle.expectHeading("Second HTML page"));
    await sourceCommand(() => generatedBundle.expectNativeHtmlCardColor("rgb(245, 239, 255)"));
    await sourceCommand(() => generatedBundle.expectNativeHtmlSharedScriptLoaded());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(htmlNode.id, "HTML node")} - second generated page`, { keyFrames: [htmlNode] }));
  });

  await test.step(sections.steps.followLinkIntoMarkdown, async () => {
    await sourceCommand(() => generatedBundle.clickPageLink("Open the nested Markdown note"));
    await sourceCommand(() => generatedBundle.expectHeading("t026 ---- nested markdown"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(htmlNode.id, "HTML node")} - nested ${conceptLink(markdownPage.id, "Markdown")} reached from HTML`, { keyFrames: [htmlNode] }));
  });

  void customBundle;
  await sourceCommand(() => skipMeadowHomeStateCheck());
});
