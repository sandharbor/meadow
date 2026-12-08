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
  await page.getByRole('link', { name: 'E2E runs', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Test Runs' })).toBeVisible();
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
