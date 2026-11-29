/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';
import { ReferenceWebsiteComponent } from '../pages/ReferenceWebsiteComponent.ts';

test('the published website includes only selected runs and needs only files beneath its URL', async ({ page, baseURL }) => {
  const failures: string[] = [];
  const errors: string[] = [];
  const base = new URL(baseURL!);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) failures.push(request.url());
  });
  page.on('response', response => { if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(baseURL!);
  await expect(page.getByRole('heading', { name: 'Test Runs' })).toBeVisible();
  await expect(page.getByText('not-selected')).toHaveCount(0);
  await expect(page.getByText('__fixture')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Archive…' })).toHaveCount(0);
  const website = new ReferenceWebsiteComponent(page, expect);
  await website.open(baseURL!);
  await website.selectTick(7);
  await website.expectTime(0.95);
  await website.showFiles();
  expect(failures).toEqual([]);
  expect(errors).toEqual([]);
});
