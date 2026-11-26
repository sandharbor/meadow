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
import LZString from 'lz-string';
import type { BundleNodeConfig } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import type { LinkResolvedInfo } from '../../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import { replaceOutsideCode } from '../html/markdown.js';
import { LINK_PATTERN } from '../html/constants.js';
import { isLinkTracked } from '../html/linkModificationService.js';
import { buildBundleNodeConfigIndex, type BundleNodeConfigIndex } from '../html/bundleNodeConfigIndex.js';
import type { PrepareScrubbedSourceResult } from '../html/types.js';
import { bundleNodeConfigToKey } from '../../../../shared/bundle-node/nodeKeys.js';
import { fileNodeNamesFor } from '../../../../shared/bundle-node/sourceFileNames.js';
import { logger, LogLevel } from '../../../../shared/utils/logging/backendLoggingUtils.js';
import { DirectoryRebuild } from '../../../../shared/utils/dirOperations.js';

export type { PrepareScrubbedSourceResult };

type LinkResolutionMap = Record<string, LinkResolvedInfo>;
type AllLinkResolutionMaps = Map<EncodedBundleNodeKey, LinkResolutionMap>;

const WIKI_LINK_OR_EMBED_PATTERN = /!?\[\[(.*?)\]\]/g;
const EXCALIDRAW_TEXT_REPLACEMENT = 'link not tracked';
const MARKDOWN_LINK_REPLACEMENT = '_link not tracked_';
export const HTML_LINK_NOT_TRACKED_REPLACEMENT = '<span class="link-not-tracked">link not tracked</span>';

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

function toPosixPath(value: string): string {
  return value.split(path.sep).join('/');
}

function relativeDirFor(relativePath: string): string {
  const dir = path.dirname(relativePath);
  return dir === '.' ? '' : toPosixPath(dir);
}

/**
 * The configured file node a source file belongs to. The configuration, not
 * the name, settles a file's type: a plain `.md` file may be a note or a
 * drawing saved as plain Markdown.
 */
function findMatchingConfig(
  configIndex: BundleNodeConfigIndex,
  relativePath: string
): BundleNodeConfig | undefined {
  const sourceGraphSubdirectory = relativeDirFor(relativePath);
  for (const { title, fileType } of fileNodeNamesFor(path.basename(relativePath))) {
    const match = configIndex.findFileExact(title, sourceGraphSubdirectory, fileType);
    if (match) return match;
  }
  return undefined;
}

function pageIdentForConfig(config: BundleNodeConfig): EncodedBundleNodeKey {
  return bundleNodeConfigToKey(config);
}

function hasOwnLinkResolution(
  linkResolutionMap: LinkResolutionMap | undefined,
  linkText: string
): boolean {
  return !!linkResolutionMap && Object.prototype.hasOwnProperty.call(linkResolutionMap, linkText);
}

function isLinkSafeForSourceScrubbing(
  linkText: string,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  linkResolutionMap?: LinkResolutionMap
): boolean {
  // A same-page link (`[[#Heading]]`) points into the page being published.
  if (linkText.startsWith('#')) {
    return true;
  }
  if (hasOwnLinkResolution(linkResolutionMap, linkText)) {
    const resolved = linkResolutionMap?.[linkText];
    if (!resolved?.link_resolved_target_path) {
      return false;
    }
  }

  return isLinkTracked(linkText, bundleNodeConfigsForLinks, linkResolutionMap);
}

/**
 * Replaces wiki-links and embeds to non-publishable pages/assets with
 * `_link not tracked_` in markdown content. Links inside fenced code blocks
 * and inline code spans are left unchanged.
 */
export function sanitizeMarkdownLinks(
  content: string,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  linkResolutionMap?: LinkResolutionMap,
  replacement: string = MARKDOWN_LINK_REPLACEMENT,
  scrubbedWikilinks?: Set<string>
): string {
  if (!content.includes('[[')) {
    return content;
  }
  return replaceOutsideCode(content, WIKI_LINK_OR_EMBED_PATTERN, (match: string, linkText: string) => {
    if (isLinkSafeForSourceScrubbing(linkText, bundleNodeConfigsForLinks, linkResolutionMap)) {
      return match;
    }
    scrubbedWikilinks?.add(linkText);
    return replacement;
  });
}

function wikiLinkTextsIn(text: string): string[] {
  if (!text.includes('[[')) return [];
  const linkTexts: string[] = [];
  const pattern = new RegExp(LINK_PATTERN.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    linkTexts.push(match[1]);
  }
  return linkTexts;
}

function hasUnsafeWikiLink(
  text: string,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  linkResolutionMap?: LinkResolutionMap
): boolean {
  if (!text.includes('[[')) return false;
  return wikiLinkTextsIn(text).some(
    linkText => !isLinkSafeForSourceScrubbing(linkText, bundleNodeConfigsForLinks, linkResolutionMap)
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceMarkdownSection(
  content: string,
  sectionTitle: string,
  transformLine: (line: string) => string | null
): string {
  const sectionPattern = new RegExp(
    `((?:^|\\n)#{1,6}\\s+${escapeRegExp(sectionTitle)}\\s*\\n)([\\s\\S]*?)(?=\\n#{1,6}\\s|\\n%%|(?![\\s\\S]))`
  );

  return content.replace(sectionPattern, (_match: string, heading: string, body: string) => {
    const transformed = body
      .split('\n')
      .map(transformLine)
      .filter((line): line is string => line !== null)
      .join('\n');
    return `${heading}${transformed}`;
  });
}

function sanitizeExcalidrawMarkdownSections(
  content: string,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  linkResolutionMap: LinkResolutionMap | undefined
): {
  content: string;
  unsafeTextElementIds: Set<string>;
  unsafeLinkedElementIds: Set<string>;
  unsafeEmbeddedFileIds: Set<string>;
} {
  const unsafeTextElementIds = new Set<string>();
  const unsafeLinkedElementIds = new Set<string>();
  const unsafeEmbeddedFileIds = new Set<string>();

  let nextContent = replaceMarkdownSection(content, 'Text Elements', (line) => {
    const match = line.match(/^(.*?)(\s+\^([A-Za-z0-9_-]+)\s*)$/);
    if (!match) return line;

    const [, text, suffix, elementId] = match;
    if (!hasUnsafeWikiLink(text, bundleNodeConfigsForLinks, linkResolutionMap)) {
      return line;
    }

    unsafeTextElementIds.add(elementId);
    return `${EXCALIDRAW_TEXT_REPLACEMENT}${suffix}`;
  });

  nextContent = replaceMarkdownSection(nextContent, 'Element Links', (line) => {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.+?)\s*$/);
    if (!match) return line;

    const [, elementId, linkText] = match;
    if (!hasUnsafeWikiLink(linkText, bundleNodeConfigsForLinks, linkResolutionMap)) {
      return line;
    }

    unsafeLinkedElementIds.add(elementId);
    return null;
  });

  nextContent = replaceMarkdownSection(nextContent, 'Embedded Files', (line) => {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.+?)\s*$/);
    if (!match) return line;

    const [, fileId, linkText] = match;
    if (!hasUnsafeWikiLink(linkText, bundleNodeConfigsForLinks, linkResolutionMap)) {
      return line;
    }

    unsafeEmbeddedFileIds.add(fileId);
    return null;
  });

  return { content: nextContent, unsafeTextElementIds, unsafeLinkedElementIds, unsafeEmbeddedFileIds };
}

function wikilinkInner(text: string): string | null {
  if (!text.includes('[[')) return null;
  const match = text.match(/\[\[(.*?)\]\]/);
  return match ? match[1].trim() : null;
}

function sanitizeExcalidrawScene(
  scene: unknown,
  unsafeTextElementIds: Set<string>,
  unsafeLinkedElementIds: Set<string>,
  unsafeEmbeddedFileIds: Set<string>,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  linkResolutionMap: LinkResolutionMap | undefined
): { scene: unknown; changed: boolean } {
  if (!scene || typeof scene !== 'object') {
    return { scene, changed: false };
  }

  const maybeScene = scene as { elements?: unknown[]; files?: Record<string, unknown> };
  if (!Array.isArray(maybeScene.elements)) {
    return { scene, changed: false };
  }

  let changed = false;
  const filteredElements: unknown[] = [];
  for (const element of maybeScene.elements) {
    if (!element || typeof element !== 'object') {
      filteredElements.push(element);
      continue;
    }
    const mutableElement = element as {
      id?: string;
      fileId?: string;
      type?: string;
      text?: string;
      originalText?: string;
      link?: string | null;
      hasTextLink?: boolean;
    };
    const elementId = mutableElement.id;

    if (mutableElement.type === 'image' && mutableElement.fileId && unsafeEmbeddedFileIds.has(mutableElement.fileId)) {
      changed = true;
      continue;
    }

    filteredElements.push(element);
    if (!elementId) continue;

    if (unsafeTextElementIds.has(elementId)) {
      if (mutableElement.type === 'text') {
        mutableElement.text = EXCALIDRAW_TEXT_REPLACEMENT;
        mutableElement.originalText = EXCALIDRAW_TEXT_REPLACEMENT;
      }
      mutableElement.link = null;
      mutableElement.hasTextLink = false;
      changed = true;
      continue;
    }

    if (unsafeLinkedElementIds.has(elementId)) {
      mutableElement.link = null;
      changed = true;
      continue;
    }

    if (typeof mutableElement.link === 'string') {
      const inner = wikilinkInner(mutableElement.link);
      if (inner && !isLinkSafeForSourceScrubbing(inner, bundleNodeConfigsForLinks, linkResolutionMap)) {
        mutableElement.link = null;
        changed = true;
      }
    }
  }

  if (filteredElements.length !== maybeScene.elements.length) {
    maybeScene.elements = filteredElements;
    changed = true;
  }
  if (maybeScene.files && typeof maybeScene.files === 'object') {
    for (const fileId of unsafeEmbeddedFileIds) {
      if (Object.prototype.hasOwnProperty.call(maybeScene.files, fileId)) {
        delete maybeScene.files[fileId];
        changed = true;
      }
    }
  }

  return { scene, changed };
}

function scrubCompressedExcalidrawBlocks(
  content: string,
  unsafeTextElementIds: Set<string>,
  unsafeLinkedElementIds: Set<string>,
  unsafeEmbeddedFileIds: Set<string>,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  linkResolutionMap: LinkResolutionMap | undefined
): string {
  return content.replace(/```compressed-json\n([\s\S]*?)\n```/g, (match: string, compressed: string) => {
    const blob = compressed.replace(/\s+/g, '');
    const json = LZString.decompressFromBase64(blob);
    if (!json) return match;

    try {
      const parsed = JSON.parse(json) as unknown;
      const scrubbed = sanitizeExcalidrawScene(
        parsed,
        unsafeTextElementIds,
        unsafeLinkedElementIds,
        unsafeEmbeddedFileIds,
        bundleNodeConfigsForLinks,
        linkResolutionMap
      );
      if (!scrubbed.changed) return match;
      return `\`\`\`compressed-json\n${LZString.compressToBase64(JSON.stringify(scrubbed.scene))}\n\`\`\``;
    } catch (error) {
      logger.warn(`Source scrubbing: failed to scrub compressed Excalidraw JSON: ${error instanceof Error ? error.message : String(error)}`);
      return match;
    }
  });
}

function scrubJsonExcalidrawBlocks(
  content: string,
  unsafeTextElementIds: Set<string>,
  unsafeLinkedElementIds: Set<string>,
  unsafeEmbeddedFileIds: Set<string>,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  linkResolutionMap: LinkResolutionMap | undefined
): string {
  return content.replace(/```json\n([\s\S]*?)\n```/g, (match: string, json: string) => {
    try {
      const parsed = JSON.parse(json) as { type?: string };
      if (parsed.type !== 'excalidraw') return match;
      const scrubbed = sanitizeExcalidrawScene(
        parsed,
        unsafeTextElementIds,
        unsafeLinkedElementIds,
        unsafeEmbeddedFileIds,
        bundleNodeConfigsForLinks,
        linkResolutionMap
      );
      if (!scrubbed.changed) return match;
      return `\`\`\`json\n${JSON.stringify(scrubbed.scene, null, 2)}\n\`\`\``;
    } catch {
      return match;
    }
  });
}

export function sanitizeExcalidrawSource(
  content: string,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  linkResolutionMap?: LinkResolutionMap,
  replacement: string = MARKDOWN_LINK_REPLACEMENT,
  scrubbedWikilinks?: Set<string>
): string {
  const {
    content: contentWithSanitizedSections,
    unsafeTextElementIds,
    unsafeLinkedElementIds,
    unsafeEmbeddedFileIds,
  } = sanitizeExcalidrawMarkdownSections(content, bundleNodeConfigsForLinks, linkResolutionMap);

  const contentWithSanitizedCompressedScene = scrubCompressedExcalidrawBlocks(
    contentWithSanitizedSections,
    unsafeTextElementIds,
    unsafeLinkedElementIds,
    unsafeEmbeddedFileIds,
    bundleNodeConfigsForLinks,
    linkResolutionMap
  );

  const contentWithSanitizedScene = scrubJsonExcalidrawBlocks(
    contentWithSanitizedCompressedScene,
    unsafeTextElementIds,
    unsafeLinkedElementIds,
    unsafeEmbeddedFileIds,
    bundleNodeConfigsForLinks,
    linkResolutionMap
  );

  return sanitizeMarkdownLinks(contentWithSanitizedScene, bundleNodeConfigsForLinks, linkResolutionMap, replacement, scrubbedWikilinks);
}

function recordOmittedFileStems(omittedFileStems: Set<string>, relativePath: string): void {
  const base = path.basename(relativePath);
  const addStem = (value: string) => {
    if (value) omittedFileStems.add(value.normalize('NFC').toLowerCase());
  };
  addStem(base);
  const ext = path.extname(base);
  if (ext) addStem(base.slice(0, -ext.length));
  for (const { title } of fileNodeNamesFor(base)) {
    addStem(title);
  }
}

/**
 * Produces the safe source directory used by generated bundle files. The output
 * contains only whitelisted pages/assets reachable in the bundle graph, and its
 * text-content files have links to non-output pages scrubbed.
 */
export function prepareScrubbedSourceDirectory(
  sourceContentDir: string,
  scrubbedContentDir: string,
  traversablePageKeys: Set<string>,
  bundleNodeConfs: Record<EncodedBundleNodeKey, BundleNodeConfig>,
  bundleNodeConfigsForLinks: BundleNodeConfig[],
  allLinkResolutionMaps?: AllLinkResolutionMaps,
  sourceMarkdownByRelPath?: ReadonlyMap<string, string>,
  preparedFileList?: ReadonlyArray<string>
): PrepareScrubbedSourceResult {
  // Rebuilt in place, so the working graph's index still recognises the
  // files that scrub to the same bytes as last time.
  const scrubbed = new DirectoryRebuild(scrubbedContentDir);
  const allConfigs = Object.values(bundleNodeConfs);
  const configIndex = buildBundleNodeConfigIndex(allConfigs);
  const debugEnabled = logger.isLevelEnabled(LogLevel.Debug);

  const scrubbedMarkdownByRelPath = new Map<string, string>();
  const keptGraphPaths = new Set<string>();
  const omittedFileStems = new Set<string>();
  const scrubbedWikilinksByPage = new Map<EncodedBundleNodeKey, Set<string>>();
  let excalidrawModified = false;

  for (const config of allConfigs) {
    if (config.bundleNodeKind !== 'folder' || config.listType !== 'whitelist') continue;
    if (!traversablePageKeys.has(bundleNodeConfigToKey(config))) continue;
    const sourceFolder = config.sourceGraphSubdirectory
      ? path.join(sourceContentDir, ...config.sourceGraphSubdirectory.split('/'))
      : sourceContentDir;
    if (!fs.existsSync(sourceFolder) || !fs.statSync(sourceFolder).isDirectory()) continue;
    const outputFolder = config.sourceGraphSubdirectory
      ? path.join(scrubbedContentDir, ...config.sourceGraphSubdirectory.split('/'))
      : scrubbedContentDir;
    scrubbed.mkdir(outputFolder);
  }

  const fileEntries = preparedFileList
    ? preparedFileList.map(entry => (path.isAbsolute(entry)
      ? { filePath: entry, relativePath: path.relative(sourceContentDir, entry) }
      : { filePath: path.join(sourceContentDir, entry), relativePath: entry }))
    : walkFilesRecursively(sourceContentDir).map(filePath => ({
      filePath,
      relativePath: path.relative(sourceContentDir, filePath),
    }));

  for (const { filePath, relativePath } of fileEntries) {
    const matchingConf = findMatchingConfig(configIndex, relativePath);
    if (!matchingConf) {
      recordOmittedFileStems(omittedFileStems, relativePath);
      if (debugEnabled) logger.debug(`Source scrubbing: skipping untracked file ${relativePath}`);
      continue;
    }

    if (matchingConf.listType !== 'whitelist') {
      recordOmittedFileStems(omittedFileStems, relativePath);
      if (debugEnabled) logger.debug(`Source scrubbing: skipping non-whitelisted file ${relativePath}`);
      continue;
    }

    const key = bundleNodeConfigToKey(matchingConf);
    if (!traversablePageKeys.has(key)) {
      recordOmittedFileStems(omittedFileStems, relativePath);
      if (debugEnabled) logger.debug(`Source scrubbing: skipping non-traversable file ${relativePath}`);
      continue;
    }

    const posixRelPath = toPosixPath(relativePath);
    keptGraphPaths.add(posixRelPath);
    const outputPath = path.join(scrubbedContentDir, relativePath);

    const fileType = matchingConf.fileType || 'md';
    if (fileType === 'md' || fileType === 'excalidraw') {
      const pageIdent = pageIdentForConfig(matchingConf);
      const linkResolutionMap = allLinkResolutionMaps?.get(pageIdent);
      const cachedContent = sourceMarkdownByRelPath?.get(posixRelPath);
      const content = cachedContent !== undefined ? cachedContent : fs.readFileSync(filePath, 'utf-8');
      const scrubbedWikilinks = new Set<string>();
      const scrubbedContent = fileType === 'excalidraw'
        ? sanitizeExcalidrawSource(content, bundleNodeConfigsForLinks, linkResolutionMap, HTML_LINK_NOT_TRACKED_REPLACEMENT, scrubbedWikilinks)
        : sanitizeMarkdownLinks(content, bundleNodeConfigsForLinks, linkResolutionMap, HTML_LINK_NOT_TRACKED_REPLACEMENT, scrubbedWikilinks);
      if (fileType === 'excalidraw' && scrubbedContent !== content) {
        excalidrawModified = true;
      }
      if (scrubbedWikilinks.size > 0) {
        scrubbedWikilinksByPage.set(pageIdent, scrubbedWikilinks);
      }
      scrubbedMarkdownByRelPath.set(posixRelPath, scrubbedContent);
      scrubbed.writeFile(outputPath, scrubbedContent);
    } else {
      scrubbed.copyFile(filePath, outputPath);
    }
  }
  scrubbed.finish();

  return {
    scrubbedMarkdownByRelPath,
    keptGraphPaths,
    omittedFileStems,
    scrubbedWikilinksByPage,
    excalidrawModified,
  };
}

import type { EncodedBundleNodeKey } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeKey.js';
