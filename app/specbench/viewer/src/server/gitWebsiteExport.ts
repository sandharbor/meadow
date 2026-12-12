/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface BlobEntry { file: string; oid: string; size: number }

/** Git is needed only while exporting. The published files use plain JSON/text. */
export class GitWebsiteExport {
  readonly written: string[] = [];
  private blobs = new Set<string>();
  private trees = new Map<string, { file: string; paths: string[] }>();
  constructor(private directory: string) { mkdirSync(path.join(directory, 'git'), { recursive: true }); }

  exportRevision(repository: string, revision: string): { file: string; paths: string[] } {
    const existing = this.trees.get(revision);
    if (existing) return existing;
    const listing = execFileSync('git', ['ls-tree', '-r', '-l', '-z', revision, '--'], {
      cwd: repository, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const entries: BlobEntry[] = listing.split('\0').filter(Boolean).flatMap(entry => {
      const tab = entry.indexOf('\t');
      const [, type, oid, size] = entry.slice(0, tab).trim().split(/\s+/);
      if (type !== 'blob') return [];
      if (!/^[a-f0-9]{40,64}$/.test(oid) || !Number.isSafeInteger(Number(size))) throw new Error('Invalid Git tree entry');
      return [{ file: entry.slice(tab + 1), oid, size: Number(size) }];
    });
    const pending = [...new Map(entries.filter(entry => !this.blobs.has(entry.oid)).map(entry => [entry.oid, entry])).values()];
    let batch: BlobEntry[] = [], bytes = 0;
    for (const entry of pending) {
      if (batch.length && bytes + entry.size > 16 * 1024 * 1024) { this.writeBatch(repository, batch, bytes); batch = []; bytes = 0; }
      batch.push(entry); bytes += entry.size;
    }
    if (batch.length) this.writeBatch(repository, batch, bytes);
    const paths = entries.map(entry => entry.file);
    const content = JSON.stringify(Object.fromEntries(entries.map(entry => [entry.file, `git/${entry.oid}.txt`])));
    const file = `git/tree-${createHash('sha256').update(content).digest('hex')}.json`;
    writeFileSync(path.join(this.directory, file), content);
    this.written.push(file);
    const tree = { file, paths };
    this.trees.set(revision, tree);
    return tree;
  }

  revisionContents(repository: string, revision: string, prefix: string, stripYaml = false): Record<string, string> {
    const tree = this.exportRevision(repository, revision);
    const files = JSON.parse(readFileSync(path.join(this.directory, tree.file), 'utf8')) as Record<string, string>;
    return Object.fromEntries(tree.paths.filter(file => file.startsWith(prefix)).map(file => {
      const name = file.slice(prefix.length);
      return [stripYaml ? name.replace(/\.yaml$/, '') : name, readFileSync(path.join(this.directory, files[file]), 'utf8')];
    }));
  }

  private writeBatch(repository: string, entries: BlobEntry[], bytes: number): void {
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
      writeFileSync(path.join(this.directory, 'git', `${entry.oid}.txt`), output.subarray(start, end));
      this.written.push(`git/${entry.oid}.txt`);
      this.blobs.add(entry.oid);
      offset = end + 1;
    }
  }
}
