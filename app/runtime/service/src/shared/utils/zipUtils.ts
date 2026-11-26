/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { Writable } from 'stream';
import archiver from 'archiver';

export const SOURCES_EXPORT_MANIFEST_FILENAME = 'sources-export-manifest.json';

export interface PreloadedZipEntry {
  relativePath: string;
  buffer: Buffer;
}

interface CreateZipFromDirectoryOptions {
  archiveRootDirectory?: string;
  inMemoryFiles?: ReadonlyMap<string, Buffer>;
  preloadedEntries?: ReadonlyArray<PreloadedZipEntry>;
}

interface CreateSourcesExportZipOptions {
  archiveRootDirectory?: string;
  inMemoryFiles?: ReadonlyMap<string, Buffer>;
  preloadedEntries?: ReadonlyArray<PreloadedZipEntry>;
}

export interface CreateContentAddressedZipOptions {
  archiveRootDirectory?: string;
  filenamePrefix: string;
  legacyFilenamePrefixes?: string[];
  inMemoryFiles?: ReadonlyMap<string, Buffer>;
  preloadedEntries?: ReadonlyArray<PreloadedZipEntry>;
}

export interface WriteDownloadManifestOptions {
  downloadFilename?: string;
}

// Yes, it looks weird that we're hardcoding a static date here. The reason:
// we need the zip to be byte-identical when the content hasn't changed (so the
// content-addressed hash stays stable and we don't re-upload unnecessarily).
// The export directory is rebuilt fresh each run from scrubbed source content,
// so the files always get "right now" as their mtime, even when nothing changed.
// We can't just preserve the original source file timestamps either, because
// those can shift without content changes (git checkout, Obsidian re-saving,
// rsync, etc.). A fixed date removes timestamps as a variable entirely: same
// content in, same zip bytes out.
const FIXED_ZIP_DATE = new Date('2024-01-01T00:00:00Z');

function walkFilesSorted(dir: string, base?: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  // Sort entries by name for deterministic ordering
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of sorted) {
    const fullPath = path.join(dir, entry.name);
    const relativePath = base ? path.join(base, entry.name) : entry.name;
    if (entry.isDirectory()) {
      files.push(...walkFilesSorted(fullPath, relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }
  return files;
}

function normalizeArchiveRootDirectory(archiveRootDirectory?: string): string | undefined {
  const trimmed = archiveRootDirectory?.trim().replace(/^[/\\]+|[/\\]+$/g, '');
  if (!trimmed) return undefined;

  const segments = trimmed.split(/[/\\]+/);
  if (segments.some(segment => segment === '..')) {
    throw new Error(`Invalid ZIP archive root directory: ${archiveRootDirectory}`);
  }
  return segments.join('/');
}

function buildArchiveEntryName(relativePath: string, archiveRootDirectory?: string): string {
  const pathSegments = relativePath.split(path.sep).filter(Boolean);
  if (archiveRootDirectory) {
    return [archiveRootDirectory, ...pathSegments].join('/');
  }
  return pathSegments.join('/');
}

export function getSourcesExportDownloadFilename(bundleSlug: string): string {
  return `${bundleSlug}-sources.zip`;
}

/**
 * Creates a ZIP archive of a source directory and writes it to destPath.
 * Output is byte-deterministic: same input bytes produce the same zip bytes,
 * regardless of how many times files have been re-written, what their on-disk
 * mtimes are, or what their permissions happen to be.
 *
 * Three things matter for that:
 *   - Sorted file listing (walkFilesSorted) — entry order in the archive.
 *   - FIXED_ZIP_DATE on every entry — DOS timestamp in each header.
 *   - Explicit mode (0o644) on every entry — external file attributes in
 *     the central directory otherwise leak the file's actual chmod bits.
 *
 * Critically, we use `archive.append(buffer, ...)` rather than
 * `archive.file(path, ...)`. The path-based form reads files asynchronously
 * and writes entries in stat-completion order, which means the sorted call
 * order does NOT translate into a sorted archive — the sequence of entries
 * within the archive can vary run to run. Pre-reading into a buffer
 * sidesteps that and forces strict enqueue order.
 */
export async function createZipFromDirectory(
  sourceDir: string,
  destPath: string,
  options: CreateZipFromDirectoryOptions = {}
): Promise<void> {
  if (!fs.existsSync(sourceDir)) {
    throw new Error(`Source directory not found: ${sourceDir}`);
  }

  const archiveRootDirectory = normalizeArchiveRootDirectory(options.archiveRootDirectory);

  const destDir = path.dirname(destPath);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  return new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(destPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    archive.on('error', (err: Error) => reject(err));
    output.on('close', () => resolve());

    archive.pipe(output);

    const files = walkFilesSorted(sourceDir);
    for (const relativePath of files) {
      const fullPath = path.join(sourceDir, relativePath);
      const fileContent = fs.readFileSync(fullPath);
      archive.append(fileContent, {
        name: buildArchiveEntryName(relativePath, archiveRootDirectory),
        date: FIXED_ZIP_DATE,
        mode: 0o644,
      });
    }

    void archive.finalize();
  });
}

function compareRelativePathsTreeOrder(left: string, right: string): number {
  const leftParts = left.split('/');
  const rightParts = right.split('/');
  const minLen = Math.min(leftParts.length, rightParts.length);
  for (let i = 0; i < minLen; i++) {
    if (leftParts[i] !== rightParts[i]) {
      return leftParts[i].localeCompare(rightParts[i]);
    }
  }
  return leftParts.length - rightParts.length;
}

// Bounded cache of deterministic ZIP outputs keyed by SHA-256 of sorted
// (archiveRootDirectory, entry names, entry raw bytes). Same bytes in always
// produce byte-identical ZIP output (fixed date, fixed mode, level 9).
const deterministicZipCache = new Map<string, { buffer: Buffer; sha256: string }>();
const MAX_CACHED_ZIPS = 16;
const MAX_CACHED_ZIP_BYTES = 16 * 1024 * 1024;

function hashPreloadedZipInputs(
  archiveRootDirectory: string | undefined,
  sortedEntries: ReadonlyArray<PreloadedZipEntry>
): string {
  const inputHash = createHash('sha256');
  inputHash.update(archiveRootDirectory ?? '');
  inputHash.update('\0');
  for (const entry of sortedEntries) {
    inputHash.update(entry.relativePath);
    inputHash.update('\0');
    inputHash.update(String(entry.buffer.length));
    inputHash.update('\0');
    inputHash.update(entry.buffer);
    inputHash.update('\0');
  }
  return inputHash.digest('hex');
}

async function createZipBufferFromDirectory(
  sourceDir: string,
  options: CreateZipFromDirectoryOptions = {}
): Promise<{ buffer: Buffer; sha256: string }> {
  if (!options.preloadedEntries && !fs.existsSync(sourceDir)) {
    throw new Error(`Source directory not found: ${sourceDir}`);
  }

  const archiveRootDirectory = normalizeArchiveRootDirectory(options.archiveRootDirectory);
  let sortedEntries: PreloadedZipEntry[] | undefined;
  let cacheKey: string | undefined;
  if (options.preloadedEntries) {
    sortedEntries = [...options.preloadedEntries].sort((a, b) =>
      compareRelativePathsTreeOrder(a.relativePath, b.relativePath)
    );
    cacheKey = hashPreloadedZipInputs(archiveRootDirectory, sortedEntries);
    const cached = deterministicZipCache.get(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const built = await new Promise<{ buffer: Buffer; sha256: string }>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const hash = createHash('sha256');
    const collector = new Writable({
      write(chunk: Buffer | string, _encoding, callback) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        chunks.push(buf);
        hash.update(buf);
        callback();
      },
    });
    const archive = archiver('zip', { zlib: { level: 9 } });

    archive.on('error', (err: Error) => reject(err));
    collector.on('error', (err: Error) => reject(err));
    collector.on('finish', () => {
      resolve({
        buffer: Buffer.concat(chunks),
        sha256: hash.digest('hex'),
      });
    });

    archive.pipe(collector);

    if (sortedEntries) {
      for (const entry of sortedEntries) {
        const pathSegments = entry.relativePath.split('/').filter(Boolean);
        const name = archiveRootDirectory
          ? [archiveRootDirectory, ...pathSegments].join('/')
          : pathSegments.join('/');
        archive.append(entry.buffer, {
          name,
          date: FIXED_ZIP_DATE,
          mode: 0o644,
        });
      }
    } else {
      const files = walkFilesSorted(sourceDir);
      for (const relativePath of files) {
        const fullPath = path.join(sourceDir, relativePath);
        const posixRel = relativePath.split(path.sep).join('/');
        const fileContent = options.inMemoryFiles?.get(posixRel) ?? fs.readFileSync(fullPath);
        archive.append(fileContent, {
          name: buildArchiveEntryName(relativePath, archiveRootDirectory),
          date: FIXED_ZIP_DATE,
          mode: 0o644,
        });
      }
    }

    void archive.finalize();
  });

  if (cacheKey && built.buffer.length <= MAX_CACHED_ZIP_BYTES) {
    deterministicZipCache.delete(cacheKey);
    if (deterministicZipCache.size >= MAX_CACHED_ZIPS) {
      deterministicZipCache.delete(deterministicZipCache.keys().next().value!);
    }
    deterministicZipCache.set(cacheKey, built);
  }
  return built;
}

/**
 * Creates a content-addressed ZIP of the exported source content.
 * The ZIP filename includes a hash prefix for cache-busting.
 *
 * @returns The filename of the generated ZIP (e.g. "sources-export-a1b2c3d4e5f6.zip"),
 *          or null if there was nothing to zip.
 */
export async function createContentAddressedZip(
  sourceDir: string,
  outputDir: string,
  options: CreateContentAddressedZipOptions
): Promise<string | null> {
  if (!options.preloadedEntries && !fs.existsSync(sourceDir)) {
    return null;
  }

  // Stream ZIP chunks into memory while computing SHA-256 in a single pass,
  // avoiding a temp-file write + full read-back + rename.
  const { buffer, sha256 } = await createZipBufferFromDirectory(sourceDir, {
    archiveRootDirectory: options.archiveRootDirectory,
    inMemoryFiles: options.inMemoryFiles,
    preloadedEntries: options.preloadedEntries,
  });

  const hashPrefix = sha256.substring(0, 12);
  const finalFilename = `${options.filenamePrefix}-${hashPrefix}.zip`;
  const finalPath = path.join(outputDir, finalFilename);

  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Remove any previous content-addressed zips owned by this export type.
  const prefixes = [options.filenamePrefix, ...(options.legacyFilenamePrefixes ?? [])];
  const existingFiles = fs.readdirSync(outputDir);
  for (const file of existingFiles) {
    const shouldRemove = prefixes.some(prefix =>
      file.startsWith(`${prefix}-`) &&
      file.endsWith('.zip') &&
      file !== finalFilename
    );
    if (shouldRemove) {
      fs.unlinkSync(path.join(outputDir, file));
    }
  }

  await fs.promises.writeFile(finalPath, buffer);

  return finalFilename;
}

/**
 * Creates a content-addressed ZIP of the exported source content.
 * The ZIP filename includes a hash prefix for cache-busting.
 *
 * @returns The filename of the generated ZIP (e.g. "sources-export-a1b2c3d4e5f6.zip"),
 *          or null if there was nothing to zip.
 */
export async function createSourcesExportZip(
  trackedContentDir: string,
  outputDir: string,
  options: CreateSourcesExportZipOptions = {}
): Promise<string | null> {
  return createContentAddressedZip(trackedContentDir, outputDir, {
    archiveRootDirectory: options.archiveRootDirectory,
    filenamePrefix: 'sources-export',
    legacyFilenamePrefixes: ['markdown-export'],
    inMemoryFiles: options.inMemoryFiles,
    preloadedEntries: options.preloadedEntries,
  });
}

export function writeDownloadManifest(
  manifestPath: string,
  zipFilename: string | null,
  options: WriteDownloadManifestOptions = {}
): void {
  if (!zipFilename) {
    if (fs.existsSync(manifestPath)) {
      fs.unlinkSync(manifestPath);
    }
    return;
  }

  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ zipFilename, downloadFilename: options.downloadFilename ?? zipFilename }),
    'utf8'
  );
}

export function writeSourcesExportManifest(
  outputDir: string,
  zipFilename: string | null,
  options: WriteDownloadManifestOptions = {}
): void {
  writeDownloadManifest(
    path.join(outputDir, SOURCES_EXPORT_MANIFEST_FILENAME),
    zipFilename,
    options
  );
}
