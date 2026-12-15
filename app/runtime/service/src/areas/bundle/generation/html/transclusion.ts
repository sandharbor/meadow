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
import { marked } from 'marked';
import type { BundleRouteTable } from '../../../../../../../contracts/types/areas/bundle/shared-placement-generation/placementPlan.js';
import type { BundleNodeConfig } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import type { BundleConfig } from '../../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import type { LinkResolvedInfo } from '../../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import { encodePathForUrl } from '../../../../../../../shared_code/utils/urlUtils.js';
import {
  isImageLikeWikiLink,
  linkOrImageHtml as linkOrImageHtmlService,
} from './linkModificationService.js';
import {
  calculateRelativePath,
  getMdContent,
  linkTextToLinkInfo,
} from './shared.js';
import { getBundleNodeConfigIndex } from './bundleNodeConfigIndex.js';
import type { RenderContentCache } from './types.js';
import { inlineFootnotesToReferences, replaceOutsideCode, splitMarkdownBlocks } from './markdown.js';
import { findHeading, noteHeadings, styleBlockIds } from './pageAnchors.js';
import { markdownLinks, SPACED_DESTINATION_LINK, withInternalLinks } from './markedLinks.js';
import { HooksLoader } from '../../../../shared/utils/hooksLoader.js';
import { replaceSrsCardsWithCustomElements } from '../render-source/srsMarkdown.js';

/**
 * Rendered embeds waiting to be put into their page. An embed is rendered to
 * HTML as soon as it is found, but the page's remaining text passes and marked
 * must not read that HTML as Markdown (a `[[link]]` inside the embedded
 * note's code is text), so the page holds a placeholder and restores the HTML
 * after marked has run.
 */
export class HeldEmbeds {
  private readonly html: string[] = [];

  // The placeholder is a <div>, like the embed it stands for, so marked
  // treats the lines around it the same way.
  hold(html: string): string {
    return `<div data-meadow-embed="${this.html.push(html) - 1}"></div>`;
  }

  restore(rendered: string): string {
    if (this.html.length === 0) return rendered;
    return rendered.replace(/<div data-meadow-embed="(\d+)"><\/div>/g, (_match, index: string) => this.html[Number(index)]);
  }
}

export interface MarkdownLink {
  href: string;
  title?: string | null;
  textHtml: string;
  isImage: boolean;
}

export interface TransclusionOptions {
  /** Directory of the final page that will contain this transclusion (for relative URL calculation) */
  finalPageDirectory: string;
  routeTable?: BundleRouteTable;
  /** Root directory of the active source content phase */
  baseContentDirectory: string;
  /** Root directory of generated HTML output (for images) */
  baseOutputFolder: string;

  bundleNodeConfigs: BundleNodeConfig[];
  bundleConfig: BundleConfig;
  bundleSlug?: string;

  /** Link resolution map for the page that *contains* the transclusion syntax */
  linkResolutionMapForCaller?: Record<string, LinkResolvedInfo>;
  /** All link resolution maps, keyed by page ident, for resolving links within the transcluded page's own context */
  allLinkResolutionMaps?: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>;

  /** Whether this transclusion is nested inside another transclusion */
  isNested?: boolean;
  /**
   * The embeds that contain this one. Embedding one of them again would be a
   * cycle; embedding the same note twice side by side is not.
   */
  visited?: Set<string>;
  /** Hard recursion depth limit */
  remainingDepth?: number;
  /**
   * Renders a Markdown link or image in the embedded content to a note of the
   * source graph, given the embedded page's link resolution map, or returns
   * null to leave it as written. URLs are relative to the final page.
   */
  renderMarkdownLink?: (link: MarkdownLink, linkResolutionMap?: Record<string, LinkResolvedInfo>) => string | null;
  mappedTitles?: ReadonlyMap<string, string>;
  contentCache?: RenderContentCache;
  copiedAssetPaths?: Set<string>;
  createdDirs?: Set<string>;
  enqueueAssetCopy?: (src: string, dest: string) => void;
}

interface ResolvedPageTarget {
  title: string;
  directory: string;
  bundleNodeConfig: BundleNodeConfig;
  pageIdent: EncodedBundleNodeKey;
  normalizedOutputTitle: string;
}

const DEFAULT_REMAINING_DEPTH = 10;
let markedExternalLinksConfigured = false;

function configureMarkedExternalLinksOnce(): void {
  if (markedExternalLinksConfigured) return;
  markedExternalLinksConfigured = true;
  // Marked is global-ish; ensure we match the renderer behavior used in htmlGenerator.ts
  marked.setOptions({
    gfm: true,
    breaks: false,
    pedantic: false,
  });
  marked.use(markdownLinks);
}

function unwrapSingleParagraph(html: string): string {
  const trimmed = html.trim();
  const match = trimmed.match(/^<p>([\s\S]*)<\/p>$/);
  if (!match || match[1].includes('</p>')) {
    return trimmed;
  }
  return match[1].trim();
}

function customProcessEmbeddedMarkdown(mdContent: string, bundleSlug?: string, bundleConfig?: BundleConfig): string {
  if (bundleSlug) {
    return HooksLoader.tryExecuteMarkdownProcessingPage(bundleSlug, mdContent, bundleConfig);
  }
  return mdContent;
}

function pageIdentFor(title: string, directory: string): EncodedBundleNodeKey {
  const dir = (directory || '').replace(/\/+$/, '');
  return serializeBundleNodeKey(fileNodeKeyFromSourceGraphPath(dir ? `${dir}/${title}.md` : `${title}.md`));
}

function findPageConfig(
  resolvedTitle: string,
  resolvedDirectory: string,
  linkHasExplicitPath: boolean,
  bundleNodeConfigs: BundleNodeConfig[]
): BundleNodeConfig | undefined {
  const index = getBundleNodeConfigIndex(bundleNodeConfigs);
  // Exact match first (title + directory)
  const exact = index.findFileExact(resolvedTitle, resolvedDirectory, 'md');
  if (exact) {
    return exact;
  }

  // Fallback: if caller didn't specify an explicit path, allow title-only lookup
  if (!linkHasExplicitPath) {
    const byTitle = index.findFileByTitleAndType(resolvedTitle, 'md');
    if (byTitle) {
      if (byTitle.fileType === 'md') return byTitle;
      return bundleNodeConfigs.find((c) => c.bundleNodeKind === 'file' && c.bundleNodeName === resolvedTitle && c.fileType === 'md');
    }
  }

  return undefined;
}

function resolveTargetFromCallerContext(
  linkText: string,
  bundleNodeConfigs: BundleNodeConfig[],
  linkResolutionMapForCaller: Record<string, LinkResolvedInfo> | undefined,
  mappedTitles?: ReadonlyMap<string, string>
): ResolvedPageTarget | null {
  const linkInfo = linkTextToLinkInfo(linkText);
  if (linkInfo.type !== 'page') {
    return null;
  }

  const originalFilename = linkInfo.filename;
  const linkHasExplicitPath = originalFilename.includes('/');

  const resolvedInfo = linkResolutionMapForCaller?.[linkText];
  if (resolvedInfo && !resolvedInfo.link_resolved_target_path) return null;
  const resolvedDirectory = resolvedInfo?.link_resolved_target_directory ?? '';

  let resolvedTitle = originalFilename;
  if (resolvedInfo?.link_resolved_target_path) {
    const parts = resolvedInfo.link_resolved_target_path.split('/');
    resolvedTitle = parts[parts.length - 1].replace(/\.md$/, '');
  } else if (originalFilename.includes('/')) {
    // If caller wrote [[dir/title]] style, the filename part is after last slash
    const parts = originalFilename.split('/');
    resolvedTitle = parts[parts.length - 1];
  }

  const cfg = findPageConfig(resolvedTitle, resolvedDirectory, Boolean(resolvedInfo) || linkHasExplicitPath, bundleNodeConfigs);
  if (!cfg || cfg.listType !== 'whitelist') {
    return null;
  }

  const normalizedOutputTitle = mappedTitles?.get(cfg.bundleNodeId) ?? cfg.bundleNodeName;
  const directory = cfg.sourceGraphSubdirectory || '';

  return {
    title: cfg.bundleNodeName,
    directory,
    bundleNodeConfig: cfg,
    pageIdent: pageIdentFor(cfg.bundleNodeName, directory),
    normalizedOutputTitle,
  };
}

function extractFullPageMarkdown(md: string): string {
  return md;
}

function extractSectionMarkdown(md: string, sectionName: string): string {
  // Found the way links find headings: by text, regardless of letter case and
  // of punctuation Obsidian leaves out of links, through a chain of headings,
  // and whether the heading is written with `#`s (closing ones too) or
  // underlined. Only a heading at the top level of the note has a section.
  const heading = findHeading(noteHeadings(md), sectionName.split('#'));
  if (!heading?.section) return '';
  return md.replace(/\r\n?/g, '\n').slice(heading.section.start, heading.section.end).trim();
}

const LIST_ITEM_LINE = /^([ \t]*)(?:[-*+]|\d{1,9}[.)])[ \t]/;

function extractBlockMarkdown(md: string, blockIdWithOptionalCaret: string): string {
  const id = blockIdWithOptionalCaret.replace(/^\^/, '').trim();
  if (!id) return '';

  // The identifier ends its line, so `^key` is not found inside `^key-insight`.
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const identifierLine = new RegExp(`(?:^|\\s)\\^${escapedId}[ \t]*$`);

  const blocks = splitMarkdownBlocks(md);
  const matchIndex = blocks.findIndex((b) => b.content.split('\n').some(line => identifierLine.test(line)));
  if (matchIndex < 0) return '';
  const match = blocks[matchIndex];

  // An identifier on a line of its own names the block before it (a table,
  // list or quote).
  if (identifierLine.test(match.content.trim()) && match.content.trim().startsWith('^')) {
    return matchIndex > 0 ? blocks[matchIndex - 1].content.trim() : '';
  }

  // An identifier on a list item names that item, with anything nested under
  // it, rather than the whole list.
  const lines = match.content.split('\n');
  const itemIndex = lines.findIndex(line => identifierLine.test(line));
  const item = LIST_ITEM_LINE.exec(lines[itemIndex]);
  if (!item) return match.content.trim();
  const indent = item[1].length;
  let last = itemIndex;
  while (last + 1 < lines.length && /^[ \t]*/.exec(lines[last + 1])![0].length > indent) last++;
  return lines.slice(itemIndex, last + 1).map(line => line.slice(indent)).join('\n');
}

function convertWikiLinksInMarkdown(
  md: string,
  bundleNodeConfigs: BundleNodeConfig[],
  options: {
    bundleConfig: BundleConfig;
    bundleSlug?: string;
    baseContentDirectory: string;
    baseOutputFolder: string;
    finalPageDirectory: string;
    routeTable?: BundleRouteTable;
    linkResolutionMapForSourcePage?: Record<string, LinkResolvedInfo>;
    mappedTitles?: ReadonlyMap<string, string>;
    contentCache?: RenderContentCache;
    copiedAssetPaths?: Set<string>;
    createdDirs?: Set<string>;
    enqueueAssetCopy?: (src: string, dest: string) => void;
  }
): string {
  function linkOrImageHtml(linkText: string, embed: boolean): string {
    return linkOrImageHtmlService(linkText, bundleNodeConfigs, {
      bundleConfig: options.bundleConfig,
      bundleSlug: options.bundleSlug,
      baseContentDirectory: options.baseContentDirectory,
      baseOutputFolder: options.baseOutputFolder,
      processingMode: 'each-page',
      currentPageDirectory: options.finalPageDirectory,
      routeTable: options.routeTable,
      linkResolutionMap: options.linkResolutionMapForSourcePage,
      embed,
      mappedTitles: options.mappedTitles,
      contentCache: options.contentCache,
      copiedAssetPaths: options.copiedAssetPaths,
      createdDirs: options.createdDirs,
      enqueueAssetCopy: options.enqueueAssetCopy,
    });
  }

  // Images (Obsidian-style)
  if (md.includes('![[')) {
    md = replaceOutsideCode(md, /!\[\[(.*?)\]\]/g, (_match: string, linkText: string) => linkOrImageHtml(linkText, true), { htmlBlocks: true });
  }
  // Regular wiki links
  if (md.includes('[[')) {
    md = replaceOutsideCode(md, /\[\[(.*?)\]\]/g, (_match: string, linkText: string) => linkOrImageHtml(linkText, false), { htmlBlocks: true });
  }

  return md;
}

function wrapTransclusionHtml(
  innerHtml: string,
  seeInContextHref: string | null,
  isNested: boolean
): string {
  const button = !isNested && seeInContextHref
    ? `<a class="transcluded-see-in-context" href="${seeInContextHref}" title="See in context">⤢</a>`
    : '';
  return `<div class="transcluded">${button}<div class="transcluded-content">${innerHtml}</div></div>`;
}

export function renderTransclusionToHtml(linkText: string, options: TransclusionOptions): string {
  const {
    bundleNodeConfigs,
    bundleConfig,
    bundleSlug,
    baseContentDirectory,
    baseOutputFolder,
    finalPageDirectory,
    linkResolutionMapForCaller,
    allLinkResolutionMaps,
    mappedTitles,
    contentCache,
    copiedAssetPaths,
    createdDirs,
    enqueueAssetCopy,
  } = options;

  const isNested = options.isNested ?? false;
  const remainingDepth = options.remainingDepth ?? DEFAULT_REMAINING_DEPTH;
  const visited = options.visited ?? new Set<string>();

  if (remainingDepth <= 0) {
    return '<span class="link-not-tracked">link not tracked</span>';
  }

  const resolved = resolveTargetFromCallerContext(
    linkText,
    bundleNodeConfigs,
    linkResolutionMapForCaller,
    mappedTitles
  );

  if (!resolved) {
    return '<span class="link-not-tracked">link not tracked</span>';
  }

  const linkInfo = linkTextToLinkInfo(linkText);
  const sectionOrBlock = linkInfo.section;

  const visitKey = `${resolved.pageIdent}#${sectionOrBlock || ''}`;
  if (visited.has(visitKey)) {
    return '<span class="link-not-tracked">link not tracked</span>';
  }
  const enclosingEmbeds = new Set([...visited, visitKey]);

  // Read markdown from active source-content root + page directory
  const sourceDir = resolved.directory
    ? path.join(baseContentDirectory, resolved.directory)
    : baseContentDirectory;
  const rawMd = getMdContent(sourceDir, resolved.title, false, undefined, contentCache);

  let extractedMd = '';
  if (!sectionOrBlock) {
    extractedMd = extractFullPageMarkdown(rawMd);
  } else if (sectionOrBlock.startsWith('^')) {
    extractedMd = extractBlockMarkdown(rawMd, sectionOrBlock);
  } else {
    extractedMd = extractSectionMarkdown(rawMd, sectionOrBlock);
  }

  // If extraction failed, treat as non-tracked (no content to show)
  if (!extractedMd.trim()) {
    return '<span class="link-not-tracked">link not tracked</span>';
  }

  // Resolve links *inside the transcluded content* using the transcluded page's own map,
  // but calculate relative URLs as if the final page is the caller.
  const linkResolutionMapForSourcePage =
    allLinkResolutionMaps?.get(resolved.pageIdent) ?? undefined;

  // First, recursively expand nested transclusions inside the extracted markdown.
  const nestedEmbeds = new HeldEmbeds();
  const withFootnotes = inlineFootnotesToReferences(extractedMd);
  const expandedMd = withFootnotes.includes('![[')
    ? replaceOutsideCode(withFootnotes, /!\[\[(.*?)\]\]/g, (_m: string, inner: string) => {
      if (isImageLikeWikiLink(inner, linkResolutionMapForSourcePage)) {
        return `![[${inner}]]`;
      }
      return nestedEmbeds.hold(renderTransclusionToHtml(inner, {
        ...options,
        // The page containing this nested embed is the transcluded page, so resolve target from that page's context.
        linkResolutionMapForCaller: linkResolutionMapForSourcePage,
        isNested: true,
        visited: enclosingEmbeds,
        remainingDepth: remainingDepth - 1,
      }));
    }, { htmlBlocks: true })
    : withFootnotes;

  // Markdown links in the embedded content resolve with the embedded page's map,
  // like its wikilinks. Those with unescaped spaces in their destination are not
  // links to marked, so they are rendered here; marked renders the rest.
  const renderMarkdownLink = (link: MarkdownLink) =>
    options.renderMarkdownLink?.(link, linkResolutionMapForSourcePage) ?? null;
  const withSpacedMarkdownLinks = expandedMd.includes('](')
    ? replaceOutsideCode(
      expandedMd,
      SPACED_DESTINATION_LINK,
      (match: string, bang: string, text: string, href: string) =>
        renderMarkdownLink({ href, textHtml: text, isImage: bang === '!' }) ?? match,
      { htmlBlocks: true }
    )
    : expandedMd;

  // Convert remaining wiki links and images into proper markdown/HTML with final-page-relative URLs
  const processedMdForLinks = convertWikiLinksInMarkdown(withSpacedMarkdownLinks, bundleNodeConfigs, {
    bundleConfig,
    bundleSlug,
    baseContentDirectory,
    baseOutputFolder,
    finalPageDirectory,
    routeTable: options.routeTable,
    linkResolutionMapForSourcePage,
    mappedTitles,
    contentCache,
    copiedAssetPaths,
    createdDirs,
    enqueueAssetCopy,
  });

  configureMarkedExternalLinksOnce();
  const finalMd = replaceSrsCardsWithCustomElements(
    customProcessEmbeddedMarkdown(processedMdForLinks, bundleSlug, bundleConfig),
    (fragment: string) => unwrapSingleParagraph(marked(fragment) as string)
  );
  // The embedded page's block ids are styled but not made into ids here.
  const innerHtml = nestedEmbeds.restore(
    withInternalLinks(renderMarkdownLink, () => marked(styleBlockIds(finalMd, { linkable: false })) as string)
  );

  // Build see-in-context link to the transcluded page (top-level only)
  const targetPath = resolved.directory
    ? `${resolved.directory}/${resolved.normalizedOutputTitle}.html`
    : `${resolved.normalizedOutputTitle}.html`;
  const rel = calculateRelativePath(finalPageDirectory, options.routeTable?.get(resolved.bundleNodeConfig.bundleNodeId) ?? targetPath);
  const seeInContextHref = encodePathForUrl(rel);

  return wrapTransclusionHtml(innerHtml, seeInContextHref, isNested);
}

import { serializeBundleNodeKey, fileNodeKeyFromSourceGraphPath } from '../../../../../../../shared_code/utils/bundleNodeKey.js';

import type { EncodedBundleNodeKey } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeKey.js';
