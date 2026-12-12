/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

const EXPORT_DIRECTORY = '_mw_assets/cust/source-files';

export interface MeadowBundleSiteOptions {
  /** Site path below the host, such as `/teams/research/`, to prove prefixes are preserved. */
  prefix?: string;
  /** Spread the first file response over this long, in chunks, with its Content-Length supplied. */
  transferMs?: number;
  /** Pause the first file response at about half its bytes until `resumeTransfer()` is called. */
  pauseMidTransfer?: boolean;
}

/** Explicit edits that turn a published export into a later version of the same bundle. */
export interface MeadowBundleFileChanges {
  /** Replaces text within existing files, keyed by path below the enclosing bundle folder. */
  replaceText?: Record<string, { before: string; after: string }>;
  add?: Record<string, string>;
  remove?: string[];
}

export class MeadowBundleFiles {
  readonly bundleFolderName: string;
  private constructor(readonly entries: Map<string, Buffer>) {
    this.bundleFolderName = JSON.parse(entries.get('manifest.json')!.toString('utf8')).bundleFolderName;
  }

  static canonical(): MeadowBundleFiles {
    return this.fromSite(path.resolve(import.meta.dirname, '../../../../../shared_data/meadow_bundles/multi-source-mixed'));
  }

  static fromSite(site: string): MeadowBundleFiles {
    const directory = path.join(site, EXPORT_DIRECTORY);
    const entries = new Map<string, Buffer>();
    for (const relative of fs.readdirSync(directory, { recursive: true }) as string[]) {
      const file = path.join(directory, relative);
      if (fs.statSync(file).isFile()) entries.set(relative.split(path.sep).join('/'), fs.readFileSync(file));
    }
    return new MeadowBundleFiles(entries);
  }

  static generatedOutputs(home: string, slug: string, version: string) {
    const site = path.join(home, 'bundles', slug, 'html/generated_bundle_versions', version);
    return {
      sourceFiles: fs.existsSync(path.join(site, EXPORT_DIRECTORY)),
      sourcesZip: fs.existsSync(path.join(site, '_mw_assets/cust/sources-export/sources-export-manifest.json')),
    };
  }

  static generated(home: string, slug: string, version: string): MeadowBundleFiles {
    return this.fromSite(path.join(home, 'bundles', slug, 'html/generated_bundle_versions', version));
  }

  withChanges(changes: MeadowBundleFileChanges): MeadowBundleFiles {
    const files = new Map([...this.entries].filter(([key]) => key.startsWith('files/')).map(([key, bytes]) => [key.slice(6), bytes]));
    for (const [file, { before, after }] of Object.entries(changes.replaceText ?? {})) {
      const current = files.get(file)?.toString('utf8');
      if (current === undefined || !current.includes(before)) throw new Error(`Cannot change ${file}: ${JSON.stringify(before)} is not present.`);
      files.set(file, Buffer.from(current.replace(before, after), 'utf8'));
    }
    for (const file of changes.remove ?? []) if (!files.delete(file)) throw new Error(`Cannot remove ${file}: it is not in the export.`);
    for (const [file, content] of Object.entries(changes.add ?? {})) files.set(file, Buffer.from(content, 'utf8'));
    const output = new Map<string, Buffer>();
    const entries = [...files.keys()].sort().map(relative => {
      const bytes = files.get(relative)!;
      output.set('files/' + relative, bytes);
      return { path: relative, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
    });
    output.set('manifest.json', Buffer.from(JSON.stringify({ version: 1, bundleFolderName: this.bundleFolderName, files: entries })));
    return new MeadowBundleFiles(output);
  }
}

/**
 * An isolated published-site layout on its own local port. Throttling and pauses
 * live here so scenarios observe real transfer progress without sleeping.
 */
export class MeadowBundleSite {
  private files: Map<string, Buffer>;
  private successor?: { prefix: string; index: string; body: string; files: Map<string, Buffer> };
  private releaseTransfer: (() => void) | undefined;
  private released = false;
  private pausedWaiters: (() => void)[] = [];
  readonly downloads: string[] = [];
  manifestRequests = 0;

  private constructor(private readonly server: http.Server, readonly siteUrl: string, private readonly prefix: string, bundle: MeadowBundleFiles, private readonly options: MeadowBundleSiteOptions) {
    this.files = bundle.entries;
  }

  static async publish(bundle: MeadowBundleFiles, options: MeadowBundleSiteOptions = {}): Promise<MeadowBundleSite> {
    const prefix = `/${(options.prefix ?? '/').replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/');
    let site: MeadowBundleSite | undefined;
    const server = http.createServer((req, res) => { void site!.handle(req, res); });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    site = new MeadowBundleSite(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}${prefix}`, prefix, bundle, options);
    return site;
  }

  /** Publish a sibling connected by the reader's ordinary successor manifest. */
  linkNewerVersion(bundle: MeadowBundleFiles): string {
    const parent = new URL('../', this.siteUrl);
    const current = this.prefix.split('/').at(-2)!;
    const versionId = 'vABCDEF';
    const versionRoot = 'renamed-' + versionId;
    const target = new URL(versionRoot + '/', parent);
    this.successor = {
      prefix: target.pathname,
      index: parent.pathname + current.slice(0, -8) + '-versions.json',
      body: JSON.stringify({ schemaVersion: 1, successors: {
        [current.slice(-7)]: { versionId, versionRoot, entryPath: 'index.html', routeIndex: '_mw_assets/versioning/routes.json' },
      } }),
      files: bundle.entries,
    };
    return target.href;
  }

  republish(bundle: MeadowBundleFiles): void {
    this.files = bundle.entries;
  }

  /** Resolves once a file response is holding at its midpoint. */
  async transferPaused(): Promise<void> {
    if (this.releaseTransfer) return;
    await new Promise<void>(resolve => { this.pausedWaiters.push(resolve); });
  }

  /** Lets a paused file response finish; later responses no longer pause. */
  resumeTransfer(): void {
    this.released = true;
    this.releaseTransfer?.();
    this.releaseTransfer = undefined;
  }

  /** Writes a published site's export layout to disk, as a local published-site folder. */
  static writeSiteFolder(bundle: MeadowBundleFiles, directory: string): string {
    const exportDirectory = path.join(directory, ...EXPORT_DIRECTORY.split('/'));
    for (const [relative, bytes] of bundle.entries) {
      const file = path.join(exportDirectory, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, bytes);
    }
    return directory;
  }

  async close(): Promise<void> {
    this.resumeTransfer();
    this.server.closeAllConnections();
    await new Promise(resolve => this.server.close(resolve));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', this.siteUrl).pathname);
    if (this.successor && pathname === this.successor.index) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(this.successor.body);
      return;
    }
    const site = this.successor && pathname.startsWith(this.successor.prefix) ? this.successor : { prefix: this.prefix, files: this.files };
    const prefix = site.prefix + EXPORT_DIRECTORY + '/';
    const relative = pathname.slice(prefix.length);
    const bytes = site.files.get(relative);
    if (!bytes || !pathname.startsWith(prefix)) {
      res.writeHead(404).end('Not found');
      return;
    }
    if (relative === 'manifest.json') {
      this.manifestRequests++;
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(bytes);
      return;
    }
    this.downloads.push(relative.slice('files/'.length));
    res.writeHead(200, { 'Content-Length': bytes.length });
    if (this.downloads.length > 1) { res.end(bytes); return; }
    const chunkCount = this.options.transferMs ? 15 : 1;
    const chunkSize = Math.ceil(bytes.length / chunkCount);
    const delay = (this.options.transferMs ?? 0) / chunkCount;
    for (let index = 0; index < chunkCount; index += 1) {
      if (this.options.pauseMidTransfer && !this.released && index === Math.floor(chunkCount / 2)) {
        await new Promise<void>(resolve => {
          this.releaseTransfer = resolve;
          for (const waiter of this.pausedWaiters.splice(0)) waiter();
        });
      }
      if (res.destroyed) return;
      res.write(bytes.subarray(index * chunkSize, (index + 1) * chunkSize));
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    }
    res.end();
  }
}
