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
import { PreviewPublishModal, ChangesTab, CustomizeTab } from "../src/run/pages/index.js";
import { Workflows, Bundle } from "../src/run/workflows.js";
import { conceptLink, previewBrowser, scenarioSections, customize, openKnowledgeFormat, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleGeneration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";
import { seedTrackedAndLinkedFile, seedTrackedFile } from "../src/run/utils/index.js";
import { OpenKnowledgeFormatBundle } from "./open-knowledge-format-support.js";

const releaseNotesPageName = "OKF custom release notes";
const orphanLogChoicePageName = "OKF orphan log choice";

test.use({ bundleMode: "single-file" });

test.use({
  _preSpawnSeed: async ({}, use) => {
    await use(async ({ configDir }) => {
      seedTrackedAndLinkedFile(configDir, releaseNotesPageName, "Custom OKF release notes.\n");
      seedTrackedFile(configDir, orphanLogChoicePageName, "This tracked page is not reachable from the main page.\n");
    });
  },
});

const name = linkedScenarioName(conceptText`${conceptLink(openKnowledgeFormat.id, "OKF")}: choose a custom tracked log page from the settings typeahead`);

const description = linkedScenarioDescription(conceptText`Choose a tracked page as the ${conceptLink(openKnowledgeFormat.id, "Open Knowledge Format")} log through the settings search.
Generate the bundle and verify that the chosen page becomes the log.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(previewBrowser.id, "Preview")} loaded.` },
  chooseCustomLogPage: { type: 'test', text: conceptText`Choose a ${conceptLink(openKnowledgeFormat.id, "custom log page")}.` },
  generateKnowledgePackage: { type: 'test', text: conceptText`${conceptLink(bundleGeneration.id, "Generate")} the knowledge package.` },
  inspectGeneratedPackageFiles: { type: 'test', text: conceptText`Inspect the ${conceptLink(bundleGeneration.id, "generated")} package files.` },
});
const areas = scenarioAreas([bundleGeneration], { subAreas: [customize] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'd5c7a445-f8b2-4d0a-8896-acb8452cfc86' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
  testServer,
}) => {
  const { modal } = await test.step(sections.steps.setup, async () => {
    let delayedInitialOptions = false;
    await sourceCommand(() => page.route("**/generation/open-knowledge-format/log-page-options?*", async route => {
      const requestUrl = new URL(route.request().url());
      if (!delayedInitialOptions && requestUrl.searchParams.get("query") === "") {
        delayedInitialOptions = true;
        await new Promise(resolve => setTimeout(resolve, 750));
      }
      await route.continue();
    }));

    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundlePreview());
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(previewBrowser.id, "preview")} loaded`));
    return { modal };
  });

  const { okf } = await test.step(sections.steps.chooseCustomLogPage, async () => {
    await sourceCommand(() => modal.openCustomizeSidebar());
    const customizeTab = new CustomizeTab(page, expect);
    const okf = await sourceCommand(() => customizeTab.generationOptions.openOpenKnowledgeFormatSettings());
    await sourceCommand(() => okf.expectLogPageNotSuggested(orphanLogChoicePageName, "orphan"));
    await sourceCommand(() => okf.chooseLogPage(releaseNotesPageName));
    await sourceCommand(() => checkpoint(conceptText`custom ${conceptLink(openKnowledgeFormat.id, "okf")} log page selected`, { keyFrames: [customize] }));
    return { okf };
  });

  await test.step(sections.steps.generateKnowledgePackage, async () => {
    await sourceCommand(() => okf.save());

    const changesTab = new ChangesTab(page, expect);
    await sourceCommand(() => changesTab.waitForRegenerationComplete());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} generation complete with custom log page`, { keyFrames: [openKnowledgeFormat] }));
  });

  await test.step(sections.steps.inspectGeneratedPackageFiles, async () => {
    const bundleDir = path.join(testServer.configDir, "bundles", Bundle.Big);
    const okfBundle = new OpenKnowledgeFormatBundle(bundleDir, expect);
    await sourceCommand(() => okfBundle.expectFileToContain("log.md", "Custom OKF release notes."));
    void bigBundle;

    await sourceCommand(() => checkpoint(conceptText`the selected log becomes the ${conceptLink(openKnowledgeFormat.id, "package")} log page`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
