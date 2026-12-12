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

import type { Page, Expect, Response } from "@playwright/test";
import { SourceSnapshotsModal } from "../areas/bundle/sourcing/SourceSnapshotsModal.js";
import { SourceReviewWorkspace } from "../areas/bundle/sourcing/SourceReviewWorkspace.js";

function isCommittedCurationResponse(response: Response): boolean {
  const url = response.url();
  return response.request().method() === "POST" && (
    url.includes("/curation/track-nodes")
    || url.includes("/curation/node/")
    || url.includes("/curation/bundle-config")
    || url.includes("/sourcing/blacklist")
  );
}

function isWorkingGraphResponse(response: Response): boolean {
  return response.request().method() === "GET"
    && response.url().includes("/curation/working-graph");
}

function isBundleConfigResponse(response: Response): boolean {
  return response.request().method() === "GET"
    && new URL(response.url()).pathname.endsWith("/curation/bundle-config");
}

export class BundleEditorPage {
  savedView(bundleSlug: string, mode: string) {
    return this.page.evaluate(({ bundleSlug, mode }) =>
      JSON.parse(localStorage.getItem(`meadow.editor-view.v1:${bundleSlug}:${mode}`) ?? '{}'), { bundleSlug, mode });
  }

  readonly sourceReview: SourceReviewWorkspace;

  constructor(
    private page: Page,
    private expect: Expect,
  ) {
    this.sourceReview = new SourceReviewWorkspace(page, expect);
  }

  // ---------------------------------------------------------------------------
  // Shared locators
  // ---------------------------------------------------------------------------

  private get graphViewBtn() {
    return this.page.locator("button", { hasText: "Graph View" });
  }

  private get depthCallout() {
    return this.page.getByText("We started small!");
  }

  private get emptySoloCallout() {
    return this.page.getByTestId("empty-solo-callout");
  }

  private get listViewRows() {
    return this.page.locator("table tbody tr");
  }

  async waitForLoad(bundleName: string) {
    const escapedBundleName = bundleName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await this.page.waitForURL(new RegExp(`/bundle/${escapedBundleName}(?:[?#].*)?$`));
    await this.expect(this.graphViewBtn).toBeVisible();
  }

  async expectSourceUpdateInToolbar() {
    const status = this.page.getByTestId('sourcing-status');
    await this.expect(status.getByRole('status')).toHaveText('Refreshing sources');
    await this.expect(status.getByRole('button', { name: 'Refresh sources', exact: true }).locator('svg')).toHaveClass(/animate-spin/);
    const statusBox = await status.boundingBox();
    const menuBox = await this.page.getByTitle('Bundle options', { exact: true }).boundingBox();
    this.expect(statusBox).not.toBeNull();
    this.expect(menuBox).not.toBeNull();
    this.expect(statusBox!.x + statusBox!.width).toBeLessThanOrEqual(menuBox!.x);
    this.expect(Math.abs(statusBox!.y + statusBox!.height / 2 - menuBox!.y - menuBox!.height / 2)).toBeLessThan(2);
    await this.expect(this.page.getByText('Curation', { exact: true })).not.toBeVisible();
    await this.expect(this.page.getByText('Sourcing', { exact: true })).not.toBeVisible();
  }

  async clickPreview() {
    const previewButton = this.page.locator("button", { hasText: "Preview" });
    await this.expect(previewButton).toBeVisible();
    await previewButton.click();
  }

  async clickSelectNone() {
    await this.page.getByRole('button', { name: 'Select None', exact: true }).click();
  }

  async clickSelectAll() {
    const btn = this.page.locator("button", { hasText: "Select All" });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  async getSelectedPageTitles(): Promise<string[]> {
    const items = this.page.locator(
      ".divide-y.divide-neutral-200 > .p-4 .text-sm.font-medium.truncate",
    );
    return items.allTextContents();
  }

  async clickMoreOptionsDropdown() {
    const btn = this.page.locator('button[title="More options"]');
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  async switchToListView() {
    const btn = this.page.locator("button", { hasText: "List View" });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  async switchToStructuralListView() {
    const btn = this.page.getByRole("button", { name: "Structure", exact: true });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  async switchToGraphView() {
    await this.expect(this.graphViewBtn).toBeVisible();
    await this.graphViewBtn.click();
  }

  async getListViewPageCount(): Promise<number> {
    return this.listViewRows.count();
  }

  async getListViewNodeTypes(): Promise<string[]> {
    const column = await this.listViewColumnIndex('Type');
    return this.listViewRows.locator(`td:nth-child(${column + 1})`).allTextContents();
  }

  async expectSelectedSensitivePageCount(count: number) {
    const pills = this.page.locator('[data-testid^="selected-page-"]').getByText('Sensitive', { exact: true });
    await this.expect(pills).toHaveCount(count);
  }

  async expectGraphHighlightCount(color: string, count: number) {
    const rings = this.page.getByTestId('graph-page-node').locator(`[data-highlight-shape][stroke=${JSON.stringify(color)}]`);
    await this.expect(rings, 'Matching nodes should immediately reflect the saved Highlight action').toHaveCount(count);
  }

  async expectGraphViewPageCount(count: number) {
    await this.expect(this.page.getByTestId("graph-page-node")).toHaveCount(count);
  }

  async expectGraphViewHasPages() {
    await this.expect(this.page.getByTestId("graph-page-node").first()).toBeVisible();
  }

  async expectGraphNodePresent(bundleNodeKey: string) {
    await this.expect(
      this.page.locator(`[data-testid="graph-page-node"][data-page-id="${bundleNodeKey}"]`),
    ).toBeVisible();
  }

  async hoverGraphNode(bundleNodeKey: string) {
    await this.page.locator(`[data-testid="graph-page-node"][data-page-id=${JSON.stringify(bundleNodeKey)}]`).hover();
  }

  async hoverListNodeGlyph(bundleNodeKey: string) {
    await this.listViewRowByNodeKey(bundleNodeKey).locator('td').first().hover();
  }

  async expectNodeHoverFilter(filterName: string, options: { sensitive: boolean; colored: boolean }) {
    const row = this.page.getByTestId('bundle-node-hover-card').getByTestId('node-hover-filter')
      .filter({ has: this.page.getByText(filterName, { exact: true }) });
    await this.expect(row).toBeVisible();
    await this.expect(row.getByText('+ sensitive', { exact: true })).toHaveCount(options.sensitive ? 1 : 0);
    await this.expect(row.getByTestId('filter-highlight-color')).toHaveCount(options.colored ? 1 : 0);
  }

  async clickGraphNode(bundleNodeKey: string) {
    await this.page.locator(`[data-testid="graph-page-node"][data-page-id="${bundleNodeKey}"]`).click();
  }

  async expectListViewRowCount(count: number) {
    await this.expect(this.listViewRows).toHaveCount(count);
  }

  async expectGraphNodeNotPresent(bundleNodeKey: string) {
    await this.expect(
      this.page.locator(`[data-testid="graph-page-node"][data-page-id="${bundleNodeKey}"]`),
    ).toHaveCount(0);
  }

  async expectGraphEdgeKindControlsVisible() {
    await this.expect(this.page.getByRole("button", { name: "Links", exact: true })).toBeVisible();
    await this.expect(this.page.getByRole("button", { name: "Structure", exact: true })).toBeVisible();
  }

  async expectGraphEdgeKindControlsHidden() {
    await this.expect(this.page.getByRole("button", { name: "Links", exact: true })).toHaveCount(0);
    await this.expect(this.page.getByRole("button", { name: "Structure", exact: true })).toHaveCount(0);
  }

  async expectGraphTextIsNotSelectable() {
    const graphCanvas = this.page.getByTestId("graph-canvas");
    await this.expect(graphCanvas).toBeVisible();
    await this.expect.poll(() => graphCanvas.evaluate(element => (
      window.getComputedStyle(element).userSelect
    ))).toBe("none");
  }

  async clickBackToBundles() {
    const btn = this.page.locator("button", { hasText: "← Bundles" });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  async clickBundleOptionsMenu() {
    const btn = this.page.locator('button[title="Bundle options"]');
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  /** Open a bundle option that shows a dialog, check it opened, and close it. */
  async openAndCloseBundleOption(option: "Edit bundle details" | "Rename bundle" | "Bundle logs", dialogName: string | RegExp) {
    await this.clickBundleOptionsMenu();
    await this.page.getByRole("button", { name: option, exact: true }).click();
    const dialog = this.page.getByRole("dialog", { name: dialogName });
    await this.expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
    await this.expect(dialog).toBeHidden();
  }

  /** Copy the selected pages from the page tabs' menu, then close the dialog. */
  async openAndCloseCopySelectedPages(expectedPage: string) {
    await this.page.getByRole("navigation").getByTitle("More options", { exact: true }).click();
    await this.page.getByRole("button", { name: "Copy as...", exact: true }).click();
    const dialog = this.page.getByRole("dialog", { name: "Copy Selected Pages" });
    await this.expect(dialog).toBeVisible();
    await this.expect(dialog).toContainText(expectedPage);
    await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
    await this.expect(dialog).toBeHidden();
  }

  async clickDeleteBundleOption() {
    const btn = this.page.locator("button", { hasText: "Delete bundle" });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  async expectDepthCalloutNotVisible() {
    await this.expect(this.depthCallout).not.toBeVisible();
  }

  async expectSinglePagePreviewWarningVisible() {
    await this.expect(
      this.page.getByText("Only one page is tracked"),
    ).toBeVisible();
  }

  async expectStartingSelectionsPreviewWarningVisible() {
    await this.expect(
      this.page.getByText("Only your starting selections are tracked"),
    ).toBeVisible();
  }

  async clickPreviewAnyway() {
    const dialog = this.page.getByRole("dialog", { name: "Only your starting selections are tracked" });
    await dialog.getByRole("button", { name: "Preview", exact: true }).click();
    await this.expect(dialog).toHaveCount(0);
  }

  async clickGoBackAndTrackMorePages() {
    const btn = this.page.locator("button", { hasText: "Track more" });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  async expectGraphViewButtonVisible() {
    await this.expect(this.graphViewBtn).toBeVisible();
  }

  async expectGraphViewActive() {
    await this.expect(this.graphViewBtn).toHaveClass(/border-main-500/);
  }

  getSelectedPageRoot() {
    return this.page.locator('[data-testid^="selected-page-"]').first();
  }

  /** The selection card for one page when several are selected. */
  getSelectedPageRootByNodeKey(bundleNodeKey: string) {
    return this.page.getByTestId(`selected-page-${bundleNodeKey}`);
  }

  async clickListViewRow(rowIndex: number) {
    const row = this.listViewRows.nth(rowIndex);
    await this.expect(row).toBeVisible();
    await row.click();
  }

  async clickListViewRowByName(text: string) {
    const row = this.listViewRows.filter({ hasText: text });
    await this.expect(row).toBeVisible();
    await row.click();
  }

  /** Click the list-view row whose first cell exactly matches the given title. */
  async clickListViewRowByExactName(text: string) {
    const row = this.listViewRows.filter({
      has: this.page.locator(`td >> text="${text}"`),
    }).first();
    await this.expect(row).toBeVisible();
    await row.click();
  }

  private listViewRowByNodeKey(bundleNodeKey: string) {
    return this.page.locator(
      `table tbody tr[data-bundle-node-key=${JSON.stringify(bundleNodeKey)}]`,
    );
  }

  async clickListViewRowByNodeKey(bundleNodeKey: string) {
    const row = this.listViewRowByNodeKey(bundleNodeKey);
    await this.expect(row).toBeVisible();
    await row.click();
  }

  private async listViewColumnIndex(column: "Source" | "Directory" | "Type") {
    const headers = await this.page.locator('table thead th').allTextContents();
    const index = headers.findIndex(header => header.startsWith(column));
    this.expect(index).toBeGreaterThanOrEqual(0);
    return index;
  }

  async expectListViewSourceColumn(visible: boolean) {
    await this.expect(this.page.getByRole('columnheader', { name: /^Source/ })).toBeVisible({ visible });
  }

  async expectListViewLocation(bundleNodeKey: string, source: string, directory: string) {
    const row = this.listViewRowByNodeKey(bundleNodeKey);
    await this.expect(row.getByRole('cell').nth(await this.listViewColumnIndex('Source'))).toHaveText(source);
    await this.expect(row.getByRole('cell').nth(await this.listViewColumnIndex('Directory'))).toHaveText(directory);
  }

  /** For single-source bundles, whose list has no Source column. */
  async expectListViewDirectory(bundleNodeKey: string, directory: string) {
    const row = this.listViewRowByNodeKey(bundleNodeKey);
    await this.expect(row.getByRole('cell').nth(await this.listViewColumnIndex('Directory'))).toHaveText(directory);
  }

  async expectListViewSourceOrder(sources: string[], direction: "ascending" | "descending", section?: "selected-folders" | "outside") {
    await this.expect(this.page.getByRole('columnheader', { name: /^Source/ })).toHaveAttribute('aria-sort', direction);
    const column = await this.listViewColumnIndex('Source');
    const rows = section
      ? this.page.locator(`table tbody tr[data-structure-section="${section}"]`)
      : this.page.locator('table tbody tr[data-bundle-node-key]');
    await this.expect(rows.locator(`td:nth-child(${column + 1})`)).toHaveText(sources);
  }

  async expectListViewNodeVisible(bundleNodeKey: string, visible: boolean) {
    await this.expect(this.listViewRowByNodeKey(bundleNodeKey)).toBeVisible({ visible });
  }

  /** Assert that no list-view row with the given exact title exists. */
  async expectListViewRowByExactNameNotPresent(text: string) {
    const row = this.listViewRows.filter({
      has: this.page.locator(`td >> text="${text}"`),
    }).first();
    await this.expect(row).not.toBeVisible();
  }

  /** Assert that a list-view row with the given exact title exists. */
  async expectListViewRowByExactNamePresent(text: string) {
    const row = this.listViewRows.filter({
      has: this.page.locator(`td >> text="${text}"`),
    }).first();
    await this.expect(row).toBeVisible();
  }

  async expectStructuralListHasNoSelectionColumn() {
    await this.expect(this.page.locator("table thead th")).toHaveCount(4);
  }

  async expectStructuralListHasNoTrackingLabels() {
    await this.expect(
      this.page.locator('tr[data-structure-section]').getByText(/^(Tracked|Not Tracked)$/),
    ).toHaveCount(0);
  }

  async expectFolderScopeChangesBannerNotVisible() {
    await this.expect(this.page.getByText(/Folder scope changes:/)).toHaveCount(0);
  }

  async clickListSort(column: "Title" | "Source" | "Directory" | "Type" | "Distance") {
    await this.page.getByRole("columnheader", { name: new RegExp(`^${column}`) }).click();
  }

  async expectStructuralSectionOrder(section: "selected-folders" | "outside", titles: string[]) {
    const rows = this.page.locator(`tr[data-structure-section="${section}"]`);
    await this.expect.poll(() => rows.evaluateAll(elements => (
      elements.map(element => element.getAttribute("data-bundle-node-name"))
    ))).toEqual(titles);
  }

  async expectListViewNodeGlyph(title: string, nodeKind: "file" | "folder" | "collection") {
    const row = this.listViewRows.filter({
      has: this.page.locator(`td >> text="${title}"`),
    }).first();
    await this.expect(row.getByTestId("list-node-glyph")).toHaveAttribute("data-node-kind", nodeKind);
  }

  /**
   * Assert a list-view row exists with the given exact title cell AND the
   * given file-type cell (e.g. `.png`, `.svg`, `.excalidraw`). Handy when
   * the same title appears for multiple file types (an image and its
   * Excalidraw drawing, for instance).
   */
  async expectListViewRowByTitleAndFileTypePresent(title: string, fileType: string) {
    const row = this.listViewRowByTitleAndFileType(title, fileType);
    await this.expect(row).toBeVisible();
  }

  private listViewRowByTitleAndFileType(title: string, fileType: string) {
    return this.listViewRows
      .filter({ has: this.page.locator(`td >> text="${title}"`) })
      .filter({ has: this.page.locator(`td:text-is(".${fileType}")`) })
      .first();
  }

  private listViewThumbnail(title: string, fileType: string) {
    return this.listViewRowByTitleAndFileType(title, fileType)
      .locator('[data-thumbnail-state="loaded"], [role="img"] svg')
      .first();
  }

  async expectListViewThumbnailVisible(title: string, fileType: string) {
    const row = this.listViewRowByTitleAndFileType(title, fileType);
    await row.scrollIntoViewIfNeeded();
    await this.expect(this.listViewThumbnail(title, fileType)).toBeVisible({
      timeout: 30_000,
    });
  }

  async hoverListViewThumbnail(title: string, fileType: string) {
    await this.listViewThumbnail(title, fileType).hover();
  }

  async hoverListViewPdfIcon(title: string) {
    const icon = this.listViewRowByTitleAndFileType(title, "pdf").getByTestId("pdf-icon");
    await icon.scrollIntoViewIfNeeded();
    await icon.hover();
  }

  /** Waits for the hover preview to draw a PDF's first page. */
  async expectPdfHoverPreviewVisible(title: string) {
    const preview = this.page.getByTestId("image-hover-preview");
    await this.expect(preview).toContainText(title);
    await this.expect(preview.locator("canvas")).toBeVisible({ timeout: 30_000 });
  }

  async expectMediaGraphIndicators() {
    await this.expect(this.page.locator('[data-node-indicator="audio"]').first()).toBeVisible();
    await this.expect(this.page.locator('[data-node-indicator="video"]').first()).toBeVisible();
    const audio = this.page.getByTestId('graph-page-node').filter({ has: this.page.locator('[data-node-indicator="audio"]') }).first();
    const video = this.page.getByTestId('graph-page-node').filter({ has: this.page.locator('[data-node-indicator="video"]') }).first();
    await this.expect(audio.locator('[data-node-shape="file"]')).toHaveAttribute('fill', '#e0f2fe');
    await this.expect(video.locator('[data-node-shape="file"]')).toHaveAttribute('fill', '#ede9fe');
  }

  async hoverListViewVideoIcon(title: string) {
    await this.listViewRowByTitleAndFileType(title, 'mp4').getByTestId('video-icon').hover();
    const preview = this.page.getByTestId('image-hover-preview');
    await this.expect(preview).toContainText(title);
    await this.expect(preview.getByTestId('video-thumbnail')).toHaveAttribute('data-thumbnail-state', 'loaded', { timeout: 30_000 });
    await this.expect(preview.locator('canvas')).toBeVisible();
    // The reusable fixture is a green clip: verify an actual decoded frame, not a placeholder.
    const pixel = await preview.locator('canvas').evaluate(element =>
      Array.from((element as HTMLCanvasElement).getContext('2d')!.getImageData(1, 1, 1, 1).data));
    this.expect(pixel[1]).toBeGreaterThan(pixel[0] + 50);
    this.expect(pixel[1]).toBeGreaterThan(pixel[2] + 50);
  }

  async expectImageHoverPreviewVisible(title: string) {
    const preview = this.page.getByTestId("image-hover-preview");
    await this.expect(preview).toBeVisible();
    await this.expect(preview).toContainText(title);
  }

  async clickTrackAll() {
    const btn = this.page.locator("button", { hasText: "Track All" });
    await this.expect(btn).toBeVisible();
    // Tracking is a "simple op" that auto-saves + commits in the backend.
    // Wait for the shared Runtime curation command so the test can proceed
    // deterministically without a fixed sleep.
    await Promise.all([
      this.page.waitForResponse(
        isCommittedCurationResponse,
        { timeout: 15000 },
      ),
      this.page.waitForResponse(isBundleConfigResponse, { timeout: 15000 }),
      btn.click(),
    ]);
  }

  async clickBlacklistAll() {
    const button = this.page.getByRole('button', { name: 'Blacklist All', exact: true });
    await this.expect(button).toBeEnabled();
    await button.click();
    await this.sourceReview.expectReadyToAccept();
  }

  /** Track every reachable page from the graph view, leaving sensitive pages for individual review. */
  async trackAllReachablePages() {
    await this.switchToGraphView();
    await this.clickSelectAll();
    await this.clickDeselectSensitivePagesIfVisible();
    await this.clickTrackAll();
  }

  /** Click "Deselect sensitive pages" if the button is visible. */
  async clickDeselectSensitivePagesIfVisible() {
    const btn = this.page.locator("button", {
      hasText: "Deselect sensitive pages",
    });
    if (await btn.isVisible()) {
      await btn.click();
    }
  }

  /** Click the "Save" button (e.g. after tracking/config changes). */
  async clickSave() {
    const btn = this.page.locator("button", { hasText: "Save" }).first();
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  /** Click the "Undo" button to revert unsaved config changes. */
  async clickUndo() {
    const btn = this.page.locator("button", { hasText: "Undo" });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  /** Assert the "Undo" button is visible (draft changes exist). */
  async expectUndoVisible() {
    const btn = this.page.locator("button", { hasText: "Undo" });
    await this.expect(btn).toBeVisible();
  }

  /** Assert the "Undo" button is not visible (no draft changes). */
  async expectUndoNotVisible() {
    const btn = this.page.locator("button", { hasText: "Undo" });
    await this.expect(btn).not.toBeVisible();
  }

  async expectEmptySoloCalloutVisible() {
    await this.expect(this.emptySoloCallout).toBeVisible();
  }

  async expectEmptySoloCalloutNotVisible() {
    await this.expect(this.emptySoloCallout).not.toBeVisible();
  }

  async clickTurnOffSolos() {
    const btn = this.page.locator("button", { hasText: "Turn off solos" });
    await this.expect(btn).toBeVisible();
    await btn.click();
  }

  // ---------------------------------------------------------------------------
  // Source updates and orphan review
  // ---------------------------------------------------------------------------

  async waitForSourceCheck() {
    await this.expect(this.page.getByTestId('sourcing-status').getByRole('button', { name: 'Refresh sources', exact: true })).toBeEnabled();
  }

  async expectSourceRefreshSpinning(spinning: boolean) {
    const icon = this.page.getByTestId('sourcing-status').getByRole('button', { name: 'Refresh sources', exact: true }).locator('svg');
    if (spinning) await this.expect(icon).toHaveClass(/animate-spin/);
    else await this.expect(icon).not.toHaveClass(/animate-spin/);
  }

  /**
   * Advances an installed page clock past the 30-second background source check
   * and waits for it. Reports whether that check asked to acquire imported sources again.
   */
  async letBackgroundSourceCheckRun(): Promise<{ refreshedImportedSources: boolean }> {
    const scan = this.page.waitForResponse(response => response.url().endsWith('/sourcing/scan') && response.request().method() === 'POST');
    await this.page.clock.fastForward(30_000);
    const response = await scan;
    this.expect(response.ok()).toBe(true);
    return { refreshedImportedSources: (response.request().postDataJSON() as { refreshImportedSources?: boolean }).refreshImportedSources === true };
  }

  /** No source changes wait for review, whether the last check was manual or in the background. */
  async expectNoSourceChanges() {
    await this.waitForSourceCheck();
    await this.expect(this.page.getByTestId('sourcing-status').getByRole('button', { name: /(source changes? available|Changes pending) – Review/ })).toHaveCount(0);
  }

  /** Every source that a page links to is registered with the bundle. */
  async expectAllReferencedSourcesRegistered() {
    await this.waitForSourceCheck();
    await this.expect(this.page.getByTestId('missing-source-callout')).toHaveCount(0);
  }

  async openBundleVersionChoice(current: string, newer: string, fromReminder = false) {
    await this.waitForSourceCheck();
    const name = fromReminder ? 'Newer bundle available' : 'Refresh sources';
    await this.page.getByTestId('sourcing-status').getByRole('button', { name, exact: true }).click();
    const dialog = this.page.getByRole('dialog', { name: 'Use the newer Meadow bundle?' });
    await this.expect(dialog).toContainText(current);
    await this.expect(dialog).toContainText(newer);
  }

  async chooseBundleVersion(accept: boolean) {
    const dialog = this.page.getByRole('dialog', { name: 'Use the newer Meadow bundle?' });
    await dialog.getByRole('button', { name: accept ? 'Use newer version' : 'Keep current version' }).click();
    await this.waitForSourceCheck();
    await this.expectBundleVersionReminder(!accept);
  }

  async expectBundleVersionReminder(visible: boolean) {
    const reminder = this.page.getByTestId('sourcing-status').getByRole('button', { name: 'Newer bundle available' });
    await this.expect(reminder).toHaveCount(visible ? 1 : 0);
  }

  async checkSourceChanges() {
    await this.waitForSourceCheck();
    await this.page.getByTestId('sourcing-status').getByRole('button', { name: 'Refresh sources', exact: true }).click();
    await this.waitForSourceCheck();
  }

  async expectSourceOrphanCount(count: number) {
    if (await this.sourceReview.root.isVisible()) {
      await this.expect(this.sourceReview.root).toHaveAttribute('data-orphan-count', String(count));
      return;
    }
    await this.waitForSourceCheck();
    await this.expect(this.page.getByTestId('sourcing-status')).toHaveAttribute('data-orphan-count', String(count));
    await this.expect(this.page.getByTestId('orphans-banner')).not.toBeVisible();
  }

  async reviewSourceHistory() {
    await this.page.getByTitle('Bundle options', { exact: true }).click();
    await this.page.getByRole('button', { name: 'Source snapshots', exact: true }).click();
    const snapshots = new SourceSnapshotsModal(this.page, this.expect);
    await snapshots.expectOpen();
    return snapshots;
  }

  async reviewSourceOrphans() {
    return this.sourceReview.reviewOrphans();
  }

  // ---------------------------------------------------------------------------
  // Labels
  // ---------------------------------------------------------------------------

  private get labelGroup() {
    return this.page.locator("g.search-labels");
  }

  async expectLabelVisible(text: string) {
    await this.expect(
      this.labelGroup.locator("text", { hasText: text }),
    ).toBeVisible();
  }

  // ---------------------------------------------------------------------------
  // Context menu — sensitivity
  // ---------------------------------------------------------------------------

  private listViewRow(text: string) {
    return this.listViewRows.filter({ hasText: text });
  }

  private get markSensitiveBtn() {
    return this.page.locator("button", { hasText: "Mark Sensitive" });
  }

  private get markNotSensitiveBtn() {
    return this.page.locator("button", { hasText: "Mark Not Sensitive" });
  }

  private get consentModalHeading() {
    return this.page.getByText("Heads Up");
  }

  private get consentProceedBtn() {
    return this.page.locator("button", {
      hasText: "I Understand, Proceed",
    });
  }

  async rightClickRow(rowText: string) {
    await this.listViewRow(rowText).click({ button: "right" });
    await this.page.waitForTimeout(250);
  }

  async rightClickListViewRowByExactName(text: string) {
    const row = this.listViewRows.filter({
      has: this.page.locator(`td >> text="${text}"`),
    }).first();
    await this.expect(row).toBeVisible();
    await row.click({ button: "right" });
    await this.page.waitForTimeout(250);
  }

  async rightClickListViewRowByNodeKey(bundleNodeKey: string) {
    const row = this.listViewRowByNodeKey(bundleNodeKey);
    await this.expect(row).toBeVisible();
    await row.click({ button: "right" });
    await this.page.waitForTimeout(250);
  }

  /** Right-click a list-view row by its zero-based index to open the context menu. */
  async rightClickListViewRow(rowIndex: number) {
    const row = this.listViewRows.nth(rowIndex);
    await this.expect(row).toBeVisible();
    await row.click({ button: "right" });
    await this.page.waitForTimeout(250);
  }

  private get findInBundlesBtn() {
    return this.page.locator("button", { hasText: "Find in Bundles" });
  }

  /** The Solo button in the Selection toolbar (inside <nav>). */
  private get selectionSoloBtn() {
    return this.page.locator('nav button[title="Solo"], nav button[title="Exit solo mode"]');
  }

  async clickFindInBundles() {
    await this.expect(this.findInBundlesBtn).toBeVisible();
    await this.findInBundlesBtn.click();
  }

  async clickSoloSelection() {
    await this.expect(this.selectionSoloBtn).toBeVisible();
    await this.selectionSoloBtn.click();
  }

  async clickMarkSensitive() {
    await this.expect(this.markSensitiveBtn).toBeVisible();
    await this.markSensitiveBtn.click();
  }

  async clickMarkNotSensitive() {
    await this.expect(this.markNotSensitiveBtn).toBeVisible();
    await this.markNotSensitiveBtn.click();
  }

  async expectConsentModalVisible() {
    await this.expect(this.consentModalHeading).toBeVisible();
  }

  async expectConsentModalNotVisible() {
    await this.expect(this.consentModalHeading).not.toBeVisible();
  }

  async clickConsentProceed() {
    await this.expect(this.consentProceedBtn).toBeVisible();
    await this.consentProceedBtn.click();
  }

  // ---------------------------------------------------------------------------
  // Context menu — item assertions
  // ---------------------------------------------------------------------------

  private contextMenuItem(text: string) {
    return this.page.locator(".fixed.w-48").getByRole("button", {
      name: text,
      exact: true,
    });
  }

  async clickContextMenuItem(text: string) {
    const item = this.contextMenuItem(text);
    await this.expect(item).toBeVisible();
    await this.expect(item).toBeEnabled();
    await item.click();
  }

  async expectSelectedPageBadge(bundleNodeKey: string, badge: string) {
    const selectedPage = this.page.getByTestId(`selected-page-${bundleNodeKey}`);
    await this.expect(selectedPage).toBeVisible();
    await this.expect(selectedPage.getByText(badge, { exact: true })).toBeVisible();
  }

  async expectContextMenuItemVisible(text: string) {
    await this.expect(this.contextMenuItem(text)).toBeVisible();
  }

  async expectContextMenuItemNotVisible(text: string) {
    await this.expect(this.contextMenuItem(text)).not.toBeVisible();
  }

  async expectContextMenuItemDisabled(text: string) {
    const item = this.contextMenuItem(text);
    await this.expect(item).toBeVisible();
    await this.expect(item).toBeDisabled();
  }

  async expectContextMenuItemEnabled(text: string) {
    const item = this.contextMenuItem(text);
    await this.expect(item).toBeVisible();
    await this.expect(item).toBeEnabled();
  }

  /**
   * Click a context menu item (e.g. "Blacklist", "Untrack") and wait for the
   * committed Runtime curation POST to complete. Use this for simple ops
   * that auto-save in the backend so tests don't rely on fixed sleeps.
   */
  async clickContextMenuItemAndAwaitAutoSave(text: string) {
    const item = this.contextMenuItem(text);
    await this.expect(item).toBeVisible();
    await this.expect(item).toBeEnabled();
    await Promise.all([
      this.page.waitForResponse(
        isCommittedCurationResponse,
        { timeout: 15000 },
      ),
      this.page.waitForResponse(isBundleConfigResponse, { timeout: 15000 }),
      item.click(),
    ]);
  }

  async clickContextMenuItemAndAwaitAutoSaveAndGraphReload(text: string) {
    const item = this.contextMenuItem(text);
    await this.expect(item).toBeVisible();
    await this.expect(item).toBeEnabled();
    await Promise.all([
      this.page.waitForResponse(
        isCommittedCurationResponse,
        { timeout: 15000 },
      ),
      this.page.waitForResponse(isWorkingGraphResponse, { timeout: 15000 }),
      this.page.waitForResponse(isBundleConfigResponse, { timeout: 15000 }),
      item.click(),
    ]);
  }
}
