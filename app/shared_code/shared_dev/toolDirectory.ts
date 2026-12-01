/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { extensionToolsDirectory, readExtensionTools } from './extensionTools.js';
import { DEV_TOOLS_ID, E2E_REPORTS_ID, type BuiltInToolId, type ToolDirectoryResponse, type ToolLink } from './toolLinks.js';

/**
 * The development tool directory: Dev Tools, the E2E report viewer, and any
 * mounted extension tools. Each tool's server answers its menu from here, so
 * every menu lists the same tools and shows which ones are running.
 */

export type Reachable = (url: string) => Promise<boolean>;

export interface ToolDirectoryOptions {
  current: BuiltInToolId;
  devToolsUrl: string;
  reportViewerUrl: string;
  extensionDirectory?: string;
  reachable?: Reachable;
}

export const NOT_RUNNING = 'Not running';

/** A tool is running when its page answers without an error. */
export async function isReachable(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const response = await globalThis.fetch(url, { redirect: 'manual', signal: globalThis.AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel();
    return response.status < 400;
  } catch {
    return false;
  }
}

export async function listTools(options: ToolDirectoryOptions): Promise<ToolDirectoryResponse> {
  const reachable = options.reachable ?? isReachable;
  const candidates: { id: string; label: string; urls: string[]; mountedPath?: string }[] = [
    { id: DEV_TOOLS_ID, label: 'Dev Tools', urls: [options.devToolsUrl] },
    { id: E2E_REPORTS_ID, label: 'E2E Reports', urls: [options.reportViewerUrl] },
    ...readExtensionTools(options.extensionDirectory ?? extensionToolsDirectory()),
  ];
  const tools = await Promise.all(candidates.map(async ({ id, label, urls, mountedPath }): Promise<ToolLink> => {
    const link: ToolLink = { id, label, current: id === options.current, ...(mountedPath !== undefined && { mountedPath }) };
    if (link.current) return link;
    for (const url of urls) {
      if (await reachable(url)) return { ...link, url };
    }
    return { ...link, unavailableReason: NOT_RUNNING };
  }));
  return { tools };
}
