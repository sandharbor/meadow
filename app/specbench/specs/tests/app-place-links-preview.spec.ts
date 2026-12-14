/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from "../src/run/test-fixtures.js";
import { checkPlaceLinks, placeExamples, placesFor } from "../src/run/placeLinkCheck.js";
import { conceptLink, scenarioSections, appPlace, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleReview, bundleGeneration, bundleSharing } from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`Preview and the dialogs inside it open from their ${conceptLink(appPlace.id, "links")}`);

const description = linkedScenarioDescription(conceptText`Open each ${conceptLink(appPlace.id, "App Place")} in Preview, including its dialogs, from a fresh load. Check that Meadow reports the requested destination without a shortfall callout.`);
const sections = scenarioSections({
  followEachLinkInTurn: { type: 'test', text: conceptText`Follow each ${conceptLink(appPlace.id, "App Place")} link in Preview and check the reported destination.` },
});
const areas = scenarioAreas([bundleReview, bundleGeneration, bundleSharing]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '1baee1d2-da77-4add-8f14-a935966d01aa' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, skipMeadowHomeStateCheck }) => {
  await test.step(sections.steps.followEachLinkInTurn, async () => {
    const places = placesFor(placeExamples({ sourceGraphsDir: testServer.sourceGraphsDir }), key => key === "bundle:preview");
    await sourceCommand(() => checkPlaceLinks(page, expect, places));
    await sourceCommand(() => checkpoint(conceptText`Every ${conceptLink(appPlace.id, "App Place")} in Preview opened from its link.`, { keyFrames: [appPlace] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
