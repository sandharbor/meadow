/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { localArchivePath, remoteArchiveUrl, resolveMeadowBundleLocation } from '../../../src/shared/source-acquisition/meadowBundleLocation.js';

const temporary: string[] = [];
afterEach(() => { for (const item of temporary.splice(0)) fs.rmSync(item, { recursive: true, force: true }); });

function manifestUrl(input: string): string {
  const location = resolveMeadowBundleLocation(input);
  if (location.kind !== 'remote-site') throw new Error(`Expected a site, got ${location.kind}`);
  return location.manifestUrl.href;
}

describe('Meadow bundle input resolution', () => {
  it('finds the Sources Export manifest relative to a published site, keeping path prefixes', () => {
    expect(manifestUrl('https://example.com')).toBe('https://example.com/_mw_assets/cust/sources-export/sources-export-manifest.json');
    expect(manifestUrl('https://example.com/team/notes')).toBe('https://example.com/team/notes/_mw_assets/cust/sources-export/sources-export-manifest.json');
    expect(manifestUrl('https://example.com/team/notes/')).toBe('https://example.com/team/notes/_mw_assets/cust/sources-export/sources-export-manifest.json');
    expect(manifestUrl('https://example.com/team/notes/index.html?view=1#top')).toBe('https://example.com/team/notes/_mw_assets/cust/sources-export/sources-export-manifest.json');
  });

  it('resolves the archive beside the manifest, under the same prefix', () => {
    const manifest = new URL('https://example.com/team/notes/_mw_assets/cust/sources-export/sources-export-manifest.json');
    expect(remoteArchiveUrl(manifest, JSON.stringify({ zipFilename: 'sources-export-abc123.zip' })).href)
      .toBe('https://example.com/team/notes/_mw_assets/cust/sources-export/sources-export-abc123.zip');
  });

  it('reads a direct ZIP URL without looking for a manifest', () => {
    expect(resolveMeadowBundleLocation('http://127.0.0.1:9000/prefix/archive.ZIP')).toMatchObject({ kind: 'remote-zip' });
  });

  it('treats a local folder as a published site and a local ZIP as the archive', () => {
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-site-'));
    temporary.push(site);
    const archive = path.join(site, 'bundle.zip');
    fs.writeFileSync(archive, '');
    expect(resolveMeadowBundleLocation(site)).toEqual({ kind: 'local-site', manifestPath: path.join(site, '_mw_assets/cust/sources-export/sources-export-manifest.json') });
    expect(resolveMeadowBundleLocation(archive)).toEqual({ kind: 'local-zip', archivePath: archive });
    expect(resolveMeadowBundleLocation(pathToFileURL(archive).href)).toEqual({ kind: 'local-zip', archivePath: archive });
    fs.writeFileSync(path.join(site, 'notes.txt'), '');
    expect(() => resolveMeadowBundleLocation(path.join(site, 'notes.txt'))).toThrow(/neither a ZIP archive nor a published Meadow site folder/);
  });

  it('explains unsupported or incomplete inputs', () => {
    expect(() => resolveMeadowBundleLocation('  ')).toThrow(/Enter a Meadow bundle URL or path/);
    expect(() => resolveMeadowBundleLocation('relative/bundle.zip')).toThrow(/absolute path/);
    expect(() => resolveMeadowBundleLocation('ftp://example.com/bundle.zip')).toThrow(/not ftp/);
    expect(() => resolveMeadowBundleLocation('/definitely/not/here.zip')).toThrow(/Nothing exists/);
  });

  it('rejects malformed manifests and archive names that leave the manifest folder', () => {
    const manifest = '/site/_mw_assets/cust/sources-export/sources-export-manifest.json';
    expect(() => localArchivePath(manifest, '{')).toThrow(/not valid JSON/);
    expect(() => localArchivePath(manifest, '{}')).toThrow(/does not name a ZIP archive/);
    expect(() => localArchivePath(manifest, JSON.stringify({ zipFilename: '../../secret.zip' }))).toThrow(/outside its folder/);
    expect(() => localArchivePath(manifest, JSON.stringify({ zipFilename: 'https://elsewhere.example/a.zip' }))).toThrow(/outside its folder/);
    expect(localArchivePath(manifest, JSON.stringify({ zipFilename: 'sources-export-1.zip' }))).toBe('/site/_mw_assets/cust/sources-export/sources-export-1.zip');
  });
});
