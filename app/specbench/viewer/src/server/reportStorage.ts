/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { CopyObjectCommand, PutObjectCommand, S3Client, type PutObjectCommandInput } from '@aws-sdk/client-s3';
import { fromIni } from '@aws-sdk/credential-provider-ini';
import { createReadStream, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { gzip } from 'node:zlib';
import type { PublicationPlan } from './reportPublication.ts';

const compress = promisify(gzip);
const concurrency = 96;
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.webm': 'video/webm', '.png': 'image/png',
  '.txt': 'text/plain', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};

export function reportStorage(profile: string) {
  const client = new S3Client({
    profile, credentials: fromIni({ profile }), followRegionRedirects: true,
    requestHandler: { httpsAgent: { maxSockets: concurrency, keepAlive: true }, connectionTimeout: 10_000 },
  });
  return {
    put: async (input: PutObjectCommandInput, signal?: globalThis.AbortSignal) => {
      return (await client.send(new PutObjectCommand(input), { abortSignal: signal })).ETag;
    },
    copy: async (bucket: string, key: string, source: string, etag: string, signal?: globalThis.AbortSignal) => {
      const result = await client.send(new CopyObjectCommand({
        Bucket: bucket, Key: key, CopySource: [bucket, ...source.split('/')].map(encodeURIComponent).join('/'),
        CopySourceIfMatch: etag,
      }), { abortSignal: signal });
      return result.CopyObjectResult?.ETag;
    },
    close: () => client.destroy(),
  };
}

type ObjectIndex = Record<string, { key: string; etag: string }>;

/** Share one bounded pool across producers. A failed upload stops new work and is rethrown at the join. */
export class ReportUploads {
  private queued = new Set<string>();
  private pending: { root: string; file: string }[] = [];
  private cursor = 0;
  private active = new Set<Promise<void>>();
  private failure?: Error;
  private done = 0;
  private largeSlots = 4;
  private waiting: (() => void)[] = [];
  private previous: ObjectIndex = {};
  private current: ObjectIndex = {};
  private indexFile: string;
  copied = 0;

  constructor(private plan: PublicationPlan, private storage: ReturnType<typeof reportStorage>,
    private signal: globalThis.AbortSignal | undefined, private progress: (done: number, total: number) => void, stateDirectory: string) {
    const destination = createHash('sha256').update(JSON.stringify([plan.awsProfile, plan.bucket, path.posix.dirname(plan.prefix)])).digest('hex');
    this.indexFile = path.join(stateDirectory, `report-objects-${destination}.json`);
    try { this.previous = JSON.parse(readFileSync(this.indexFile, 'utf8')) ?? {}; }
    catch { /* No reusable objects yet. */ }
  }

  remember() {
    const temp = this.indexFile + '.tmp';
    writeFileSync(temp, JSON.stringify(this.current));
    renameSync(temp, this.indexFile);
  }

  enqueue(root: string, files: string[]) {
    this.signal?.throwIfAborted();
    if (this.failure) throw this.failure;
    for (const file of files) {
      if (file === 'index.html' || this.queued.has(file)) continue;
      this.queued.add(file);
      this.pending.push({ root, file });
    }
    this.progress(this.done, this.queued.size);
    while (this.active.size < concurrency && this.cursor < this.pending.length) {
      const task = this.uploadNext().finally(() => this.active.delete(task));
      this.active.add(task);
    }
  }

  private async uploadNext() {
    while (this.cursor < this.pending.length && !this.failure) {
      const { root, file } = this.pending[this.cursor++];
      try {
        this.signal?.throwIfAborted();
        await this.upload(root, file);
        this.progress(++this.done, this.queued.size);
      } catch (error) {
        this.failure ??= new Error(`Could not upload ${file}: ${error instanceof Error ? error.message : error}`, { cause: error });
      }
    }
  }

  async finish() {
    await Promise.all(this.active);
    if (this.failure) throw this.failure;
    this.signal?.throwIfAborted();
  }

  async upload(root: string, file: string) {
    const filename = path.join(root, file);
    const size = (await stat(filename)).size;
    const input: PutObjectCommandInput = {
      Bucket: this.plan.bucket, Key: this.plan.prefix + '/' + file,
      CacheControl: 'public,max-age=31536000,immutable',
      ContentType: types[path.extname(file)] ?? 'application/octet-stream',
    };
    // Compare fresh output bytes. A conditional server-side copy creates an independent
    // object in this publication even if the earlier report is subsequently deleted.
    let digest: string | undefined;
    if (size >= 16 * 1024 && file !== 'index.html') {
      const hash = createHash('sha256').update(input.ContentType!).update('\0');
      for await (const chunk of createReadStream(filename)) hash.update(chunk);
      digest = hash.digest('hex');
      const prior = this.previous[digest];
      if (prior?.etag && prior.key?.startsWith(path.posix.dirname(this.plan.prefix) + '/')) {
        try {
          const etag = await this.storage.copy(this.plan.bucket, input.Key!, prior.key, prior.etag, this.signal);
          if (etag) {
            this.current[digest] = { key: input.Key!, etag };
            this.copied++;
            return;
          }
        } catch { this.signal?.throwIfAborted(); } // Deleted, changed or inaccessible: upload the local bytes.
      }
    }
    // Keep memory bounded for recordings and large binary attachments. Preserve byte ranges on media.
    if (size > 32 * 1024 * 1024 || /\.(webm|png)$/.test(file)) {
      // SDK retries cannot rewind a consumed stream. Reopen the immutable export
      // for a bounded retry on transport failures and transient service responses.
      input.ContentLength = size;
      for (let attempt = 0; ; attempt++) {
        this.signal?.throwIfAborted();
        const stream = createReadStream(filename);
        try {
          const etag = await this.storage.put({ ...input, Body: stream }, this.signal);
          if (digest && etag) this.current[digest] = { key: input.Key!, etag };
          return;
        } catch (error) {
          const failure = error as { $metadata?: { httpStatusCode?: number }; code?: string; name?: string };
          const status = failure?.$metadata?.httpStatusCode;
          const transient = status === 408 || status === 429 || (status && status >= 500)
            || ['RequestTimeout', 'TimeoutError', 'SlowDown'].includes(failure?.name ?? '')
            || ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN'].includes(failure?.code ?? '');
          if (!transient || attempt >= 3) throw error;
        } finally { stream.destroy(); }
        await delay(250 * 2 ** attempt, undefined, { signal: this.signal });
      }
    }
    // Large manifests compress well but many may become ready in the same batch.
    // Bound their memory separately from the small-object request pool.
    const large = size > 2 * 1024 * 1024;
    if (large) {
      if (this.largeSlots) this.largeSlots--;
      else await new Promise<void>(resume => this.waiting.push(resume));
    }
    try {
      this.signal?.throwIfAborted();
      const bytes = await readFile(filename);
      const smaller = size >= 512 ? await compress(bytes, { level: 3 }) : bytes;
      if (smaller.length < size) input.ContentEncoding = 'gzip';
      input.Body = smaller.length < size ? smaller : bytes;
      const etag = await this.storage.put(input, this.signal);
      if (digest && etag) this.current[digest] = { key: input.Key!, etag };
    } finally {
      if (large) {
        const resume = this.waiting.shift();
        if (resume) resume();
        else this.largeSlots++;
      }
    }
  }
}
