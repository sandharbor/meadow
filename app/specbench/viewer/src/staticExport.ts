/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
export interface ExportResource {
  file: string; status: number; contentType: string;
  /** Large state values are references to Git blobs already included in this report. */
  gitValues?: boolean;
}
export type StateValues = Record<string, string | { blob: string }>;
export interface BrowserAppCheckpointEntry {
  packet: string;
  place?: string;
  message: string;
  hasServiceState: boolean;
}
export interface BrowserAppExport {
  /** Older exports have one entry for every run. */
  entry?: string;
  /** Each source revision has its own asset directory and service worker scope. */
  entriesByRun?: Record<string, string>;
  /** Map of `${runId}/${scenario}/${index}` -> exported checkpoint packet metadata. */
  checkpoints: Record<string, BrowserAppCheckpointEntry>;
}
export interface SpecRunExport {
  version: 1;
  /** Annotation tools are opt-in for a published demonstration, never the live viewer. */
  features?: { callouts?: boolean };
  runIds: string[];
  /** Change Sets packaged with their computed comparisons. Absent in exports that predate Change Sets. */
  changeSetIds?: string[];
  exportedAt: string;
  viewerRevision: string;
  viewerUncommitted: boolean;
  resources: Record<string, ExportResource>;
  /** File lookup tables are fetched only when a visitor opens a historical file. */
  gitFileTrees?: Record<string, string>;
  /** Bundled browser application and precompiled checkpoint packets, when included in the export. */
  browserApp?: BrowserAppExport;
}

/** Query ordering is irrelevant; escaped file paths remain a single URL segment. */
export function exportResourceKey(input: string): string {
  const url = new URL(input, 'https://meadow.invalid');
  url.searchParams.sort();
  const pathname = url.pathname.replace(/(\/keyframe-file\/)(.*)$/, (_match, prefix: string, file: string) => prefix + file.replace(/%2f/gi, '/'));
  return pathname.replace(/%[a-f0-9]{2}/gi, value => value.toUpperCase()) + url.search;
}
