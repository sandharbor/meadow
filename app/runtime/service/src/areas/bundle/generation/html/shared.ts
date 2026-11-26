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

import * as fs from 'fs';
import * as path from 'path';
import he from 'he';
import { Page } from './page.js';
import { EMBEDDED_FILE_EXTENSIONS, LINK_PATTERN } from './constants.js';
import { removeComments, removeFrontmatter } from './markdown.js';
import { blankOutCode } from './markdownCode.js';
import { LinkInfo, RenderContentCache } from './types.js';
import { BundleConfig } from '../../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import { HooksLoader } from '../utils/hooksLoader.js';
import { logBundleDebug, logBundleWarn } from '../../../../shared/utils/logging/bundleLogger.js';
import { logger, LogLevel } from '../../../../shared/utils/logging/backendLoggingUtils.js';
import { copyFileUnlessCurrent } from '../../../../shared/utils/dirOperations.js';

/** Ensures `dir` exists on disk, skipping `fs.existsSync`/`fs.mkdirSync` when tracked in `createdDirs`. */
export function ensureDirectoryExists(dir: string, createdDirs?: Set<string>): void {
  if (createdDirs?.has(dir)) return;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (createdDirs) {
    let current = dir;
    while (current && !createdDirs.has(current)) {
      createdDirs.add(current);
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
}

/**
 * Copies a bundle asset from `src` to `dest`, scheduling asynchronously when
 * `enqueueAssetCopy` is provided, skipping `copyFileUnlessCurrent`'s stat
 * checks when per-run `copiedAssetPaths` deduplication is active, or falling
 * back to `copyFileUnlessCurrent`.
 */
export function copyBundleAsset(
  src: string,
  dest: string,
  copiedAssetPaths?: Set<string>,
  createdDirs?: Set<string>,
  enqueueAssetCopy?: (src: string, dest: string) => void
): void {
  ensureDirectoryExists(path.dirname(dest), createdDirs);
  if (enqueueAssetCopy) {
    enqueueAssetCopy(src, dest);
  } else if (copiedAssetPaths) {
    fs.copyFileSync(src, dest);
  } else {
    copyFileUnlessCurrent(src, dest);
  }
  copiedAssetPaths?.add(dest);
}

function relPathUnderBaseDir(baseDir: string, filePath: string): string | undefined {
  const baseWithSep = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  if (filePath.startsWith(baseWithSep)) {
    const rel = filePath.slice(baseWithSep.length);
    return path.sep === '/' ? rel : rel.split(path.sep).join('/');
  }
  const rel = path.relative(baseDir, filePath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return undefined;
  return path.sep === '/' ? rel : rel.split(path.sep).join('/');
}

/**
 * A link target's Markdown as it renders (no frontmatter or comments), for
 * finding its headings, or undefined when it is not a readable Markdown file.
 */
export function readLinkedNote(
  contentDirectory: string | undefined,
  resolvedTargetPath: string | null | undefined,
  contentCache?: RenderContentCache
): string | undefined {
  if (!contentDirectory || !resolvedTargetPath || !/\.md$/i.test(resolvedTargetPath)) return undefined;
  const filePath = path.join(contentDirectory, resolvedTargetPath.replace(/^\//, ''));

  if (contentCache) {
    const cachedCleaned = contentCache.cleanedByPath.get(filePath);
    if (cachedCleaned !== undefined) return cachedCleaned;

    const relPath = relPathUnderBaseDir(contentCache.baseDir, filePath);
    const cachedRaw = relPath !== undefined ? contentCache.rawByRelPath.get(relPath) : undefined;
    const raw = cachedRaw !== undefined ? cachedRaw : readNoteFile(filePath);
    if (raw === undefined) return undefined;

    const cleaned = removeComments(removeFrontmatter(raw));
    contentCache.cleanedByPath.set(filePath, cleaned);
    return cleaned;
  }

  const raw = readNoteFile(filePath);
  if (raw === undefined) return undefined;
  return removeComments(removeFrontmatter(raw));
}

export function normalizePageTitle(
  pageTitle: string,
  bundleConfig: BundleConfig,
  bundleSlug?: string,
  normalizedTitleCache?: Map<string, string>
): string {
  if (normalizedTitleCache) {
    const cached = normalizedTitleCache.get(pageTitle);
    if (cached !== undefined) return cached;
  }

  const debugEnabled = logger.isLevelEnabled(LogLevel.Debug);
  if (debugEnabled) {
    if (bundleSlug) {
      logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Called with title: "${pageTitle}"`);
    } else {
      logger.debug(`[normalizeBundlePageTitle] Called with title: "${pageTitle}", bundleSlug: "${bundleSlug}"`);
    }
  }

  let result = pageTitle;

  // First, try to use the hook if bundleSlug is provided
  if (bundleSlug) {
    if (debugEnabled) logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Attempting to execute hook`);
    try {
      const hookResult = HooksLoader.tryExecutePageTitleNormalization(bundleSlug, pageTitle, bundleConfig);
      if (debugEnabled) logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Hook result: "${hookResult}"`);
      // If hook returned a different result, use it
      if (hookResult !== pageTitle) {
        if (debugEnabled) logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Hook transformed "${pageTitle}" -> "${hookResult}"`);
        result = hookResult;
        normalizedTitleCache?.set(pageTitle, result);
        return result;
      } else if (debugEnabled) {
        logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Hook returned same value, no transformation`);
      }
    } catch (error) {
      // Log error but continue with default logic
      logBundleWarn(bundleSlug, `Hook execution failed, falling back to default normalization logic: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else if (debugEnabled) {
    logger.debug(`[normalizeBundlePageTitle] No bundleSlug provided, skipping hook execution`);
  }

  if (debugEnabled) {
    if (bundleSlug) logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Final result: "${result}"`);
    else logger.debug(`[normalizeBundlePageTitle] Final result: "${result}"`);
  }
  normalizedTitleCache?.set(pageTitle, result);
  return result;
}

// A page is read for its own render and again for each page it links to.
// Each read is checked against the file's current stamp.
const recentNotes = new Map<string, { stamp: string; text: string }>();
const MAX_RECENT_NOTES = 5000;

/** The text of the note at `file`, or undefined when there is none. */
function readNoteFile(file: string): string | undefined {
  let stats: fs.BigIntStats;
  try {
    stats = fs.statSync(file, { bigint: true });
  } catch {
    return undefined;
  }
  const stamp = `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`;
  const recent = recentNotes.get(file);
  if (recent?.stamp === stamp) return recent.text;
  const text = fs.readFileSync(file, 'utf-8');
  recentNotes.delete(file);
  if (recentNotes.size >= MAX_RECENT_NOTES) recentNotes.delete(recentNotes.keys().next().value!);
  recentNotes.set(file, { stamp, text });
  return text;
}

export function getMdContent(
  directory: string,
  pageName: string,
  preserveFrontmatter = false,
  pathForPageName?: Map<string, string>,
  contentCache?: RenderContentCache
): string {
  let mdPath: string;

  if (pathForPageName) {
    mdPath = pathForPageName.get(pageName) || '';
  } else {
    // way slower than using the cached pathForPageName
    mdPath = Page.findFullFilesystemPath(directory, pageName);
  }

  if (!mdPath) {
    return '';
  }

  if (contentCache) {
    if (!preserveFrontmatter) {
      const cachedCleaned = contentCache.cleanedByPath.get(mdPath);
      if (cachedCleaned !== undefined) {
        return cachedCleaned.trimEnd();
      }
    }

    const relPath = relPathUnderBaseDir(contentCache.baseDir, mdPath);
    const cachedRaw = relPath !== undefined ? contentCache.rawByRelPath.get(relPath) : undefined;
    const rawContent = cachedRaw !== undefined ? cachedRaw : readNoteFile(mdPath);
    if (rawContent === undefined) {
      return '';
    }

    if (preserveFrontmatter) {
      return rawContent.trimEnd();
    }

    // The note as it is rendered: no frontmatter and no comments.
    const cleaned = removeComments(removeFrontmatter(rawContent));
    contentCache.cleanedByPath.set(mdPath, cleaned);
    return cleaned.trimEnd();
  }

  let mdContent = readNoteFile(mdPath);
  if (mdContent === undefined) {
    return '';
  }

  if (!preserveFrontmatter) {
    // The note as it is rendered: no frontmatter and no comments.
    mdContent = removeComments(removeFrontmatter(mdContent));
  }

  // Keep trailing whitespace normalization stable for transclusions and block anchors.
  return mdContent.trimEnd();
}

export function anchorNameFor(pageName: string): string {
  return pageName.toLowerCase().replace(/ /g, '-');
}

/**
 * Escapes a string so it can be used safely as the value of an HTML attribute
 * (between double quotes). Use this when building attribute values by string
 * concatenation rather than via Handlebars/marked (which escape on their own).
 *
 * Delegates to `he.escape` (Mathias Bynens' library) — the standard
 * maintained implementation. We don't roll our own.
 */
export function escapeHtmlAttribute(value: string): string {
  return he.escape(value);
}

/** Obsidian's image size: a width (`100`) or a width and height (`100x145`). */
export const IMAGE_SIZE_PATTERN = /^(\d+)(?:x(\d+))?$/;

/**
 * The style attribute for an image size. A width alone is a maximum, so the
 * image can still shrink; a width and height set both, as in Obsidian.
 */
export function imageSizeStyle(size: string | undefined): string {
  const match = size ? IMAGE_SIZE_PATTERN.exec(size) : null;
  if (!match) return '';
  return match[2] ? ` style="width: ${match[1]}px; height: ${match[2]}px"` : ` style="max-width: ${match[1]}px"`;
}

/**
 * Splits Markdown image alt text into the alt text and an Obsidian size:
 * `250` or `A meadow|80`.
 */
export function altTextAndSize(text: string): { alt: string; size?: string } {
  const match = /^(?:(.*)\|)?(\d+(?:x\d+)?)$/.exec(text);
  return match ? { alt: match[1] ?? '', size: match[2] } : { alt: text };
}

export function linkTextToLinkInfo(link: string): LinkInfo {
  // Normalize escaped pipes (\|) to regular pipes (|).
  // In markdown tables, Obsidian escapes the alias pipe as \| to avoid
  // conflicting with the table cell separator.
  link = link.replace(/\\\|/g, '|');
  const targetEnd = link.search(/[#^|]/);
  const target = targetEnd < 0 ? link : link.slice(0, targetEnd);
  const qualifier = target.indexOf('::');
  if (qualifier >= 0) {
    const filename = target.slice(0, qualifier);
    const suffix = targetEnd < 0 ? '' : link.slice(targetEnd);
    const pipe = suffix.indexOf('|');
    const alias = pipe < 0 ? undefined : suffix.slice(pipe + 1);
    const section = (pipe < 0 ? suffix : suffix.slice(0, pipe)).match(/#(.*)/)?.[1];
    return EMBEDDED_FILE_EXTENSIONS.some(ext => filename.toLowerCase().endsWith(ext))
      ? { type: 'image', filename, size: alias && IMAGE_SIZE_PATTERN.test(alias) ? alias : undefined, fragment: section }
      : { type: 'page', filename, alternative_name: alias, section };
  }
  const lowerLink = link.toLowerCase();
  // An embedded file is everything before its options after `#`.
  const [beforeAlias] = link.split('|');
  const hash = beforeAlias.indexOf('#');
  const file = hash < 0 ? beforeAlias : beforeAlias.slice(0, hash);

  // Check if it's an image, audio, video, or PDF
  if (EMBEDDED_FILE_EXTENSIONS.some(ext => file.toLowerCase().endsWith(ext))) {
    const sizeMatch = lowerLink.match(/\|(\d+(?:x\d+)?)$/);
    return {
      type: 'image',
      filename: file,
      size: sizeMatch ? sizeMatch[1] : undefined,
      ...(hash >= 0 && { fragment: beforeAlias.slice(hash + 1) }),
    };
  } else {
    // [[filename#optional section name|optional alternative name]]
    const [target, alternativeName] = link.split('|');
    // The note is everything before the first `#`; the rest is a block, a
    // heading, or a chain of headings (`Heading#Subheading`).
    const hash = target.indexOf('#');
    return {
      type: 'page',
      filename: hash < 0 ? target : target.slice(0, hash),
      alternative_name: alternativeName,
      section: hash < 0 ? undefined : target.slice(hash + 1)
    };
  }
}

/** The wikilinks in `content`, ignoring any inside code. */
export function markdownContentToLinks(content: string): Record<string, LinkInfo> {
  const links: Record<string, LinkInfo> = {};
  const scannable = blankOutCode(content);
  let match;

  // Reset the regex to start from the beginning
  LINK_PATTERN.lastIndex = 0;

  while ((match = LINK_PATTERN.exec(scannable)) !== null) {
    const link = match[1];
    links[link] = linkTextToLinkInfo(link);
  }

  return links;
}

export function markdownContentToPageLinkFilenames(content: string): string[] {
  const linkInfo = markdownContentToLinks(content);
  return Object.keys(linkInfo)
    .filter(link => linkInfo[link].type === 'page')
    .map(link => linkInfo[link].filename);
}

/**
 * Calculates the relative path from a source directory to a target directory/file.
 * 
 * @param fromDir - The directory where the source file is located (e.g., "t002/extra nested" or "")
 * @param toPath - The path to the target file (e.g., "t002/file.html" or "file.html")
 * @returns The relative path from fromDir to toPath (e.g., "../file.html" or "extra nested/file.html")
 * 
 * Examples:
 * - calculateRelativePath("", "file.html") => "file.html"
 * - calculateRelativePath("t002", "file.html") => "../file.html"
 * - calculateRelativePath("t002", "t002/file.html") => "file.html"
 * - calculateRelativePath("t002/extra nested", "t002/file.html") => "../file.html"
 * - calculateRelativePath("", "t002/extra nested/file.html") => "t002/extra nested/file.html"
 */
export function calculateRelativePath(fromDir: string, toPath: string): string {
  // Normalize paths - remove trailing slashes and handle empty strings
  const normalizedFromDir = fromDir.replace(/\/+$/, '');
  const normalizedToPath = toPath.replace(/^\/+/, '');
  
  // If fromDir is empty (root), the relative path is just the toPath
  if (!normalizedFromDir) {
    return normalizedToPath;
  }
  
  // Split into components
  const fromParts = normalizedFromDir.split('/').filter(p => p);
  const toParts = normalizedToPath.split('/').filter(p => p);
  
  // Find common prefix length
  let commonLength = 0;
  while (
    commonLength < fromParts.length && 
    commonLength < toParts.length - 1 && // -1 because last part of toPath is the filename
    fromParts[commonLength] === toParts[commonLength]
  ) {
    commonLength++;
  }
  
  // Calculate how many levels to go up from fromDir
  const upCount = fromParts.length - commonLength;
  
  // Build the relative path
  const upPath = '../'.repeat(upCount);
  const downPath = toParts.slice(commonLength).join('/');
  
  return upPath + downPath;
} 
