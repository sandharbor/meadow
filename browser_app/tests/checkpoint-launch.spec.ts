import { test, expect } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import YAML from 'yaml';

const distDir = path.resolve(import.meta.dirname, '../dist');
const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

/**
 * Serves a simulated exported E2E report hosted under a subpath
 * (`/specbench/demo-pub/`) containing:
 *   - `browser-app/` (the built browser app)
 *   - `checkpoints/blobs/<sha256>` (deduplicated content-addressed blobs)
 *   - `checkpoints/run-1/demo/1.json` (precompiled checkpoint packet)
 */
async function startSubpathExportServer() {
  const fixture = JSON.parse(fs.readFileSync(path.join(distDir, 'fixture.json'), 'utf8')) as {
    files: Record<string, string>;
  };
  const virtualHome = '/meadow-home';
  const blobs = new Map<string, Buffer>();
  const packetFiles: Record<string, string> = {};

  const addFile = (virtualPath: string, bytes: Buffer) => {
    const digest = createHash('sha256').update(bytes).digest('hex');
    blobs.set(digest, bytes);
    packetFiles[virtualPath] = `../../blobs/${digest}`;
  };

  for (const [name, base64] of Object.entries(fixture.files)) {
    if (!name.startsWith('__HOME__')) continue;
    const virtualPath = name.replace('__HOME__', virtualHome);
    let bytes: Buffer = Buffer.from(base64, 'base64');
    if (virtualPath === `${virtualHome}/bundles/example-bundle/config/bundle_config.yaml`) {
      const config = YAML.parse(bytes.toString('utf8'));
      config.sourceDirectory = `${virtualHome}/source_graphs/example-bundle-data`;
      config.defaultOutlinksDepth = 1;
      bytes = Buffer.from(YAML.stringify(config), 'utf8');
    }
    addFile(virtualPath, bytes);
  }

  // Include a checkpoint editorView presentation file to verify restoreEditorCheckpoint().
  addFile(
    `${virtualHome}/cache/editor-view/checkpoint.json`,
    Buffer.from(JSON.stringify({
      id: 'checkpoint-test-1',
      view: {
        version: 1,
        local: { 'meadow.editor-view.v1:test-marker': 'restored-from-checkpoint' },
        session: {},
      },
    })),
  );

  const packet = {
    schemaVersion: 1,
    id: 'run-1/demo/1',
    runId: 'run-1',
    scenario: 'demo',
    scenarioName: 'Demo scenario',
    index: 1,
    message: 'After setting outlink depth to 1',
    home: virtualHome,
    initialPath: '/bundle/example-bundle',
    hasServiceState: false,
    parts: [],
    files: packetFiles,
  };

  const prefix = '/specbench/demo-pub';
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === `${prefix}/checkpoints/run-1/demo/1.json`) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(packet));
      return;
    }
    if (pathname.startsWith(`${prefix}/checkpoints/blobs/`)) {
      const digest = pathname.slice(`${prefix}/checkpoints/blobs/`.length);
      const bytes = blobs.get(digest);
      if (!bytes) { res.writeHead(404).end('Missing blob'); return; }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(bytes);
      return;
    }
    if (pathname.startsWith(`${prefix}/browser-app/`)) {
      const rel = pathname.slice(`${prefix}/browser-app/`.length) || 'index.html';
      const diskPath = path.resolve(distDir, rel);
      if (!diskPath.startsWith(distDir) || !fs.existsSync(diskPath) || !fs.statSync(diskPath).isFile()) {
        res.writeHead(404).end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentTypes[path.extname(diskPath)] ?? 'application/octet-stream' });
      fs.createReadStream(diskPath).pipe(res);
      return;
    }
    res.writeHead(404).end('Not found');
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return {
    server,
    launchUrl: `http://127.0.0.1:${port}${prefix}/browser-app/?checkpoint=${encodeURIComponent(`${prefix}/checkpoints/run-1/demo/1.json`)}&from=${encodeURIComponent(`${prefix}/#/run-1/demo`)}`,
    scenarioUrl: `http://127.0.0.1:${port}${prefix}/#/run-1/demo`,
    statusUrl: `http://127.0.0.1:${port}${prefix}/browser-app/__lab/status`,
  };
}

test('boots a precompiled checkpoint packet under a subpath and runs real WASM graph + preview', async ({ page }) => {
  const { server, launchUrl, statusUrl, scenarioUrl } = await startSubpathExportServer();
  try {
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });

    await page.goto(launchUrl);
    await expect(page.getByText('Checkpoint #1')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('After setting outlink depth to 1')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Demo scenario' })).toHaveAttribute('href', scenarioUrl);
    await expect(page).toHaveTitle('Checkpoint #1 · Demo scenario');
    await expect(page.getByRole('button', { name: 'Reset checkpoint' })).toBeEnabled({ timeout: 30_000 });

    const app = page.frameLocator('iframe[title="Meadow application"]');
    await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible({ timeout: 30_000 });

    // Confirm the checkpoint's depth=1 setting produced 15 nodes via real WASM.
    const status = await page.evaluate(async url => (await fetch(url)).json(), statusUrl);
    expect(status.home).toBe('/meadow-home');
    expect(status.checkpoint?.id).toBe('run-1/demo/1');
    expect(status.graphRuns.some((run: { nodes: number }) => run.nodes === 15)).toBe(true);

    // Confirm preview generation works under the subpath.
    await app.getByRole('button', { name: 'Preview', exact: true }).click();
    const previewFrame = app.frameLocator('iframe[title="Preview"]');
    await expect(previewFrame.getByRole('heading', { name: 'Notable Mental Models', exact: true })).toBeVisible({ timeout: 30_000 });

    // Confirm Reset checkpoint restores cleanly.
    await page.getByRole('button', { name: 'Reset checkpoint' }).click();
    await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible({ timeout: 30_000 });
    expect(errors).toEqual([]);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
