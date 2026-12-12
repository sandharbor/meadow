/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import type { ProviderSuccessorManifest } from '../../../../../contracts/types/shared/publishing-provider-host/publicationVersioning.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MAX_MANIFEST_BYTES, SOURCE_FILES_MANIFEST, validateManifest, type SourceFilesManifest } from '../sourceFilesManifest.js';

const MISSING = 'Ask the publisher to enable Source files and republish the site.';
const VERSION = /^(.+)-(v[A-Za-z0-9]{6})$/;

/** A site root always ends in a slash, including when given a published entry page. */
export function resolveMeadowBundleLocation(rawInput: string): URL {
  const input = rawInput.trim();
  if (!input) throw new Error('Enter a Meadow bundle URL or path.');
  if (/^https?:/i.test(input)) {
    const url = new URL(input);
    if (url.username || url.password) throw new Error('Remove the user name and password from the URL.');
    if (/\.zip$/i.test(url.pathname)) throw new Error('Enter the published Meadow site URL. ZIP imports are not supported.');
    url.hash = url.search = '';
    const parts = url.pathname.split('/');
    const version = parts.findIndex(part => VERSION.test(part));
    if (version >= 0) parts.splice(version + 1);
    else if (/\.html?$/i.test(parts.at(-1) ?? '')) parts.pop();
    url.pathname = parts.join('/').replace(/\/+$/, '') + '/';
    return url;
  }
  const directory = /^file:/i.test(input) ? fileURLToPath(input)
    : input === '~' || input.startsWith('~/') ? path.join(os.homedir(), input.slice(1)) : input;
  if (!path.isAbsolute(directory)) throw new Error('Enter a published Meadow site URL or an absolute path to a published site folder.');
  if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Enter a published Meadow site folder. ZIP imports are not supported.');
  return pathToFileURL(path.resolve(directory) + path.sep);
}

/** Refuse links at every level of a local export or a previously installed copy. */
export function localFile(root: string, relative: string): string {
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Source files cannot include links: ${relative}.`);
  }
  if (!fs.statSync(current).isFile()) throw new Error(`Expected a file at ${relative}.`);
  return current;
}

export async function readSiteFile(root: URL, relative: string, limit: number, received?: (length: number) => void): Promise<Buffer> {
  const url = new URL(relative.split('/').map(encodeURIComponent).join('/'), root);
  const chunks: Buffer[] = [];
  let length = 0;
  function append(chunk: Uint8Array) {
    length += chunk.byteLength;
    if (length > limit) throw new Error(`File exceeds expected size: ${relative}.`);
    chunks.push(Buffer.from(chunk));
    received?.(chunk.byteLength);
  }
  if (root.protocol === 'file:') {
    const file = localFile(fileURLToPath(root), relative);
    for await (const chunk of fs.createReadStream(file)) append(chunk as Buffer);
  } else {
    const response = await globalThis.fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(60_000) });
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} at ${url.href}.`);
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        append(value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
  }
  return Buffer.concat(chunks);
}

export async function readSourceManifest(root: URL): Promise<SourceFilesManifest> {
  let value: unknown;
  try {
    const data = await readSiteFile(root, SOURCE_FILES_MANIFEST, MAX_MANIFEST_BYTES);
    value = JSON.parse(data.toString('utf8'));
  } catch (error) {
    throw new Error(`Cannot read the source files manifest at ${new URL(SOURCE_FILES_MANIFEST, root).href}. ${MISSING} ${(error as Error).message}`);
  }
  validateManifest(value);
  return value;
}

/** Use the same address-scoped successor map as the published reader. A missing
 * map or a successor without source files must not prevent an ordinary refresh. */
export async function newerBundleInput(input: string): Promise<string | undefined> {
  let root: URL;
  try { root = resolveMeadowBundleLocation(input); }
  catch { return; } // Acquisition reports invalid inputs at the locating stage.
  try {
    const match = decodeURIComponent(root.pathname.split('/').at(-2) ?? '').match(VERSION);
    if (!match || !/^[\w.-]+$/.test(match[1])) return;
    const parent = new URL('../', root);
    const data = await readSiteFile(parent, match[1] + '-versions.json', MAX_MANIFEST_BYTES);
    const map = JSON.parse(data.toString('utf8')) as Partial<ProviderSuccessorManifest> | null;
    const next = map?.successors?.[match[2]];
    if (map?.schemaVersion !== 1 || typeof next?.versionRoot !== 'string' || !/^[\w.-]+$/.test(next.versionRoot)
      || typeof next.versionId !== 'string' || VERSION.exec(next.versionRoot)?.[2] !== next.versionId || next.versionRoot === match[0]) return;
    const target = new URL(next.versionRoot + '/', parent);
    if (root.protocol === 'file:' && fs.lstatSync(fileURLToPath(target)).isSymbolicLink()) return;
    await readSourceManifest(target);
    return target.protocol === 'file:' ? path.resolve(fileURLToPath(target)) : target.href;
  } catch { return undefined; }
}
