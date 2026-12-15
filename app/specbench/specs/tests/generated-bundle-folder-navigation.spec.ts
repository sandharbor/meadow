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

import type { Page, Route } from "@playwright/test";
import { test, expect } from "../src/run/test-fixtures.js";
import {
  CustomizeTab,
  PreviewPublishModal,
} from "../src/run/pages/index.js";
import { Workflows } from "../src/run/workflows.js";
import { conceptLink, scenarioSections, placementHooks, customize, htmlGeneration, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundlePlacement, bundleGeneration } from "../../../concepts/index.js";
import { bigBundle } from "../src/bundle-docs/index.js";

const NORMALIZATION_HOOK_SOURCE = `interface PlacementFile {
  readonly directory: string;
  readonly name: string;
  readonly fileType: string;
}

function mapFilePath(bundleSlug: string, file: PlacementFile): string {
  const { directory, name, fileType } = file;
  return (directory ? directory + '/' : '') + 'normalized ' + name + '.' + fileType;
}
`;

const FOLDER_NAV_DATA_SCRIPT = /folder-nav-data\.js$/;

async function navigateWithFolderNavigationHydrationPaused(
  page: Page,
  navigate: () => Promise<void>,
  expectInitialLayout: () => Promise<void>,
) {
  let signalRequest!: () => void;
  let resumeScript!: () => void;
  const requestSeen = new Promise<void>(resolve => {
    signalRequest = resolve;
  });
  const scriptCanResume = new Promise<void>(resolve => {
    resumeScript = resolve;
  });
  const routeHandler = async (route: Route) => {
    signalRequest();
    await scriptCanResume;
    await route.continue();
  };

  await page.route(FOLDER_NAV_DATA_SCRIPT, routeHandler);
  const navigation = navigate();
  try {
    await requestSeen;
    await expectInitialLayout();
  } finally {
    resumeScript();
    try {
      await navigation;
    } finally {
      await page.unroute(FOLDER_NAV_DATA_SCRIPT, routeHandler);
    }
  }
}

test.use({ bundleMode: "single-file" });

const name = linkedScenarioName(conceptText`generated-bundle ${conceptLink(htmlGeneration.id, "folder navigation")} uses normalized filenames and persists its UI state`);

const description = linkedScenarioDescription(conceptText`Browse ${conceptLink(htmlGeneration.id, "generated pages")} through the folder navigation. Check filenames normalized by the ${conceptLink(placementHooks.id, "File Path Mapping hook")} and
persistence of the reader's navigation settings.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Mobile ${conceptLink(bundleGeneration.id, "generated")} bundle header without breadcrumbs.` },
  openInspectFolderTree: { type: 'test', text: conceptText`Open and inspect the ${conceptLink(htmlGeneration.id, "folder tree")}.` },
  directFilesInEachFolderAreSorted: { type: 'test', text: conceptText`Direct files in each folder are sorted by their normalized filenames, and clicking one navigates to that ${conceptLink(htmlGeneration.id, "generated file")}.` },
  navigateBeforeFolderTreeFinishesLoadingHold: { type: 'test', text: conceptText`Navigate before the ${conceptLink(htmlGeneration.id, "folder tree")} finishes loading. Hold the deferred data script during navigation. The external controller has already applied persisted state, but DOM hydration cannot start yet.` },
  reloadSelectedPage: { type: 'test', text: conceptText`Reload the ${conceptLink(htmlGeneration.id, "selected page")}.` },
  closeNavigationPanelExplicitCloseAlsoApplied: { type: 'test', text: conceptText`Close the navigation panel. An explicit close is also applied before hydration on the next ${conceptLink(htmlGeneration.id, "generated page")}, then remains durable across refreshes.` },
  navigatePanelClosed: { type: 'test', text: conceptText`Navigate with the ${conceptLink(htmlGeneration.id, "panel")} closed.` },
  checkMobileHeaderReopenCustomizePanelExercise: { type: 'test', text: conceptText`Check the mobile header. Reopen the ${conceptLink(customize.id, "Customize")} panel to exercise the mobile layout on a child page. The controls share one row, breadcrumbs sit beneath without overlap, and selecting a page closes the overlay before the next page loads.` },
  selectPageMobileNavigation: { type: 'test', text: conceptText`Select a page from ${conceptLink(htmlGeneration.id, "mobile navigation")}.` },
});
const areas = scenarioAreas([bundlePlacement, bundleGeneration], { subAreas: [placementHooks, customize] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '9a5da1c5-dbc5-469e-b131-ee051d4de4b4' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  skipMeadowHomeStateCheck,
}) => {
  const { modal, generatedBundle, folderNavigation } = await test.step(sections.steps.setup, async () => {
    const workflows = new Workflows(page, expect);
    await sourceCommand(() => workflows.navigateToBigBundlePreview());

    const modal = new PreviewPublishModal(page, expect);
    const generatedBundle = modal.generatedBundle;
    const folderNavigation = generatedBundle.folderNavigation;
    const customizeTab = new CustomizeTab(page, expect);

    // Folder navigation is an opt-in generation customization.
    await sourceCommand(() => folderNavigation.expectUnavailable());
    await sourceCommand(() => modal.openCustomizeSidebar());

    // Install a title-normalization hook before enabling the navigation so the
    // test proves its filenames come from final generated output names.
    await sourceCommand(() => customizeTab.hooks.switchScopeToGlobal());
    const filePathHook = customizeTab.hooks.getHook("File Path Mapping");
    await sourceCommand(() => filePathHook.clickEdit());
    await sourceCommand(() => filePathHook.setContent(NORMALIZATION_HOOK_SOURCE));
    const hookPreviewDone = page.waitForResponse(response =>
      response.url().includes("/preview-stream"),
    );
    await sourceCommand(() => filePathHook.save());
    await sourceCommand(() => hookPreviewDone);
    await sourceCommand(() => filePathHook.close());
    await sourceCommand(() => generatedBundle.expectHeading("normalized main page", 60_000));

    const sourcesPreviewDone = page.waitForResponse(response =>
      response.url().includes("/preview-stream"),
    );
    await sourceCommand(() => customizeTab.generationOptions.enableSourcesExport());
    await sourceCommand(() => sourcesPreviewDone);

    const navigationPreviewDone = page.waitForResponse(response =>
      response.url().includes("/preview-stream"),
    );
    await sourceCommand(() => customizeTab.generationOptions.enableFolderNavigation());
    await sourceCommand(() => navigationPreviewDone);

    // The initial default is open at every width. Close it to inspect the
    // compact header controls in the narrow embedded preview.
    await sourceCommand(() => folderNavigation.expectOpen());
    await sourceCommand(() => folderNavigation.close());
    await sourceCommand(() => folderNavigation.expectMobileHeaderControlsAligned());
    await sourceCommand(() => folderNavigation.expectNoBreadcrumbs());
    await sourceCommand(() => checkpoint(conceptText`mobile ${conceptLink(bundleGeneration.id, "generated")} bundle header without breadcrumbs`, { keyFrames: [customize] }));
    return { modal, generatedBundle, folderNavigation };
  });

  await test.step(sections.steps.openInspectFolderTree, async () => {
    await sourceCommand(() => modal.closeCustomizeSidebar());
  });

  await test.step(sections.steps.directFilesInEachFolderAreSorted, async () => {
    await sourceCommand(() => folderNavigation.open());
    await sourceCommand(() => folderNavigation.expectOpen());
    await sourceCommand(() => folderNavigation.expectResizable());
    await sourceCommand(() => folderNavigation.openFolder("t001"));
    await sourceCommand(() => folderNavigation.expectDirectFileNames("t001", [
      "normalized t001 ---- child 1.html",
      "normalized t001 ---- child 3 in same dir as child 1.html",
    ]));
    await sourceCommand(() => checkpoint(conceptText`normalized ${conceptLink(htmlGeneration.id, "folder navigation")} open and sorted`));
  });

  await test.step(sections.steps.navigateBeforeFolderTreeFinishesLoadingHold, async () => {
    await sourceCommand(() => navigateWithFolderNavigationHydrationPaused(
      page,
      () => folderNavigation.clickFile(
        "t001",
        "normalized t001 ---- child 1.html",
      ),
      async () => {
        await folderNavigation.expectOpen();
        await folderNavigation.expectContentAlignedWithSidebar();
      },
    ));
    await sourceCommand(() => generatedBundle.expectHeading("normalized t001 ---- child 1"));
    await sourceCommand(() => folderNavigation.expectSelectedFile("normalized t001 ---- child 1.html"));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(htmlGeneration.id, "folder navigation")} selected page`, { keyFrames: [htmlGeneration] }));
  });

  await test.step(sections.steps.reloadSelectedPage, async () => {
    await sourceCommand(() => folderNavigation.reload());
    await sourceCommand(() => folderNavigation.expectOpen());
    await sourceCommand(() => folderNavigation.expectFolderOpen("t001"));
    await sourceCommand(() => folderNavigation.expectSelectedFile("normalized t001 ---- child 1.html"));
    await sourceCommand(() => checkpoint(conceptText`folder and ${conceptLink(htmlGeneration.id, "sidebar")} remain open after refresh`));
  });

  await test.step(sections.steps.closeNavigationPanelExplicitCloseAlsoApplied, async () => {
    await sourceCommand(() => folderNavigation.close());
    await sourceCommand(() => folderNavigation.expectDesktopTriggerFixedAtViewportEdge());
    await sourceCommand(() => checkpoint(conceptText`desktop ${conceptLink(htmlGeneration.id, "folder navigation")} trigger at viewport edge`));
  });

  await test.step(sections.steps.navigatePanelClosed, async () => {
    await sourceCommand(() => navigateWithFolderNavigationHydrationPaused(
      page,
      () => folderNavigation.clickFile(
        "t001",
        "normalized t001 ---- child 3 in same dir as child 1.html",
        true,
      ),
      async () => {
        await folderNavigation.expectClosed();
        await folderNavigation.expectContentNotOffset();
      },
    ));
    await sourceCommand(() => generatedBundle.expectHeading(
      "normalized t001 ---- child 3 in same dir as child 1",
    ));
    await sourceCommand(() => folderNavigation.expectSelectedFile(
      "normalized t001 ---- child 3 in same dir as child 1.html",
    ));
    await sourceCommand(() => folderNavigation.reload());
    await sourceCommand(() => folderNavigation.expectClosed());
    await sourceCommand(() => folderNavigation.expectSelectedFile(
      "normalized t001 ---- child 3 in same dir as child 1.html",
    ));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(htmlGeneration.id, "folder navigation")} remains closed after refresh`));
  });

  await test.step(sections.steps.checkMobileHeaderReopenCustomizePanelExercise, async () => {
    await sourceCommand(() => modal.openCustomizeSidebar());
    await sourceCommand(() => folderNavigation.expectMobileHeaderControlsAligned());
    await sourceCommand(() => folderNavigation.expectBreadcrumbsBelowHeaderControls());
    await sourceCommand(() => checkpoint(conceptText`mobile ${conceptLink(bundleGeneration.id, "generated")} bundle header with breadcrumbs`));
  });

  await test.step(sections.steps.selectPageMobileNavigation, async () => {
    await sourceCommand(() => folderNavigation.open());
    await sourceCommand(() => folderNavigation.openFolder("t001"));
    await sourceCommand(() => folderNavigation.clickFile(
      "t001",
      "normalized t001 ---- child 1.html",
    ));
    await sourceCommand(() => generatedBundle.expectHeading("normalized t001 ---- child 1"));
    await sourceCommand(() => folderNavigation.expectClosed());
    await sourceCommand(() => folderNavigation.expectSelectedFile("normalized t001 ---- child 1.html"));
    await sourceCommand(() => checkpoint(conceptText`mobile ${conceptLink(htmlGeneration.id, "folder navigation")} closes after page selection`));
  });

  void bigBundle;
  await sourceCommand(() => skipMeadowHomeStateCheck());
});
