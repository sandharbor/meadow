/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const CANONICAL_ARCHIVE = path.resolve(import.meta.dirname, '../../../../../shared_data/meadow_bundles/multi-source-mixed-sources.zip');

/** Explicit edits that turn a published export into a later version of the same bundle. */
export interface MeadowBundleArchiveChanges {
  /** Replaces text within existing files, keyed by path below the enclosing bundle folder. */
  replaceText?: Record<string, { before: string; after: string }>;
  add?: Record<string, string>;
  remove?: string[];
}

function storedZip(rootFolder: string, files: Map<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [relativePath, content] of [...files].sort(([left], [right]) => left.localeCompare(right))) {
    const name = Buffer.from(`${rootFolder}/${relativePath}`, 'utf8');
    const compressed = zlib.deflateRawSync(content);
    const crc = zlib.crc32(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(content.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE((3 << 8) | 20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE((0o100644 << 16) >>> 0, 38); central.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * A Sources Export ZIP as a Meadow bundle publisher would serve it. The canonical
 * archive is checked in; later versions are derived from it through explicit changes.
 */
export class MeadowBundleArchive {
  private constructor(readonly bytes: Buffer, readonly label: string) {}

  /** The checked-in export of the multi-source mixed-starts bundle; see shared_data/meadow_bundles/README.md. */
  static canonical(): MeadowBundleArchive {
    return new MeadowBundleArchive(fs.readFileSync(CANONICAL_ARCHIVE), 'canonical');
  }

  static fromFile(archivePath: string): MeadowBundleArchive {
    return new MeadowBundleArchive(fs.readFileSync(archivePath), path.basename(archivePath));
  }

  /** Byte-for-byte equality, including entry order, timestamps, and compression. */
  matches(other: MeadowBundleArchive): boolean {
    return this.bytes.equals(other.bytes);
  }

  private withTemporaryCopy<T>(action: (archivePath: string) => T): T {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-bundle-archive-'));
    try {
      const archivePath = path.join(directory, 'archive.zip');
      fs.writeFileSync(archivePath, this.bytes);
      return action(archivePath);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  }

  /** Every archived file path, including the enclosing bundle folder. */
  files(): string[] {
    return this.withTemporaryCopy(archivePath => execFileSync('unzip', ['-Z1', archivePath], { encoding: 'utf8' })
      .split('\n').filter(entry => entry.length > 0 && !entry.endsWith('/')).sort());
  }

  text(archivedPath: string): string {
    return this.withTemporaryCopy(archivePath => execFileSync('unzip', ['-p', archivePath, archivedPath], { encoding: 'utf8' }));
  }

  get bundleFolderName(): string {
    return this.files()[0].split('/')[0];
  }

  /** A later export of the same bundle folder with the given explicit changes applied. */
  withChanges(label: string, changes: MeadowBundleArchiveChanges): MeadowBundleArchive {
    const root = this.bundleFolderName;
    const files = new Map(this.files().map(file => [file.slice(root.length + 1), Buffer.from(this.text(file), 'utf8')]));
    for (const [file, { before, after }] of Object.entries(changes.replaceText ?? {})) {
      const current = files.get(file)?.toString('utf8');
      if (current === undefined || !current.includes(before)) throw new Error(`Cannot change ${file}: ${JSON.stringify(before)} is not present.`);
      files.set(file, Buffer.from(current.replace(before, after), 'utf8'));
    }
    for (const file of changes.remove ?? []) if (!files.delete(file)) throw new Error(`Cannot remove ${file}: it is not in the archive.`);
    for (const [file, content] of Object.entries(changes.add ?? {})) files.set(file, Buffer.from(content, 'utf8'));
    return new MeadowBundleArchive(storedZip(root, files), label);
  }

  /** Writes the archive where a local ZIP path can name it. */
  writeTo(directory: string, filename = `${this.bundleFolderName}-sources.zip`): string {
    fs.mkdirSync(directory, { recursive: true });
    const archivePath = path.join(directory, filename);
    fs.writeFileSync(archivePath, this.bytes);
    return archivePath;
  }
}
