/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { StateValues } from '../staticExport.ts';

interface BlobEntry { mode: string; file: string; oid: string; size: number }

/** Git is needed only while exporting. The published files use plain JSON/text. */
export class GitWebsiteExport {
  readonly written: string[] = [];
  private blobs = new Set<string>();
  private trees = new Map<string, { file: string; paths: string[] }>();
  constructor(private directory: string) { mkdirSync(path.join(directory, 'git'), { recursive: true }); }

  // Workers may reference the same tree or blob at once. A complete file must
  // be visible before revisionContents can read it or an upload can start.
  private store(file: string, bytes: Buffer | string) {
    const destination = path.join(this.directory, file);
    if (existsSync(destination)) return;
    const scratch = destination + '.' + process.pid;
    writeFileSync(scratch, bytes);
    try {
      linkSync(scratch, destination);
      this.written.push(file);
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error;
    } finally { unlinkSync(scratch); }
  }

  exportRevision(repository: string, revision: string): { file: string; paths: string[] } {
    const existing = this.trees.get(revision);
    if (existing) return existing;
    const entries = listGitFiles(repository, revision);
    readGitBlobs(repository, entries, this.blobs, (oid, bytes) => {
      this.store(`git/${oid}.txt`, bytes);
      this.blobs.add(oid);
    });
    const paths = entries.map(entry => entry.file);
    const content = JSON.stringify(Object.fromEntries(entries.map(entry => [entry.file, `git/${entry.oid}.txt`])));
    const file = `git/tree-${createHash('sha256').update(content).digest('hex')}.json`;
    this.store(file, content);
    const tree = { file, paths };
    this.trees.set(revision, tree);
    return tree;
  }

  revisionContents(repository: string, revision: string, prefix: string, stripYaml = false): StateValues {
    const tree = this.exportRevision(repository, revision);
    const files = JSON.parse(readFileSync(path.join(this.directory, tree.file), 'utf8')) as Record<string, string>;
    return Object.fromEntries(tree.paths.filter(file => file.startsWith(prefix)).map(file => {
      const name = file.slice(prefix.length);
      const bytes = readFileSync(path.join(this.directory, files[file]));
      const value = bytes.length >= 128 * 1024 ? { blob: files[file] } : bytes.toString('utf8');
      return [stripYaml ? name.replace(/\.yaml$/, '') : name, value];
    }));
  }
}

type StoreBlob = (oid: string, bytes: Buffer) => void;

export function listGitFiles(repository: string, revision: string, ...paths: string[]): BlobEntry[] {
  const listing = execFileSync('git', ['ls-tree', '-r', '-l', '-z', revision, '--', ...paths], {
    cwd: repository, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return listing.split('\0').filter(Boolean).flatMap(entry => {
    const tab = entry.indexOf('\t');
    const [mode, type, oid, size] = entry.slice(0, tab).trim().split(/\s+/);
    if (type !== 'blob') return [];
    if (!/^[a-f0-9]{40,64}$/.test(oid) || !Number.isSafeInteger(Number(size))) throw new Error('Invalid Git tree entry');
    return [{ file: entry.slice(tab + 1), oid, size: Number(size), mode }];
  });
}

/** Read each unknown object only once, including when it occurs in several trees. */
export function readGitBlobs(repository: string, entries: BlobEntry[], known: { has(oid: string): boolean }, store: StoreBlob) {
  const pending = [...new Map(entries.filter(entry => !known.has(entry.oid)).map(entry => [entry.oid, entry])).values()];
  let batch: BlobEntry[] = [], bytes = 0;
  for (const entry of pending) {
    if (batch.length && bytes + entry.size > 16 * 1024 * 1024) { writeBatch(repository, batch, bytes, store); batch = []; bytes = 0; }
    batch.push(entry); bytes += entry.size;
  }
  if (batch.length) writeBatch(repository, batch, bytes, store);
}

function writeBatch(repository: string, entries: BlobEntry[], bytes: number, store: StoreBlob): void {
  const output = execFileSync('git', ['cat-file', '--batch'], {
    cwd: repository, input: entries.map(entry => entry.oid).join('\n') + '\n',
    maxBuffer: Math.max(1024 * 1024, bytes + entries.length * 200), stdio: ['pipe', 'pipe', 'pipe'],
  });
  let offset = 0;
  for (const entry of entries) {
    const endHeader = output.indexOf(10, offset);
    if (output.toString('ascii', offset, endHeader) !== `${entry.oid} blob ${entry.size}`) throw new Error(`Could not export Git blob ${entry.oid}`);
    const start = endHeader + 1, end = start + entry.size;
    if (end >= output.length || output[end] !== 10) throw new Error(`Incomplete Git blob ${entry.oid}`);
    store(entry.oid, output.subarray(start, end));
    offset = end + 1;
  }
}
