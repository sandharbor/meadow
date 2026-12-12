/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { test, expect } from '@playwright/test';
import { URL } from 'node:url';
import { startingSelectionConceptIds } from '../../../../concepts/startingSelectionShapes.js';

for (const width of [1280, 390]) {
  test(`scenario metadata disclosure follows content width at ${width}px`, async ({ page, request }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const catalog = await (await request.get('/api/concepts?all=true')).json() as { id: string; kind?: string; subAreas?: unknown[] }[];
    const concepts = catalog.filter(doc => doc.kind !== 'app-area' && !doc.subAreas?.length
      && !startingSelectionConceptIds.some(id => id === doc.id)).slice(0, 24).map(doc => doc.id);
    const compact = { testName: 'Compact metadata', bundleMode: 'single-file', logs: [], keyFrames: [], conceptIds: [], appAreaDocIds: [], subAreaDocIds: [] };
    const busy = { ...compact, testName: 'Many concepts', featureFlags: { meadowBundleImport: width === 1280 },
      featureFlagDefaults: { meadowBundleImport: false }, conceptIds: concepts, appAreaDocIds: ['bundle/curation'] };
    await page.route('**/api/runs/metadata-overflow', route => route.fulfill({ json: { runId: 'metadata-overflow', scenarios: [] } }));
    await page.route('**/api/runs/metadata-overflow/health', route => route.fulfill({ json: {} }));
    await page.route('**/api/metadata-overflow/*/*', route => {
      const parts = new URL(route.request().url()).pathname.split('/');
      const endpoint = parts.at(-1), scenario = parts.at(-2);
      return route.fulfill({ json: endpoint === 'manifest' ? scenario === 'compact' ? compact : busy
        : endpoint === 'test-source' ? { source: '' } : endpoint === 'backend-telemetry' ? {} : [] });
    });
    await page.goto('/metadata-overflow/compact');
    const metadata = page.getByRole('region', { name: 'Scenario metadata', exact: true });
    const expand = metadata.getByRole('button', { name: 'Expand scenario metadata', exact: true });
    await expect(metadata.getByRole('group', { name: 'Starts with', exact: true })).toBeVisible();
    const flags = metadata.getByRole('group', { name: 'Feature flags', exact: true });
    await expect(flags).toHaveCount(0);
    await expect(expand).toHaveCount(0);

    await page.goto('/metadata-overflow/busy');
    await expect(expand).toBeVisible();
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    const state = width === 1280 ? 'On' : 'Off';
    const flag = flags.getByRole('link', { name: `Meadow bundle import (${state} · ${state === 'On' ? 'override' : 'default'})`, exact: true });
    await expect(flag).toHaveAttribute('href', `/metadata-overflow?flag=meadowBundleImport.${state.toLowerCase()}`);
    await expand.click();
    const starts = metadata.getByRole('group', { name: 'Starts with', exact: true });
    expect((await flags.boundingBox())!.y).toBeLessThan((await starts.boundingBox())!.y);
    await expect(metadata.getByRole('button', { name: 'Collapse scenario metadata', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect(metadata.getByRole('group', { name: 'Concepts', exact: true }).getByRole('button')).toHaveCount(concepts.length);
    await expect.poll(() => metadata.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await metadata.screenshot({ path: testInfo.outputPath('expanded-overflow-metadata.png') });
    await metadata.getByRole('button', { name: 'Collapse scenario metadata', exact: true }).click();
    await expect(expand).toBeVisible();

    await page.setViewportSize({ width: 5000, height: 900 });
    await expect(expand).toHaveCount(0);
    await page.setViewportSize({ width, height: 900 });
    await expect(expand).toBeVisible();

    // A later change to the live default must not relabel the captured scenario.
    busy.featureFlagDefaults.meadowBundleImport = true;
    await page.reload();
    await expect(flags.getByRole('link')).toHaveText(`Meadow bundle import (${state} · ${state === 'On' ? 'default' : 'override'})`);
  });
}
