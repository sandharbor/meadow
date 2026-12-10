import { test, expect, type Page, type FrameLocator } from '@playwright/test';

const graphPath = '/api/bundles/example-bundle/curation/working-graph';
async function readJson(page: Page, url: string) {
  return page.evaluate(async url => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status}: ${url}`);
    return response.json();
  }, url);
}
async function boot(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
  page.on('request', request => {
    const base = test.info().project.use.baseURL as string;
    if (!request.url().startsWith(base) && !request.url().startsWith(`blob:${base}`)) errors.push(`Unexpected network request: ${request.url()}`);
  });
  page.on('requestfailed', request => { if (request.failure()?.errorText !== 'net::ERR_ABORTED') errors.push(`Failed request: ${request.url()}`); });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  cdp.on('ServiceWorker.workerErrorReported', event => errors.push(event.errorMessage.errorMessage));
  await page.goto('/');
  await expect(page.locator('button:enabled, [role="alert"]').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reset example' })).toBeEnabled();
  const app = page.frameLocator('iframe[title="Meadow application"]');
  await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible({ timeout: 30_000 });
  expect((await readJson(page, graphPath)).nodes).toHaveLength(32);
  return { app, errors, cdp };
}
async function editDetails(app: FrameLocator) {
  await app.getByTitle('Bundle options', { exact: true }).click();
  await app.getByRole('button', { name: 'Edit bundle details', exact: true }).click();
  await expect(app.getByRole('spinbutton', { name: 'Default outlink depth' })).toBeVisible();
}
async function setDepth(page: Page, app: FrameLocator, depth: number) {
  await editDetails(app);
  await app.getByRole('spinbutton', { name: 'Default outlink depth' }).fill(String(depth));
  await app.getByRole('button', { name: 'Update Bundle', exact: true }).click();
  await expect(app.getByRole('spinbutton', { name: 'Default outlink depth' })).toBeHidden();
  await expect.poll(async () => (await readJson(page, graphPath)).nodes.length).toBe(depth === 0 ? 1 : 15);
}
async function preview(app: FrameLocator, singlePage = false) {
  await app.getByRole('button', { name: 'Preview', exact: true }).click();
  if (singlePage) await app.getByRole('dialog', { name: 'Only one page is tracked' }).getByRole('button', { name: 'Preview', exact: true }).click();
  const rendered = app.frameLocator('iframe[title="Preview"]');
  await expect(rendered.getByRole('heading', { name: 'Notable Mental Models', exact: true })).toBeVisible({ timeout: 30_000 });
  return rendered;
}
async function persistedGeneratedFiles(page: Page) {
  return page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const open = indexedDB.open('meadow-browser-lab-v1', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const read = db.transaction('state').objectStore('state').get('session');
      read.onsuccess = () => { resolve(Object.keys(read.result.files).filter(name => name.includes('/html/generated_bundle_versions/'))); db.close(); };
      read.onerror = () => { reject(read.error); db.close(); };
    };
  }));
}

async function deleteExampleThroughUi(app: FrameLocator) {
  await app.getByRole('button', { name: '← Bundles', exact: true }).click();
  await app.getByRole('button', { name: 'More actions for example-bundle', exact: true }).click();
  await app.getByRole('button', { name: 'Delete bundle', exact: true }).click();
  await app.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(app.getByText('Turn your notes into bundles', { exact: true })).toBeVisible();
}

test('removing the example depth override accepts and tracks the newly reachable pages', async ({ page }, testInfo) => {
  const { app, errors, cdp } = await boot(page);
  await app.getByRole('button', { name: 'List View', exact: true }).click();
  await app.locator('table tbody tr[data-bundle-node-key="file:Cognitive Biases.md"]').click();
  await app.getByTitle('Toggle details', { exact: true }).click();
  await app.getByTitle('Remove outlink depth override', { exact: true }).click();
  const sourcing = app.getByRole('region', { name: 'Sourcing workspace', exact: true });
  await expect(sourcing.getByRole('checkbox', { name: 'Track added pages' })).toBeChecked();
  await sourcing.getByRole('button', { name: 'Accept changes', exact: true }).click();
  await expect(sourcing).toBeHidden();
  await app.getByRole('button', { name: 'List View', exact: true }).click();
  const added = ['Availability Bias', 'Confirmation Bias', 'Survivorship Bias'];
  const configs = async () => (await readJson(page, '/api/bundles/example-bundle/curation/bundle-config')).configs;
  await expect.poll(async () => (await configs()).filter((node: { bundleNodeName: string }) => added.includes(node.bundleNodeName)).length).toBe(3);
  for (const name of added) {
    await app.locator(`table tbody tr[data-bundle-node-key="file:${name}.md"]`).click();
    await expect(app.getByTestId(`selected-page-file:${name}.md`).getByText('Tracked', { exact: true })).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath('accepted-additions-tracked.png'), fullPage: true });
  const rendered = await preview(app);
  await rendered.getByRole('link', { name: 'Probabilistic Thinking', exact: true }).first().click();
  await rendered.getByRole('link', { name: 'Cognitive Biases', exact: true }).first().click();
  await rendered.getByRole('link', { name: 'Availability Bias', exact: true }).first().click();
  await expect(rendered.getByRole('heading', { name: 'Availability Bias', exact: true })).toBeVisible();
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.reload();
  await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible();
  expect((await configs()).filter((node: { bundleNodeName: string }) => added.includes(node.bundleNodeName))).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('deleting the example through the bundle list then resetting restores a working example', async ({ page }, testInfo) => {
  const { app, errors, cdp } = await boot(page);
  const before = await readJson(page, '/__lab/status');
  await deleteExampleThroughUi(app);
  await page.getByRole('button', { name: 'Reset example' }).click();
  await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible();
  expect((await readJson(page, graphPath)).nodes).toHaveLength(32);
  const restored = await readJson(page, '/__lab/status');
  expect(restored.home).not.toBe(before.home);
  await preview(app);
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.reload();
  await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible();
  expect((await readJson(page, '/__lab/status')).home).toBe(restored.home);
  expect((await readJson(page, graphPath)).nodes).toHaveLength(32);
  await page.screenshot({ path: testInfo.outputPath('deleted-example-restored.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('reset reports missing static files without changing saved data and can be retried', async ({ page }) => {
  const { app, errors } = await boot(page);
  const before = await readJson(page, '/__lab/status');
  await deleteExampleThroughUi(app);
  expect(errors).toEqual([]);
  await page.route('**/app.html', route => route.abort('connectionrefused'));
  await page.getByRole('button', { name: 'Reset example' }).click();
  await expect(page.getByRole('alert')).toContainText('Restart the static web server');
  const unchanged = await readJson(page, '/__lab/status');
  expect(unchanged.home).toBe(before.home);
  expect(unchanged.initialPath).toBe('/');
  await page.unroute('**/app.html');
  errors.length = 0; // The deliberately refused static request is expected.
  await page.getByRole('button', { name: 'Reset example' }).click();
  await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible();
  expect((await readJson(page, graphPath)).nodes).toHaveLength(32);
  await preview(app);
  expect(errors).toEqual([]);
});

test('real WASM traversal responds to curation and generates navigable HTML without a backend', async ({ page, request }, testInfo) => {
  // A direct HTTP client cannot reach a Meadow API on this static server.
  expect((await request.get(graphPath)).status()).toBe(503);
  const { app, errors } = await boot(page);
  await setDepth(page, app, 1);
  const graph = await readJson(page, graphPath);
  expect(graph.nodes.some((node: { bundleNodeName: string }) => node.bundleNodeName === 'First Principles Thinking')).toBe(true);
  const rendered = await preview(app);
  await rendered.getByRole('link', { name: 'First Principles Thinking', exact: true }).first().click();
  await expect(rendered.getByRole('heading', { name: 'First Principles Thinking', exact: true })).toBeVisible();
  expect(page.url()).toBe(testInfo.project.use.baseURL + '/');
  const status = await readJson(page, '/__lab/status');
  expect(status.graphRuns.some((run: { nodes: number }) => run.nodes === 15)).toBe(true);
  const measurements = { initialization: status.wasmInitialization, queries: status.graphRuns };
  console.log('Browser WASM measurements:', JSON.stringify(measurements));
  await testInfo.attach('browser-graph-measurements', { body: JSON.stringify(measurements, null, 2), contentType: 'application/json' });
  await page.screenshot({ path: testInfo.outputPath('curated-preview.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('browser state survives reload and reset restores the fixture and generated state', async ({ page }, testInfo) => {
  const { app, errors, cdp } = await boot(page);
  const before = await readJson(page, '/__lab/status');
  await setDepth(page, app, 0);
  const rendered = await preview(app, true);
  await expect(rendered.getByRole('link', { name: 'First Principles Thinking', exact: true })).toHaveCount(0);
  expect((await persistedGeneratedFiles(page)).some(file => file.endsWith('.html'))).toBe(true);
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Reset example' })).toBeEnabled();
  expect((await readJson(page, graphPath)).nodes).toHaveLength(1);
  expect((await readJson(page, '/__lab/status')).home).toBe(before.home);
  await page.getByRole('button', { name: 'Reset example' }).click();
  await expect(page.getByRole('button', { name: 'Reset example' })).toBeEnabled();
  await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible();
  expect((await readJson(page, '/__lab/status')).home).not.toBe(before.home);
  expect((await readJson(page, graphPath)).nodes).toHaveLength(32);
  expect(await persistedGeneratedFiles(page)).toEqual([]);
  await editDetails(app);
  await expect(app.getByRole('spinbutton', { name: 'Default outlink depth' })).toHaveValue('3');
  await app.getByRole('button', { name: 'Cancel', exact: true }).click();
  const fresh = await preview(app);
  await expect(fresh.getByRole('link', { name: 'First Principles Thinking', exact: true }).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('reset-preview.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('real Rust page search finds a source page and creates a bundle that generates HTML', async ({ page }, testInfo) => {
  const { app, errors, cdp } = await boot(page);
  await app.getByRole('button', { name: '← Bundles', exact: true }).click();
  await app.getByRole('button', { name: 'Create New Bundle', exact: true }).click();
  await app.getByPlaceholder('Type to search…').fill('First Principles');
  await app.getByRole('button', { name: /First Principles Thinking/ }).click();
  await app.getByRole('button', { name: 'Create Bundle', exact: true }).click();
  await expect(app.getByRole('heading', { name: 'Create New Bundle', exact: true })).toBeHidden();
  await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible();
  await app.getByRole('button', { name: 'Preview', exact: true }).click();
  await app.getByRole('dialog', { name: 'Only one page is tracked' }).getByRole('button', { name: 'Preview', exact: true }).click();
  const rendered = app.frameLocator('iframe[title="Preview"]');
  await expect(rendered.getByRole('heading', { name: 'First Principles Thinking', exact: true })).toBeVisible({ timeout: 30_000 });
  const status = await readJson(page, '/__lab/status');
  expect(status.searchRuns.some((run: { pages: number }) => run.pages > 0)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('new-bundle-preview.png'), fullPage: true });
  // Removing the starter bundle must not make a persisted session unbootable.
  expect(await page.evaluate(async () => (await fetch('/api/bundles/example-bundle', { method: 'DELETE' })).ok)).toBe(true);
  await cdp.send('ServiceWorker.stopAllWorkers');
  await page.reload();
  await expect(app.getByRole('button', { name: 'Create New Bundle', exact: true })).toBeVisible();
  await expect(app.getByText('first-principles-thinking', { exact: true })).toBeVisible();
  expect((await readJson(page, '/__lab/status')).home).toBe(status.home);
  expect(errors).toEqual([]);
});
