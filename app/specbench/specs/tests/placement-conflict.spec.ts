/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from "../src/run/test-fixtures.js";
import { Workflows } from "../src/run/workflows.js";
import { PreviewPublishModal, CustomizeTab } from "../src/run/pages/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";
import {
  bundlePlacement, bundleGeneration, customize, placementHooks, placementConflict, placementPlan, previewBrowser,
  conceptLink, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, scenarioSections,
} from "../../../concepts/index.js";

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`Resolve a ${conceptLink(placementConflict.id, "placement conflict")} caused by a File Path Mapping hook`);
const description = linkedScenarioDescription(conceptText`Give two pages the same output name. The ${conceptLink(previewBrowser.id, "preview")} identifies both sources and keeps the previous site visible. Correct the ${conceptLink(placementHooks.id, "hook")} and follow both links to their distinct pages.`);
const areas = scenarioAreas([bundlePlacement, bundleGeneration], { subAreas: [placementHooks, customize] });
const sections = scenarioSections({
  setup: { type: "setup", text: conceptText`Open the big bundle's ${conceptLink(previewBrowser.id, "preview")} before changing any page names.` },
  collide: { type: "test", text: conceptText`Use the ${conceptLink(placementHooks.id, "File Path Mapping hook")} to send two pages to Guide.html. Check the ${conceptLink(placementConflict.id, "conflict")} and the previous preview.` },
  recover: { type: "test", text: conceptText`Give each page a distinct name and verify the new ${conceptLink(placementPlan.id, "placement plan")} by following both links.` },
});

test(name.name, { annotation: [
  { type: "scenario-id", description: "8eb933de-4855-4012-83a6-8365463da95a" },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ page, sourceCommand, checkpoint, expectLogErrors, skipMeadowHomeStateCheck }) => {
  const { modal, hook } = await test.step(sections.steps.setup, async () => {
    const modal = new PreviewPublishModal(page, expect);
    const workflow = new Workflows(page, expect);
    await sourceCommand(() => workflow.navigateToBigBundlePreview());
    await sourceCommand(() => modal.expectPreviewIframeHeading("main page"));
    await sourceCommand(() => checkpoint(conceptText`The original ${conceptLink(previewBrowser.id, "preview")} shows the main page.`));
    await sourceCommand(() => modal.openCustomizeSidebar());
    const panel = new CustomizeTab(page, expect);
    await sourceCommand(() => panel.hooks.switchScopeToGlobal());
    return { modal, hook: panel.hooks.getHook("File Path Mapping") };
  });

  await test.step(sections.steps.collide, async () => {
    await sourceCommand(() => hook.clickEdit());
    await sourceCommand(() => hook.setContent(`interface PlacementFile {
  readonly directory: string;
  readonly name: string;
  readonly fileType: string;
}

function mapFilePath(bundleSlug: string, file: PlacementFile): string {
  const { directory, name, fileType } = file;
  if (name === 't001 - deeply nested') return 'Guide.md';
  if (name === 't002 - dup pages and images') return 'Guide.md';
  return (directory ? directory + '/' : '') + name + '.' + fileType;
}`));
    const endExpectedConflict = expectLogErrors(/Placement conflict\. Multiple pages would write the same file/);
    await sourceCommand(() => hook.save());
    await sourceCommand(() => hook.close());
    await sourceCommand(() => modal.expectPlacementConflict("Guide.html", ["t001 - deeply nested.md", "t002 - dup pages and images.md"]));
    endExpectedConflict();
    await sourceCommand(() => modal.expectPreviewIframeHeading("main page"));
    await sourceCommand(() => checkpoint(conceptText`The ${conceptLink(placementConflict.id, "conflict")} names both sources above the previous preview.`, { keyFrames: [placementConflict] }));
  });

  await test.step(sections.steps.recover, async () => {
    await sourceCommand(() => hook.clickEdit());
    await sourceCommand(() => hook.modifyContent("return 'Guide.md'", "return 'Projects/Meadow/Nested Notes.md'"));
    await sourceCommand(() => hook.save());
    await sourceCommand(() => hook.close());
    await sourceCommand(() => modal.expectPlacementConflictCleared());
    await sourceCommand(() => modal.generatedBundle.clickPageLink("Nested Notes"));
    await sourceCommand(() => modal.generatedBundle.expectHeading("Nested Notes"));
    await sourceCommand(() => modal.expectPreviewIframeUrlContains("Projects/Meadow/Nested%20Notes.html"));
    await sourceCommand(() => modal.generatedBundle.clickPageLink("main page"));
    await sourceCommand(() => modal.generatedBundle.expectSingleHeading("main page"));
    await sourceCommand(() => modal.generatedBundle.clickPageLink("Guide"));
    await sourceCommand(() => modal.generatedBundle.expectHeading("Guide"));
    await sourceCommand(() => checkpoint(conceptText`Both links in the corrected ${conceptLink(placementPlan.id, "placement plan")} opened their own pages.`, { keyFrames: [placementPlan] }));
  });

  void bigBundle;
  await sourceCommand(() => skipMeadowHomeStateCheck());
});
