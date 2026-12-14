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
  BundleEditorPage,
  PreviewPublishModal,
} from "../src/run/pages/index.js";
import { Workflows } from "../src/run/workflows.js";
import { conceptLink, previewBrowser, scenarioSections, tracking, callout, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, bundleReview } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`Preview reopens on Review step after ${conceptLink(tracking.id, "tracking pages")} via Check Them link`);

const description = linkedScenarioDescription(conceptText`Follow the preview warning's Check Them link and ${conceptLink(tracking.id, "track")} more pages. Reopening preview
should return to Review so the new output can be inspected.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Share tab with ${conceptLink(tracking.id, "untracked")} warning.` },
  inspectUntrackedPages: { type: 'test', text: conceptText`Inspect the ${conceptLink(tracking.id, "untracked pages")}.` },
  trackSafePagesThisLeavesSensitivePages: { type: 'test', text: conceptText`${conceptLink(tracking.id, "Track")} the safe pages. This leaves sensitive pages untracked so the "untracked page" warning still appears when we reopen the preview modal.` },
  reopenPreview: { type: 'test', text: conceptText`Reopen the ${conceptLink(previewBrowser.id, "preview")}.` },
});
const areas = scenarioAreas([bundleCuration, bundleReview]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '21247a8b-c295-4725-a5dd-d78f071f8e4d' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
}) => {
  const { editor, modal } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const modal = new PreviewPublishModal(page, expect);

    await sourceCommand(() => wf.navigateToBigBundleShareTab());
    await sourceCommand(() => modal.expectUntrackedPagesWarning());
    await sourceCommand(() => checkpoint(conceptText`share tab with ${conceptLink(tracking.id, "untracked")} warning`));
    return { editor, modal };
  });

  await test.step(sections.steps.inspectUntrackedPages, async () => {
    await sourceCommand(() => modal.clickCheckUntrackedPages());
    await sourceCommand(() => page.waitForTimeout(500));
    await sourceCommand(() => checkpoint(conceptText`modal closed - ${conceptLink(tracking.id, "untracked")} filter active`, { keyFrames: [callout] }));
  });

  await test.step(sections.steps.trackSafePagesThisLeavesSensitivePages, async () => {
    await sourceCommand(() => editor.clickSelectAll());
    await sourceCommand(() => page.waitForTimeout(500));

    await sourceCommand(() => editor.clickDeselectSensitivePagesIfVisible());
    await sourceCommand(() => page.waitForTimeout(250));

    await sourceCommand(() => editor.clickTrackAll());
    await sourceCommand(() => checkpoint(conceptText`non-sensitive ${conceptLink(tracking.id, "untracked pages")} tracked`, { keyFrames: [tracking] }));
  });

  await test.step(sections.steps.reopenPreview, async () => {
    await sourceCommand(() => editor.clickPreview());
    await sourceCommand(() => modal.waitForPreviewComplete());
    await sourceCommand(() => modal.expectUntrackedPagesWarning());
    await sourceCommand(() => modal.expectOnReviewStep());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(previewBrowser.id, "preview")} reopens on review step not share step`));
  });

  void bigBundle;

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
