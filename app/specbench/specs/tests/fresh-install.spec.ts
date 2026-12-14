/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { execFileSync } from "node:child_process";

import { MeadowHomeFiles } from '../src/run/utils/index.js';
import { test, expect } from "../src/run/test-fixtures.js";
import { BundleListPage } from "../src/run/pages/index.js";
import { conceptLink, meadowHome, scenarioSections, emptyHome, homeCommit, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles } from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });

test.use({ fixtureHome: "empty" });

const name = linkedScenarioName(conceptText`${conceptLink(emptyHome.id, "Fresh install")} creates the Meadow Home and opens an empty bundle list`);

const description = linkedScenarioDescription(conceptText`Launch Meadow when its home folder does not exist, as on a ${conceptLink(emptyHome.id, "fresh install")}. The
application creates the home, records its format, makes the initial Meadow Home
commit, and opens an ${conceptLink(bundles.id, "empty bundle list")} that invites the first bundle.`);
const sections = scenarioSections({
  openApplicationAgainstHomeDidNotExist: { type: 'test', text: conceptText`Open the application against a ${conceptLink(emptyHome.id, "home")} that did not exist before launch.` },
  checkHomeApplicationCreated: { type: 'test', text: conceptText`Check the ${conceptLink(emptyHome.id, "home")} the application created.` },
});
const areas = scenarioAreas([bundles]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '793de8b7-8389-4f34-a9ad-6c9f4a3fa593' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  await test.step(sections.steps.openApplicationAgainstHomeDidNotExist, async () => {
    const bundleList = new BundleListPage(page, expect);
    await sourceCommand(() => bundleList.goto());
    await sourceCommand(() => bundleList.expectCalloutVisible("Turn your notes into bundles"));
    await sourceCommand(() => checkpoint(conceptText`a fresh install opens the ${conceptLink(bundles.id, "empty bundle list")}`, { keyFrames: [emptyHome] }));
  });

  await test.step(sections.steps.checkHomeApplicationCreated, async () => {
    const home = testServer.configDir;
    expect(new MeadowHomeFiles(home).formatVersion()).toBe(1);
    const commits = execFileSync("git", ["log", "--format=%s"], { cwd: home, encoding: "utf8" }).trim().split("\n");
    expect(commits.at(-1)).toBe("meadow_app: initial Meadow Home commit");
    const ignored = new MeadowHomeFiles(home).ignoreRules();
    expect(ignored).toContain("app/resources.local.yaml");
    await sourceCommand(() => checkpoint(conceptText`the application made the initial ${conceptLink(meadowHome.id, "Meadow Home")} commit`, { keyFrames: [homeCommit] }));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
