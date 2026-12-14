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
import { CustomizeTab, PreviewPublishModal } from '../src/run/pages/index.js';
import { Workflows } from '../src/run/workflows.js';
import { conceptLink, scenarioSections, customize, generatedBundleSearch, previewBrowser, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration, bundleReview } from '../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`regenerating from ${conceptLink(customize.id, "Customize")} keeps the current ${conceptLink(previewBrowser.id, "preview")} page`);

const description = linkedScenarioDescription(conceptText`Change a generation option while viewing a child page. The new generated
output should apply the option and keep that child page in the ${conceptLink(previewBrowser.id, "preview")}.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Child page is open before changing a ${conceptLink(bundleGeneration.id, "generation")} option.` },
  disableSearchConfirmBothOptionPageLocation: { type: 'test', text: conceptText`Disable ${conceptLink(generatedBundleSearch.id, "Search")} and confirm both the option and page location changed as intended.` },
});
const areas = scenarioAreas([bundleGeneration, bundleReview], { subAreas: [customize, generatedBundleSearch, previewBrowser] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'beb448bf-8830-4679-ab10-8b55d20306d5' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page, checkpoint, skipMeadowHomeStateCheck,
}) => {
  const { modal, originalUrl, options, releaseResource } = await test.step(sections.steps.setup, async () => {
    // Keep pages readable while their load/pageshow events wait on a resource.
    // Preview navigation must be known before a person can change an option.
    let releaseResource!: () => void;
    const resourceReleased = new Promise<void>(resolve => { releaseResource = resolve; });
    page.on('close', releaseResource);
    await page.route('**/__delayed-preview-resource', async route => {
      await resourceReleased;
      await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    });
    await page.route(/\/generation\/published\/.*\.html(?:\?.*)?$/, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace('</body>', '<img src="/__delayed-preview-resource" alt=""></body>') });
    });
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundlePreview());
    await sourceCommand(() => modal.generatedBundle.clickPageLink('t001 - deeply nested'));
    await sourceCommand(() => modal.generatedBundle.clickPageLink('t001 ---- child 1'));
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 ---- child 1'));
    const originalUrl = await sourceCommand(() => modal.generatedBundle.getUrl());
    await sourceCommand(() => modal.openCustomizeSidebar());
    const options = new CustomizeTab(page, expect).generationOptions;
    await sourceCommand(() => options.expectOptionsHeading());
    await sourceCommand(() => checkpoint(conceptText`child page is open before changing a ${conceptLink(bundleGeneration.id, "generation")} option`));
    return { modal, originalUrl, options, releaseResource };
  });

  await test.step(sections.steps.disableSearchConfirmBothOptionPageLocation, async () => {
    await sourceCommand(() => options.disableSearch());
    releaseResource();
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading('t001 ---- child 1'));
    await sourceCommand(() => modal.generatedBundle.search.expectUnavailable());
    const regeneratedUrl = await sourceCommand(() => modal.generatedBundle.getUrl());
    expect(new URL(regeneratedUrl).pathname).toBe(new URL(originalUrl).pathname);
    expect(regeneratedUrl).not.toBe(originalUrl);
    await sourceCommand(() => modal.expectPreviewNavigation(true, false));
    await sourceCommand(() => checkpoint(conceptText`Search is disabled and ${conceptLink(bundleGeneration.id, "regeneration")} retains the child page`, { keyFrames: [previewBrowser] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
