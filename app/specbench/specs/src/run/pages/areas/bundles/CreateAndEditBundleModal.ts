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

import type { Page, Expect } from "@playwright/test";

export class CreateAndEditBundleModal {
  constructor(
    private page: Page,
    private expect: Expect,
  ) {}

  private get moreDetailsToggle() {
    return this.page.locator("button", { hasText: /More details|Hide details/ });
  }

  private get slugDisplay() {
    return this.page.getByText("Bundle Name *", { exact: true }).locator("..").locator(".bg-gray-50");
  }

  private get slugEditBtn() {
    return this.page.getByRole("button", { name: "Edit bundle name" });
  }

  private get slugInput() {
    return this.page.locator('input[title="Only lowercase letters, numbers, and dashes allowed"]');
  }

  private get recentDirectories() {
    return this.createDialog.getByRole("combobox", { name: "Use a directory from another bundle" });
  }

  async expectSourceDirectoryChoices(current: string, alternatives: string[]) {
    if (current) {
      await this.expect(this.createDialog.getByTitle(current, { exact: true })).toBeVisible();
    } else {
      await this.expect(this.createDialog.getByPlaceholder("Enter a custom directory path")).toHaveValue("");
    }
    if (!alternatives.length) {
      await this.expect(this.recentDirectories).toHaveCount(0);
      return;
    }
    await this.expect(this.recentDirectories).toBeVisible();
    await this.expect(this.recentDirectories.getByRole("option")).toHaveText(["Select a recent directory", ...alternatives]);
  }

  async reuseSourceDirectory(directory: string) {
    await this.recentDirectories.selectOption({ label: directory });
  }

  async fillSourceDirectory(dirPath: string) {
    const input = this.page.locator('input[placeholder="Enter a custom directory path"]');
    await this.expect(input).toBeVisible();
    await input.fill(dirPath);
  }

  async changeSourceDirectory(dirPath: string) {
    if (!await this.page.getByPlaceholder("Enter a custom directory path").isVisible()) {
      await this.page.getByTitle("Choose a different folder", { exact: true }).click();
    }
    await this.fillSourceDirectory(dirPath);
  }

  async expectFolderOutsideRoot(folderPath: string) {
    const row = this.page.getByRole("listitem").filter({ has: this.page.getByTitle(folderPath, { exact: true }) });
    await this.expect(row.getByRole("alert")).toHaveText("This folder is outside the Notes Root. Choose the root itself or one of its subfolders.");
    await row.scrollIntoViewIfNeeded();
    await this.expectCreateBundleDisabled();
  }

  async expectCreateDisabledTooltip() {
    const wrapper = this.page.getByRole("button", { name: "Create Bundle", exact: true }).locator("..");
    await wrapper.hover();
    const tooltip = wrapper.getByText("Fix the highlighted folders or change the Notes Root before creating the bundle.", { exact: true });
    await this.expect(tooltip).toBeVisible();
    await this.expect(tooltip).toHaveCSS("opacity", "1");
  }

  async expectFolderSelectionValid() {
    await this.expect(this.page.getByRole("button", { name: "Create Bundle", exact: true })).toBeEnabled();
    await this.expect(this.page.getByRole("alert")).toHaveCount(0);
  }

  async typeInitialPageTitle(title: string) {
    const input = this.page.locator('input[placeholder="Type to search…"]');
    await this.expect(input).toBeVisible();
    await input.fill(title);
  }

  async selectSuggestion(title: string) {
    // Ensure the title input is focused — suggestions only render when focused
    const input = this.page.locator('input[placeholder="Type to search…"]');
    await input.click();
    const suggestion = this.page.locator(".bg-gray-50 button").filter({ hasText: new RegExp(`^${title}`) });
    await this.expect(suggestion).toBeVisible();
    await suggestion.click();
  }

  async selectFolderEntryStrategy() {
    const option = this.page.getByRole("radio", { name: /One or more folders/ });
    await this.expect(option).toBeVisible();
    await option.click();
    await this.expect(option).toHaveAttribute("aria-checked", "true");
  }

  async addFolders(folderPaths: string[]) {
    await this.page.evaluate((paths) => {
      const target = window as unknown as {
        electronAPI?: Record<string, unknown>;
      };
      const originalAPI = target.electronAPI;
      target.electronAPI = {
        ...originalAPI,
        showOpenDialog: async () => {
          target.electronAPI = originalAPI;
          return { canceled: false, filePaths: paths };
        },
      };
    }, folderPaths);
    const button = this.page.getByRole("button", { name: "Add folders" });
    await this.expect(button).toBeVisible();
    await button.click();
  }

  async expectFolderSelectionBeforeNaming() {
    const folders = this.page.getByRole("button", { name: "Add folders" });
    await this.expect(folders).toBeVisible();
    await this.expect(this.slugDisplay).toBeVisible();
    const foldersBounds = await folders.boundingBox();
    const nameBounds = await this.slugDisplay.boundingBox();
    this.expect(foldersBounds).not.toBeNull();
    this.expect(nameBounds).not.toBeNull();
    this.expect(foldersBounds!.y + foldersBounds!.height).toBeLessThan(nameBounds!.y);
  }

  async fillFolderHomePageTitle(name: string) {
    const input = this.page.getByRole("textbox", { name: "Home Page Title" });
    await this.expect(input).toBeVisible();
    await input.fill(name);
  }

  async expectSelectedFolderOrder(folderPaths: string[]) {
    const rows = this.page.getByRole("list", {
      name: "Selected folders in bundle-home order",
    }).locator("li span[title]");
    await this.expect(rows).toHaveCount(folderPaths.length);
    this.expect(await rows.evaluateAll(elements => elements.map(element => element.getAttribute("title"))))
      .toEqual(folderPaths);
  }

  async moveFolderEarlier(folderPath: string) {
    const button = this.page.getByRole("button", {
      name: `Move ${folderPath} earlier`,
    });
    await this.expect(button).toBeEnabled();
    await button.click();
  }

  async showDetails() {
    const toggle = this.page.locator("button", { hasText: "More details" });
    await this.expect(toggle).toBeVisible();
    await toggle.click();
    await this.expect(this.page.getByPlaceholder("Enter any notes about this bundle...")).toBeVisible();
  }

  async getSlugDisplayText(): Promise<string> {
    await this.expect(this.slugDisplay).toBeVisible();
    return (await this.slugDisplay.textContent()) ?? '';
  }

  async clickEditSlug() {
    await this.expect(this.slugEditBtn).toBeVisible();
    await this.slugEditBtn.click();
  }

  async fillSlug(value: string) {
    await this.expect(this.slugInput).toBeVisible();
    await this.slugInput.fill(value);
  }

  async fillDefaultTraversalDepths(outlinks: number, inlinks: number) {
    const outlinksInput = this.page.getByRole("spinbutton", { name: "Default outlink depth" });
    const inlinksInput = this.page.getByRole("spinbutton", { name: "Default inlink depth" });
    await this.expect(outlinksInput).toBeVisible();
    await this.expect(inlinksInput).toBeVisible();
    await outlinksInput.fill(String(outlinks));
    await inlinksInput.fill(String(inlinks));
  }

  async expectSlugConflictError(text: string) {
    await this.expect(this.page.locator(".text-red-600", { hasText: text })).toBeVisible();
  }

  async expectCreateBundleDisabled() {
    const btn = this.page.getByRole("button", { name: "Create Bundle", exact: true });
    await this.expect(btn).toBeDisabled();
  }

  async clickCreateBundle() {
    const btn = this.page.getByRole("button", { name: "Create Bundle", exact: true });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  /** Search a source's pages or folders for a starting selection and choose a suggestion. */
  async chooseStartingSelectionPath(index: number, query: string, suggestion: string, expectedPath: string) {
    const dialog = this.page.getByRole("dialog", { name: "Create New Bundle", exact: true });
    const input = dialog.getByRole("textbox", { name: `Path for starting selection ${index}`, exact: true });
    await input.fill(query);
    await dialog.getByRole("list", { name: `Suggestions for starting selection ${index}`, exact: true })
      .getByRole("button")
      .filter({ has: this.page.getByText(suggestion, { exact: true }) })
      .click();
    await this.expect(input).toHaveValue(expectedPath);
  }

  private get createDialog() {
    return this.page.getByRole("dialog", { name: "Create New Bundle", exact: true });
  }

  /** Chooses one of the creation options: A page, One or more folders, A Meadow bundle, or Multiple sources. */
  async chooseEntryStrategy(title: "A page" | "One or more folders" | "A Meadow bundle" | "Multiple sources") {
    const option = this.createDialog.getByRole("radio", { name: new RegExp(`^${title}`) });
    await option.click();
    await this.expect(option).toHaveAttribute("aria-checked", "true");
  }

  async expectLocalEntryStrategiesOnly() {
    const choices = this.createDialog.getByRole('radiogroup', { name: 'Bundle entry strategy' });
    await this.expect(choices.getByRole('radio')).toHaveText([/^A page/, /^One or more folders/, /^Multiple sources/]);
    await this.expect(choices).not.toContainText(/Meadow bundle/i);
  }

  async expectLocalSourcesOnly() {
    const add = this.createDialog.getByRole('button', { name: 'Add source', exact: true });
    await this.expect(add).toBeEnabled();
    await add.scrollIntoViewIfNeeded();
    await this.expect(this.createDialog.getByRole('button', { name: 'Add Meadow bundle' })).toHaveCount(0);
    await this.expect(this.createDialog).not.toContainText(/Meadow bundle/i);
  }

  /** Enters a published-site URL, ZIP URL, site folder, or ZIP path and starts its import. */
  async importMeadowBundle(input: string, label = "Meadow bundle URL or path") {
    await this.createDialog.getByRole("textbox", { name: label, exact: true }).fill(input);
    await this.createDialog.getByRole("button", { name: /^(Import bundle|Retry import)$/ }).click();
  }

  private importStage(stage: string) {
    return this.createDialog.getByRole("listitem").filter({ has: this.page.getByText(stage, { exact: true }) });
  }

  /** States are done, active, failed, or pending. */
  async expectImportStage(stage: "Locating bundle" | "Downloading" | "Reading local files" | "Preparing sources", state: "done" | "active" | "failed" | "pending") {
    await this.expect(this.importStage(stage)).toHaveAttribute("data-state", state);
  }

  /** The transfer has visibly started but not finished, with its total size known. */
  async expectTransferInProgress() {
    const bar = this.createDialog.getByRole("progressbar", { name: "Source files transfer" });
    await this.expect.poll(async () => {
      const received = Number(await bar.getAttribute("aria-valuenow"));
      const total = Number(await bar.getAttribute("aria-valuemax"));
      return received > 0 && received < total;
    }).toBe(true);
    await this.expect(this.createDialog.getByTestId("meadow-bundle-transfer")).toHaveText(/ of /);
  }

  /** The import reached its managed folder; folders are the original named source folders. */
  async expectImportedBundle(expected: { bundleFolderName: string; fileCount: number; folders?: string[]; sourceName?: string }, index = 0) {
    const summary = this.createDialog.getByTestId("imported-meadow-bundle").nth(index);
    await this.expect(summary).toContainText(`Imported ${expected.bundleFolderName}`);
    await this.expect(summary).toContainText(`${expected.fileCount} files${expected.folders ? ` in ${expected.folders.join(", ")}` : ""}`);
    if (expected.sourceName) await this.expect(summary).toContainText(`Folder start: ${expected.sourceName}://`);
  }

  /** Discards the imported bundle summary so another can be imported. */
  async importDifferentMeadowBundle() {
    await this.createDialog.getByRole("button", { name: "Import a different bundle", exact: true }).click();
  }

  async expectImportFailure(message: string | RegExp) {
    await this.expect(this.createDialog.getByRole("alert")).toHaveText(message);
  }

  async fillImportedSourceName(name: string) {
    await this.createDialog.getByRole("textbox", { name: "Imported source name", exact: true }).fill(name);
  }

  /** In Multiple sources, adds a local directory with a source name. */
  async addLocalSource(index: number, name: string, directory: string) {
    await this.createDialog.getByRole("button", { name: "Add source", exact: true }).click();
    await this.createDialog.getByRole("textbox", { name: `Source name ${index}`, exact: true }).fill(name);
    await this.createDialog.getByRole("textbox", { name: `Source directory ${index}`, exact: true }).fill(directory);
  }

  /** In Multiple sources, adds a Meadow bundle row and imports it. */
  async addMeadowBundleSource(index: number, input: string) {
    await this.createDialog.getByRole("button", { name: "Add Meadow bundle", exact: true }).click();
    await this.importMeadowBundle(input, `Meadow bundle URL or path ${index}`);
  }

  async expectSourceName(index: number, name: string) {
    await this.expect(this.createDialog.getByRole("textbox", { name: `Source name ${index}`, exact: true })).toHaveValue(name);
  }

  async fillBundleHomeTitle(title: string) {
    await this.createDialog.getByRole("textbox", { name: "Bundle home title", exact: true }).fill(title);
  }

  /** Adds or edits an ordered starting selection by searching the chosen source. */
  async setStartingSelection(index: number, selection: { source: string; kind: "file" | "folder"; query: string; suggestion: string; path: string }) {
    const field = this.createDialog.getByRole("combobox", { name: `Source for starting selection ${index}`, exact: true });
    if (!await field.isVisible()) await this.createDialog.getByRole("button", { name: "Add starting selection", exact: true }).click();
    await field.selectOption({ label: selection.source });
    await this.createDialog.getByRole("combobox", { name: `Kind for starting selection ${index}`, exact: true }).selectOption(selection.kind);
    await this.chooseStartingSelectionPath(index, selection.query, selection.suggestion, selection.path);
  }
}
