/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import path from 'node:path';

/**
 * Extension tools join the development tool directory when a directory is
 * mounted at tools/meadow-extension. Its tools.json lists each tool:
 *
 *   { "tools": [{
 *       "id": "notes",
 *       "label": "Notes",
 *       "urls": ["http://127.0.0.1:4100/notes/"],
 *       "mountedPath": "/notes/",
 *       "ensure": "ensure-notes.sh"
 *   }] }
 *
 * `urls` are candidates in order of preference; the first that answers is
 * where the tool is running. `mountedPath` is where pages on a shared origin
 * reach it. `ensure` is an executable, relative to the mounted directory,
 * that starts the tool unless it is already healthy. Launchers run it so
 * that starting any tool starts them all.
 *
 * This module has no relative imports so launchers can load it directly.
 */

export interface ExtensionTool {
  id: string;
  label: string;
  urls: string[];
  mountedPath?: string;
  /** Absolute path of the ensure executable. */
  ensure?: string;
}

const RESERVED_IDS = new Set(['dev-tools', 'e2e-reports']);
const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const EXTENSION_TOOLS_FILE = 'tools.json';

/** The mounted extension directory; MEADOW_TOOL_EXTENSIONS_DIRECTORY overrides it. */
export function extensionToolsDirectory(): string {
  return process.env.MEADOW_TOOL_EXTENSIONS_DIRECTORY
    ?? path.resolve(import.meta.dirname, '../../../tools/meadow-extension');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new globalThis.URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Read the mounted extension tools. Without a mounted directory there are none. */
export function readExtensionTools(directory: string = extensionToolsDirectory()): ExtensionTool[] {
  const file = path.join(directory, EXTENSION_TOOLS_FILE);
  if (!fs.existsSync(file)) return [];
  const invalid = (reason: string) => new Error(`${file}: ${reason}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw invalid(`not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.tools)) throw invalid('expected an object with a "tools" array');
  const seen = new Set<string>();
  return parsed.tools.map((entry: unknown, index: number): ExtensionTool => {
    const where = `tools[${index}]`;
    if (!isRecord(entry)) throw invalid(`${where} must be an object`);
    const { id, label, urls, mountedPath, ensure } = entry;
    if (typeof id !== 'string' || !ID.test(id)) throw invalid(`${where}.id must be a lowercase, hyphenated name`);
    if (RESERVED_IDS.has(id)) throw invalid(`${where}.id "${id}" is a built-in tool`);
    if (seen.has(id)) throw invalid(`${where}.id "${id}" is listed twice`);
    seen.add(id);
    if (typeof label !== 'string' || !label.trim()) throw invalid(`${where}.label must be a non-empty string`);
    if (!Array.isArray(urls) || urls.length === 0 || !urls.every(isHttpUrl)) throw invalid(`${where}.urls must list one or more http(s) URLs`);
    if (mountedPath !== undefined && (typeof mountedPath !== 'string' || !mountedPath.startsWith('/') || mountedPath.startsWith('//'))) {
      throw invalid(`${where}.mountedPath must be an absolute path such as "/${id}/"`);
    }
    let ensurePath: string | undefined;
    if (ensure !== undefined) {
      if (typeof ensure !== 'string' || !ensure || path.isAbsolute(ensure)) throw invalid(`${where}.ensure must be a path relative to ${directory}`);
      ensurePath = path.resolve(directory, ensure);
      if (path.relative(directory, ensurePath).startsWith('..')) throw invalid(`${where}.ensure must stay inside ${directory}`);
    }
    return {
      id, label, urls: urls as string[],
      ...(mountedPath !== undefined && { mountedPath }),
      ...(ensurePath !== undefined && { ensure: ensurePath }),
    };
  });
}
