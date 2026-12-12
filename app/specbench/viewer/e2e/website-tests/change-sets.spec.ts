/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';

test('a published Change Set shows its description and comparison, and a callout reopens inside the comparison', async ({ page, baseURL }) => {
  const failures: string[] = [];
  const base = new URL('../website-change-set/', baseURL!);
  page.on('request', request => { const url = new URL(request.url()); if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) failures.push(request.url()); });
  page.on('response', response => { if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`); });
  await page.goto(base.href);
  await expect(page.getByRole('link', { name: /Change Sets/ })).toBeVisible();
  await expect(page.getByText('change-before', { exact: true }).first()).toBeVisible();
  await page.getByRole('link', { name: /Change Sets/ }).click();
  await page.getByRole('link', { name: 'Name the publication status' }).click();

  // The author's Markdown renders without executing raw HTML.
  await expect(page.getByRole('heading', { name: 'Why' })).toBeVisible();
  await expect(page.getByText('names its status', { exact: true })).toHaveJSProperty('tagName', 'STRONG');
  await expect(page.getByRole('link', { name: 'the plan' })).toHaveAttribute('href', 'https://example.com/plan');
  expect(await page.evaluate('typeof window.injected')).toBe('undefined');

  await page.getByRole('button', { name: 'Compare' }).click();
  const comparison = page.getByRole('dialog', { name: 'canonical' });
  const before = comparison.getByRole('region', { name: 'Before version' }), after = comparison.getByRole('region', { name: 'After version' });
  await expect(before.locator('[data-row-state="changed"]').filter({ hasText: "toBe('ok')" })).toBeVisible();
  await expect(after.locator('[data-row-state="changed"]').filter({ hasText: "toBe('published')" })).toBeVisible();
  await expect(before.getByRole('img', { name: 'Changed: before' })).toHaveCount(1);
  await expect(after.getByRole('img', { name: 'Changed: after' })).toHaveCount(1);

  // Escape cancels picking and the editor before it closes the comparison.
  const target = after.locator('[data-view-id="cmp:after:section:publish:code:1"]');
  await comparison.getByRole('button', { name: /Callout/ }).click();
  await page.keyboard.press('Escape');
  await expect(comparison).toBeVisible();
  await comparison.getByRole('button', { name: /Callout/ }).click();
  await target.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('textbox', { name: 'Callout content', exact: true })).toHaveCount(0);
  await expect(comparison).toBeVisible();
  await comparison.getByRole('button', { name: /Callout/ }).click();
  await target.click();
  await page.getByRole('textbox', { name: 'Callout content', exact: true }).fill('The assertion now names its status.');
  await page.getByRole('button', { name: 'Save callout', exact: true }).click();
  const callout = page.getByRole('dialog', { name: 'Report callout', exact: true });
  await expect(callout).toContainText('The assertion now names its status.');

  // Leave the comparison, then reopen the shared callout from another page.
  await page.getByRole('button', { name: 'Close callouts', exact: true }).click();
  await comparison.getByRole('button', { name: 'Close' }).click();
  await expect(comparison).toHaveCount(0);
  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Spec Runs' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Show callouts (1)', exact: true }).click();
  await expect(comparison).toBeVisible();
  await expect(target).toBeInViewport();
  await expect(callout).toContainText('The assertion now names its status.');
  await expect(callout).not.toContainText('not visible in this view');
  expect(failures).toEqual([]);
});

test('the stacked mobile comparison opens at its first change', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL('../website-change-set/#/change-sets', baseURL!).href);
  await page.getByRole('link', { name: 'Name the publication status' }).click();
  await page.getByRole('button', { name: 'Compare' }).click();
  const comparison = page.getByRole('dialog', { name: 'canonical' });
  await expect(comparison.locator('[data-row-state="changed"]').first()).toBeInViewport();
  const overflow = await page.evaluate<number>('document.documentElement.scrollWidth - document.documentElement.clientWidth');
  expect(overflow).toBeLessThanOrEqual(0);
});

test('shared run filters, annotations, comparisons and cross-run links use only published evidence', async ({ page, baseURL }) => {
  const base = new URL('../website-change-set/', baseURL!);
  const failures: string[] = [];
  page.on('request', request => { if (!request.url().startsWith(base.href)) failures.push(request.url()); });
  page.on('response', response => { if (response.status() >= 400) failures.push(response.url()); });
  await page.goto(base.href + '#/change-after?view=list');
  const set = page.getByRole('button', { name: /Name the publication status.*After/ });
  await expect(set).toHaveAttribute('aria-pressed', 'false');
  const compare = page.getByRole('button', { name: 'Compare', exact: true });
  await expect(compare).toHaveCount(0);
  await set.click();
  const annotate = page.getByRole('checkbox', { name: 'Annotate scenarios' });
  await expect(annotate).toBeChecked();
  await page.getByRole('button', { name: /Deleted \(1\)/ }).click();
  await expect(page.getByRole('dialog')).toContainText('retired');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Modified (1)' }).click();
  await annotate.uncheck();
  await page.reload();
  await expect(annotate).not.toBeChecked();
  await expect(compare).toHaveCount(0);
  await annotate.check();
  for (const name of ['Thumbs', 'Videos', 'Details', 'Docs', 'Timing', 'List']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(compare).toBeVisible();
    await expect(page.getByRole('link', { name: 'Before: canonical' })).toHaveAttribute('href', '#/change-before/canonical');
  }
  await compare.click();
  await page.reload();
  const dialog = page.getByRole('dialog', { name: 'canonical' });
  await expect(dialog.getByRole('region', { name: 'Before version' })).toContainText("toBe('ok')");
  await expect(dialog.getByRole('region', { name: 'After version' })).toContainText("toBe('published')");
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Modified (1)' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('link', { name: 'Before: canonical' }).click();
  await expect(page).toHaveURL(/#\/change-before\/canonical/);
  await page.goto(base.href + '#/change-before');
  await page.getByRole('button', { name: /Name the publication status.*Before/ }).click();
  await page.getByRole('button', { name: /Added \(1\)/ }).click();
  await expect(page.getByRole('dialog')).toContainText('introduced');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('link', { name: 'After: canonical' })).toHaveAttribute('href', '#/change-after/canonical');
  expect(failures).toEqual([]);
});
