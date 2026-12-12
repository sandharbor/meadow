/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { createHash } from 'node:crypto';

export const SOURCE_FILES_DIRECTORY = '_mw_assets/cust/source-files';
export const SOURCE_FILES_MANIFEST = SOURCE_FILES_DIRECTORY + '/manifest.json';
export const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;

export interface SourceFile {
  path: string;
  sha256: string;
  size: number;
}

export interface SourceFilesManifest {
  version: 1;
  bundleFolderName: string;
  files: SourceFile[];
}

export function checksum(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function safeSegment(value: string): boolean {
  return Boolean(value) && value !== '.' && value !== '..' && !/[\\/:\0]/.test(value);
}

/** Apply the same portable path and size rules on both sides of the export. */
export function validateManifest(value: unknown): asserts value is SourceFilesManifest {
  const manifest = value as Partial<SourceFilesManifest> | null;
  if (manifest?.version !== 1 || typeof manifest.bundleFolderName !== 'string' || !safeSegment(manifest.bundleFolderName)
    || !Array.isArray(manifest.files) || manifest.files.length > 50_000) {
    throw new Error('Invalid source files manifest. Enable Source files and republish the site.');
  }
  const paths = new Set<string>();
  let size = 0;
  for (const file of manifest.files) {
    if (typeof file?.path !== 'string' || !file.path.split('/').every(safeSegment)) throw new Error('Unsafe path in source files manifest.');
    const key = file.path.normalize('NFC').toLowerCase();
    if (paths.has(key)) throw new Error(`Duplicate source file path: ${file.path}.`);
    paths.add(key);
    if (typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Error(`Invalid checksum or size for ${file.path}.`);
    }
    size += file.size;
    if (size > 2 * 1024 * 1024 * 1024) throw new Error('The source files exceed the supported size.');
  }
}
