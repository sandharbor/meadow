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
import { OpenKnowledgeFormatModal } from "./OpenKnowledgeFormatModal.js";

// ---------------------------------------------------------------------------
// Hook — represents a single hook row in the Hooks section
// ---------------------------------------------------------------------------

class Hook {
  constructor(
    private page: Page,
    private expect: Expect,
    private label: string,
  ) {}

  // --- Locators ---

  private get row() {
    const labelEl = this.page.getByText(this.label, { exact: true });
    return labelEl.locator("xpath=ancestor::div[contains(@class, 'grid')]");
  }

  /** The Global column button (first button in the row). */
  private get globalCell() {
    return this.row.locator("button").first();
  }

  /** The Bundle column button (last button in the row). */
  private get bundleCell() {
    return this.row.locator("button").last();
  }

  private get textarea() {
    return this.page.locator("textarea").last();
  }

  private get saveBtn() {
    return this.page.getByRole("button", { name: "Save", exact: true });
  }

  private get closeBtn() {
    return this.page.locator("button[title='Close']");
  }

  // --- Actions ---

  /** Click the Global column cell to open the global hook editor. */
  async clickEdit() {
    const labelEl = this.page.getByText(this.label, { exact: true });
    await labelEl.scrollIntoViewIfNeeded();
    await this.globalCell.click();
  }

  /** Click the Bundle column cell to open the bundle hook editor (creates with template if new). */
  async clickCreate() {
    const labelEl = this.page.getByText(this.label, { exact: true });
    await labelEl.scrollIntoViewIfNeeded();
    await this.bundleCell.click();
  }

  /** Replace text in the hook editor textarea. */
  async modifyContent(oldText: string, newText: string) {
    await this.expect(this.textarea).toBeVisible();
    const content = await this.textarea.inputValue();
    await this.textarea.fill(content.replace(oldText, newText));
  }

  /** Replace the entire hook editor textarea content. */
  async setContent(newContent: string) {
    await this.expect(this.textarea).toBeVisible();
    await this.textarea.fill(newContent);
  }

  /** Save the hook. */
  async save() {
    await this.expect(this.saveBtn).toBeEnabled();
    await this.saveBtn.click();
    await this.page.waitForTimeout(1000);
  }

  /** Close the floating editor. */
  async close() {
    await this.closeBtn.click();
  }
}

// ---------------------------------------------------------------------------
// HooksSection — the Hooks ConfigSection with scope toggle and hook rows
// ---------------------------------------------------------------------------

class HooksSection {
  constructor(
    private page: Page,
    private expect: Expect,
  ) {}

  // --- Locators ---

  private get heading() {
    return this.page.locator('.font-medium:text-is("Hooks")');
  }

  // --- Actions ---

  /** No-op: unified grid replaces scope tabs. Scrolls to heading for visibility. */
  async switchScopeToGlobal() {
    await this.heading.scrollIntoViewIfNeeded();
  }

  /** Get a hook object by its label (e.g. "File Path Mapping"). */
  getHook(label: string): Hook {
    return new Hook(this.page, this.expect, label);
  }
}

// ---------------------------------------------------------------------------
// GenerationOptionsSection — breadcrumbs, backlinks, etc.
// ---------------------------------------------------------------------------

class GenerationOptionsSection {
  constructor(
    private page: Page,
    private expect: Expect,
  ) {}

  async expectOptionsHeading() {
    await this.expect(this.page.getByText('Options', { exact: true })).toBeVisible();
  }

  /** Get a named setting row in the generation options grid. */
  private settingRow(name: string) {
    return this.page.locator("span", { hasText: name }).locator("xpath=ancestor::div[contains(@class, 'grid')]");
  }

  /** Get the Bundle column HoverSelect combobox for a named setting row. */
  private settingBundleCombobox(name: string) {
    const row = this.settingRow(name);
    // Bundle column is the last combobox in the row (Global is first)
    return row.locator('[role="combobox"]').last();
  }

  /** Select an option from a HoverSelect dropdown by clicking the combobox then the option label. */
  private async selectHoverOption(name: string, optionLabel: string) {
    const combobox = this.settingBundleCombobox(name);
    await combobox.scrollIntoViewIfNeeded();
    await combobox.click();
    // Click the option button in the dropdown
    const dropdown = this.page.locator("div.absolute.bg-white.border.shadow-lg");
    await this.expect(dropdown).toBeVisible();
    await dropdown.locator("button", { hasText: optionLabel }).click();
  }

  /** Set the Breadcrumbs bundle-level setting to "Off" (disabled). */
  async disableBreadcrumbs() {
    await this.selectHoverOption("Breadcrumbs", "Off");
  }

  /** Set the Backlinks bundle-level setting to "Off" (disabled). */
  async disableBacklinks() {
    await this.selectHoverOption("Backlinks", "Off");
  }

  /** Set the generated-bundle Search setting to "Off" for this bundle. */
  async disableSearch() {
    // The selected page becomes usable before the full render is installed.
    // Register before clicking so an existing Changes badge cannot finish this wait early.
    const previewStarted = this.page.waitForResponse(response => (
      response.url().includes("/preview-stream")
    ));
    await this.selectHoverOption("Search", "Off");
    await previewStarted;
    const changesSpinner = this.page
      .locator("nav button", { hasText: "Changes" })
      .first()
      .locator("span.animate-spin");
    await this.expect(changesSpinner).not.toBeVisible({ timeout: 60_000 });
  }

  /** Change tag-page generation and wait for the complete regenerated output. */
  async setTagsEnabled(enabled: boolean) {
    const previewStarted = this.page.waitForResponse(response => response.url().includes('/preview-stream'));
    await this.selectHoverOption('Tags', enabled ? 'On' : 'Off');
    const response = await previewStarted;
    this.expect(response.ok()).toBe(true);
    const changesSpinner = this.page.locator('nav button', { hasText: 'Changes' }).first().locator('span.animate-spin');
    await this.expect(changesSpinner).not.toBeVisible({ timeout: 60_000 });
    await this.expect(this.settingBundleCombobox('Tags')).toBeEnabled({ timeout: 60_000 });
  }

  /** Set generated-bundle Hover Preview to "On" for this bundle. */
  async enableHoverPreview() {
    await this.selectHoverOption("Hover Preview", "On");
  }

  async expectSourceFilesHidden() {
    await this.expect(this.page.getByText('Sources ZIP', { exact: true })).toBeVisible();
    await this.expect(this.page.getByText('Source files', { exact: true })).toHaveCount(0);
  }

  async expectSourceFilesDefault() {
    const choices = this.settingRow('Source files').locator('[role="combobox"]');
    await this.expect(choices.first()).toHaveText('On');
    await this.expect(choices.last()).toHaveText('—');
  }

  /** Set the Sources ZIP bundle-level setting to "On" (enabled). */
  async enableSourcesExport() {
    // Observe the request before waiting for idle; a fast render can finish
    // before Playwright samples the transient spinner.
    const previewStarted = this.page.waitForResponse(response => (
      response.url().includes("/preview-stream")
    ));
    await this.selectHoverOption("Sources ZIP", "On");
    const preview = await previewStarted;
    this.expect(preview.ok()).toBe(true);
    const changesSpinner = this.page
      .locator("nav button", { hasText: "Changes" })
      .first()
      .locator("span.animate-spin");
    await this.expect(changesSpinner).not.toBeVisible({ timeout: 60_000 });
  }

  /** Set the Sources ZIP bundle-level setting to "Off" (disabled). */
  async disableSourcesExport() {
    const previewStarted = this.page.waitForResponse(response => (
      response.url().includes("/preview-stream")
    ));
    await this.selectHoverOption("Sources ZIP", "Off");
    const preview = await previewStarted;
    this.expect(preview.ok()).toBe(true);
    const changesSpinner = this.page
      .locator("nav button", { hasText: "Changes" })
      .first()
      .locator("span.animate-spin");
    await this.expect(changesSpinner).not.toBeVisible({ timeout: 60_000 });
  }

  /** Set generated-bundle Folder Navigation to "On" for this bundle. */
  async enableFolderNavigation() {
    const previewStarted = this.page.waitForResponse(response => response.url().includes('/preview-stream'));
    await this.selectHoverOption("Folder Navigation", "On");
    await previewStarted;
    await this.expect(this.settingBundleCombobox('Folder Navigation')).toBeEnabled({ timeout: 60_000 });
  }

  async openFolderNavigationSettings() {
    await this.settingRow('Folder Navigation').getByRole('button', { name: 'Edit', exact: true }).click();
    const dialog = this.page.getByRole('dialog', { name: 'Folder Navigation Settings' });
    await this.expect(dialog.getByRole('button', { name: 'Save Settings' })).toBeEnabled();
  }

  async setFolderNavigationDefaults(globalDefault: 'open' | 'closed', bundleDefault: 'inherit' | 'open' | 'closed') {
    const dialog = this.page.getByRole('dialog', { name: 'Folder Navigation Settings' });
    await dialog.getByLabel('Global folder navigation default').selectOption(globalDefault);
    await dialog.getByLabel('Bundle folder navigation default').selectOption(bundleDefault);
  }

  async expectFolderNavigationDefaults(globalDefault: 'open' | 'closed', bundleDefault: 'inherit' | 'open' | 'closed') {
    const dialog = this.page.getByRole('dialog', { name: 'Folder Navigation Settings' });
    await this.expect(dialog.getByLabel('Global folder navigation default')).toHaveValue(globalDefault);
    await this.expect(dialog.getByLabel('Bundle folder navigation default')).toHaveValue(bundleDefault);
  }

  async saveFolderNavigationSettings() {
    const dialog = this.page.getByRole('dialog', { name: 'Folder Navigation Settings' });
    await dialog.getByRole('button', { name: 'Save Settings' }).click();
    await this.expect(dialog).not.toBeVisible({ timeout: 60_000 });
  }

  async cancelFolderNavigationSettings() {
    await this.page.getByRole('dialog', { name: 'Folder Navigation Settings' }).getByRole('button', { name: 'Cancel', exact: true }).click();
  }

  /** Set the OKF bundle-level setting to "On" (enabled). */
  async enableOpenKnowledgeFormat() {
    const modal = await this.openOpenKnowledgeFormatSettings();
    await modal.save();
  }

  async openOpenKnowledgeFormatSettings(): Promise<OpenKnowledgeFormatModal> {
    await this.selectHoverOption("Open Knowledge Format (OKF)", "On");
    const modal = new OpenKnowledgeFormatModal(this.page, this.expect);
    await modal.expectVisible();
    return modal;
  }

  async expectOpenKnowledgeFormatRenameIndicatorVisible(count: number) {
    const indicator = this.settingRow("Open Knowledge Format (OKF)").getByRole("button", { name: `${count} renamed` });
    await this.expect(indicator).toBeVisible({ timeout: 30_000 });
  }

  async openOpenKnowledgeFormatRenameDetails(count: number) {
    const indicator = this.settingRow("Open Knowledge Format (OKF)").getByRole("button", { name: `${count} renamed` });
    await this.expect(indicator).toBeVisible({ timeout: 30_000 });
    await indicator.click();
    await this.expect(this.page.getByRole("heading", { name: "OKF Reserved Files Renamed" })).toBeVisible();
  }
}

// ---------------------------------------------------------------------------
// CustomizeTab — top-level component, exposes nested sections
// ---------------------------------------------------------------------------

/**
 * Component for the Customize tab within the PreviewPublishModal.
 * Exposes nested section objects for hooks and generation options.
 */
export class CustomizeTab {
  readonly hooks: HooksSection;
  readonly generationOptions: GenerationOptionsSection;

  constructor(page: Page, expect: Expect) {
    this.hooks = new HooksSection(page, expect);
    this.generationOptions = new GenerationOptionsSection(page, expect);
  }
}
