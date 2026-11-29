/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';
import { ReferenceWebsiteComponent } from '../pages/ReferenceWebsiteComponent.ts';

// Independent website contract: no reporter imports, artifact reads, API queries,
// internal state, or reporter-specific DOM attributes. Identical on both targets.
let website: ReferenceWebsiteComponent;
test.beforeEach(async ({ page, baseURL }) => {
  website = new ReferenceWebsiteComponent(page, expect);
  await website.open(baseURL!);
});

test('video playback, log selection, and named checkpoints share the expected times', async ({ page }) => {
  await page.getByRole('button', { name: 'Play video', exact: true }).click();
  await expect.poll(() => website.video.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.15);
  await page.getByRole('button', { name: 'Pause video', exact: true }).click();
  await website.selectTick(7);
  await website.expectTime(0.95);
  await expect(website.checkpoint).toContainText('bundles list rendered with one bookmark');
  await website.selectTick(16);
  await website.expectTime(2.5);
  await expect(website.checkpoint).toContainText('bundle published');
  await website.logs.getByText('T20: Failed to fetch /api/user-prefs (500)', { exact: true }).click();
  await website.expectTime(3.4);
  await expect(website.checkpoint).toContainText('tick 21:');
});

test('logs retain known messages and can be filtered by their visible source', async () => {
  await expect(website.logs.getByText('T0: App boot', { exact: true })).toBeVisible();
  await expect(website.logs.getByText('T21: Cache miss for user prefs, falling back to defaults', { exact: true })).toBeVisible();
  await website.logs.getByRole('button', { name: 'Backend', exact: true }).click();
  await expect(website.logs.getByText('T0: App boot', { exact: true })).toHaveCount(0);
  await expect(website.logs.getByText('T0: Backend ready, listening for requests', { exact: true })).toBeVisible();
  await website.logs.getByRole('button', { name: 'Frontend', exact: true }).click();
  await expect(website.logs.getByText('T0: App boot', { exact: true })).toBeVisible();
  await expect(website.logs.getByText('T0: Backend ready, listening for requests', { exact: true })).toHaveCount(0);
});

test('a scenario deep link can be reopened directly', async ({ page }) => {
  const deepLink = page.url();
  await page.goto('about:blank');
  await page.goto(deepLink);
  await expect(website.checkpoint).toBeVisible();
  await website.selectTick(19);
  await website.expectTime(2.85);
  await website.showFiles();
});


test('file creation, edits, and commits retain their known contents', async ({ page }) => {
  await website.showFiles();
  const tick = page.getByRole('region', { name: 'Tick file view', exact: true });
  const contents = page.getByRole('region', { name: 'Tick file view contents', exact: true });
  await website.selectTick(3);
  await tick.getByRole('button', { name: 'T2-bookmarks.json', exact: true }).click();
  await expect(contents).toContainText('"items": []');
  await expect(contents).not.toContainText('My new bundle');
  await website.selectTick(9);
  await expect(contents).toContainText('My new bundle');
  await expect(contents).toContainText('appended at T8');
  await website.selectTick(12);
  const git = page.getByRole('region', { name: 'Git file view', exact: true });
  await git.getByRole('button', { name: 'T2-bookmarks.json', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Git file view contents', exact: true })).toContainText('My new bundle');
});

test('an ignored file can be read before and after editing and inspected after deletion', async ({ page }) => {
  await website.showFiles();
  const tick = page.getByRole('region', { name: 'Tick file view', exact: true });
  const contents = page.getByRole('region', { name: 'Tick file view contents', exact: true });
  await website.selectTick(8);
  await tick.getByRole('button', { name: 'notes/private/scratchpad.md', exact: true }).click();
  await expect(contents).toContainText('first draft of release notes');
  await expect(contents).not.toContainText('ship copy locked in');
  await website.selectTick(14);
  await expect(contents).toContainText('ship copy locked in');
  await expect(contents).toContainText('appended at T13');
  await website.selectTick(25);
  await expect(contents).toContainText('removed file');
  await expect(contents).toContainText('ship copy locked in');
});

test('structured records show the known creation, update, and deletion', async ({ page }) => {
  await page.getByRole('button', { name: 'State', exact: true }).click();
  const state = page.getByRole('region', { name: 'Tick State view', exact: true });
  const contents = page.getByRole('region', { name: 'Tick State view contents', exact: true });
  await website.selectTick(6);
  await state.getByRole('button', { name: 'users/T5-alice', exact: true }).click();
  await expect(contents).toContainText('role: editor');
  await expect(contents).not.toContainText('role: admin');
  await website.selectTick(19);
  await expect(contents).toContainText('role: admin');
  await expect(contents).toContainText('lastSeen: T18');
  await website.selectTick(20);
  await expect(contents).toContainText('removed record');
  await expect(contents).toContainText('role: admin');
});

test('S3 objects show known contents, changes, and deletion', async ({ page }) => {
  await page.getByRole('button', { name: 'S3 Objects', exact: true }).click();
  const s3 = page.getByRole('region', { name: 'Tick S3 view', exact: true });
  const contents = page.getByRole('region', { name: 'Tick S3 view contents', exact: true });
  await website.selectTick(13);
  await s3.getByRole('button', { name: 'T12-bundles/my-new-bundle/index.html', exact: true }).click();
  await expect(contents).toContainText('<title>My new bundle</title>');
  await expect(contents).not.toContainText('Updated at T18');
  await website.selectTick(19);
  await expect(contents).toContainText('Updated at T18');
  await website.selectTick(14);
  await s3.getByRole('button', { name: 'T13-bundles/my-new-bundle/styles.css', exact: true }).click();
  await expect(contents).toContainText('font-family: sans-serif');
  await website.selectTick(20);
  await expect(contents).toContainText('removed object');
  await expect(contents).toContainText('font-family: sans-serif');
});


test('screenshots load and selecting one seeks to its known point in the recording', async ({ page }) => {
  const screenshot = page.getByRole('img', { name: 'Screenshot: bundles-list', exact: true });
  await expect(screenshot).toBeVisible();
  await expect.poll(() => screenshot.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await screenshot.click();
  await website.expectTime(0.95);
});

test('captured source and linked documentation can be browsed', async ({ page }) => {
  await page.getByRole('button', { name: 'Test Code', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Test source', exact: true })).toContainText('buildCanonicalScenario');
  await page.getByRole('button', { name: 'Read Single File', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Single File', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mechanics', exact: true })).toBeVisible();
});
