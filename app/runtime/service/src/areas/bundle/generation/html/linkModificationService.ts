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

import path from 'path';
import fs from 'fs';
import type { BundleNodeConfig } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import { IMAGE_SIZE_PATTERN, linkTextToLinkInfo, calculateRelativePath, escapeHtmlAttribute, readLinkedNote, copyBundleAsset } from './shared.js';
import type { LinkInfo, PageNameToPage, RenderContentCache } from './types.js';
import { BundleConfig } from '../../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import type { LinkResolvedInfo } from '../../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import { encodePathForUrl } from '../../../../../../../shared_code/utils/urlUtils.js';
import { logger, LogLevel } from '../../../../shared/utils/logging/backendLoggingUtils.js';
import { IMAGE_FILE_TYPES, MEDIA_FILE_TYPES } from './constants.js';
import { mediaFrameHtml } from './mediaPresentation.js';
import { isStandaloneMediaFileType, renderedPageFilename } from '../../../../../../../shared_code/utils/fileTypeUtils.js';
import { pageLinkFragment } from './pageAnchors.js';
import type { BundleRouteTable } from '../../../../../../../contracts/types/areas/bundle/shared-placement-generation/placementPlan.js';
import { getBundleNodeConfigIndex } from './bundleNodeConfigIndex.js';

const TRAILING_HTML_EXT_PATTERN = /\.html$/i;
const TRAILING_MD_EXT_PATTERN = /\.md$/i;

interface ResolvedTarget {
  directory: string;
  filename: string;
}

/**
 * Given a resolved link target (from the Rust working_graph's link resolution
 * map) and the directory of the page that will host the resulting HTML,
 * returns the relative `href` value the page should link to. Returns null
 * when the target isn't resolvable or isn't whitelisted on this bundle.
 *
 * Centralizes the rules — title normalization, md/html/excalidraw → .html,
 * keep-extension for images, calculate-relative + URL-encode — that the
 * bundle's page links and image embeds all share.
 *
 * `targetUrlMode` controls what URL gets built for rendered page targets:
 *   - 'rendered-page' (default): point at the rendered HTML page
 *     (`<title>.html` with normalized title). Use when building hyperlinks.
 *   - 'source-file': point at the source file (`<title>.<file_type>`).
 *     Use when the consumer needs to fetch the source — e.g. the image
 *     branch building `<img src>` URLs or `data-meadow-excalidraw-src`.
 *
 * Media page links and source-file embeds deliberately use different destinations.
 */
export function resolveTrackedLinkHref(args: {
  resolved: LinkResolvedInfo;
  hostPageDirectory: string;
  bundleNodeConfigs: BundleNodeConfig[];
  bundleConfig?: BundleConfig;
  bundleSlug?: string;
  targetUrlMode?: 'rendered-page' | 'source-file';
  routeTable?: BundleRouteTable;
  hostOutputDirectory?: string;
  mappedTitles?: ReadonlyMap<string, string>;
}): string | null {
  const { resolved, hostPageDirectory, bundleNodeConfigs, bundleConfig, bundleSlug, mappedTitles } = args;
  const targetUrlMode = args.targetUrlMode ?? 'rendered-page';
  const targetPath = resolved.link_resolved_target_path;
  if (!targetPath) return null;
  const lastSlash = targetPath.lastIndexOf('/');
  const targetFilename = lastSlash >= 0 ? targetPath.slice(lastSlash + 1) : targetPath;
  const targetDir = resolved.link_resolved_target_directory ?? '';

  const dotIdx = targetFilename.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const targetTitle = targetFilename.slice(0, dotIdx);
  const targetExt = targetFilename.slice(dotIdx + 1).toLowerCase();

  const cfg = getBundleNodeConfigIndex(bundleNodeConfigs).findFileExact(targetTitle, targetDir, targetExt);
  if (!cfg || cfg.listType !== 'whitelist') return null;

  if (targetUrlMode === 'rendered-page' && args.routeTable?.has(cfg.bundleNodeId)) {
    return encodePathForUrl(calculateRelativePath(args.hostOutputDirectory ?? hostPageDirectory, args.routeTable.get(cfg.bundleNodeId)!));
  }

  let urlFilename: string;
  if (targetUrlMode === 'rendered-page' && (targetExt === 'md' || targetExt === 'html' || targetExt === 'excalidraw' || targetExt === 'pdf' || isStandaloneMediaFileType(targetExt))) {
    const normalizedTitle = bundleConfig && bundleSlug
      ? mappedTitles?.get(cfg.bundleNodeId) ?? targetTitle
      : targetTitle;
    urlFilename = renderedPageFilename(normalizedTitle, targetExt);
  } else {
    urlFilename = targetFilename;
  }
  const targetForUrl = targetDir ? `${targetDir}/${urlFilename}` : urlFilename;
  return encodePathForUrl(calculateRelativePath(args.hostOutputDirectory ?? hostPageDirectory, targetForUrl));
}

/**
 * For a given Excalidraw drawing's resolution map, computes:
 *   - `tracked`: a `linkText → { href, normalizedText }` record. `href` is
 *     relative to the page that hosts the drawing (an embedding page or the
 *     standalone Excalidraw page itself); `normalizedText` is the resolved
 *     target's title after the file path hook runs, so the client can update
 *     the in-drawing label to match the rendered page name. `normalizedText`
 *     is omitted when the wikilink uses an alias (the alias should win) or
 *     when the title hasn't changed.
 *   - `untracked`: link texts whose target resolves but isn't whitelisted on
 *     this bundle. The client renderer replaces the rendered text of these
 *     elements with "link not tracked" so readers see the same affordance
 *     they get on regular pages.
 */
export interface ExcalidrawTrackedLink {
  href: string;
  normalizedText?: string;
}

export interface ExcalidrawEmbeddedFileData {
  tracked: Record<string, string>;
  untracked: string[];
}

export interface MediaEmbedOptions {
  enableEmbeddedLinks?: boolean;
  enableFullscreenButton?: boolean;
  enableOpenDedicatedPage?: boolean;
}

const EXCALIDRAW_EMBEDDED_FILE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp']);

function resolvedTargetExtension(resolved: LinkResolvedInfo): string | null {
  const targetPath = resolved.link_resolved_target_path;
  if (!targetPath) return null;
  const lastSlash = targetPath.lastIndexOf('/');
  const targetFilename = lastSlash >= 0 ? targetPath.slice(lastSlash + 1) : targetPath;
  const dotIdx = targetFilename.lastIndexOf('.');
  return dotIdx > 0 ? targetFilename.slice(dotIdx + 1).toLowerCase() : null;
}

function isEmbeddedExcalidrawFileTarget(resolved: LinkResolvedInfo): boolean {
  const ext = resolvedTargetExtension(resolved);
  return !!ext && EXCALIDRAW_EMBEDDED_FILE_EXTENSIONS.has(ext);
}

function isResolvedImageLikeTarget(resolved: LinkResolvedInfo | undefined): boolean {
  const ext = resolved ? resolvedTargetExtension(resolved) : null;
  return !!ext && ((IMAGE_FILE_TYPES as readonly string[]).includes(ext) || MEDIA_FILE_TYPES.includes(ext));
}

/**
 * The attributes the client renderer (meadow-pdf.js) reads to show a PDF with
 * pdf.js: the file, the page to open at, and where the PDF's links go. Each
 * link is keyed by the URI the PDF holds; tracked ones carry their href in the
 * bundle and untracked ones show as not tracked.
 */
export function pdfViewerAttributes(src: string, links?: { tracked: Record<string, ExcalidrawTrackedLink>; untracked: string[] }, page?: number): string {
  const pageAttr = page && page > 1 ? ` data-meadow-pdf-page="${page}"` : '';
  const linksAttr = links && Object.keys(links.tracked).length > 0
    ? ` data-meadow-pdf-links="${escapeHtmlAttribute(JSON.stringify(links.tracked))}"`
    : '';
  const untrackedAttr = links && links.untracked.length > 0
    ? ` data-meadow-pdf-untracked-links="${escapeHtmlAttribute(JSON.stringify(links.untracked))}"`
    : '';
  const linksEnabledAttr = links ? ' data-meadow-pdf-links-enabled="true"' : '';
  return ` data-meadow-pdf-src="${src}"${pageAttr}${linksEnabledAttr}${linksAttr}${untrackedAttr}`;
}

/**
 * A viewer for an embedded PDF. The PDF's `page=` option opens it at that
 * page and `height=` sets the viewer's height in pixels, as in Obsidian. By
 * default its links work and an icon opens the PDF's own page; a Meadow
 * container directive can turn either off or add a fullscreen button.
 */
export function pdfEmbedHtml(args: {
  fileName: string;
  src: string;
  pageHref: string | null;
  fragment?: string;
  links: { tracked: Record<string, ExcalidrawTrackedLink>; untracked: string[] };
  mediaEmbedOptions?: MediaEmbedOptions;
}): string {
  const embedOptions = {
    enableEmbeddedLinks: true,
    enableFullscreenButton: false,
    enableOpenDedicatedPage: true,
    ...args.mediaEmbedOptions,
  };
  const options = new URLSearchParams(args.fragment ?? '');
  const height = Number(options.get('height'));
  const page = Math.floor(Number(options.get('page')));
  const title = args.fileName.replace(/\.pdf$/i, '');
  const titleAttr = escapeHtmlAttribute(`Open ${title}`);
  const viewerHtml = `<span class="meadow-pdf-embed"${pdfViewerAttributes(args.src, embedOptions.enableEmbeddedLinks ? args.links : undefined, page)} title="${escapeHtmlAttribute(title)}"><span class="meadow-pdf-loading">Loading PDF…</span></span>`;
  const fullscreenClass = embedOptions.enableFullscreenButton ? ' meadow-pdf-can-fullscreen' : '';
  const fullscreenButton = embedOptions.enableFullscreenButton
    ? '<button type="button" class="meadow-pdf-fullscreen-btn" aria-label="Open PDF fullscreen" title="Open fullscreen">⛶</button>'
    : '';
  const openHtml = embedOptions.enableOpenDedicatedPage && args.pageHref
    ? `<a class="meadow-pdf-open-icon meadow-pdf-open-link" href="${args.pageHref}" title="${titleAttr}" aria-label="${titleAttr}">⤢</a>`
    : '';
  return `<span class="meadow-pdf-embed-frame${fullscreenClass}" style="height: ${height > 0 ? height : 600}px">${viewerHtml}${fullscreenButton}${openHtml}</span>`;
}

/**
 * The HTML for an embedded PDF found at `pdfPath` in the source graph: its
 * viewer, with the links the working graph resolved inside it.
 */
export function resolvedPdfEmbedHtml(args: {
  pdfPath: string;
  src: string;
  fragment?: string;
  mediaEmbedOptions?: MediaEmbedOptions;
  hostPageDirectory: string;
  hostOutputDirectory?: string;
  bundleNodeConfigs: BundleNodeConfig[];
  allLinkResolutionMaps: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>> | undefined;
  bundleConfig?: BundleConfig;
  bundleSlug?: string;
  routeTable?: BundleRouteTable;
  mappedTitles?: ReadonlyMap<string, string>;
}): string {
  const lastSlash = args.pdfPath.lastIndexOf('/');
  const directory = lastSlash >= 0 ? args.pdfPath.slice(0, lastSlash) : '';
  const fileName = args.pdfPath.slice(lastSlash + 1);
  const shared = {
    hostPageDirectory: args.hostPageDirectory,
    hostOutputDirectory: args.hostOutputDirectory,
    bundleNodeConfigs: args.bundleNodeConfigs,
    bundleConfig: args.bundleConfig,
    bundleSlug: args.bundleSlug,
    routeTable: args.routeTable,
    mappedTitles: args.mappedTitles,
  };
  return pdfEmbedHtml({
    fileName,
    src: args.src,
    pageHref: resolveTrackedLinkHref({
      ...shared,
      resolved: { link_resolved_target_path: args.pdfPath, link_resolved_target_directory: directory },
    }),
    fragment: args.fragment,
    links: buildExcalidrawClientLinkData({
      ...shared,
      excalidrawPageIdent: makeBundleNodeKey(fileName.replace(/\.pdf$/i, ''), 'pdf', directory),
      allLinkResolutionMaps: args.allLinkResolutionMaps,
    }),
    mediaEmbedOptions: args.mediaEmbedOptions,
  });
}

export function isImageLikeWikiLink(
  linkText: string,
  linkResolutionMap?: Record<string, LinkResolvedInfo>
): boolean {
  const linkInfo = linkTextToLinkInfo(linkText);
  return linkInfo.type === 'image' || isResolvedImageLikeTarget(linkResolutionMap?.[linkText]);
}

function linkInfoWithResolvedTargetType(
  linkText: string,
  linkResolutionMap?: Record<string, LinkResolvedInfo>
): LinkInfo {
  const linkInfo = linkTextToLinkInfo(linkText);
  if (linkInfo.type === 'page' && isResolvedImageLikeTarget(linkResolutionMap?.[linkText])) {
    return {
      type: 'image',
      filename: linkInfo.filename,
      size: linkInfo.alternative_name && IMAGE_SIZE_PATTERN.test(linkInfo.alternative_name)
        ? linkInfo.alternative_name
        : undefined,
    };
  }
  return linkInfo;
}

export function buildExcalidrawClientLinkData(args: {
  excalidrawPageIdent: EncodedBundleNodeKey;
  hostPageDirectory: string; // directory of the page rendering the drawing's HTML
  bundleNodeConfigs: BundleNodeConfig[];
  allLinkResolutionMaps: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>> | undefined;
  bundleConfig?: BundleConfig;
  bundleSlug?: string;
  routeTable?: BundleRouteTable;
  hostOutputDirectory?: string;
  mappedTitles?: ReadonlyMap<string, string>;
}): { tracked: Record<string, ExcalidrawTrackedLink>; untracked: string[] } {
  const { excalidrawPageIdent, hostPageDirectory, bundleNodeConfigs, allLinkResolutionMaps, bundleConfig, bundleSlug, mappedTitles } = args;
  const tracked: Record<string, ExcalidrawTrackedLink> = {};
  const untracked: string[] = [];
  if (!allLinkResolutionMaps) return { tracked, untracked };
  const map = allLinkResolutionMaps.get(excalidrawPageIdent);
  if (!map) return { tracked, untracked };

  // Iterate in a stable order so the JSON serialised onto the page is
  // deterministic. The upstream working_graph map comes from a Rust HashMap
  // whose iteration order isn't guaranteed; without sorting, identical input
  // produces different `data-meadow-excalidraw-links` strings between runs.
  for (const linkText of Object.keys(map).sort()) {
    const resolved = map[linkText];
    const href = resolveTrackedLinkHref({
      resolved,
      hostPageDirectory,
      bundleNodeConfigs,
      bundleConfig,
      bundleSlug,
      routeTable: args.routeTable,
      hostOutputDirectory: args.hostOutputDirectory,
      mappedTitles,
    });
    if (href) {
      const entry: ExcalidrawTrackedLink = { href };
      // Aliased wikilinks (`[[Page|alias]]`) keep the alias as the rendered
      // text — only rewrite the label when there's no alias and the hook
      // actually changed the page title.
      const hasAlias = linkText.includes('|');
      if (!hasAlias && bundleConfig && bundleSlug && resolved.link_resolved_target_path) {
        const targetPath = resolved.link_resolved_target_path;
        const lastSlash = targetPath.lastIndexOf('/');
        const targetFilename = lastSlash >= 0 ? targetPath.slice(lastSlash + 1) : targetPath;
        const dotIdx = targetFilename.lastIndexOf('.');
        if (dotIdx > 0) {
          const targetTitle = targetFilename.slice(0, dotIdx);
          const target = getBundleNodeConfigIndex(bundleNodeConfigs).findFileExact(
            targetTitle, resolved.link_resolved_target_directory ?? '', targetFilename.slice(dotIdx + 1).toLowerCase(),
          );
          const normalizedTitle = target ? mappedTitles?.get(target.bundleNodeId) ?? targetTitle : targetTitle;
          if (normalizedTitle !== targetTitle) {
            entry.normalizedText = normalizedTitle;
          }
        }
      }
      tracked[linkText] = entry;
    } else if (resolved.link_resolved_target_path) {
      // The link resolved to a real source file but it isn't whitelisted on
      // this bundle — surface that to the reader instead of rendering the
      // page's title as plain text.
      untracked.push(linkText);
    }
  }
  return { tracked, untracked };
}

export function buildExcalidrawClientEmbeddedFileData(args: {
  excalidrawPageIdent: EncodedBundleNodeKey;
  hostPageDirectory: string; // directory of the page rendering the drawing's HTML
  bundleNodeConfigs: BundleNodeConfig[];
  allLinkResolutionMaps: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>> | undefined;
}): ExcalidrawEmbeddedFileData {
  const { excalidrawPageIdent, hostPageDirectory, bundleNodeConfigs, allLinkResolutionMaps } = args;
  const tracked: Record<string, string> = {};
  const untracked: string[] = [];
  if (!allLinkResolutionMaps) return { tracked, untracked };
  const map = allLinkResolutionMaps.get(excalidrawPageIdent);
  if (!map) return { tracked, untracked };

  for (const linkText of Object.keys(map).sort()) {
    const resolved = map[linkText];
    if (!isEmbeddedExcalidrawFileTarget(resolved)) continue;

    const href = resolveTrackedLinkHref({
      resolved,
      hostPageDirectory,
      bundleNodeConfigs,
      targetUrlMode: 'source-file',
    });
    if (href) {
      tracked[linkText] = href;
    } else if (resolved.link_resolved_target_path) {
      untracked.push(linkText);
    }
  }
  return { tracked, untracked };
}

export function copyExcalidrawEmbeddedFiles(args: {
  excalidrawPageIdent: EncodedBundleNodeKey;
  contentDir: string;
  outputDir: string;
  bundleNodeConfigs: BundleNodeConfig[];
  allLinkResolutionMaps: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>> | undefined;
  copiedAssetPaths?: Set<string>;
  createdDirs?: Set<string>;
  enqueueAssetCopy?: (src: string, dest: string) => void;
}): void {
  const { excalidrawPageIdent, contentDir, outputDir, bundleNodeConfigs, allLinkResolutionMaps, copiedAssetPaths, createdDirs, enqueueAssetCopy } = args;
  if (!allLinkResolutionMaps) return;
  const map = allLinkResolutionMaps.get(excalidrawPageIdent);
  if (!map) return;

  for (const linkText of Object.keys(map).sort()) {
    const resolved = map[linkText];
    if (!isEmbeddedExcalidrawFileTarget(resolved)) continue;
    const href = resolveTrackedLinkHref({
      resolved,
      hostPageDirectory: '',
      bundleNodeConfigs,
      targetUrlMode: 'source-file',
    });
    if (!href || !resolved.link_resolved_target_path) continue;

    const targetPath = path.join(outputDir, resolved.link_resolved_target_path);
    if (copiedAssetPaths?.has(targetPath)) continue;

    const sourcePath = path.join(contentDir, resolved.link_resolved_target_path);
    if (!fs.existsSync(sourcePath)) {
      logger.warn(`Excalidraw embedded file not found: ${sourcePath}`);
      continue;
    }

    copyBundleAsset(sourcePath, targetPath, copiedAssetPaths, createdDirs, enqueueAssetCopy);
  }
}

function embeddedFileAttrs(data: ExcalidrawEmbeddedFileData): string {
  const filesAttr = Object.keys(data.tracked).length > 0
    ? ` data-meadow-excalidraw-files="${escapeHtmlAttribute(JSON.stringify(data.tracked))}"`
    : '';
  const untrackedFilesAttr = data.untracked.length > 0
    ? ` data-meadow-excalidraw-untracked-files="${escapeHtmlAttribute(JSON.stringify(data.untracked))}"`
    : '';
  return filesAttr + untrackedFilesAttr;
}

/**
 * Extracts the resolved target directory and filename from the link resolution map.
 * Falls back to parsing the original filename if no resolution is available.
 */
function resolveTarget(
  linkText: string,
  originalFilename: string,
  linkResolutionMap: Record<string, LinkResolvedInfo> | undefined,
  extensionToStrip?: string
): ResolvedTarget {
  const resolvedInfo = linkResolutionMap?.[linkText];
  const directory = resolvedInfo?.link_resolved_target_directory ?? '';
  
  let filename = originalFilename;
  if (resolvedInfo?.link_resolved_target_path) {
    const pathParts = resolvedInfo.link_resolved_target_path.split('/');
    filename = pathParts[pathParts.length - 1];
  } else if (originalFilename.includes('/')) {
    // Fallback: extract filename from original if it includes a path
    const pathParts = originalFilename.split('/');
    filename = pathParts[pathParts.length - 1];
  }
  
  if (extensionToStrip) {
    filename = filename.replace(new RegExp(`\\.${extensionToStrip}$`), '');
  }
  
  return { directory, filename };
}

/**
 * Checks whether a wiki-link target (page or image) resolves to a whitelisted/publishable page.
 * Reusable outside of HTML rendering (e.g. sources export sanitisation).
 */
export function isLinkTracked(
  linkText: string,
  bundleNodeConfigs: BundleNodeConfig[],
  linkResolutionMap?: Record<string, LinkResolvedInfo>
): boolean {
  // An explicit unresolved result must never fall back to a namesake elsewhere.
  if (linkResolutionMap?.[linkText] && !linkResolutionMap[linkText].link_resolved_target_path) return false;
  const linkInfo = linkInfoWithResolvedTargetType(linkText, linkResolutionMap);
  const configIndex = getBundleNodeConfigIndex(bundleNodeConfigs);

  if (linkInfo.type === 'image') {
    const originalImageFilename = linkInfo.filename;
    const { directory: imageSourceDir, filename: imageName } = resolveTarget(
      linkText, originalImageFilename, linkResolutionMap
    );
    const imageNameWithoutExt = imageName.replace(/\.[^.]+$/, '');
    const imageExt = imageName.replace(/^.*\./, '');
    let imageConfig = configIndex.findFileExact(imageNameWithoutExt, imageSourceDir || '', imageExt);

    // Fallback: if no match found and the link had an explicit path but
    // resolveTarget couldn't determine the directory (no linkResolutionMap),
    // extract the directory from the original path and retry.
    if (!imageConfig && !imageSourceDir && originalImageFilename.includes('/')) {
      const lastSlash = originalImageFilename.lastIndexOf('/');
      const explicitDir = originalImageFilename.substring(0, lastSlash);
      imageConfig = configIndex.findFileExact(imageNameWithoutExt, explicitDir, imageExt);
    }

    // Fallback: if still no match and the original link had no explicit path,
    // try matching by title alone (the image may live in a subdirectory).
    // Mirrors the page-link fallback logic.
    if (!imageConfig && !linkResolutionMap?.[linkText] && !originalImageFilename.includes('/')) {
      imageConfig = configIndex.findFileByTitleAndType(imageNameWithoutExt, imageExt);
    }

    return imageConfig?.listType === 'whitelist';
  }

  if (linkInfo.type === 'page') {
    const originalLinkFilename = linkInfo.filename;
    const { directory: targetPageDirectory, filename: resolvedFilename } = resolveTarget(
      linkText, originalLinkFilename, linkResolutionMap
    );
    const resolvedExtension = resolvedFilename.includes('.')
      ? resolvedFilename.slice(resolvedFilename.lastIndexOf('.') + 1).toLowerCase()
      : 'md';
    const targetFileType = resolvedExtension === 'html' ? 'html' : 'md';
    const resolvedTitle = resolvedFilename.replace(
      targetFileType === 'html' ? TRAILING_HTML_EXT_PATTERN : TRAILING_MD_EXT_PATTERN,
      ''
    );

    let linkConfig = configIndex.findFileExact(resolvedTitle, targetPageDirectory, targetFileType);

    const linkHasExplicitPath = originalLinkFilename.includes('/');

    // Fallback: if the link had an explicit path but resolveTarget couldn't
    // determine the directory (no linkResolutionMap), extract the directory
    // from the original path and retry.
    if (!linkConfig && linkHasExplicitPath && !targetPageDirectory) {
      const lastSlash = originalLinkFilename.lastIndexOf('/');
      const explicitDir = originalLinkFilename.substring(0, lastSlash);
      linkConfig = configIndex.findFileExact(resolvedTitle, explicitDir, targetFileType);
    }

    // Fallback: title-only lookup when no explicit path was given (the page
    // may live in a subdirectory).
    if (!linkConfig && !linkResolutionMap?.[linkText] && !linkHasExplicitPath) {
      linkConfig = configIndex.findFileByTitleAndType(resolvedTitle, targetFileType);
    }

    return linkConfig?.listType === 'whitelist';
  }

  return false;
}

export interface LinkOrImageHtmlOptions {
  pageNameToPage?: PageNameToPage;
  bundleConfig?: BundleConfig;
  bundleSlug?: string;
  directory?: string;
  baseContentDirectory?: string;  // Base source-content directory for image lookups
  outputFolder?: string;
  baseOutputFolder?: string;  // Base generated HTML directory for image output
  processingMode?: 'each-page' | 'single-page';
  skipUninterestingLeafPages?: boolean;
  highlightDoNotLinkPageName?: string;
  currentPageDirectory?: string;  // The directory of the current page being rendered
  linkResolutionMap?: Record<string, LinkResolvedInfo>;  // Pre-computed link resolution map
  allLinkResolutionMaps?: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>;
  mediaEmbedOptions?: MediaEmbedOptions;
  routeTable?: BundleRouteTable;
  currentOutputDirectory?: string;
  /** False for a wikilink written without `!`, which shows as a link. */
  embed?: boolean;
  mappedTitles?: ReadonlyMap<string, string>;
  contentCache?: RenderContentCache;
  copiedAssetPaths?: Set<string>;
  createdDirs?: Set<string>;
  enqueueAssetCopy?: (src: string, dest: string) => void;
}

export function linkOrImageHtml(
  linkText: string,
  bundleNodeConfigs: BundleNodeConfig[],
  options: LinkOrImageHtmlOptions = {}
): string {
  const {
    pageNameToPage,
    bundleConfig,
    bundleSlug,
    directory,
    baseContentDirectory,
    outputFolder,
    baseOutputFolder,
    processingMode = 'each-page',
    skipUninterestingLeafPages = false,
    highlightDoNotLinkPageName,
    currentPageDirectory = '',
    linkResolutionMap,
    allLinkResolutionMaps,
    mediaEmbedOptions,
    routeTable,
    currentOutputDirectory = currentPageDirectory,
    embed = true,
    mappedTitles,
    contentCache,
    copiedAssetPaths,
    createdDirs,
    enqueueAssetCopy,
  } = options;

  const linkInfo = linkInfoWithResolvedTargetType(linkText, linkResolutionMap);
  const configIndex = getBundleNodeConfigIndex(bundleNodeConfigs);
  const debugEnabled = logger.isLevelEnabled(LogLevel.Debug);

  if (linkInfo.type === 'image') {
    const originalImageFilename = linkInfo.filename;
    const sizeConstraint = linkInfo.size;
    // Drawings and SVG frames take the width; their height follows the drawing.
    const frameWidth = sizeConstraint?.split('x')[0];

    const { directory: imageSourceDir, filename: imageName } = resolveTarget(
      linkText, originalImageFilename, linkResolutionMap
    );

    // Check if the image is blacklisted before copying/rendering it
    if (!isLinkTracked(linkText, bundleNodeConfigs, linkResolutionMap)) {
      return '<span class="link-not-tracked">link not tracked</span>';
    }

    // Use baseContentDirectory for image source lookups (images are relative to content root)
    // Use baseOutputFolder for image output (images go to their subdirectory in preview root)
    const contentDir = baseContentDirectory || directory;
    const outputDir = baseOutputFolder || outputFolder;

    const lowerImageName = imageName.toLowerCase();
    const isExcalidraw = lowerImageName.endsWith('.excalidraw');
    const isSvg = lowerImageName.endsWith('.svg');

    if (contentDir && outputDir) {
      // Determine output path - images go in their subdirectory relative to the preview root
      const imageOutputDir = imageSourceDir
        ? path.join(outputDir, imageSourceDir)
        : outputDir;
      const imageDest = path.join(imageOutputDir, imageName);
      const effectiveDest = isExcalidraw ? `${imageDest}.md` : imageDest;

      if (!copiedAssetPaths?.has(effectiveDest)) {
        const imageSrc = imageSourceDir
          ? path.join(contentDir, imageSourceDir, imageName)
          : path.join(contentDir, imageName);

        if (isExcalidraw) {
          const drawingName = { bundleNodeName: imageName.replace(/\.excalidraw$/i, ''), fileType: 'excalidraw' };
          const excalidrawMdSrc = path.join(path.dirname(imageSrc),
            sourceFilenameIn(path.dirname(imageSrc), drawingName) ?? `${imageName}.md`);
          if (fs.existsSync(excalidrawMdSrc)) {
            copyBundleAsset(excalidrawMdSrc, effectiveDest, copiedAssetPaths, createdDirs, enqueueAssetCopy);
            if (debugEnabled) logger.debug(`Copied excalidraw source: ${imageName}.md to ${imageOutputDir}`);
          } else {
            logger.warn(`Excalidraw source not found: ${excalidrawMdSrc}`);
          }
        } else if (fs.existsSync(imageSrc)) {
          // Preserve link-rewritten SVGs already written by the asset pass.
          if (!isSvg || !fs.existsSync(imageDest)) {
            copyBundleAsset(imageSrc, imageDest, copiedAssetPaths, createdDirs, enqueueAssetCopy);
          } else {
            copiedAssetPaths?.add(effectiveDest);
          }
          if (debugEnabled) logger.debug(`Copied image: ${imageName} to ${imageOutputDir}`);
        } else {
          logger.warn(`Image not found: ${imageSrc}`);
        }
      }
    }

    // The image branch wants the URL of the source file itself (e.g.,
    // `meadow.png`, or `<name>.excalidraw` so the Excalidraw branch below
    // can append `.md` to point at the source markdown). Use the helper in
    // 'source-file' mode so md/excalidraw don't get rewritten to `.html`.
    const resolvedImageInfo = linkResolutionMap?.[linkText];
    let encodedImagePath: string | null = null;
    if (resolvedImageInfo) {
      encodedImagePath = resolveTrackedLinkHref({
        resolved: resolvedImageInfo,
        hostPageDirectory: currentOutputDirectory,
        bundleNodeConfigs,
        bundleConfig,
        bundleSlug,
        targetUrlMode: 'source-file',
        mappedTitles,
      });
    }
    if (encodedImagePath === null) {
      const imageTargetPath = imageSourceDir
        ? `${imageSourceDir}/${imageName}`
        : imageName;
      encodedImagePath = encodePathForUrl(calculateRelativePath(currentOutputDirectory, imageTargetPath));
    }

    // The standalone Excalidraw page lives at its planned route, named from
    // the mapped title, independently of the source asset.
    const drawingTitle = isExcalidraw ? imageName.replace(/\.excalidraw$/i, '') : '';
    const drawing = isExcalidraw
      ? getBundleNodeConfigIndex(bundleNodeConfigs).findFileExact(drawingTitle, imageSourceDir, 'excalidraw')
      : undefined;
    const drawingHtmlName = drawing ? mappedTitles?.get(drawing.bundleNodeId) ?? drawingTitle : drawingTitle;
    const drawingPageHref = () => resolveTrackedLinkHref({
      resolved: {
        link_resolved_target_path: imageSourceDir ? `${imageSourceDir}/${imageName}` : imageName,
        link_resolved_target_directory: imageSourceDir,
      },
      hostPageDirectory: currentPageDirectory, hostOutputDirectory: currentOutputDirectory,
      bundleNodeConfigs, bundleConfig, bundleSlug, routeTable, mappedTitles,
    }) ?? encodePathForUrl(calculateRelativePath(currentOutputDirectory,
      path.posix.join(imageSourceDir || '', renderedPageFilename(drawingHtmlName, 'excalidraw'))));

    // A wikilink without `!` opens the dedicated page for included media.
    if (!embed) {
      const [target, ...alias] = linkText.replace(/\\\|/g, '|').split('|');
      const text = alias.length > 0 ? alias.join('|') : target.slice(target.lastIndexOf('/') + 1).split('#')[0];
      const mediaPath = imageSourceDir ? `${imageSourceDir}/${imageName}` : imageName;
      const href = isExcalidraw ? drawingPageHref() : resolveTrackedLinkHref({
        resolved: { link_resolved_target_path: mediaPath, link_resolved_target_directory: imageSourceDir },
        hostPageDirectory: currentPageDirectory, hostOutputDirectory: currentOutputDirectory,
        bundleNodeConfigs, bundleConfig, bundleSlug, routeTable, mappedTitles,
      }) ?? encodedImagePath;
      return `<a href="${href}">${escapeHtmlAttribute(text)}</a>`;
    }

    if (isExcalidraw) {
      // Embed: an anchor link to the standalone HTML page, with a placeholder
      // container that the client renderer (meadow-excalidraw.js) fills with
      // the rendered SVG by fetching the source `.excalidraw.md` and handing
      // its scene to Excalidraw's own exportToSvg.
      //
      // Deliberately omit `data-meadow-excalidraw-links` here: when a drawing
      // is embedded in another page, clicking anywhere on it (including a
      // pinned wikilink inside the scene) should take the reader to the
      // standalone page — that's where in-drawing links are interactive. The
      // outer `<a class="meadow-excalidraw-embed-link">` gets all the clicks
      // because Excalidraw's exportToSvg only wraps elements in `<a>` when
      // `element.link` is set, and the init script only sets `link` from
      // entries in the link map.
      const embedOptions = {
        enableEmbeddedLinks: false,
        enableFullscreenButton: false,
        enableOpenDedicatedPage: true,
        ...mediaEmbedOptions,
      };
      const styleAttr = frameWidth ? ` style="max-width: ${frameWidth}px"` : '';
      const pageHref = drawingPageHref();
      const mdSrc = `${encodedImagePath}.md`;
      const titleAttr = escapeHtmlAttribute(`Open ${drawingHtmlName}`);
      const excalidrawPageIdent = makeBundleNodeKey(drawingTitle, 'excalidraw', imageSourceDir);
      const fileAttrs = embeddedFileAttrs(buildExcalidrawClientEmbeddedFileData({
        excalidrawPageIdent,
        hostPageDirectory: currentOutputDirectory,
        bundleNodeConfigs,
        allLinkResolutionMaps,
      }));
      if (contentDir && outputDir) {
        copyExcalidrawEmbeddedFiles({
          excalidrawPageIdent,
          contentDir,
          outputDir,
          bundleNodeConfigs,
          allLinkResolutionMaps,
          copiedAssetPaths,
          createdDirs,
          enqueueAssetCopy,
        });
      }

      if (!embedOptions.enableEmbeddedLinks &&
          !embedOptions.enableFullscreenButton &&
          embedOptions.enableOpenDedicatedPage) {
        return `<a class="meadow-excalidraw-embed-link" href="${pageHref}"${styleAttr} title="${titleAttr}"><span class="meadow-excalidraw-embed" data-meadow-excalidraw-src="${mdSrc}"${fileAttrs}><span class="meadow-excalidraw-loading">Loading drawing…</span></span><span class="meadow-excalidraw-open-icon" aria-hidden="true">⤢</span></a>`;
      }

      let linksAttr = '';
      let untrackedAttr = '';
      if (embedOptions.enableEmbeddedLinks) {
        const { tracked, untracked } = buildExcalidrawClientLinkData({
          excalidrawPageIdent,
          hostPageDirectory: currentPageDirectory,
          bundleNodeConfigs,
          allLinkResolutionMaps,
          bundleConfig,
          bundleSlug,
          routeTable,
          hostOutputDirectory: currentOutputDirectory,
          mappedTitles,
        });
        if (Object.keys(tracked).length > 0) {
          linksAttr = ` data-meadow-excalidraw-links="${escapeHtmlAttribute(JSON.stringify(tracked))}"`;
        }
        if (untracked.length > 0) {
          untrackedAttr = ` data-meadow-excalidraw-untracked-links="${escapeHtmlAttribute(JSON.stringify(untracked))}"`;
        }
      }

      const fullscreenClass = embedOptions.enableFullscreenButton ? ' meadow-excalidraw-can-fullscreen' : '';
      const fullscreenAttr = embedOptions.enableFullscreenButton ? ' data-meadow-excalidraw-fullscreen="true"' : '';
      const embedHtml = `<span class="meadow-excalidraw-embed${fullscreenClass}" data-meadow-excalidraw-src="${mdSrc}"${linksAttr}${untrackedAttr}${fileAttrs}${fullscreenAttr}><span class="meadow-excalidraw-loading">Loading drawing…</span></span>`;
      const openHtml = embedOptions.enableOpenDedicatedPage
        ? `<a class="meadow-excalidraw-open-icon meadow-excalidraw-open-link" href="${pageHref}" title="${titleAttr}" aria-label="${titleAttr}">⤢</a>`
        : '';
      return `<span class="meadow-excalidraw-embed-frame"${styleAttr}>${embedHtml}${openHtml}</span>`;
    }

    if (isSvg && mediaEmbedOptions) {
      const embedOptions = {
        enableEmbeddedLinks: false,
        enableFullscreenButton: false,
        enableOpenDedicatedPage: true,
        ...mediaEmbedOptions,
      };
      const styleAttr = frameWidth ? ` style="max-width: ${frameWidth}px"` : '';
      const svgPageHref = resolveTrackedLinkHref({
        resolved: resolvedImageInfo ?? { link_resolved_target_path: imageSourceDir ? `${imageSourceDir}/${imageName}` : imageName, link_resolved_target_directory: imageSourceDir },
        hostPageDirectory: currentPageDirectory, hostOutputDirectory: currentOutputDirectory, bundleNodeConfigs, bundleConfig, bundleSlug, routeTable, mappedTitles,
      }) ?? encodedImagePath;
      const title = imageName.replace(/\.svg$/i, '');
      const titleAttr = escapeHtmlAttribute(`Open ${title}`);

      if (!embedOptions.enableEmbeddedLinks &&
          !embedOptions.enableFullscreenButton &&
          embedOptions.enableOpenDedicatedPage) {
        return `<a class="meadow-svg-embed-link" href="${svgPageHref}"${styleAttr} title="${titleAttr}"><img src="${encodedImagePath}" alt="${originalImageFilename}" /><span class="meadow-svg-open-icon" aria-hidden="true">⤢</span></a>`;
      }

      const contentHtml = embedOptions.enableEmbeddedLinks
        ? `<iframe class="meadow-svg-embed" src="${encodedImagePath}" title="${escapeHtmlAttribute(title)}" sandbox="allow-same-origin"></iframe>`
        : `<img class="meadow-svg-embed" src="${encodedImagePath}" alt="${originalImageFilename}" />`;
      const fullscreenClass = embedOptions.enableFullscreenButton ? ' meadow-svg-can-fullscreen' : '';
      const fullscreenButton = embedOptions.enableFullscreenButton
        ? '<button type="button" class="meadow-svg-fullscreen-btn" aria-label="Open SVG fullscreen" title="Open fullscreen">⛶</button>'
        : '';
      const openHtml = embedOptions.enableOpenDedicatedPage
        ? `<a class="meadow-svg-open-icon meadow-svg-open-link" href="${svgPageHref}" title="${titleAttr}" aria-label="${titleAttr}">⤢</a>`
        : '';
      return `<span class="meadow-svg-embed-frame${fullscreenClass}"${styleAttr}>${contentHtml}${fullscreenButton}${openHtml}</span>`;
    }

    if (lowerImageName.endsWith('.pdf')) {
      return resolvedPdfEmbedHtml({
        pdfPath: imageSourceDir ? `${imageSourceDir}/${imageName}` : imageName,
        src: encodedImagePath,
        fragment: linkInfo.fragment,
        mediaEmbedOptions,
        hostPageDirectory: currentPageDirectory,
        hostOutputDirectory: currentOutputDirectory,
        bundleNodeConfigs,
        allLinkResolutionMaps,
        bundleConfig,
        bundleSlug,
        routeTable,
        mappedTitles,
      });
    }

    const pageHref = resolveTrackedLinkHref({
      resolved: resolvedImageInfo ?? { link_resolved_target_path: imageSourceDir ? `${imageSourceDir}/${imageName}` : imageName, link_resolved_target_directory: imageSourceDir },
      hostPageDirectory: currentPageDirectory, hostOutputDirectory: currentOutputDirectory,
      bundleNodeConfigs, bundleConfig, bundleSlug, routeTable, mappedTitles,
    });
    return mediaFrameHtml({ fileType: imageName.split('.').pop()!.toLowerCase(),
      src: `${encodedImagePath}${linkInfo.fragment ? `#${linkInfo.fragment}` : ''}`,
      alt: originalImageFilename, size: sizeConstraint, pageHref: mediaEmbedOptions?.enableOpenDedicatedPage === false ? null : pageHref });
  }

  if (linkInfo.type === 'page') {
    const originalLinkFilename = linkInfo.filename;

    // An explicit unresolved result must never fall back to a namesake elsewhere.
    const resolvedInfo = linkResolutionMap?.[linkText];
    if (resolvedInfo && !resolvedInfo.link_resolved_target_path) {
      return '<span class="link-not-tracked">link not tracked</span>';
    }

    const { directory: targetPageDirectory, filename: resolvedFilename } = resolveTarget(
      linkText, originalLinkFilename, linkResolutionMap
    );
    const resolvedExtension = resolvedFilename.includes('.')
      ? resolvedFilename.slice(resolvedFilename.lastIndexOf('.') + 1).toLowerCase()
      : 'md';
    const targetFileType = resolvedExtension === 'html' ? 'html' : 'md';
    const resolvedTitle = resolvedFilename.replace(
      targetFileType === 'html' ? TRAILING_HTML_EXT_PATTERN : TRAILING_MD_EXT_PATTERN,
      ''
    );

    const linkHasExplicitPath = originalLinkFilename.includes('/');
    let linkConfig = configIndex.findFileExact(resolvedTitle, targetPageDirectory, targetFileType);
    if (!linkConfig && linkHasExplicitPath && !targetPageDirectory) {
      const lastSlash = originalLinkFilename.lastIndexOf('/');
      const explicitDir = originalLinkFilename.substring(0, lastSlash);
      linkConfig = configIndex.findFileExact(resolvedTitle, explicitDir, targetFileType);
    }
    if (!linkConfig && !resolvedInfo && !linkHasExplicitPath) {
      linkConfig = configIndex.findFileByTitleAndType(resolvedTitle, targetFileType);
    }

    // Check if the link target is a publishable (whitelisted) page
    if (linkConfig?.listType !== 'whitelist') {
      return '<span class="link-not-tracked">link not tracked</span>';
    }

    const normalizedLinkFilename = bundleConfig && bundleSlug
      ? mappedTitles?.get(linkConfig.bundleNodeId) ?? resolvedTitle
      : (linkConfig.bundleNodeName || resolvedTitle);

    if (highlightDoNotLinkPageName && (bundleConfig?.sources
      ? targetPageDirectory === currentPageDirectory && resolvedTitle === highlightDoNotLinkPageName && targetFileType === 'md'
      : originalLinkFilename.toLowerCase() === highlightDoNotLinkPageName.toLowerCase() || resolvedTitle.toLowerCase() === highlightDoNotLinkPageName.toLowerCase())) {
      return `<span class="highlight-do-not-link">${normalizedLinkFilename}</span>`;
    }

    if (pageNameToPage && originalLinkFilename in pageNameToPage) {
      const page = pageNameToPage[originalLinkFilename];
      if (skipUninterestingLeafPages && page.isUninterestingLeafPage()) {
        return `<span class="uninteresting-leaf-page">${normalizedLinkFilename}</span>`;
      }
    }

    if (debugEnabled && normalizedLinkFilename !== originalLinkFilename) {
      logger.debug(`link '${originalLinkFilename}' normalized to '${normalizedLinkFilename}' in html output`);
    }

    // A link that found its page through a frontmatter alias, or by a name in
    // another letter case or Unicode normalization, shows its text as written,
    // as `[[Page|alias]]` would.
    const writtenName = originalLinkFilename.slice(originalLinkFilename.lastIndexOf('/') + 1);
    const folded = (name: string) => name.normalize('NFC').toLowerCase();
    const writtenAnotherWay = writtenName !== resolvedTitle && folded(writtenName) === folded(resolvedTitle);
    let textToDisplayInHyperlink = normalizedLinkFilename;
    if (linkInfo.alternative_name) {
      textToDisplayInHyperlink = linkInfo.alternative_name;
    } else if (resolvedInfo?.link_resolved_by_alias || writtenAnotherWay) {
      textToDisplayInHyperlink = originalLinkFilename;
    }

    if (processingMode === 'each-page') {
      // Compute the href via the centralised resolved-target-to-href helper
      // when the working_graph gave us a resolved entry. Fall back to the
      // older config-driven path for the rare cases where no map entry
      // exists (e.g. callers that don't pass a resolution map).
      let relativeUrl: string | null = null;
      if (resolvedInfo) {
        relativeUrl = resolveTrackedLinkHref({
          resolved: resolvedInfo,
          hostPageDirectory: currentPageDirectory,
          bundleNodeConfigs,
          bundleConfig,
          bundleSlug,
          routeTable,
          hostOutputDirectory: currentOutputDirectory,
          mappedTitles,
        });
      }
      if (relativeUrl === null) {
        const effectiveTargetDirectory = (!linkHasExplicitPath && linkConfig.sourceGraphSubdirectory !== undefined)
          ? linkConfig.sourceGraphSubdirectory
          : targetPageDirectory;
        const targetPath = effectiveTargetDirectory
          ? encodePathForUrl(`${effectiveTargetDirectory}/${normalizedLinkFilename}.html`)
          : encodePathForUrl(`${normalizedLinkFilename}.html`);
        relativeUrl = calculateRelativePath(currentOutputDirectory, targetPath);
      }
      // A Markdown target's anchor names one of our generated heading or block
      // ids; a native HTML page's anchor is kept exactly as written.
      const target = linkText.replace(/\\\|/g, '|').split('|')[0];
      const anchor = target.includes('#') ? target.slice(target.indexOf('#') + 1) : '';
      let section = '';
      if (anchor) {
        section = targetFileType === 'md'
          ? pageLinkFragment(anchor, readLinkedNote(baseContentDirectory || directory, resolvedInfo?.link_resolved_target_path, contentCache))
          : `#${encodeURIComponent(anchor.trim())}`;
      }
      // A bracket in the text would end marked's link text early.
      return `[${textToDisplayInHyperlink.replace(/[[\]]/g, '\\$&')}](${relativeUrl}${section})`;
    } else if (processingMode === 'single-page') {
      return `<a href="#${anchorNameFor(normalizedLinkFilename)}">${textToDisplayInHyperlink}</a>`;
    }
  }

  return linkText;
}

function anchorNameFor(pageName: string): string {
  return pageName.toLowerCase().replace(/[^a-z0-9]/g, '-');
} 

import { makeBundleNodeKey } from '../../../../shared/bundle-node/nodeKeys.js';
import { sourceFilenameIn } from '../../../../shared/bundle-node/sourceFileNames.js';

import type { EncodedBundleNodeKey } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeKey.js';
