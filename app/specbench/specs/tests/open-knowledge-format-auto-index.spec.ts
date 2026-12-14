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
import { seedTrackedAndLinkedFile } from "../src/run/utils/index.js";
import { OpenKnowledgeFormatBundle } from "./open-knowledge-format-support.js";

const sourceIndexPageName = "index";

test.use({ bundleMode: "single-file" });

test.use({
  _preSpawnSeed: async ({}, use) => {
    await use(async ({ configDir }) => {
      seedTrackedAndLinkedFile(configDir, sourceIndexPageName, "Reserved index source page.\n");
    });
  },
});

const name = linkedScenarioName(conceptText`${conceptLink(openKnowledgeFormat.id, "OKF")}: auto-detect a source index page without reserved rename`);

const description = linkedScenarioDescription(conceptText`Enable ${conceptLink(openKnowledgeFormat.id, "Open Knowledge Format")} with an existing source index page. Meadow should use it
directly without treating it as a reserved-name rename.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(previewBrowser.id, "Preview")} loaded.` },
  enableAutomaticIndexDetection: { type: 'test', text: conceptText`Enable ${conceptLink(openKnowledgeFormat.id, "automatic index detection")}.` },
  generateKnowledgePackage: { type: 'test', text: conceptText`${conceptLink(bundleGeneration.id, "Generate")} the knowledge package.` },
  inspectGeneratedPackageFiles: { type: 'test', text: conceptText`Inspect the ${conceptLink(bundleGeneration.id, "generated")} package files.` },
});
const areas = scenarioAreas([bundleGeneration], { subAreas: [customize] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'faf07c58-2ffa-4c39-9942-d575c41bb4cc' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
  testServer,
}) => {
  const { modal } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundlePreview());
    const modal = new PreviewPublishModal(page, expect);
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(previewBrowser.id, "preview")} loaded`));
    return { modal };
  });

  const { okf } = await test.step(sections.steps.enableAutomaticIndexDetection, async () => {
    await sourceCommand(() => modal.openCustomizeSidebar());
    const customizeTab = new CustomizeTab(page, expect);
    const okf = await sourceCommand(() => customizeTab.generationOptions.openOpenKnowledgeFormatSettings());
    await sourceCommand(() => okf.expectSelectedIndex(sourceIndexPageName, "root"));
    await sourceCommand(() => checkpoint(conceptText`auto ${conceptLink(openKnowledgeFormat.id, "okf")} index page selected`, { keyFrames: [customize] }));
    return { okf };
  });

  await test.step(sections.steps.generateKnowledgePackage, async () => {
    await sourceCommand(() => okf.save());

    const changesTab = new ChangesTab(page, expect);
    await sourceCommand(() => changesTab.waitForRegenerationComplete());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(openKnowledgeFormat.id, "okf")} generation complete with source index page`, { keyFrames: [openKnowledgeFormat] }));
  });

  await test.step(sections.steps.inspectGeneratedPackageFiles, async () => {
    const bundleDir = path.join(testServer.configDir, "bundles", Bundle.Big);
    const okfBundle = new OpenKnowledgeFormatBundle(bundleDir, expect);
    await sourceCommand(() => okfBundle.expectFileToContain("index.md", "Reserved index source page."));
    okfBundle.expectFileToBeAbsent("index-original.md");
    void bigBundle;

    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(openKnowledgeFormat.id, "source index")} becomes the package entry page`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
