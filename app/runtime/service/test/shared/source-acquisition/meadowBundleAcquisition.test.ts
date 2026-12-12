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
import { checksum, SOURCE_FILES_DIRECTORY, SOURCE_FILES_MANIFEST } from '../../../src/shared/sourceFilesManifest.js';
import { newerBundleInput } from '../../../src/shared/source-acquisition/meadowBundleLocation.js';
import { rememberedOffer } from '../../../src/shared/source-acquisition/bundleVersionOffers.js';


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

const version1 = { 'sources/notes/Start.md': '[[sources/research/Incoming.md]]', 'sources/research/Incoming.md': '# Incoming' };
const version2 = { 'sources/notes/Start.md': '# Changed start', 'sources/notes/Added #%.md': '# Added' };

function manifest(files: Record<string, string>) {
  return JSON.stringify({ version: 1, bundleFolderName: 'published', files: Object.entries(files).map(([name, value]) =>
    ({ path: name, size: Buffer.byteLength(value), sha256: checksum(Buffer.from(value)) })) });
}

interface Site {
  files: Record<string, string>;
  corrupt?: boolean;
  truncate?: boolean;
  requests?: string[];
  manifest?: string;
}

async function serveSite(state: Site): Promise<string> {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url!.slice('/team/site/'.length));
    state.requests?.push(name);
    if (name === SOURCE_FILES_MANIFEST) return res.end(state.manifest ?? manifest(state.files));
    const file = state.files[name.slice((SOURCE_FILES_DIRECTORY + '/files/').length)];
    if (file === undefined) return res.writeHead(404).end();
    if (state.truncate) { res.write('x'); res.destroy(); return; }
    res.end(state.corrupt ? 'x'.repeat(file.length) : file);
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
    const site = await serveSite({ files: version1 });
    const stages: string[] = [];
    const bytes: Array<[number, number | undefined]> = [];
    const result = await acquireMeadowBundle({ input: `${site}/`, importId: 'abcdefghijkl', progress: { stage: stage => stages.push(stage), bytes: (received, total) => bytes.push([received, total]) } });
    expect(stages).toEqual(['locating', 'downloading', 'preparing']);
    const total = Object.values(version1).join('').length;
    expect(bytes.at(-1)).toEqual([total, total]);
    expect(result).toMatchObject({ bundleFolderName: 'published', suggestedSourceName: 'published', fileCount: 2, topLevelFolders: ['sources/notes', 'sources/research'] });
    expect(result.directory).toBe(managedImportDirectory('abcdefghijkl'));
    expect(managedFiles('abcdefghijkl')).toEqual(['sources/notes/Start.md', 'sources/research/Incoming.md']);
  });

  it('fetches only manifest changes and repairs damaged local files', async () => {
    const requests: string[] = [];
    const state: Site = { files: version1, requests };
    const input = await serveSite(state);
    const importId = 'download0000';
    const result = await acquireMeadowBundle({ input, importId });
    requests.length = 0;
    await acquireMeadowBundle({ input, importId });
    expect(requests.splice(0)).toEqual([SOURCE_FILES_MANIFEST]);
    state.files = { ...version2, 'sources/notes/Start.md': version1['sources/notes/Start.md'] };
    await acquireMeadowBundle({ input, importId });
    expect(requests.splice(0)).toEqual([SOURCE_FILES_MANIFEST, SOURCE_FILES_DIRECTORY + '/files/sources/notes/Added #%.md']);
    fs.writeFileSync(path.join(result.directory, 'sources/notes/Start.md'), 'damage');
    await acquireMeadowBundle({ input, importId });
    expect(requests).toEqual([SOURCE_FILES_MANIFEST, SOURCE_FILES_DIRECTORY + '/files/sources/notes/Start.md']);
  });

  it('offers only connected versions with source files, remembers a decline and rolls back a failed switch', async () => {
    const parent = makeDirectory('meadow-versions-');
    const input = path.join(parent, 'site-v123456');
    const newerInput = path.join(parent, 'renamed-vABCDEF');
    const versions = path.join(parent, 'site-versions.json');
    const importId = 'version00000';
    for (const [site, content] of [[input, 'first'], [newerInput, 'later']]) {
      const files = path.join(site, SOURCE_FILES_DIRECTORY, 'files');
      fs.mkdirSync(files, { recursive: true });
      fs.writeFileSync(path.join(files, 'Start.md'), content);
      fs.writeFileSync(path.join(site, SOURCE_FILES_MANIFEST), manifest({ 'Start.md': content }));
    }
    const { directory } = await acquireMeadowBundle({ input, importId });
    const source = { id: 'source000001', name: 'site', directory, acquisition: { kind: 'meadow-bundle' as const, input, importId } };
    fs.writeFileSync(versions, JSON.stringify({ schemaVersion: 1, successors: {} }));
    expect(await newerBundleInput(input)).toBeUndefined();
    fs.writeFileSync(versions, JSON.stringify({ schemaVersion: 1, successors: { v123456: { versionId: 'vABCDEF', versionRoot: 'renamed-vABCDEF' } } }));
    const lock = <T>(action: () => Promise<T>) => action();
    const offer = { input, newerInput };
    expect(await refreshImportedSources([source], lock)).toEqual([offer]);
    await refreshImportedSources([source], lock, [{ ...offer, accept: false }]);
    expect(rememberedOffer(importId, input)).toEqual(offer);
    const accept = [{ ...offer, accept: true }];
    await expect(refreshImportedSources([source], lock, accept, () => { throw new Error('settings changed'); })).rejects.toThrow(/settings changed/);
    expect(fs.readFileSync(path.join(directory, 'Start.md'), 'utf8')).toBe('first');
    await refreshImportedSources([source], lock, accept, (_, next) => { source.acquisition.input = next; });
    expect(source.acquisition.input).toBe(newerInput);
    expect(fs.readFileSync(path.join(directory, 'Start.md'), 'utf8')).toBe('later');
    expect(rememberedOffer(importId, input)).toBeUndefined();
  });

  it('rejects linked files within a local site', async () => {
    const input = makeDirectory('meadow-site-');
    const files = path.join(input, SOURCE_FILES_DIRECTORY, 'files');
    fs.mkdirSync(files, { recursive: true });
    fs.writeFileSync(path.join(input, SOURCE_FILES_MANIFEST), manifest({ 'link.md': 'secret' }));
    fs.writeFileSync(path.join(input, 'secret'), 'secret');
    fs.symlinkSync(path.join(input, 'secret'), path.join(files, 'link.md'));
    await expect(acquireMeadowBundle({ input, importId: 'symlink00000' })).rejects.toThrow(/links/);
  });

  it('refreshes in place, keeping the managed directory and removing material the new export omits', async () => {
    const state = { files: version1 };
    const site = await serveSite(state);
    const sources = [{ id: 'source000001', name: 'published', directory: managedImportDirectory('refresh00000'), acquisition: { kind: 'meadow-bundle' as const, input: site, importId: 'refresh00000' } }];
    await acquireMeadowBundle({ input: site, importId: 'refresh00000' });
    state.files = version2;
    const held: string[] = [];
    await refreshImportedSources(sources, async action => { held.push('lock'); return action(); });
    expect(held).toEqual(['lock']);
    expect(managedFiles('refresh00000')).toEqual(['sources/notes/Added #%.md', 'sources/notes/Start.md']);
    expect(fs.readFileSync(path.join(managedImportDirectory('refresh00000'), 'sources/notes/Start.md'), 'utf8')).toBe('# Changed start');
    expect(() => validateImportedSources(sources, sources)).not.toThrow();
  });

  it('keeps the previous managed copy when a refresh download is interrupted or a checksum is wrong', async () => {
    const state: Site = { files: version1 };
    const site = await serveSite(state);
    const sources = [{ id: 'source000001', name: 'published', directory: managedImportDirectory('keepprevious'), acquisition: { kind: 'meadow-bundle' as const, input: site, importId: 'keepprevious' } }];
    await acquireMeadowBundle({ input: site, importId: 'keepprevious' });
    state.files = version2;
    state.truncate = true;
    await expect(refreshImportedSources(sources, async action => action())).rejects.toThrow(/Could not refresh published while downloading.*previous copy is still in use/);
    state.truncate = false;
    state.corrupt = true;
    await expect(refreshImportedSources(sources, async action => action())).rejects.toThrow(/Checksum or size mismatch/);
    expect(managedFiles('keepprevious')).toEqual(['sources/notes/Start.md', 'sources/research/Incoming.md']);
    expect(fs.readdirSync(path.dirname(managedImportDirectory('keepprevious')))).toEqual(['bundle']);
  });

  it('exposes progress for polling and discards a failed import', async () => {
    const site = await serveSite({ files: version1, manifest: '<html>Missing</html>' });
    const started = startMeadowBundleImport(site);
    expect(started.stage).toBe('locating');
    await expect.poll(() => meadowBundleImportStatus(started.importId)?.stage).toBe('failed');
    expect(meadowBundleImportStatus(started.importId)).toMatchObject({ failedStage: 'locating', error: expect.stringMatching(/enable Source files and republish/) });
    expect(fs.existsSync(path.dirname(managedImportDirectory(started.importId)))).toBe(false);
  });

  it('keeps an imported source on its managed copy and identity', async () => {
    const site = await serveSite({ files: version1 });
    await acquireMeadowBundle({ input: site, importId: 'identity0000' });
    const source = { id: 'source000001', name: 'published', directory: managedImportDirectory('identity0000'), acquisition: { kind: 'meadow-bundle' as const, input: site, importId: 'identity0000' } };
    expect(() => validateImportedSources([{ ...source, directory: home }])).toThrow(/Meadow-managed copy/);
    expect(() => validateImportedSources([{ ...source, acquisition: { ...source.acquisition, importId: 'otherimport0' } }], [source])).toThrow(/keep its managed copy/);
    expect(() => validateImportedSources([{ ...source, acquisition: undefined }], [source])).toThrow(/imported Meadow bundle/);
    expect(() => validateImportedSources([source, { ...source, id: 'source000002', name: 'again' }])).toThrow(/registered twice/);
    expect(() => validateImportedSources([{ ...source, acquisition: { ...source.acquisition, input: `${site}/moved` } }], [source])).not.toThrow();
  });
});
