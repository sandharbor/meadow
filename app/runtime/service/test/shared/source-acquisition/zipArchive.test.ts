/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createContentAddressedZip } from '../../../src/shared/utils/zipUtils.js';
import { ArchiveError, extractArchive, inspectArchive } from '../../../src/shared/source-acquisition/zipArchive.js';
import { zipFixture } from '../support/zipFixtures.js';

const temporary: string[] = [];
function directory(prefix: string): string {
  const value = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporary.push(value);
  return value;
}
afterEach(() => { for (const item of temporary.splice(0)) fs.rmSync(item, { recursive: true, force: true }); });

describe('Meadow bundle archive inspection', () => {
  it('extracts a Sources Export below its enclosing bundle folder', async () => {
    const source = directory('meadow-zip-source-');
    fs.mkdirSync(path.join(source, 'sources/notes/Same'), { recursive: true });
    fs.writeFileSync(path.join(source, 'sources/notes/Start.md'), '[[sources/notes/Same/Inside.md]]');
    fs.writeFileSync(path.join(source, 'sources/notes/Same/Inside.md'), '# Inside');
    const output = directory('meadow-zip-output-');
    const filename = await createContentAddressedZip(source, output, { filenamePrefix: 'sources-export', archiveRootDirectory: 'published' });
    const inspected = inspectArchive(fs.readFileSync(path.join(output, filename!)));
    expect(inspected.bundleFolderName).toBe('published');
    expect(inspected.files.map(file => file.relativePath).sort()).toEqual(['sources/notes/Same/Inside.md', 'sources/notes/Start.md']);
    const destination = path.join(directory('meadow-zip-extract-'), 'bundle');
    extractArchive(inspected, destination);
    expect(fs.readFileSync(path.join(destination, 'sources/notes/Start.md'), 'utf8')).toBe('[[sources/notes/Same/Inside.md]]');
  });

  it('ignores operating-system metadata beside the enclosing folder', () => {
    const inspected = inspectArchive(zipFixture([{ name: '__MACOSX/published/._Start.md', content: 'x' }, { name: 'published/Start.md', content: '# Start' }]));
    expect(inspected.files.map(file => file.relativePath)).toEqual(['Start.md']);
  });

  it.each([
    ['parent traversal', 'published/../escape.md'],
    ['absolute path', '/published/escape.md'],
    ['backslash separator', 'published\\escape.md'],
    ['drive letter', 'C:/published/escape.md'],
    ['empty segment', 'published//escape.md'],
  ])('refuses a %s', (_label, name) => {
    expect(() => inspectArchive(zipFixture([{ name, content: 'x' }]))).toThrow(/unsafe path/);
  });

  it('refuses links that could point outside the managed copy', () => {
    expect(() => inspectArchive(zipFixture([{ name: 'published/link', content: '/etc/passwd', unixMode: 0o120777 }]))).toThrow(/link/);
  });

  it('requires one enclosing bundle folder', () => {
    expect(() => inspectArchive(zipFixture([{ name: 'one/a.md', content: 'a' }, { name: 'two/b.md', content: 'b' }]))).toThrow(/exactly one enclosing bundle folder/);
    expect(() => inspectArchive(zipFixture([{ name: 'loose.md', content: 'a' }]))).toThrow(/exactly one enclosing bundle folder/);
    expect(() => inspectArchive(zipFixture([{ name: 'published/', content: '' }]))).toThrow(/no files/);
  });

  it('refuses entries that would overwrite each other on a case-insensitive disk', () => {
    expect(() => inspectArchive(zipFixture([{ name: 'published/Notes.md', content: 'a' }, { name: 'published/notes.md', content: 'b' }]))).toThrow(/overwrite each other/);
  });

  it('reports corrupt, truncated, and non-ZIP input as archive errors', () => {
    const corrupt = inspectArchive(zipFixture([{ name: 'published/a.md', content: 'hello', crc: 1 }]));
    expect(() => corrupt.files[0].read()).toThrow(/corrupt/);
    const complete = zipFixture([{ name: 'published/a.md', content: 'hello' }]);
    expect(() => inspectArchive(complete.subarray(0, complete.length - 30))).toThrow(ArchiveError);
    expect(() => inspectArchive(Buffer.from('<!doctype html><p>Not found</p>'))).toThrow(/not a ZIP archive/);
  });
});
