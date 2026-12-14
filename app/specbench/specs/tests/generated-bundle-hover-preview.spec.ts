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
  CustomizeTab,
  PreviewPublishModal,
} from "../src/run/pages/index.js";
import { Workflows } from "../src/run/workflows.js";
import { conceptLink, previewBrowser, scenarioSections, customize, htmlGeneration, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`generated-bundle ${conceptLink(htmlGeneration.id, "hover preview links")} navigate from nested pages`);

const description = linkedScenarioDescription(conceptText`Open a nested ${conceptLink(htmlGeneration.id, "generated page")} and hover over a link to a root page. Links inside the
preview should resolve against that root page and navigate correctly.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The ${conceptLink(bundleGeneration.id, "generated")} bundle has hover previews enabled.` },
  inspectRootBacklinkNestedPage: { type: 'test', text: conceptText`Inspect a root ${conceptLink(previewBrowser.id, "backlink")} from a nested page.` },
  thisBacklinkFetchesRootPageWhileCurrent: { type: 'test', text: conceptText`This backlink fetches a root page while the current page is nested under t001/. Its ${conceptLink(previewBrowser.id, "preview")} links must resolve against the fetched root page, not against the nested page displaying the popup.` },
  followLinkInHoverPreview: { type: 'test', text: conceptText`Follow the link in the hover ${conceptLink(previewBrowser.id, "preview")}.` },
});
const areas = scenarioAreas([bundleGeneration], { subAreas: [customize] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '6f8a8ed1-f84c-4753-b987-cef81539b2d8' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
  addKeyFrame,
}) => {
  const { generatedBundle } = await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    await sourceCommand(() => workflows.navigateToBigBundlePreview());

    const modal = new PreviewPublishModal(page, expect);
    const generatedBundle = modal.generatedBundle;
    const customizeTab = new CustomizeTab(page, expect);

    await sourceCommand(() => modal.openCustomizeSidebar());
    const previewDone = page.waitForResponse(response =>
      response.url().includes("/preview-stream"),
    );
    await sourceCommand(() => customizeTab.generationOptions.enableHoverPreview());
    await sourceCommand(() => previewDone);
    await sourceCommand(() => generatedBundle.hoverPreview.expectAvailable());
    await sourceCommand(() => generatedBundle.expectHeading("main page", 60_000));
    await sourceCommand(() => addKeyFrame(customize));
    await sourceCommand(() => modal.closeCustomizeSidebar());

    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(bundleGeneration.id, "generated")} bundle has hover previews enabled`));
    return { generatedBundle };
  });

  await test.step(sections.steps.inspectRootBacklinkNestedPage, async () => {
    await sourceCommand(() => generatedBundle.clickPageLink("t001 - deeply nested"));
    await sourceCommand(() => generatedBundle.expectHeading("t001 - deeply nested"));
    await sourceCommand(() => generatedBundle.clickPageLink("t001 ---- child 1"));
    await sourceCommand(() => generatedBundle.expectHeading("t001 ---- child 1"));
  });

  await test.step(sections.steps.thisBacklinkFetchesRootPageWhileCurrent, async () => {
    await sourceCommand(() => generatedBundle.hoverPreview.hoverFooterLink("t001 - deeply nested"));
    await sourceCommand(() => generatedBundle.hoverPreview.expectLinkHref(
      "t001 ---- child 2",
      /\/t001\/deeper\/t001%20----%20child%202\.html$/,
    ));
    await sourceCommand(() => generatedBundle.hoverPreview.expectLinkDecorationMatchesFooterLink(
      "t001 ---- child 2",
      "t001 - deeply nested",
    ));
    await sourceCommand(() => checkpoint(conceptText`hover ${conceptLink(previewBrowser.id, "preview")} exposes a navigable nested-page link`, { keyFrames: [htmlGeneration] }));
  });

  await test.step(sections.steps.followLinkInHoverPreview, async () => {
    await sourceCommand(() => generatedBundle.hoverPreview.clickLink("t001 ---- child 2"));
    await sourceCommand(() => generatedBundle.expectHeading("t001 ---- child 2"));
    await sourceCommand(() => checkpoint(conceptText`navigated through hover ${conceptLink(previewBrowser.id, "preview")} link`));
  });

  void bigBundle;
  await sourceCommand(() => skipMeadowHomeStateCheck());
});
