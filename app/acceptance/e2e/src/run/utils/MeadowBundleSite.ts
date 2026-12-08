/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { MeadowBundleArchive } from './MeadowBundleArchive.js';

const EXPORT_DIRECTORY = '_mw_assets/cust/sources-export';

export interface MeadowBundleSiteOptions {
  /** Site path below the host, such as `/teams/research/`, to prove prefixes are preserved. */
  prefix?: string;
  /** Spread each archive response over this long, in chunks, with its Content-Length supplied. */
  transferMs?: number;
  /** Pause the archive response at about half its bytes until `resumeTransfer()` is called. */
  pauseMidTransfer?: boolean;
}

function contentAddressedFilename(archive: MeadowBundleArchive): string {
  return `sources-export-${createHash('sha256').update(archive.bytes).digest('hex').slice(0, 12)}.zip`;
}

function manifestFor(archive: MeadowBundleArchive, zipFilename: string): string {
  return JSON.stringify({ zipFilename, downloadFilename: `${archive.bundleFolderName}-sources.zip` });
}

/**
 * An isolated published-site layout on its own local port. Throttling and pauses
 * live here so scenarios observe real transfer progress without sleeping.
 */
export class MeadowBundleSite {
  private archive: MeadowBundleArchive;
  private archiveFilename: string;
  private releaseTransfer: (() => void) | undefined;
  private released = false;
  private pausedWaiters: (() => void)[] = [];
  private requests = 0;

  private constructor(private readonly server: http.Server, readonly siteUrl: string, private readonly prefix: string, archive: MeadowBundleArchive, private readonly options: MeadowBundleSiteOptions) {
    this.archive = archive;
    this.archiveFilename = contentAddressedFilename(archive);
  }

  static async publish(archive: MeadowBundleArchive, options: MeadowBundleSiteOptions = {}): Promise<MeadowBundleSite> {
    const prefix = `/${(options.prefix ?? '/').replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/');
    let site: MeadowBundleSite | undefined;
    const server = http.createServer((req, res) => { void site!.handle(req, res); });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    site = new MeadowBundleSite(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}${prefix}`, prefix, archive, options);
    return site;
  }

  /** The current archive's direct URL, beside the manifest. */
  get archiveUrl(): string {
    return `${this.siteUrl}${EXPORT_DIRECTORY}/${this.archiveFilename}`;
  }

  /** How many times anything has downloaded an archive from this site. */
  get archiveDownloads(): number {
    return this.requests;
  }

  /** Publishes a later export; the manifest then names its new content-addressed filename. */
  republish(archive: MeadowBundleArchive): void {
    this.archive = archive;
    this.archiveFilename = contentAddressedFilename(archive);
  }

  /** Resolves once an archive response is holding at its midpoint. */
  async transferPaused(): Promise<void> {
    if (this.releaseTransfer) return;
    await new Promise<void>(resolve => { this.pausedWaiters.push(resolve); });
  }

  /** Lets a paused archive response finish; later responses no longer pause. */
  resumeTransfer(): void {
    this.released = true;
    this.releaseTransfer?.();
    this.releaseTransfer = undefined;
  }

  /** Writes a published site's export layout to disk, as a local published-site folder. */
  static writeSiteFolder(archive: MeadowBundleArchive, directory: string): string {
    const exportDirectory = path.join(directory, ...EXPORT_DIRECTORY.split('/'));
    const archiveFilename = contentAddressedFilename(archive);
    fs.mkdirSync(exportDirectory, { recursive: true });
    fs.writeFileSync(path.join(exportDirectory, archiveFilename), archive.bytes);
    fs.writeFileSync(path.join(exportDirectory, 'sources-export-manifest.json'), manifestFor(archive, archiveFilename));
    return directory;
  }

  async close(): Promise<void> {
    this.resumeTransfer();
    this.server.closeAllConnections();
    await new Promise(resolve => this.server.close(resolve));
  }

  private manifest(): string {
    return manifestFor(this.archive, this.archiveFilename);
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const pathname = new URL(req.url ?? '/', this.siteUrl).pathname;
    if (pathname === `${this.prefix}${EXPORT_DIRECTORY}/sources-export-manifest.json`) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(this.manifest());
      return;
    }
    if (pathname !== `${this.prefix}${EXPORT_DIRECTORY}/${this.archiveFilename}`) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    this.requests += 1;
    const bytes = this.archive.bytes;
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': bytes.length });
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
