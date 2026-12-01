/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import express from 'express';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { generateFixtureScenario } from '../../src/server/fixture-scenario/index.ts';

// Only preparation knows about evidence. Browser checks receive a website URL.
const temporary = mkdtempSync(path.join(os.tmpdir(), 'meadow-reference-website-'));
try {
  const artifactsRoot = path.join(temporary, 'artifacts');
  const canonical = await generateFixtureScenario(artifactsRoot);
  cpSync(path.dirname(canonical), path.join(artifactsRoot, 'current', 'export-example'), { recursive: true });
  const shutdown: (() => Promise<unknown>)[] = [];
  if (process.env.REPORT_WEBSITE_TARGET === 'local') {
    rmSync(path.dirname(canonical), { recursive: true });
    process.env.REPORT_VIEWER_ARTIFACTS_ROOT = artifactsRoot;
    process.env.REPORT_VIEWER_PORT = '3586';
    process.env.REPORT_VIEWER_CLIENT_PORT = '5376';
    const { app } = await import('../../src/server/index.ts');
    const server = app.listen(3586, '127.0.0.1');
    shutdown.push(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
    const { createServer } = await import('vite');
    const client = await createServer({ root: path.resolve(import.meta.dirname, '../..'), server: { host: '127.0.0.1' } });
    await client.listen();
    shutdown.push(() => client.close());
  } else {
    cpSync(path.dirname(canonical), path.join(artifactsRoot, 'current', 'not-selected'), { recursive: true });
    const e2e = path.resolve(import.meta.dirname, '../../../e2e');
    execFileSync(process.execPath, [path.join(e2e, 'node_modules/tsx/dist/cli.mjs'), path.join(e2e, 'src/exportWebsite.ts'), '--callouts', '--run', 'export-example', '--out', path.join(temporary, 'website'), '--artifacts-root', artifactsRoot], { cwd: e2e, stdio: 'inherit' });
    cpSync(path.dirname(canonical), path.join(artifactsRoot, 'current', 'export-other'), { recursive: true });
    execFileSync(process.execPath, [path.join(e2e, 'node_modules/tsx/dist/cli.mjs'), path.join(e2e, 'src/exportWebsite.ts'), '--callouts', '--run', 'export-example', '--run', 'export-other', '--out', path.join(temporary, 'website-multi'), '--artifacts-root', artifactsRoot], { cwd: e2e, stdio: 'inherit' });
    rmSync(artifactsRoot, { recursive: true });
    // Ordinary file server: no APIs, history fallback, proxy, or transformation.
    const app = express();
    app.use(express.static(temporary));
    const server = app.listen(5386, '127.0.0.1');
    shutdown.push(() => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }));
  }
  const stop = async () => { await Promise.all(shutdown.map(close => close())); rmSync(temporary, { recursive: true, force: true }); process.exit(0); };
  process.on('SIGTERM', () => { void stop(); });
  process.on('SIGINT', () => { void stop(); });
} catch (error) {
  rmSync(temporary, { recursive: true, force: true });
  throw error;
}
