/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveMeadowBundleLocation } from '../../../src/shared/source-acquisition/meadowBundleLocation.js';
import { validateManifest } from '../../../src/shared/sourceFilesManifest.js';

describe('Meadow bundle input resolution', () => {
  it('keeps site prefixes and recognizes versioned entry pages in nested directories', () => {
    for (const suffix of ['', '/', '/index.html?view=1#top']) {
      expect(resolveMeadowBundleLocation('https://example.com/team/notes' + suffix).href).toBe('https://example.com/team/notes/');
    }
    expect(resolveMeadowBundleLocation('https://example.com/team/notes-v123456/docs/Start.html').href).toBe('https://example.com/team/notes-v123456/');
  });

  it('accepts local site folders and refuses direct ZIP inputs and unsupported protocols', () => {
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-site-'));
    try {
      const archive = path.join(site, 'bundle.zip');
      fs.writeFileSync(archive, '');
      expect(resolveMeadowBundleLocation(pathToFileURL(site).href)).toEqual(resolveMeadowBundleLocation(site));
      for (const input of [archive, pathToFileURL(archive).href, 'https://example.com/notes.ZIP?download=1', 'ftp://example.com', '', 'relative/site']) {
        expect(() => resolveMeadowBundleLocation(input)).toThrow();
      }
    } finally { fs.rmSync(site, { recursive: true }); }
  });
});

describe('Source manifest validation', () => {
  const file = { path: 'notes/a.md', size: 1, sha256: '0'.repeat(64) };
  const manifest = { version: 1, bundleFolderName: 'site', files: [file] };
  it.each(['', '/root', '..', 'a//b', 'a/./b', 'a/../b', 'a\\b', 'C:/file', 'a\0b', 'https://other'])('rejects unsafe file %j', name => {
    expect(() => validateManifest({ ...manifest, files: [{ ...file, path: name }] })).toThrow(/Unsafe path/);
  });
  it('rejects ambiguous filenames, malformed metadata, ZIP manifests and oversized sets', () => {
    for (const files of [[file, { ...file, path: 'NOTES/A.md' }], [{ ...file, size: -1 }], [{ ...file, size: 2 ** 31 + 1 }], [{ ...file, sha256: 'bad' }]]) {
      expect(() => validateManifest({ ...manifest, files })).toThrow();
    }
    expect(() => validateManifest({ zipFilename: 'bundle.zip' })).toThrow(/enable source files/i);
  });
});
