/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

/**
 * The development tool directory as each tool's menu receives it. Dev Tools
 * and the E2E report viewer are built in; extension tools are mounted
 * alongside them. This module is browser-safe: it only describes and links.
 */

export const DEV_TOOLS_ID = 'dev-tools';
export const E2E_REPORTS_ID = 'e2e-reports';
export const BUILT_IN_TOOL_IDS = [DEV_TOOLS_ID, E2E_REPORTS_ID] as const;
export type BuiltInToolId = typeof BUILT_IN_TOOL_IDS[number];

export interface ToolLink {
  id: string;
  label: string;
  /** The tool whose page is showing this menu. */
  current: boolean;
  /** Where the tool answers on this machine, when it is running. */
  url?: string;
  /**
   * The tool's path when tools share one origin, as when the report viewer
   * is mounted under a base path. Pages on that shared origin link here.
   */
  mountedPath?: string;
  /** Why the tool cannot be opened right now. */
  unavailableReason?: string;
}

export interface ToolDirectoryResponse {
  tools: ToolLink[];
}

/**
 * Where a menu item should go. A page mounted under a shared origin (its
 * `mountedBase` is set) links relatively to tools that are mounted there too,
 * so the links keep working through whichever origin served the page.
 * The current tool and unavailable tools have no destination.
 */
export function toolHref(tool: ToolLink, mountedBase: string | null | undefined): string | undefined {
  if (tool.current || tool.unavailableReason) return undefined;
  if (mountedBase && tool.mountedPath) return tool.mountedPath;
  return tool.url;
}
