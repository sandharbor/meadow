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

const sourceIndexPageName = "index";
const chosenLogPageName = "OKF chosen log substitute";
const orphanLogSubstitutePageName = "OKF orphan log substitute";

test.use({ bundleMode: "single-file" });

test.use({
  _preSpawnSeed: async ({}, use) => {
    await use(async ({ configDir }) => {
      seedTrackedAndLinkedFile(configDir, sourceIndexPageName, "Auto OKF index source page.\n");
      seedTrackedAndLinkedFile(configDir, chosenLogPageName, "Chosen OKF log substitute.\n");
      seedTrackedFile(configDir, orphanLogSubstitutePageName, "This tracked page is not reachable from the main page.\n");
    });
  },
});

const name = linkedScenarioName(conceptText`${conceptLink(openKnowledgeFormat.id, "OKF")}: auto-detect index.md and choose a tracked non-log page as log.md`);

const description = linkedScenarioDescription(conceptText`Use a source index page and choose another tracked page as the ${conceptLink(openKnowledgeFormat.id, "Open Knowledge Format")}
log. Check that the export uses both selections correctly.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(previewBrowser.id, "Preview")} loaded.` },
  chooseIndexLogPages: { type: 'test', text: conceptText`Choose the ${conceptLink(openKnowledgeFormat.id, "index")} and log pages.` },
  generateKnowledgePackage: { type: 'test', text: conceptText`${conceptLink(bundleGeneration.id, "Generate")} the knowledge package.` },
  inspectGeneratedPackageFiles: { type: 'test', text: conceptText`Inspect the ${conceptLink(bundleGeneration.id, "generated")} package files.` },
});
const areas = scenarioAreas([bundleGeneration], { subAreas: [customize] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '04a0b687-06a3-43d2-a523-ea09ea749045' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
  testServer,
}) => {
  const { modal } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundlePreview());
    const optionsUrl = `/api/bundles/${Bundle.Big}/generation/open-knowledge-format/log-page-options?query=OKF&limit=200`;
    const concurrentOptions = await sourceCommand(() => Promise.all(
      Array.from({ length: 6 }, () => page.request.get(optionsUrl)),
    ));
    for (const response of concurrentOptions) {
      expect(response.ok(), await sourceCommand(() => response.text())).toBe(true);
      const options = await sourceCommand(() => response.json()) as { pages: Array<{ title: string }> };
      expect(options.pages.map(candidate => candidate.title)).toContain(chosenLogPageName);
      expect(options.pages.map(candidate => candidate.title)).not.toContain(orphanLogSubstitutePageName);
    }
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(previewBrowser.id, "preview")} loaded`));
    return { modal };
  });

  const { okf } = await test.step(sections.steps.chooseIndexLogPages, async () => {
    await sourceCommand(() => modal.openCustomizeSidebar());
    const customizeTab = new CustomizeTab(page, expect);
    const okf = await sourceCommand(() => customizeTab.generationOptions.openOpenKnowledgeFormatSettings());
    await sourceCommand(() => okf.expectSelectedIndex(sourceIndexPageName, "root"));
    await sourceCommand(() => okf.expectNoReachableLogPageFound());
    await sourceCommand(() => okf.expectLogPageNotSuggested(orphanLogSubstitutePageName, "orphan"));
    await sourceCommand(() => okf.chooseLogPage(chosenLogPageName));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "auto index")} and custom log selected`, { keyFrames: [customize] }));
    return { okf };
  });

  await test.step(sections.steps.generateKnowledgePackage, async () => {
    await sourceCommand(() => okf.save());

    const changesTab = new ChangesTab(page, expect);
    await sourceCommand(() => changesTab.waitForRegenerationComplete());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} generation complete with auto index and custom log`, { keyFrames: [openKnowledgeFormat] }));
  });

  await test.step(sections.steps.inspectGeneratedPackageFiles, async () => {
    const bundleDir = path.join(testServer.configDir, "bundles", Bundle.Big);
    const okfBundle = new OpenKnowledgeFormatBundle(bundleDir, expect);
    await sourceCommand(() => okfBundle.expectFileToContain("index.md", "Auto OKF index source page."));
    await sourceCommand(() => okfBundle.expectFileToContain("log.md", "Chosen OKF log substitute."));
    okfBundle.expectFileToBeAbsent("index-original.md");
    void bigBundle;

    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(openKnowledgeFormat.id, "package")} contains the automatic index and the selected custom log`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
