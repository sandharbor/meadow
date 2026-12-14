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
import { CustomizeTab, GeneratedBundle, PreviewPublishModal } from "../src/run/pages/index.js";
import { Workflows } from "../src/run/workflows.js";
import { conceptLink, bundle, scenarioSections, customize, htmlGeneration, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration } from "../../../concepts/index.js";
import { bigBundle, smallBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(customize.id, "folder navigation defaults")} can be global or per bundle and reader choices stay isolated on one host`);

const description = linkedScenarioDescription(conceptText`Set global and per-${conceptLink(bundle.id, "bundle")} folder navigation defaults. Reader choices should persist for
each bundle without leaking into another bundle on the same host.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Small ${conceptLink(bundle.id, "bundle")} remembers the reader opening navigation.` },
  checkAnotherBundleNoReaderPreference: { type: 'test', text: conceptText`Check another ${conceptLink(bundle.id, "bundle")} with no reader preference.` },
  reopenFirstBundle: { type: 'test', text: conceptText`Reopen the ${conceptLink(bundle.id, "first bundle")}.` },
  publisherChangingDefaultDoesNotOverrideReturning: { type: 'test', text: conceptText`A publisher changing the default does not ${conceptLink(customize.id, "override")} a returning reader.` },
  checkNewReaderSession: { type: 'test', text: conceptText`Check a ${conceptLink(customize.id, "new reader session")}.` },
  localPreviewsRequireReadOnlyAccessCookies: { type: 'test', text: conceptText`Local previews require read-only access cookies. Leave local storage empty so this browser still represents a first-time ${conceptLink(bundle.id, "bundle")} reader.` },
  verifyScenarioNewReaderReceivesBundleDefault: { type: 'test', text: conceptText`Check that a new reader receives the ${conceptLink(bundle.id, "bundle")} default while returning readers retain their choice.` },
});
const areas = scenarioAreas([bundleGeneration], { subAreas: [customize] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'ed1db37f-0e07-43db-af7c-bda2a5d6fdee' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page, browser, checkpoint, skipMeadowHomeStateCheck, addKeyFrame,
}) => {
  const { workflows, modal, options, navigation } = await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    const modal = new PreviewPublishModal(page, expect);
    const options = new CustomizeTab(page, expect).generationOptions;
    const navigation = modal.generatedBundle.folderNavigation;

    await sourceCommand(() => workflows.navigateToSmallBundlePreview());
    await sourceCommand(() => modal.openCustomizeSidebar());
    await sourceCommand(() => options.enableFolderNavigation());
    await sourceCommand(() => options.openFolderNavigationSettings());
    await sourceCommand(() => options.setFolderNavigationDefaults('closed', 'inherit'));
    await sourceCommand(() => addKeyFrame(customize));
    await sourceCommand(() => options.saveFolderNavigationSettings());
    await sourceCommand(() => navigation.expectClosed());
    await sourceCommand(() => options.openFolderNavigationSettings());
    await sourceCommand(() => options.expectFolderNavigationDefaults('closed', 'inherit'));
    await sourceCommand(() => options.cancelFolderNavigationSettings());
    await sourceCommand(() => navigation.open());
    await sourceCommand(() => navigation.reload());
    await sourceCommand(() => navigation.expectOpen());
    await sourceCommand(() => checkpoint(conceptText`small ${conceptLink(bundle.id, "bundle")} remembers the reader opening navigation`));
    return { workflows, modal, options, navigation };
  });

  const { bigUrl } = await test.step(sections.steps.checkAnotherBundleNoReaderPreference, async () => {
    await sourceCommand(() => workflows.navigateToBigBundlePreview());
    await sourceCommand(() => modal.openCustomizeSidebar());
    await sourceCommand(() => options.enableFolderNavigation());
    await sourceCommand(() => navigation.expectClosed());
    await sourceCommand(() => options.openFolderNavigationSettings());
    await sourceCommand(() => options.expectFolderNavigationDefaults('closed', 'inherit'));
    await sourceCommand(() => options.setFolderNavigationDefaults('closed', 'open'));
    await sourceCommand(() => options.saveFolderNavigationSettings());
    await sourceCommand(() => navigation.expectOpen());
    const bigUrl = await sourceCommand(() => modal.generatedBundle.getUrl());
    await sourceCommand(() => navigation.close());
    await sourceCommand(() => checkpoint(conceptText`big bundle ${conceptLink(customize.id, "override")} opens navigation without borrowing the small bundle preference`));
    return { bigUrl };
  });

  const { smallUrl } = await test.step(sections.steps.reopenFirstBundle, async () => {
    await sourceCommand(() => workflows.navigateToSmallBundlePreview());
    await sourceCommand(() => navigation.expectOpen());
    const smallUrl = await sourceCommand(() => modal.generatedBundle.getUrl());
    expect(new URL(smallUrl).origin).toBe(new URL(bigUrl).origin);
    await sourceCommand(() => modal.openCustomizeSidebar());
    await sourceCommand(() => options.openFolderNavigationSettings());
    await sourceCommand(() => options.setFolderNavigationDefaults('open', 'closed'));
    await sourceCommand(() => options.saveFolderNavigationSettings());
    return { smallUrl };
  });

  await test.step(sections.steps.publisherChangingDefaultDoesNotOverrideReturning, async () => {
    await sourceCommand(() => navigation.expectOpen());
    await sourceCommand(() => options.openFolderNavigationSettings());
    await sourceCommand(() => options.expectFolderNavigationDefaults('open', 'closed'));
    await sourceCommand(() => options.cancelFolderNavigationSettings());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(customize.id, "returning reader choice")} takes precedence over the new closed default`, { keyFrames: [htmlGeneration] }));
  });

  const { newVisitor } = await test.step(sections.steps.checkNewReaderSession, async () => {
    const newVisitor = await sourceCommand(() => browser.newContext());
    return { newVisitor };
  });

  try {
    await test.step(sections.steps.localPreviewsRequireReadOnlyAccessCookies, async () => {
      await sourceCommand(async () => newVisitor.addCookies((await page.context().cookies()).filter(cookie => cookie.name === 'meadow-preview-v1')));
      const reader = await sourceCommand(() => newVisitor.newPage());
      const freshNavigation = GeneratedBundle.onPage(reader, expect).folderNavigation;
      const smallResponse = await sourceCommand(() => reader.goto(smallUrl));
      expect(smallResponse?.ok()).toBe(true);
      await sourceCommand(() => freshNavigation.expectClosed());
      await sourceCommand(() => reader.setViewportSize({ width: 390, height: 844 }));
      await sourceCommand(() => freshNavigation.expectClosed());
      await sourceCommand(() => freshNavigation.open());
      await sourceCommand(() => reader.setViewportSize({ width: 1200, height: 800 }));
      await sourceCommand(() => freshNavigation.expectOpen());
      await sourceCommand(() => reader.reload());
      await sourceCommand(() => freshNavigation.expectOpen());
      await sourceCommand(() => freshNavigation.close());
      await sourceCommand(() => reader.goto(bigUrl));
      await sourceCommand(() => freshNavigation.expectOpen());
      await sourceCommand(() => reader.setViewportSize({ width: 390, height: 844 }));
      await sourceCommand(() => reader.reload());
      await sourceCommand(() => freshNavigation.expectOpen());
    });
  } finally {
    await sourceCommand(() => newVisitor.close());
  }

  await test.step(sections.steps.verifyScenarioNewReaderReceivesBundleDefault, async () => {
    void bigBundle;
    void smallBundle;
    await sourceCommand(() => checkpoint(conceptText`a new reader receives the ${conceptLink(bundle.id, "bundle")} default while returning readers retain their choice`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
