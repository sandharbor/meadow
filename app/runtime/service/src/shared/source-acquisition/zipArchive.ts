/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** A problem with the archive itself, worded for the person who supplied it. */
export class ArchiveError extends Error {}

export interface ArchiveFile {
  /** Path below the enclosing bundle folder, using forward slashes. */
  relativePath: string;
  read: () => Buffer;
}

export interface InspectedArchive {
  /** The single top-level folder that encloses every archived file. */
  bundleFolderName: string;
  files: ArchiveFile[];
}

const MAX_ENTRIES = 50_000;
const MAX_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024;
const UNIX_SYMLINK = 0o120000;
const UNIX_FILE_TYPE = 0o170000;
const IGNORED_ENTRY = /(^|\/)(__MACOSX|\.DS_Store)(\/|$)/;

interface CentralEntry {
  name: string;
  directory: boolean;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
}

function endOfCentralDirectory(archive: Buffer): number {
  for (let offset = archive.length - 22; offset >= Math.max(0, archive.length - 22 - 0xffff); offset -= 1) {
    if (archive.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new ArchiveError('This file is not a ZIP archive, or it is incomplete.');
}

/** Names that could leave the destination or mean different things on another system are refused. */
function archivedName(raw: string): { name: string; directory: boolean } {
  const directory = raw.endsWith('/');
  const name = directory ? raw.slice(0, -1) : raw;
  const parts = name.split('/');
  if (!name || name.includes('\\') || name.includes('\0') || name.startsWith('/') || /^[A-Za-z]:/.test(name)
    || parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new ArchiveError(`The archive contains an unsafe path: ${JSON.stringify(raw)}.`);
  }
  return { name, directory };
}

function centralEntries(archive: Buffer): CentralEntry[] {
  const end = endOfCentralDirectory(archive);
  const count = archive.readUInt16LE(end + 10);
  const size = archive.readUInt32LE(end + 12);
  const start = archive.readUInt32LE(end + 16);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) throw new ArchiveError('ZIP64 archives are not supported. Export the bundle again with Meadow.');
  if (count > MAX_ENTRIES) throw new ArchiveError(`The archive contains more than ${MAX_ENTRIES} entries.`);
  if (start + size > end) throw new ArchiveError('The archive directory is corrupt.');
  const entries: CentralEntry[] = [];
  let offset = start;
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || archive.readUInt32LE(offset) !== 0x02014b50) throw new ArchiveError('The archive directory is corrupt.');
    const madeBy = archive.readUInt16LE(offset + 4) >> 8;
    const flags = archive.readUInt16LE(offset + 8);
    const nameLength = archive.readUInt16LE(offset + 28);
    const next = offset + 46 + nameLength + archive.readUInt16LE(offset + 30) + archive.readUInt16LE(offset + 32);
    if (next > end) throw new ArchiveError('The archive directory is corrupt.');
    const raw = archive.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');
    const external = archive.readUInt32LE(offset + 38);
    if (flags & 0x1) throw new ArchiveError('Encrypted archives are not supported.');
    if (madeBy === 3 && ((external >>> 16) & UNIX_FILE_TYPE) === UNIX_SYMLINK) throw new ArchiveError(`The archive contains a link, which Meadow does not extract: ${raw}.`);
    const entry: CentralEntry = {
      ...archivedName(raw),
      method: archive.readUInt16LE(offset + 10),
      crc: archive.readUInt32LE(offset + 16),
      compressedSize: archive.readUInt32LE(offset + 20),
      size: archive.readUInt32LE(offset + 24),
      localHeaderOffset: archive.readUInt32LE(offset + 42),
    };
    total += entry.size;
    if (total > MAX_UNCOMPRESSED_BYTES) throw new ArchiveError('The archive expands beyond the supported size.');
    if (!entry.directory && entry.method !== 0 && entry.method !== 8) throw new ArchiveError(`The archive uses an unsupported compression method for ${raw}.`);
    entries.push(entry);
    offset = next;
  }
  return entries;
}

function entryContent(archive: Buffer, entry: CentralEntry): Buffer {
  const local = entry.localHeaderOffset;
  if (local + 30 > archive.length || archive.readUInt32LE(local) !== 0x04034b50) throw new ArchiveError(`The archive is corrupt at ${entry.name}.`);
  const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
  if (start + entry.compressedSize > archive.length) throw new ArchiveError(`The archive is incomplete at ${entry.name}.`);
  const compressed = archive.subarray(start, start + entry.compressedSize);
  let content: Buffer;
  try {
    content = entry.method === 0 ? Buffer.from(compressed) : zlib.inflateRawSync(compressed, { maxOutputLength: Math.max(1, entry.size) });
  } catch {
    throw new ArchiveError(`The archive is corrupt at ${entry.name}.`);
  }
  if (content.length !== entry.size || zlib.crc32(content) !== entry.crc) throw new ArchiveError(`The archive is corrupt at ${entry.name}.`);
  return content;
}

/** Reads the central directory and requires one enclosing folder around every file. */
export function inspectArchive(archive: Buffer): InspectedArchive {
  const entries = centralEntries(archive).filter(entry => !IGNORED_ENTRY.test(entry.name));
  const fileEntries = entries.filter(entry => !entry.directory);
  if (fileEntries.length === 0) throw new ArchiveError('The archive contains no files.');
  const roots = new Set(entries.map(entry => entry.name.split('/')[0]));
  if (roots.size !== 1 || fileEntries.some(entry => !entry.name.includes('/'))) {
    throw new ArchiveError(`The archive must contain exactly one enclosing bundle folder; found ${[...roots].sort().map(root => JSON.stringify(root)).join(', ')}.`);
  }
  const [bundleFolderName] = roots;
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const folded = entry.name.normalize('NFC').toLowerCase();
    const previous = seen.get(folded);
    if (previous !== undefined && !(entry.directory && previous === entry.name)) throw new ArchiveError(`The archive contains entries that would overwrite each other: ${previous} and ${entry.name}.`);
    seen.set(folded, entry.name);
  }
  return {
    bundleFolderName,
    files: fileEntries.map(entry => ({ relativePath: entry.name.slice(bundleFolderName.length + 1), read: () => entryContent(archive, entry) })),
  };
}

/** Writes every file below `destination`, which must not exist yet. */
export function extractArchive(inspected: InspectedArchive, destination: string): void {
  fs.mkdirSync(destination, { recursive: false });
  const root = path.resolve(destination);
  for (const file of inspected.files) {
    const target = path.resolve(root, ...file.relativePath.split('/'));
    if (!target.startsWith(`${root}${path.sep}`)) throw new ArchiveError(`The archive contains an unsafe path: ${file.relativePath}.`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.read(), { flag: 'wx' });
  }
}
