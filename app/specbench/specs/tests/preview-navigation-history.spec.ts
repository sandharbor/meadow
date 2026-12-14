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

import { test, expect } from '../src/run/test-fixtures.js';
import { PreviewPublishModal } from '../src/run/pages/index.js';
import { Workflows } from '../src/run/workflows.js';
import { conceptLink, htmlGeneration, scenarioSections, previewBrowser, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleReview } from '../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`${conceptLink(previewBrowser.id, "preview history")} navigates back and forward through generated pages`);

const description = linkedScenarioDescription(conceptText`Follow links inside the generated ${conceptLink(previewBrowser.id, "preview")}, then use the editor's Back and Forward
controls. A new link after going back should discard the forward branch.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Generated ${conceptLink(previewBrowser.id, "preview")} starts at the main page with empty history.` },
  followTwoGeneratedLinksBuildThreePage: { type: 'test', text: conceptText`Follow two ${conceptLink(htmlGeneration.id, "generated links")} to build a three-page history.` },
  returnThroughHistoryThenMoveForwardAgain: { type: 'test', text: conceptText`Return through ${conceptLink(previewBrowser.id, "history")} and then move forward again.` },
  differentLinkMiddleReplacesOldForwardBranch: { type: 'test', text: conceptText`A different link from the middle replaces the old ${conceptLink(previewBrowser.id, "forward branch")}.` },
});
const areas = scenarioAreas([bundleReview], { subAreas: [previewBrowser] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '862fa2d0-3ce1-4398-a5cc-821eb8ba8549' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page, checkpoint, skipMeadowHomeStateCheck,
}) => {
  const { modal } = await test.step(sections.steps.setup, async () => {
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundlePreview());
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('main page'));
    await sourceCommand(() => modal.expectPreviewNavigation(false, false));
    await sourceCommand(() => checkpoint(conceptText`generated ${conceptLink(previewBrowser.id, "preview")} starts at the main page with empty history`));
    return { modal };
  });

  await test.step(sections.steps.followTwoGeneratedLinksBuildThreePage, async () => {
    await sourceCommand(() => modal.generatedBundle.clickPageLink('t001 - deeply nested'));
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 - deeply nested'));
    await sourceCommand(() => modal.expectPreviewNavigation(true, false));
    await sourceCommand(() => modal.generatedBundle.clickPageLink('t001 ---- child 1'));
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 ---- child 1'));
    await sourceCommand(() => checkpoint(conceptText`two followed links appear in ${conceptLink(previewBrowser.id, "preview history")}`, { keyFrames: [previewBrowser] }));
  });

  await test.step(sections.steps.returnThroughHistoryThenMoveForwardAgain, async () => {
    await sourceCommand(() => modal.goBackInPreview());
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 - deeply nested'));
    await sourceCommand(() => modal.expectPreviewNavigation(true, true));
    await sourceCommand(() => modal.goBackInPreview());
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('main page'));
    await sourceCommand(() => modal.expectPreviewNavigation(false, true));
    await sourceCommand(() => modal.goForwardInPreview());
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 - deeply nested'));
    await sourceCommand(() => modal.goForwardInPreview());
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 ---- child 1'));
    await sourceCommand(() => modal.expectPreviewNavigation(true, false));
    await sourceCommand(() => checkpoint(conceptText`back and forward restore the expected ${conceptLink(htmlGeneration.id, "generated pages")}`, { keyFrames: [previewBrowser] }));
  });

  await test.step(sections.steps.differentLinkMiddleReplacesOldForwardBranch, async () => {
    await sourceCommand(() => modal.goBackInPreview());
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 - deeply nested'));
    await sourceCommand(() => modal.generatedBundle.clickPageLink('t001 ---- child 2'));
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 ---- child 2'));
    await sourceCommand(() => modal.expectPreviewNavigation(true, false));
    await sourceCommand(() => checkpoint(conceptText`following a new link clears the old ${conceptLink(previewBrowser.id, "forward branch")}`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
