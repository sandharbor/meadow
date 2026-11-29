/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import type { Page, Expect } from '@playwright/test';

/** Public website controls only. Expected values belong to the browser contract. */
export class ReferenceWebsiteComponent {
  constructor(private page: Page, private expect: Expect) {}
  get logs() { return this.page.getByRole('region', { name: 'Scenario logs', exact: true }); }
  get checkpoint() { return this.page.getByRole('group', { name: 'Scenario checkpoint', exact: true }); }
  get video() { return this.page.locator('video').first(); }

  async open(baseURL: string) {
    await this.page.goto(baseURL);
    await this.expect(this.page.getByRole('heading', { name: 'Test Runs' })).toBeVisible();
    await this.page.getByRole('link').filter({ hasText: 'export-example' }).click();
    await this.page.getByRole('link', { name: /canonical/i }).first().click();
    await this.expect(this.checkpoint.getByRole('button', { name: /^(?:Tick:|tick \d+)/ }).first()).toBeVisible();
  }

  async selectTick(number: number) {
    const header = this.checkpoint.getByRole('button', { name: /^(?:Tick:|tick \d+)/ }).first();
    if (new RegExp(`^tick ${number}(?!\\d)`).test(await header.innerText())) return;
    await header.press('Enter');
    await this.checkpoint.getByRole('button', { name: new RegExp(`^tick ${number}(?!\\d)`) }).click();
    await this.expect(header).toHaveText(new RegExp(`tick ${number}(?!\\d)`));
  }

  async expectTime(seconds: number) {
    await this.expect.poll(() => this.video.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeCloseTo(seconds, 1);
  }

  async showFiles() {
    await this.page.getByRole('button', { name: 'Files', exact: true }).click();
    await this.expect(this.page.getByText('MeadowHome Files', { exact: true })).toBeVisible();
  }
}
