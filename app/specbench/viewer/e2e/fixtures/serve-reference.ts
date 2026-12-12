/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import express from 'express';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
    process.env.MEADOW_SPECBENCH_ARTIFACTS_ROOT = artifactsRoot;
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
    const e2e = path.resolve(import.meta.dirname, '../../../specs');
    execFileSync(process.execPath, [path.join(e2e, 'node_modules/tsx/dist/cli.mjs'), path.join(e2e, 'src/exportWebsite.ts'), '--callouts', '--run', 'export-example', '--out', path.join(temporary, 'website'), '--artifacts-root', artifactsRoot], { cwd: e2e, stdio: 'inherit' });
    cpSync(path.dirname(canonical), path.join(artifactsRoot, 'current', 'export-other'), { recursive: true });
    execFileSync(process.execPath, [path.join(e2e, 'node_modules/tsx/dist/cli.mjs'), path.join(e2e, 'src/exportWebsite.ts'), '--callouts', '--run', 'export-example', '--run', 'export-other', '--out', path.join(temporary, 'website-multi'), '--artifacts-root', artifactsRoot], { cwd: e2e, stdio: 'inherit' });
    // A Change Set between two captures whose declared specification differs by one assertion.
    const scenarioSource = (assertion: string) => [
      'const sections = scenarioSections({',
      '  prepare: { type: "setup", text: conceptText`Open the bundle list.` },',
      '  publish: { type: "test", text: conceptText`Publish the bundle.` },',
      '});',
      'test("canonical", { annotation: [sections.annotation, { type: "scenario-id", description: "reference-scenario" }] }, async ({ checkpoint }) => {',
      '  await test.step(sections.steps.prepare, async () => {',
      "    await page.goto('/bundles');",
      '    await checkpoint("bundles-list");',
      '  });',
      '  await test.step(sections.steps.publish, async () => {',
      "    await page.getByRole('button', { name: 'Publish' }).click();",
      `    ${assertion}`,
      '    await checkpoint("publish-complete");',
      '  });',
      '});',
    ].join('\n');
    const prose = (text: string) => ({ segments: [{ kind: 'text', text }] });
    for (const [runId, assertion] of [['change-before', "expect(await status()).toBe('ok');"], ['change-after', "expect(await status(), 'publication status').toBe('published');"]]) {
      const run = path.join(artifactsRoot, 'current', runId);
      const extra = runId === 'change-before' ? 'retired' : 'introduced';
      cpSync(path.dirname(canonical), run, { recursive: true });
      writeFileSync(path.join(run, 'review-snapshot.json'), JSON.stringify({ version: 1, capturedAt: '2026-01-01T12:00:00.000Z', documentCatalog: 'documents.json', scenarios: [{
        testFile: 'reference/canonical.spec.ts', scenarioId: 'reference-scenario', testName: 'canonical', slug: path.basename(canonical), description: 'Publishes a bundle.',
        sections: [{ id: 'prepare', type: 'setup', text: prose('Open the bundle list.') }, { id: 'publish', type: 'test', text: prose('Publish the bundle.') }],
        checkpoints: [{ line: 8, message: 'bundles-list' }, { line: 13, message: 'publish-complete' }], source: scenarioSource(assertion) },
        { testFile: 'reference/' + extra + '.spec.ts', scenarioId: extra, testName: extra, slug: extra, checkpoints: [],
          source: 'test("' + extra + '", async () => {});' },
      ] }));
      writeFileSync(path.join(run, path.basename(canonical), 'scenario-identity.json'), JSON.stringify({ scenarioId: 'reference-scenario' }));
    }
    const tooling = path.join(temporary, 'reference-tooling.json');
    writeFileSync(tooling, JSON.stringify({ version: 1, id: 'reference', label: 'Reference', allowExtensions: true, artifactsRoot, stateDirectory: path.join(temporary, 'reference-state') }));
    const { createChangeSet } = await import('../../src/server/changeSets.ts');
    const { loadToolingConfig } = await import('../../../../shared_code/shared_dev/toolingConfig.ts');
    const changeSet = createChangeSet({ label: 'Name the publication status', before: 'change-before', after: 'change-after',
      description: '## Why\n\nThe publish assertion now **names its status**.\n\n- See [the plan](https://example.com/plan)\n\n<script>window.injected = true</script>' }, loadToolingConfig({ MEADOW_TOOLING_CONFIG: tooling }));
    // Selecting only the Change Set includes both of its runs.
    execFileSync(process.execPath, [path.join(e2e, 'node_modules/tsx/dist/cli.mjs'), path.join(e2e, 'src/exportWebsite.ts'), '--callouts', '--change-set', changeSet.id, '--out', path.join(temporary, 'website-change-set'), '--artifacts-root', artifactsRoot], { cwd: e2e, stdio: 'inherit', env: { ...process.env, MEADOW_TOOLING_CONFIG: tooling } });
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
