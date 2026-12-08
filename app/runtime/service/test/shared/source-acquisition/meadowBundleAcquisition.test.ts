/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import YAML from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acquireMeadowBundle, managedImportDirectory, meadowBundleImportStatus, startMeadowBundleImport } from '../../../src/shared/source-acquisition/meadowBundleAcquisition.js';
import { refreshImportedSources, validateImportedSources } from '../../../src/shared/source-acquisition/importedSources.js';
import { zipFixture } from '../support/zipFixtures.js';

const MANIFEST = '_mw_assets/cust/sources-export/sources-export-manifest.json';
const temporary: string[] = [];
const servers: http.Server[] = [];
let home: string;

function makeDirectory(prefix: string): string {
  const value = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporary.push(value);
  return value;
}

beforeEach(() => {
  home = makeDirectory('meadow-import-home-');
  fs.mkdirSync(path.join(home, 'app'), { recursive: true });
  fs.writeFileSync(path.join(home, 'app', 'app_config.yaml'), YAML.stringify({ version: '1.0.0', manageGitAutomatically: false }));
  process.env.MEADOW_HOME_DIRECTORY_OVERRIDE = home;
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise(resolve => server.close(resolve))));
  delete process.env.MEADOW_HOME_DIRECTORY_OVERRIDE;
  for (const item of temporary.splice(0)) fs.rmSync(item, { recursive: true, force: true });
});

const version1 = zipFixture([
  { name: 'published/sources/notes/Start.md', content: '[[sources/research/Incoming.md]]' },
  { name: 'published/sources/research/Incoming.md', content: '# Incoming' },
]);
const version2 = zipFixture([
  { name: 'published/sources/notes/Start.md', content: '# Changed start' },
  { name: 'published/sources/notes/Added.md', content: '# Added' },
]);

/** Serves a published-site layout under `/team/site/`; `archive` can change between requests. */
async function serveSite(state: { archive: Buffer; truncate?: boolean; manifest?: string }): Promise<string> {
  const server = http.createServer((req, res) => {
    if (req.url === `/team/site/${MANIFEST}`) {
      res.end(state.manifest ?? JSON.stringify({ zipFilename: 'sources-export-1.zip', downloadFilename: 'published-sources.zip' }));
    } else if (req.url === '/team/site/_mw_assets/cust/sources-export/sources-export-1.zip') {
      res.writeHead(200, { 'Content-Length': state.archive.length });
      if (state.truncate) { res.write(state.archive.subarray(0, 10)); res.destroy(); }
      else res.end(state.archive);
    } else { res.statusCode = 404; res.end('missing'); }
  });
  server.listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/team/site`;
}

function managedFiles(importId: string): string[] {
  const root = managedImportDirectory(importId);
  return (fs.readdirSync(root, { recursive: true }) as string[]).filter(item => fs.statSync(path.join(root, item)).isFile()).map(item => item.split(path.sep).join('/')).sort();
}

describe('Meadow bundle acquisition', () => {
  it('follows a prefixed site manifest, reports transfer progress, and installs the managed copy', async () => {
    const site = await serveSite({ archive: version1 });
    const stages: string[] = [];
    const bytes: Array<[number, number | undefined]> = [];
    const result = await acquireMeadowBundle({ input: `${site}/`, importId: 'abcdefghijkl', progress: { stage: stage => stages.push(stage), bytes: (received, total) => bytes.push([received, total]) } });
    expect(stages).toEqual(['locating', 'downloading', 'extracting', 'preparing']);
    expect(bytes.at(-1)).toEqual([version1.length, version1.length]);
    expect(result).toMatchObject({ bundleFolderName: 'published', suggestedSourceName: 'published', fileCount: 2, topLevelFolders: ['sources/notes', 'sources/research'] });
    expect(result.directory).toBe(managedImportDirectory('abcdefghijkl'));
    expect(managedFiles('abcdefghijkl')).toEqual(['sources/notes/Start.md', 'sources/research/Incoming.md']);
  });

  it('reads a direct ZIP URL, a local published-site folder, and a local ZIP', async () => {
    const site = await serveSite({ archive: version1 });
    await acquireMeadowBundle({ input: `${site}/_mw_assets/cust/sources-export/sources-export-1.zip`, importId: 'directzipurl' });
    expect(managedFiles('directzipurl')).toHaveLength(2);

    const localSite = makeDirectory('meadow-local-site-');
    fs.mkdirSync(path.dirname(path.join(localSite, MANIFEST)), { recursive: true });
    fs.writeFileSync(path.join(localSite, MANIFEST), JSON.stringify({ zipFilename: 'sources-export-1.zip' }));
    fs.writeFileSync(path.join(localSite, '_mw_assets/cust/sources-export/sources-export-1.zip'), version1);
    const stages: string[] = [];
    await acquireMeadowBundle({ input: localSite, importId: 'localsite000', progress: { stage: stage => stages.push(stage), bytes: () => {} } });
    expect(stages).toEqual(['locating', 'reading', 'extracting', 'preparing']);
    expect(managedFiles('localsite000')).toHaveLength(2);

    await acquireMeadowBundle({ input: path.join(localSite, '_mw_assets/cust/sources-export/sources-export-1.zip'), importId: 'localzip0000' });
    expect(managedFiles('localzip0000')).toHaveLength(2);
  });

  it('names the failing stage for a missing export or a malformed manifest', async () => {
    const site = await serveSite({ archive: version1, manifest: '{"zipFilename":"../escape.zip"}' });
    await expect(acquireMeadowBundle({ input: `${site}/elsewhere`, importId: 'missing00000' })).rejects.toMatchObject({ stage: 'locating', message: expect.stringMatching(/No Sources Export/) });
    await expect(acquireMeadowBundle({ input: site, importId: 'malformed000' })).rejects.toMatchObject({ stage: 'locating', message: expect.stringMatching(/outside its folder/) });
  });

  it('refreshes in place, keeping the managed directory and removing material the new export omits', async () => {
    const state = { archive: version1 };
    const site = await serveSite(state);
    const sources = [{ id: 'source000001', name: 'published', directory: managedImportDirectory('refresh00000'), acquisition: { kind: 'meadow-bundle' as const, input: site, importId: 'refresh00000' } }];
    await acquireMeadowBundle({ input: site, importId: 'refresh00000' });
    state.archive = version2;
    const held: string[] = [];
    await refreshImportedSources(sources, async action => { held.push('lock'); return action(); });
    expect(held).toEqual(['lock']);
    expect(managedFiles('refresh00000')).toEqual(['sources/notes/Added.md', 'sources/notes/Start.md']);
    expect(fs.readFileSync(path.join(managedImportDirectory('refresh00000'), 'sources/notes/Start.md'), 'utf8')).toBe('# Changed start');
    expect(() => validateImportedSources(sources, sources)).not.toThrow();
  });

  it('keeps the previous managed copy when a refresh download is interrupted or the archive is corrupt', async () => {
    const state: { archive: Buffer; truncate?: boolean } = { archive: version1 };
    const site = await serveSite(state);
    const sources = [{ id: 'source000001', name: 'published', directory: managedImportDirectory('keepprevious'), acquisition: { kind: 'meadow-bundle' as const, input: site, importId: 'keepprevious' } }];
    await acquireMeadowBundle({ input: site, importId: 'keepprevious' });
    state.archive = version2;
    state.truncate = true;
    await expect(refreshImportedSources(sources, async action => action())).rejects.toThrow(/Could not refresh published while downloading.*previous copy is still in use/);
    state.truncate = false;
    state.archive = Buffer.from('not a zip');
    await expect(refreshImportedSources(sources, async action => action())).rejects.toThrow(/while extracting/);
    expect(managedFiles('keepprevious')).toEqual(['sources/notes/Start.md', 'sources/research/Incoming.md']);
    expect(fs.readdirSync(path.dirname(managedImportDirectory('keepprevious')))).toEqual(['bundle']);
  });

  it('exposes progress for polling and discards a failed import', async () => {
    const site = await serveSite({ archive: Buffer.from('not a zip') });
    const started = startMeadowBundleImport(site);
    expect(started.stage).toBe('locating');
    await expect.poll(() => meadowBundleImportStatus(started.importId)?.stage).toBe('failed');
    expect(meadowBundleImportStatus(started.importId)).toMatchObject({ failedStage: 'extracting', error: expect.stringMatching(/not a ZIP archive/) });
    expect(fs.existsSync(path.dirname(managedImportDirectory(started.importId)))).toBe(false);
  });

  it('keeps an imported source on its managed copy and identity', async () => {
    const site = await serveSite({ archive: version1 });
    await acquireMeadowBundle({ input: site, importId: 'identity0000' });
    const source = { id: 'source000001', name: 'published', directory: managedImportDirectory('identity0000'), acquisition: { kind: 'meadow-bundle' as const, input: site, importId: 'identity0000' } };
    expect(() => validateImportedSources([{ ...source, directory: home }])).toThrow(/Meadow-managed copy/);
    expect(() => validateImportedSources([{ ...source, acquisition: { ...source.acquisition, importId: 'otherimport0' } }], [source])).toThrow(/keep its managed copy/);
    expect(() => validateImportedSources([{ ...source, acquisition: undefined }], [source])).toThrow(/imported Meadow bundle/);
    expect(() => validateImportedSources([source, { ...source, id: 'source000002', name: 'again' }])).toThrow(/registered twice/);
    expect(() => validateImportedSources([{ ...source, acquisition: { ...source.acquisition, input: `${site}/moved` } }], [source])).not.toThrow();
  });
});
