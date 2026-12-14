/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from "../src/run/test-fixtures.js";
import { checkPlaceLinks, placeExamples, placesFor } from "../src/run/placeLinkCheck.js";
import { conceptLink, scenarioSections, appPlace, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles, bundleSourcing, bundleCuration, sourceReviewWorkspace, sourceReviewIdentity } from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`Every bundle editor ${conceptLink(appPlace.id, "surface")} opens from its link`);

const description = linkedScenarioDescription(conceptText`Open each ${conceptLink(appPlace.id, "App Place")} in the bundle editor from a fresh load. Check that Meadow reports the requested destination without a shortfall callout.`);
const sections = scenarioSections({
  followEachLinkInTurn: { type: 'test', text: conceptText`Follow each ${conceptLink(appPlace.id, "App Place")} link in the bundle editor and check the reported destination.` },
});
const areas = scenarioAreas([bundles, bundleSourcing, bundleCuration], { subAreas: [sourceReviewWorkspace, sourceReviewIdentity] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '74506a75-c49f-4ba1-aba8-fd3146b023df' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, skipMeadowHomeStateCheck }) => {
  await test.step(sections.steps.followEachLinkInTurn, async () => {
    const places = placesFor(placeExamples({ sourceGraphsDir: testServer.sourceGraphsDir }), key => key.startsWith("bundle:") && key !== "bundle:preview");
    await sourceCommand(() => checkPlaceLinks(page, expect, places));
    await sourceCommand(() => checkpoint(conceptText`every ${conceptLink(appPlace.id, "bundle editor surface")} opened from its link`, { keyFrames: [appPlace] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
