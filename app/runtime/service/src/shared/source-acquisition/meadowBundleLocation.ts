/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** A problem locating the published bundle, worded for the person who supplied the input. */
export class LocationError extends Error {}

/** The published layout's Sources Export manifest, relative to a site root. */
export const SOURCES_EXPORT_MANIFEST_PATH = '_mw_assets/cust/sources-export/sources-export-manifest.json';

export type MeadowBundleLocation =
  | { kind: 'remote-site'; manifestUrl: URL }
  | { kind: 'remote-zip'; archiveUrl: URL }
  | { kind: 'local-site'; manifestPath: string }
  | { kind: 'local-zip'; archivePath: string };

/** The archive to read once any published-site manifest has been followed. */
export type MeadowBundleArchiveLocation = { kind: 'remote'; url: URL } | { kind: 'local'; path: string };

function siteManifestUrl(url: URL): URL {
  const base = new URL(url.href);
  base.search = '';
  base.hash = '';
  const segments = base.pathname.split('/');
  // A page such as index.html names its directory; any other final segment is a directory.
  if (/\.[A-Za-z0-9]+$/.test(segments[segments.length - 1] ?? '')) segments.pop();
  base.pathname = `${segments.join('/').replace(/\/+$/, '')}/`;
  return new URL(SOURCES_EXPORT_MANIFEST_PATH, base);
}

function localLocation(input: string): MeadowBundleLocation {
  const expanded = input === '~' || input.startsWith('~/') ? path.join(os.homedir(), input.slice(1)) : input;
  if (!path.isAbsolute(expanded)) throw new LocationError('Enter a full URL, or an absolute path to a ZIP archive or a published Meadow site folder.');
  let stat: fs.Stats;
  try { stat = fs.statSync(expanded); }
  catch { throw new LocationError(`Nothing exists at ${expanded}.`); }
  if (stat.isDirectory()) return { kind: 'local-site', manifestPath: path.join(expanded, ...SOURCES_EXPORT_MANIFEST_PATH.split('/')) };
  if (stat.isFile() && /\.zip$/i.test(expanded)) return { kind: 'local-zip', archivePath: expanded };
  throw new LocationError(`${expanded} is neither a ZIP archive nor a published Meadow site folder.`);
}

/** Classifies the single "Meadow bundle URL or path" input without reading the network. */
export function resolveMeadowBundleLocation(rawInput: string): MeadowBundleLocation {
  const input = rawInput.trim();
  if (!input) throw new LocationError('Enter a Meadow bundle URL or path.');
  if (/^[A-Za-z]:[\\/]/.test(input) || !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(input)) return localLocation(input);
  let url: URL;
  try { url = new URL(input); }
  catch { throw new LocationError(`${input} is not a valid URL.`); }
  if (url.protocol === 'file:') return localLocation(fileURLToPath(url));
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new LocationError(`Meadow bundles can be read from http, https, or file locations, not ${url.protocol.replace(/:$/, '')}.`);
  if (url.username || url.password) throw new LocationError('Remove the user name and password from the URL.');
  if (/\.zip$/i.test(url.pathname)) return { kind: 'remote-zip', archiveUrl: url };
  return { kind: 'remote-site', manifestUrl: siteManifestUrl(url) };
}

/** Resolves the manifest's archive filename beside the manifest; it may not name another directory. */
export function archiveFromManifest(manifestText: string, manifestLabel: string): string {
  let manifest: unknown;
  try { manifest = JSON.parse(manifestText); }
  catch { throw new LocationError(`The Sources Export manifest at ${manifestLabel} is not valid JSON.`); }
  const zipFilename = (manifest as { zipFilename?: unknown } | null)?.zipFilename;
  if (typeof zipFilename !== 'string' || !zipFilename) throw new LocationError(`The Sources Export manifest at ${manifestLabel} does not name a ZIP archive.`);
  if (!/^[^/\\]+\.zip$/i.test(zipFilename) || zipFilename === '..' || zipFilename.startsWith('.')) {
    throw new LocationError(`The Sources Export manifest at ${manifestLabel} names an archive outside its folder: ${JSON.stringify(zipFilename)}.`);
  }
  return zipFilename;
}

/** Remote manifest URLs keep any path prefix; the archive sits beside the manifest. */
export function remoteArchiveUrl(manifestUrl: URL, manifestText: string): URL {
  return new URL(archiveFromManifest(manifestText, manifestUrl.href), manifestUrl);
}

export function localArchivePath(manifestPath: string, manifestText: string): string {
  return path.join(path.dirname(manifestPath), archiveFromManifest(manifestText, manifestPath));
}
