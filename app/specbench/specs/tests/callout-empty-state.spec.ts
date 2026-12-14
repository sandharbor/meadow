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
import { BundleListPage } from "../src/run/pages/index.js";
import { conceptLink, sourceSetupNew, scenarioSections, callout, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles as bundlesArea } from "../../../concepts/index.js";
import { bundles } from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });

test.use({ fixtureHome: "home_fixture_minimal" });

const name = linkedScenarioName(conceptText`${conceptLink(callout.id, "Callout")} turn your notes into bundles shown on empty state`);

const description = linkedScenarioDescription(conceptText`Open an empty MeadowHome. The welcome ${conceptLink(callout.id, "callout")} should explain how to turn notes into a
bundle.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(bundles.id, "Empty bundle list")} loaded.` },
  checkInvitationCreateBundle: { type: 'test', text: conceptText`Check the invitation to ${conceptLink(sourceSetupNew.id, "create a bundle")}.` },
});
const areas = scenarioAreas([bundlesArea]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'dbc2cba3-81b2-4fc8-9f2b-886298b8a570' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, assertMeadowHomeState }) => {
  const { bundleList } = await test.step(sections.steps.setup, async () => {
    const bundleList = new BundleListPage(page, expect);
    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundles.id, "empty bundle list")} loaded`));
    return { bundleList };
  });

  await test.step(sections.steps.checkInvitationCreateBundle, async () => {
    await sourceCommand(() => bundleList.expectCalloutVisible("Turn your notes into bundles"));
    await sourceCommand(() => checkpoint(conceptText`turn your notes into bundles ${conceptLink(callout.id, "callout")} visible`, { keyFrames: [callout] }));
  });

  void bundles;

  await sourceCommand(() => assertMeadowHomeState());
});
