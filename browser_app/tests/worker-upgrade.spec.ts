import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

// Only the legacy bootstrap protocol is simulated. After the update, every
// application request must run through the real built worker and Rust WASM.
const legacyWorker = `
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const pathname = new URL(event.request.url).pathname;
  if (pathname === '/__lab/status') event.respondWith(Response.json({ ready: true }));
  if (pathname === '/__lab/reset') event.respondWith(Response.json({ reset: true }));
});`;
const legacyPage = `<!doctype html><title>Existing lab session</title>
<button id="reset">Reset example</button><script>
document.querySelector('#reset').onclick = async () => {
  await fetch('/__lab/reset', { method: 'POST' });
  const frame = document.createElement('iframe');
  frame.title = 'Meadow application'; frame.src = '/app.html';
  frame.style = 'width:1400px;height:900px'; document.body.append(frame);
};</script>`;

for (const entry of ['reload lab', 'reset from an already-open lab']) {
  test(`upgrades the worker before loading the app: ${entry}`, async ({ page }) => {
    let legacy = true;
    const root = path.resolve(import.meta.dirname, '../dist');
    const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = createServer((request, response) => {
      const pathname = new URL(request.url!, 'http://localhost').pathname;
      response.setHeader('Cache-Control', 'no-store');
      if (pathname === '/legacy.html') { response.setHeader('Content-Type', 'text/html'); response.end(legacyPage); return; }
      if (pathname === '/sw.js' && legacy) { response.setHeader('Content-Type', 'text/javascript'); response.end(legacyWorker); return; }
      if (pathname === '/favicon.ico') { response.writeHead(204); response.end(); return; }
      if (pathname.startsWith('/api/') || pathname.startsWith('/__lab/')) { response.writeHead(503); response.end('Static files only'); return; }
      const file = path.resolve(root, `.${decodeURIComponent(pathname === '/' ? '/index.html' : pathname)}`);
      if (!file.startsWith(`${root}/`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { response.writeHead(404); response.end(); return; }
      response.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
      fs.createReadStream(file).pipe(response);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await page.goto(`${origin}/legacy.html`);
      await page.evaluate(async () => {
        await navigator.serviceWorker.register('/sw.js', { type: 'module', scope: '/' });
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) await new Promise<void>(resolve => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
      });
      expect(await page.evaluate(async () => (await fetch('/__lab/status')).json())).toEqual({ ready: true });
      legacy = false; // Static deployment changes while this tab remains open.
      if (entry === 'reload lab') await page.goto(`${origin}/`);
      else await page.getByRole('button', { name: 'Reset example' }).click();
      const app = page.frameLocator('iframe[title="Meadow application"]');
      await expect(app.getByRole('button', { name: 'Graph View', exact: true })).toBeVisible({ timeout: 60_000 });
      const status = await page.evaluate(async () => (await fetch('/__lab/status')).json());
      expect(status.initialPath).toBe('/bundle/example-bundle');
      expect(status.graphRuns.some((run: { nodes: number }) => run.nodes === 32)).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
}
