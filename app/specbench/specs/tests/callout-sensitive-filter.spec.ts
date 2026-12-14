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
import { FilterPanelComponent } from "../src/run/pages/index.js";
import { Workflows } from "../src/run/workflows.js";
import { conceptLink, filters, scenarioSections, callout, sensitive, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`${conceptLink(callout.id, "Callout")} tooltip shown when hovering ${conceptLink(sensitive.id, "sensitive")} filter question mark`);

const description = linkedScenarioDescription(conceptText`Hover over the ${conceptLink(sensitive.id, "sensitive")} filter's help icon. Its ${conceptLink(callout.id, "callout")} should explain which pages the
filter includes.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(bundleCuration.id, "Bundle editor")} loaded.` },
  enableSensitiveFilter: { type: 'test', text: conceptText`Enable the ${conceptLink(sensitive.id, "sensitive")} filter.` },
  readFilterExplanation: { type: 'test', text: conceptText`Read the ${conceptLink(filters.id, "filter")} explanation.` },
  verifyTooltipCalloutVisible: { type: 'test', text: conceptText`Verify the tooltip/${conceptLink(callout.id, "callout")} is visible.` },
});
const areas = scenarioAreas([bundleCuration]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'd7b5274b-db40-4d62-a90d-228408b96202' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  await test.step(sections.steps.setup, async () => {
    const wf = new Workflows(page, expect);
    await sourceCommand(() => wf.navigateToBigBundle());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleCuration.id, "bundle editor")} loaded`));
  });

  const { filterPanel } = await test.step(sections.steps.enableSensitiveFilter, async () => {
    const filterPanel = new FilterPanelComponent(page, expect);
    await sourceCommand(() => filterPanel.enableFilter("Sensitive"));
    await sourceCommand(() => page.waitForTimeout(250));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sensitive.id, "sensitive")} filter enabled`));
    return { filterPanel };
  });

  await test.step(sections.steps.readFilterExplanation, async () => {
    await sourceCommand(() => filterPanel.hoverFilterQuestionIcon("Sensitive"));
    await sourceCommand(() => page.waitForTimeout(300));
  });

  await test.step(sections.steps.verifyTooltipCalloutVisible, async () => {
    await sourceCommand(() => filterPanel.expectFilterTooltipVisible(
      "Sensitive",
      "Pages with",
      "meadow-sensitive: true",
    ));

    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sensitive.id, "sensitive")} filter callout tooltip visible`, { keyFrames: [callout, sensitive] }));
  });

  void bigBundle;

  await sourceCommand(() => assertMeadowHomeState());
});
