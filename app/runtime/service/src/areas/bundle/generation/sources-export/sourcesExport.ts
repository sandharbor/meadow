/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import fs from 'fs';
import path from 'path';
import type { BundleNodeConfig } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import { BundleConfigPaths } from '../../../../../../../shared_code/paths/bundleConfigPaths.js';
import { replaceOutsideCode } from '../html/markdown.js';
import { TAG_BODY_PATTERN } from '../source-material/tagPages.js';
import type { LinkResolvedInfo } from '../../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import { rewriteObsidianLookupLinks, rewritePortableSourceWikilinks, rewriteResolvedSourceUrls } from '../source-material/portableSourceLinks.js';
import { fileNodeKeysByCopiedPath } from '../../../../shared/bundle-node/sourceFileNames.js';
import {
  HTML_LINK_NOT_TRACKED_REPLACEMENT,
  prepareScrubbedSourceDirectory,
  sanitizeMarkdownLinks
} from '../source-material/sourceScrubbing.js';

export { sanitizeMarkdownLinks };

const GENERATED_TAG_WIKILINK_RE = new RegExp(String.raw`\[\[(?:x-tagpages\/)?tag--[^\]|]+?\|#(${TAG_BODY_PATTERN})\]\]`, 'gu');
const MARKDOWN_LINK_NOT_TRACKED_REPLACEMENT = '_link not tracked_';

function walkFilesRecursively(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFilesRecursively(fullPath));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

export function restoreGeneratedTagWikilinks(markdown: string): string {
  if (!markdown.includes('tag--')) {
    return markdown;
  }
  return replaceOutsideCode(
    markdown,
    GENERATED_TAG_WIKILINK_RE,
    (_match: string, tagBody: string) => `#${tagBody}`
  );
}

export function restoreMarkdownLinkNotTrackedMarkers(markdown: string): string {
  if (!markdown.includes(HTML_LINK_NOT_TRACKED_REPLACEMENT)) {
    return markdown;
  }
  return markdown.split(HTML_LINK_NOT_TRACKED_REPLACEMENT).join(MARKDOWN_LINK_NOT_TRACKED_REPLACEMENT);
}

export interface PrepareSourcesExportOptions {
  scrubbedMarkdownByRelPath?: ReadonlyMap<string, string>;
  exportDirAlreadyClean?: boolean;
}

export interface SourcesExportEntry {
  relativePath: string;
  buffer: Buffer;
}

function compareRelativePathsTreeOrder(left: string, right: string): number {
  const leftParts = left.split('/');
  const rightParts = right.split('/');
  const minLen = Math.min(leftParts.length, rightParts.length);
  for (let i = 0; i < minLen; i++) {
    if (leftParts[i] !== rightParts[i]) {
      return leftParts[i].localeCompare(rightParts[i]);
    }
  }
  return leftParts.length - rightParts.length;
}

function collectSourcesExportEntries(
  scrubbedContentDir: string,
  linkResolutionMaps?: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>,
  sourceQualified = false,
  bundleNodeConfigs: BundleNodeConfig[] = [],
  options?: PrepareSourcesExportOptions,
): SourcesExportEntry[] {
  // Each file's node, by its name in the source: a drawing may be plain `.md`.
  const fileKeys = fileNodeKeysByCopiedPath(scrubbedContentDir, bundleNodeConfigs);
  const entries: SourcesExportEntry[] = [];

  for (const filePath of walkFilesRecursively(scrubbedContentDir)) {
    const relativePath = path.relative(scrubbedContentDir, filePath);
    const topDir = relativePath.split(path.sep)[0];
    if (topDir === BundleConfigPaths.TAGPAGE_SOURCE_STAGING_DIR) {
      continue;
    }

    const posixRel = relativePath.split(path.sep).join('/');
    const graphPath = relativePath.replace(/\.excalidraw\.md$/, '.excalidraw').split(path.sep).join('/');
    const resolutions = linkResolutionMaps?.get(fileKeys.get(posixRel)
      ?? serializeBundleNodeKey(fileNodeKeyFromSourceGraphPath(graphPath)));
    if (filePath.endsWith('.md') || (sourceQualified && /\.(html|svg)$/.test(filePath))) {
      const content = filePath.endsWith('.md')
        ? (options?.scrubbedMarkdownByRelPath?.get(posixRel) ?? fs.readFileSync(filePath, 'utf-8'))
        : fs.readFileSync(filePath, 'utf-8');
      const restored = restoreMarkdownLinkNotTrackedMarkers(restoreGeneratedTagWikilinks(content));
      const finalContent = sourceQualified
        ? rewriteResolvedSourceUrls(rewritePortableSourceWikilinks(restored, resolutions), relativePath, resolutions)
        : rewriteObsidianLookupLinks(restored, graphPath, relativePath, resolutions);
      entries.push({ relativePath: posixRel, buffer: Buffer.from(finalContent, 'utf-8') });
    } else {
      entries.push({ relativePath: posixRel, buffer: fs.readFileSync(filePath) });
    }
  }

  entries.sort((a, b) => compareRelativePathsTreeOrder(a.relativePath, b.relativePath));
  return entries;
}

/**
 * Prepares sorted in-memory export entries from `scrubbedContentDir` and starts
 * writing them to `exportDir` asynchronously so ZIP compression can begin
 * immediately without waiting for staging disk writes or re-walking `exportDir`.
 */
export function prepareSourcesExportEntriesAsync(
  scrubbedContentDir: string,
  exportDir: string,
  linkResolutionMaps?: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>,
  sourceQualified = false,
  bundleNodeConfigs: BundleNodeConfig[] = [],
  options?: PrepareSourcesExportOptions,
): { entries: SourcesExportEntry[]; diskWritePromise: Promise<void> } {
  const entries = collectSourcesExportEntries(
    scrubbedContentDir,
    linkResolutionMaps,
    sourceQualified,
    bundleNodeConfigs,
    options,
  );

  const diskWritePromise = (async () => {
    if (!options?.exportDirAlreadyClean && fs.existsSync(exportDir)) {
      await fs.promises.rm(exportDir, { recursive: true, force: true });
    }
    await fs.promises.mkdir(exportDir, { recursive: true });
    const dirsToCreate = new Set<string>();
    for (const entry of entries) {
      const dir = path.dirname(path.join(exportDir, ...entry.relativePath.split('/')));
      if (dir !== exportDir) dirsToCreate.add(dir);
    }
    if (dirsToCreate.size > 0) {
      await Promise.all([...dirsToCreate].map(dir => fs.promises.mkdir(dir, { recursive: true })));
    }
    await Promise.all(
      entries.map(entry => fs.promises.writeFile(
        path.join(exportDir, ...entry.relativePath.split('/')),
        entry.buffer
      ))
    );
  })();

  return { entries, diskWritePromise };
}

/**
 * Builds the Obsidian-compatible download/export directory from the already
 * scrubbed source boundary. Generated tag pages are omitted because they are
 * HTML-navigation artifacts, and generated tag wikilinks are restored to
 * normal Obsidian `#tag` text for local use. A multi-source export rewrites
 * links to unambiguous paths; otherwise only Markdown links that rely on
 * Obsidian's lookup are rewritten, so other readers find their files too.
 */
export function prepareSourcesExportFromScrubbedSourceDirectory(
  scrubbedContentDir: string,
  exportDir: string,
  linkResolutionMaps?: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>,
  sourceQualified = false,
  bundleNodeConfigs: BundleNodeConfig[] = [],
  options?: PrepareSourcesExportOptions,
): Map<string, Buffer> {
  if (!options?.exportDirAlreadyClean && fs.existsSync(exportDir)) {
    fs.rmSync(exportDir, { recursive: true, force: true });
  }
  fs.mkdirSync(exportDir, { recursive: true });
  const createdDirs = new Set<string>([exportDir]);
  const entries = collectSourcesExportEntries(
    scrubbedContentDir,
    linkResolutionMaps,
    sourceQualified,
    bundleNodeConfigs,
    options,
  );
  const exportedFiles = new Map<string, Buffer>();
  for (const entry of entries) {
    const outputPath = path.join(exportDir, ...entry.relativePath.split('/'));
    const outputDir = path.dirname(outputPath);
    if (!createdDirs.has(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
      createdDirs.add(outputDir);
    }
    fs.writeFileSync(outputPath, entry.buffer);
    exportedFiles.set(entry.relativePath, entry.buffer);
  }
  return exportedFiles;
}

/**
 * Backward-compatible wrapper for the sources export build. The sources export
 * uses the same scrubbed source stage as generated bundle files.
 */
export function prepareSourcesExportDirectory(
  trackedContentDir: string,
  _sourceContentDir: string | undefined,
  exportDir: string,
  traversablePageKeys: Set<string>,
  bundleNodeConfs: Record<string, BundleNodeConfig>,
  bundleNodeConfigsForLinks: BundleNodeConfig[]
): void {
  const scrubbedTempDir = `${exportDir}.scrubbed_tmp`;
  prepareScrubbedSourceDirectory(
    trackedContentDir,
    scrubbedTempDir,
    traversablePageKeys,
    bundleNodeConfs,
    bundleNodeConfigsForLinks
  );
  prepareSourcesExportFromScrubbedSourceDirectory(scrubbedTempDir, exportDir);
  fs.rmSync(scrubbedTempDir, { recursive: true, force: true });
}

import { serializeBundleNodeKey, fileNodeKeyFromSourceGraphPath } from '../../../../../../../shared_code/utils/bundleNodeKey.js';

import type { EncodedBundleNodeKey } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeKey.js';
