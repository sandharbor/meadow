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
import { Workflows } from "../src/run/workflows.js";
import { BundleListPage, BundleEditorPage } from "../src/run/pages/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";
import { conceptLink, bundle, scenarioSections, bundles, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas } from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`navigate ${conceptLink(bundles.id, "back to bundles")} list from big bundle view`);

const description = linkedScenarioDescription(conceptText`Open the big bundle, then return to the ${conceptLink(bundles.id, "bundle list")}. The list should show the available
bundles again.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(bundle.id, "Big bundle")} loaded.` },
  returnBundleList: { type: 'test', text: conceptText`Return to the ${conceptLink(bundles.id, "bundle list")}.` },
});
const areas = scenarioAreas([bundles]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'fb52e607-1bb1-4cc8-9a88-15ab2735b7f1' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, assertMeadowHomeState }) => {
  const { bundleList, editor } = await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    const bundleList = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);

    await sourceCommand(() => wf.navigateToBigBundle());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundle.id, "big bundle")} loaded`));
    return { bundleList, editor };
  });

  await test.step(sections.steps.returnBundleList, async () => {
    await sourceCommand(() => editor.clickBackToBundles());
    await sourceCommand(() => bundleList.expectHeadingVisible());
    await sourceCommand(() => checkpoint(conceptText`back at ${conceptLink(bundles.id, "bundles")} list`));
  });

  void bigBundle;
  void bundles;

  await sourceCommand(() => assertMeadowHomeState());
});
