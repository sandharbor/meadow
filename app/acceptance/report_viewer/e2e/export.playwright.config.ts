/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { defineConfig } from '@playwright/test';
import path from 'node:path';

const target = process.env.REPORT_WEBSITE_TARGET === 'local' ? 'local' : 'static';
// The same browser contract can target a pre-existing local or published website.
const suppliedUrl = process.env.REPORT_WEBSITE_URL ?? process.env.EXPORTED_WEBSITE_URL;
const baseURL = suppliedUrl ?? (target === 'local' ? 'http://127.0.0.1:5376/' : 'http://127.0.0.1:5386/website/');
export default defineConfig({
  testDir: './website-tests',
  testIgnore: target === 'local' ? /export-selection|change-sets/ : undefined,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  workers: 1,
  retries: 0,
  reporter: 'list',
  projects: [{ name: target }],
  use: { browserName: 'chromium', headless: true, baseURL },
  webServer: suppliedUrl ? undefined : {
    cwd: path.resolve(import.meta.dirname, '..'),
    command: 'node node_modules/tsx/dist/cli.mjs e2e/fixtures/serve-reference.ts',
    env: { REPORT_WEBSITE_TARGET: target, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --preserve-symlinks --preserve-symlinks-main` },
    url: baseURL,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
