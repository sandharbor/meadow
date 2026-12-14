/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { realpathSync } from "node:fs";
import path from "node:path";
import { test, expect } from "../src/run/test-fixtures.js";
import { BundleListPage, BundleEditorPage, CreateAndEditBundleModal } from "../src/run/pages/index.js";
import { Fixture } from "../src/run/workflows.js";
import { MeadowHomeBundleConfig } from "../src/run/utils/index.js";
import { scenarioSections, conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles, bundleSourcing, sourceSetupNew, bundleSource } from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.Minimal });

const name = linkedScenarioName(conceptText`New bundles offer only ${conceptLink(bundleSource.id, "source directories")} saved by earlier bundles`);
const description = linkedScenarioDescription(conceptText`Create two bundles from different directories. Check when the ${conceptLink(bundleSource.id, "source directory")} picker appears, then reuse the older directory to find a page and save a third bundle.`);
const sections = scenarioSections({
  first: { type: "test", text: conceptText`Start with no bundles and enter the first ${conceptLink(bundleSource.id, "source directory")}.` },
  second: { type: "test", text: conceptText`Check that the first ${conceptLink(bundleSource.id, "source directory")} is the default with no alternatives. Create a bundle from a different directory.` },
  reuse: { type: "test", text: conceptText`Switch from the newest directory to the only other saved ${conceptLink(bundleSource.id, "source directory")} and create a bundle there.` },
});
const areas = scenarioAreas([bundles, bundleSourcing], { subAreas: [sourceSetupNew] });

test(name.name, { annotation: [{ type: "scenario-id", description: "5655d565-c1b0-4d2f-a726-0f6bcc9cf8cd" }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const list = new BundleListPage(page, expect);
  const modal = new CreateAndEditBundleModal(page, expect);
  const editor = new BundleEditorPage(page, expect);
  const root = realpathSync(path.join(testServer.sourceGraphsDir, "meadow-test-bundles-data"));
  const first = path.join(root, "t001");
  const second = path.join(root, "t002");

  await test.step(sections.steps.first, async () => {
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickCreateBundleLink());
    await sourceCommand(() => modal.expectSourceDirectoryChoices("", []));
    await sourceCommand(() => checkpoint(conceptText`An empty bundle list supplies no ${conceptLink(bundleSource.id, "source directory")}.`, { keyFrames: [sourceSetupNew] }));
    await sourceCommand(() => modal.fillSourceDirectory(first));
    await sourceCommand(() => modal.typeInitialPageTitle("t001 ---- child 1"));
    await sourceCommand(() => modal.selectSuggestion("t001 ---- child 1"));
    await sourceCommand(() => modal.clickCreateBundle());
    await sourceCommand(() => editor.waitForLoad("t001-child-1"));
  });

  await test.step(sections.steps.second, async () => {
    await sourceCommand(() => editor.clickBackToBundles());
    await sourceCommand(() => list.clickCreateNewBundle());
    await sourceCommand(() => modal.expectSourceDirectoryChoices(first, []));
    await sourceCommand(() => checkpoint(conceptText`The only ${conceptLink(bundleSource.id, "saved directory")} is preselected without a picker.`, { keyFrames: [sourceSetupNew] }));
    await sourceCommand(() => modal.changeSourceDirectory(second));
    await sourceCommand(() => modal.typeInitialPageTitle("t002 ---- points to root dup"));
    await sourceCommand(() => modal.selectSuggestion("t002 ---- points to root dup"));
    await sourceCommand(() => modal.clickCreateBundle());
    await sourceCommand(() => editor.waitForLoad("t002-points-to-root-dup"));
  });

  await test.step(sections.steps.reuse, async () => {
    await sourceCommand(() => editor.clickBackToBundles());
    await sourceCommand(() => list.clickCreateNewBundle());
    await sourceCommand(() => modal.expectSourceDirectoryChoices(second, [first]));
    await sourceCommand(() => modal.reuseSourceDirectory(first));
    await sourceCommand(() => modal.expectSourceDirectoryChoices(first, [second]));
    await sourceCommand(() => checkpoint(conceptText`The ${conceptLink(bundleSource.id, "older directory")} is selected and the newer one is the only alternative.`, { keyFrames: [sourceSetupNew] }));
    const title = "t001 ---- child 3 in same dir as child 1";
    await sourceCommand(() => modal.typeInitialPageTitle(title));
    await sourceCommand(() => modal.selectSuggestion(title));
    await sourceCommand(() => modal.clickCreateBundle());
    const slug = "t001-child-3-in-same-dir-as-child-1";
    await sourceCommand(() => editor.waitForLoad(slug));
    const config = new MeadowHomeBundleConfig(testServer.configDir, slug, expect).read();
    expect(config.sourceDirectory).toBe(first);
    await sourceCommand(() => checkpoint(conceptText`The third bundle saved the ${conceptLink(bundleSource.id, "original source")} directory.`, { keyFrames: [bundleSource] }));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
