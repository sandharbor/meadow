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

import { generationQueryNormalizedPageTitle as normalizePageTitle } from '../../placement/exported.js';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';
import { Marked, marked, type Links, type MarkedExtension } from 'marked';
import markedFootnote from 'marked-footnote';
import customHeadingId from 'marked-custom-heading-id';
import { markedHighlight } from 'marked-highlight';
import hljs from 'highlight.js';
import * as nodeEmoji from 'node-emoji';
import { extendedSyntaxExtensions } from './markedExtensions.js';
import { headingIds, markdownHrefFragment, pageLinkFragment, styleBlockIds, withPageHeadingIds } from './pageAnchors.js';
import { scriptFreeHtml } from './scriptRemoval.js';
import { blockAnchorPlacement, withBlockAnchors } from './blockAnchors.js';
import {
  markdownLinkDestinations,
  markdownLinkStems,
  markdownLinks,
  referenceDefinitionMarkdown,
  referenceDefinitions,
  SPACED_DESTINATION_LINK,
  titleAttribute,
  withInternalLinks,
} from './markedLinks.js';
import handlebars from 'handlebars';
import { Page } from './page.js';
import {
  PageNameToPage,
  InverseLinks,
  RenderOptions,
  RenderContentCache,
  BacklinkContext,
  BlockInfo
} from './types.js';
import { makeBundleNodeKey } from './types.js';
import { getBundleNodeConfigIndex } from './bundleNodeConfigIndex.js';
import { BundleConfig } from '../../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import { BundleNodeConfig } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import {
  altTextAndSize,
  copyBundleAsset,
  readLinkedNote,
  getMdContent,
  anchorNameFor,
  linkTextToLinkInfo,
  markdownContentToPageLinkFilenames,
  calculateRelativePath,
  escapeHtmlAttribute
} from './shared.js';
import {
  isImageLikeWikiLink,
  linkOrImageHtml as linkOrImageHtmlService,
  pdfViewerAttributes,
  resolvedPdfEmbedHtml,
  resolveTrackedLinkHref,
  type MediaEmbedOptions,
} from './linkModificationService.js';
import type { LinkResolvedInfo } from '../../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import { mediaFrameHtml } from './mediaPresentation.js';
import { IMAGE_FILE_TYPES, KNOWN_FILE_TYPES, MEDIA_FILE_TYPES } from './constants.js';
import { encodePathForUrl } from '../../../../../../../shared_code/utils/urlUtils.js';
import { HooksLoader } from '../../../../shared/utils/hooksLoader.js';
import { frontmatterAsDict, inlineFootnotesToReferences, replaceInProse, replaceOutsideCode, splitMarkdownBlocks } from './markdown.js';
import { blankOutCode } from './markdownCode.js';
import { HeldEmbeds, renderTransclusionToHtml } from './transclusion.js';
import { logger } from '../../../../shared/utils/logging/backendLoggingUtils.js';
import { SOURCES_EXPORT_MANIFEST_FILENAME } from '../../../../shared/utils/zipUtils.js';
import {
  CUSTOMIZATION_ASSETS_DIRECTORY,
  SOURCES_EXPORT_ASSETS_DIRECTORY,
  SPACED_REPETITION_ASSETS_DIRECTORY,
} from '../customizationAssets.js';
import {
  OPEN_KNOWLEDGE_FORMAT_ASSETS_DIR,
  OPEN_KNOWLEDGE_FORMAT_BUNDLE_DIR,
  OPEN_KNOWLEDGE_FORMAT_MANIFEST_FILENAME
} from '../open-knowledge-format/openKnowledgeFormatArchive.js';
import { replaceSrsCardsWithCustomElements } from '../render-source/srsMarkdown.js';

export interface CollectedSrsCard {
  guid: string;
  kind: string;
  promptHtml: string;
  answerHtml: string;
  siblingGroup?: string;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let cachedPageTemplatePath = '';
let cachedPageTemplateMtimeMs = -1;
let cachedPageTemplate: ReturnType<typeof handlebars.compile> | null = null;

export function getPageTemplate(): ReturnType<typeof handlebars.compile> {
  const templatePath = path.join(__dirname, 'templates', 'page.html');
  const mtimeMs = fs.statSync(templatePath).mtimeMs;
  if (!cachedPageTemplate || cachedPageTemplatePath !== templatePath || cachedPageTemplateMtimeMs !== mtimeMs) {
    const templateSource = fs.readFileSync(templatePath, 'utf-8');
    cachedPageTemplate = handlebars.compile(templateSource);
    cachedPageTemplatePath = templatePath;
    cachedPageTemplateMtimeMs = mtimeMs;
  }
  return cachedPageTemplate;
}

const hljsCache = new Map<string, string>();
const MAX_HLJS_CACHE = 1024;
const EMOJI_SHORTCODE_TEST = /:([a-z0-9_+-]+):/i;

// Configure marked once at module load. marked is a singleton; calling
// `marked.use` on every render would accumulate extensions and slow rendering
// to a crawl on larger bundles.
marked.setOptions({ gfm: true, breaks: false, pedantic: false });
marked.use(
  markedHighlight({
    langPrefix: 'hljs language-',
    highlight(code, lang) {
      if (lang && hljs.getLanguage(lang)) {
        const cacheKey = `${lang}\0${code}`;
        const cached = hljsCache.get(cacheKey);
        if (cached !== undefined) return cached;
        try {
          const highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
          if (hljsCache.size >= MAX_HLJS_CACHE) hljsCache.delete(hljsCache.keys().next().value!);
          hljsCache.set(cacheKey, highlighted);
          return highlighted;
        } catch {
          // Fall through to unhighlighted code.
        }
      }
      return code;
    }
  }),
  markdownLinks,
  scriptFreeHtml,
  blockAnchorPlacement,
  // Registered before customHeadingId so an explicit `{#id}` still wins.
  headingIds,
  customHeadingId(),
  markedFootnote(),
  ...extendedSyntaxExtensions
);

const PLAIN_CODE_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapePlainCode(code: string): string {
  return /[&<>"']/.test(code)
    ? code.replace(/[&<>"']/g, ch => PLAIN_CODE_ESCAPE_MAP[ch])
    : code;
}

// Matches markedHighlight's code renderer for un-languaged indented code blocks
// (no trailing newline after </pre>) so plainMarked stays 100% byte-identical.
const plainCodeRenderer: MarkedExtension = {
  renderer: {
    code({ text, escaped }) {
      const body = text.replace(/\n$/, '');
      return `<pre><code>${escaped ? body : escapePlainCode(body)}\n</code></pre>`;
    },
  },
};

// Lightweight marked instance with zero walkTokens hooks and zero custom
// inline/block extensions. Used whenever Markdown contains no syntax that
// requires highlighting, custom heading IDs, footnotes, or extended syntax.
const plainMarked = new Marked({ gfm: true, breaks: false, pedantic: false });
plainMarked.use(
  plainCodeRenderer,
  markdownLinks,
  scriptFreeHtml,
  blockAnchorPlacement,
  headingIds
);

const NEEDS_FULL_MARKED_RE = /```|~~~|\{#|\[\^|==|~|\^|\n:[ \t]|\[!|\$|\\\[|\\\(|\[[^\]\sxX]\] /;

function parseMarkdown(src: string): string {
  return NEEDS_FULL_MARKED_RE.test(src)
    ? (marked(src) as string)
    : (plainMarked.parse(src) as string);
}

export function customProcessBacklinksMarkdown(mdContent: string, bundleSlug?: string, bundleConfig?: BundleConfig): string {
  if (bundleSlug) {
    return HooksLoader.tryExecuteMarkdownProcessingBacklinks(bundleSlug, mdContent, bundleConfig);
  }
  // No processing if no bundleSlug - hooks system handles all custom logic
  return mdContent;
}

export function customProcessPageMarkdown(mdContent: string, bundleSlug?: string, bundleConfig?: BundleConfig): string {
  if (bundleSlug) {
    return HooksLoader.tryExecuteMarkdownProcessingPage(bundleSlug, mdContent, bundleConfig);
  }
  // No processing if no bundleSlug - hooks system handles all custom logic
  return mdContent;
}

function unwrapSingleParagraph(html: string): string {
  const trimmed = html.trim();
  const match = trimmed.match(/^<p>([\s\S]*)<\/p>$/);
  if (!match || match[1].includes('</p>')) {
    return trimmed;
  }
  return match[1].trim();
}

interface WikiLinkOverrides {
  linkResolutionMapOverride?: Record<string, LinkResolvedInfo>;
  currentPageDirectoryOverride?: string;
  mediaEmbedOptions?: MediaEmbedOptions;
  embed?: boolean;
}

/** What a note's links and embeds resolve against while it is rendered. */
export interface NoteRenderContext {
  /** The note's own Markdown, for same-page links and block anchor ids. */
  noteMarkdown: string;
  pageNameToPage: PageNameToPage;
  bundleConfig: BundleConfig;
  bundleNodeConfigs: BundleNodeConfig[];
  bundleSlug?: string;
  directory: string;
  outputFolder: string;
  baseContentDirectory?: string;
  baseOutputFolder?: string;
  currentPageDirectory?: string;
  currentOutputDirectory: string;
  processingMode: NonNullable<RenderOptions['processingMode']>;
  skipUninterestingLeafPages: boolean;
  linkResolutionMap?: Record<string, LinkResolvedInfo>;
  allLinkResolutionMaps?: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>;
  routeTable?: RenderOptions['routeTable'];
  normalizedTitleCache?: Map<string, string>;
  contentCache?: RenderContentCache;
  copiedAssetPaths?: Set<string>;
  createdDirs?: Set<string>;
  enqueueAssetCopy?: (src: string, dest: string) => void;
}

/**
 * Renders a note's Markdown the way its page shows it: wikilinks, embeds and
 * links resolved against `context`, and the body through renderBody.
 * renderPageToHtml uses one for each page, and the Markdown spec harness one
 * for each example.
 */
export function createNoteRenderer(context: NoteRenderContext) {
  const {
    noteMarkdown: markdownForAnchors, pageNameToPage, bundleConfig, bundleNodeConfigs, bundleSlug, directory,
    outputFolder, baseContentDirectory, baseOutputFolder, currentPageDirectory, currentOutputDirectory,
    processingMode, skipUninterestingLeafPages, linkResolutionMap, allLinkResolutionMaps, routeTable,
    normalizedTitleCache, contentCache, copiedAssetPaths, createdDirs, enqueueAssetCopy,
  } = context;
  const configIndex = getBundleNodeConfigIndex(bundleNodeConfigs);

  function linkOrImageHtml(linkText: string, highlightDoNotLinkPageName?: string, overrides?: WikiLinkOverrides): string {
    return linkOrImageHtmlService(linkText, bundleNodeConfigs, {
      pageNameToPage,
      bundleConfig,
      bundleSlug,
      directory,
      baseContentDirectory,
      outputFolder,
      baseOutputFolder,
      processingMode,
      skipUninterestingLeafPages,
      highlightDoNotLinkPageName,
      currentPageDirectory: overrides?.currentPageDirectoryOverride ?? currentPageDirectory,
      linkResolutionMap: overrides?.linkResolutionMapOverride ?? linkResolutionMap,
      allLinkResolutionMaps,
      mediaEmbedOptions: overrides?.mediaEmbedOptions,
      routeTable,
      currentOutputDirectory,
      embed: overrides?.embed,
      normalizedTitleCache,
      contentCache,
      copiedAssetPaths,
      createdDirs,
      enqueueAssetCopy,
    });
  }

  function parseDirectiveBoolean(value: string): boolean | undefined {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
    return undefined;
  }

  function parseMeadowDirectiveOptions(body: string): MediaEmbedOptions {
    const options: MediaEmbedOptions = {};
    for (const line of body.split('\n')) {
      const match = line.match(/^\s*(enableEmbeddedLinks|enableFullscreenButton|enableOpenDedicatedPage)\s*:\s*(.+?)\s*$/);
      if (!match) continue;
      const value = parseDirectiveBoolean(match[2]);
      if (value === undefined) continue;
      options[match[1] as keyof MediaEmbedOptions] = value;
    }
    return options;
  }

  function renderMeadowContainerDirective(body: string, highlightDoNotLinkPageName?: string, overrides?: WikiLinkOverrides): string {
    const embedMatch = body.match(/!\[\[(.*?)\]\]/);
    if (!embedMatch) {
      return body.trim();
    }
    const linkText = embedMatch[1];
    const effectiveLinkResolutionMap = overrides?.linkResolutionMapOverride ?? linkResolutionMap;
    const resolvedTargetPath = effectiveLinkResolutionMap?.[linkText]?.link_resolved_target_path ?? '';
    const linkInfo = linkTextToLinkInfo(linkText);
    const lowerFilename = linkInfo.filename.toLowerCase();
    const lowerResolvedTargetPath = resolvedTargetPath.toLowerCase();
    const isConfigurableMedia = lowerFilename.endsWith('.excalidraw')
      || lowerResolvedTargetPath.endsWith('.excalidraw')
      || lowerFilename.endsWith('.svg')
      || lowerResolvedTargetPath.endsWith('.svg')
      || lowerFilename.endsWith('.pdf')
      || lowerResolvedTargetPath.endsWith('.pdf');
    if (!isImageLikeWikiLink(linkText, effectiveLinkResolutionMap) || !isConfigurableMedia) {
      return body.trim();
    }
    return linkOrImageHtml(linkText, highlightDoNotLinkPageName, {
      ...overrides,
      mediaEmbedOptions: {
        ...parseMeadowDirectiveOptions(body),
        ...overrides?.mediaEmbedOptions,
      },
    });
  }

  // Embeds found by convertWikiLinks; each marked() call below restores them.
  const heldEmbeds = new HeldEmbeds();

  // Each pass below is skipped when the text it requires is absent, since
  // nothing outside code can match then.
  function convertWikiLinks(mdContent: string, highlightDoNotLinkPageName?: string, overrides?: WikiLinkOverrides): string {
    if (mdContent.includes(':::')) mdContent = replaceOutsideCode(
      mdContent,
      /(^|\n):::\s*meadow\s*\n([\s\S]*?)\n:::(?=\n|$)/g,
      (_match: string, prefix: string, body: string) =>
        `${prefix}${renderMeadowContainerDirective(body, highlightDoNotLinkPageName, overrides)}`
    );

    // First, handle image links with exclamation marks
    if (mdContent.includes('![[')) mdContent = replaceOutsideCode(mdContent, /!\[\[(.*?)\]\]/g, (_match: string, linkText: string) => {
      // Obsidian-style embeds: images stay images; otherwise treat as transclusion.
      const effectiveLinkResolutionMap = overrides?.linkResolutionMapOverride ?? linkResolutionMap;
      if (isImageLikeWikiLink(linkText, effectiveLinkResolutionMap)) {
        return linkOrImageHtml(linkText, highlightDoNotLinkPageName, overrides);
      }

      // Transclusion (full page / section / block)
      const contentRoot = baseContentDirectory || directory;
      const outputRoot = baseOutputFolder || outputFolder;

      if (!contentRoot || !outputRoot) {
        return '<span class="link-not-tracked">link not tracked</span>';
      }

      return heldEmbeds.hold(renderTransclusionToHtml(linkText, {
        finalPageDirectory: overrides?.currentPageDirectoryOverride ?? currentPageDirectory ?? '',
        baseContentDirectory: contentRoot,
        baseOutputFolder: outputRoot,
        bundleNodeConfigs,
        bundleConfig,
        bundleSlug,
        linkResolutionMapForCaller: overrides?.linkResolutionMapOverride ?? linkResolutionMap,
        allLinkResolutionMaps,
        isNested: false,
        normalizedTitleCache,
        contentCache,
        copiedAssetPaths,
        createdDirs,
        enqueueAssetCopy,
        renderMarkdownLink: (link, embeddedPageMap) => markdownLinkHtml(link.isImage, link.textHtml, link.href, undefined, {
          linkResolutionMapOverride: embeddedPageMap,
          currentPageDirectoryOverride: overrides?.currentPageDirectoryOverride ?? currentPageDirectory ?? '',
        }, link.title),
      }));
    }, { htmlBlocks: true });

    // Then handle regular wiki links
    if (mdContent.includes('[[')) mdContent = replaceOutsideCode(mdContent, /\[\[(.*?)\]\]/g, (_match: string, linkText: string) =>
      linkText.startsWith('#')
        ? samePageLink(linkText, overrides)
        : linkOrImageHtml(linkText, highlightDoNotLinkPageName, { ...overrides, embed: false }),
      { htmlBlocks: true }
    );

    // Standard Markdown links that marked cannot parse: Obsidian accepts
    // unescaped spaces in a destination, as in [text](relative/my page.md).
    // marked renders every other form through markdownLinkHtml below.
    if (mdContent.includes('](')) mdContent = replaceOutsideCode(mdContent, SPACED_DESTINATION_LINK, (match: string, bang: string, text: string, href: string) =>
      markdownLinkHtml(bang === '!', text, href, highlightDoNotLinkPageName, overrides) ?? match,
      { htmlBlocks: true }
    );

    return mdContent;
  }

  /**
   * A same-page link (`[[#Heading]]`, `[[#^block]]`, optionally with display
   * text) to a heading or block of this page, found among the page's own
   * headings. In a backlink context the link belongs to another page, so its
   * text is shown without a link there.
   */
  function samePageLink(linkText: string, overrides?: WikiLinkOverrides): string {
    const [target, alias] = linkText.replace(/\\\|/g, '|').split('|');
    const anchor = target.slice(1);
    const label = alias ?? anchor;
    return overrides ? label : `[${label}](${pageLinkFragment(anchor, markdownForAnchors)})`;
  }

  /**
   * The HTML for a Markdown link or image whose destination is another file in
   * the source graph, or null to leave it as written (external links, anchors
   * and destinations that are not files).
   */
  function markdownLinkHtml(
    isImage: boolean,
    text: string,
    href: string,
    highlightDoNotLinkPageName?: string,
    overrides?: WikiLinkOverrides,
    title?: string | null
  ): string | null {
    const titleAttr = titleAttribute(title);
    // Skip external links
    if (href.startsWith('http://') || href.startsWith('https://')) {
      return null;
    }
    // Skip anchor-only links
    if (href.startsWith('#')) {
      return null;
    }

    const effectiveLinkResolutionMap = overrides?.linkResolutionMapOverride ?? linkResolutionMap;
    const effectivePageDir = overrides?.currentPageDirectoryOverride ?? currentPageDirectory ?? '';
    const resolvedInfo = effectiveLinkResolutionMap?.[href];

    if (!resolvedInfo) {
      // Link not in resolution map -- might point outside the bundle
      const hrefLower = href.toLowerCase().split(/[?#]/)[0];
      if (KNOWN_FILE_TYPES.some(ext => hrefLower.endsWith(`.${ext}`))) {
        return '<span class="link-not-tracked">link not tracked</span>';
      }
      return null;
    }

    const resolvedPath = resolvedInfo.link_resolved_target_path ?? '';
    const targetDir = resolvedInfo.link_resolved_target_directory ?? '';
    const fileName = resolvedPath.split('/').pop() ?? '';
    const extMatch = resolvedPath.match(/\.([^.]+)$/);
    const fileType = extMatch ? extMatch[1].toLowerCase() : 'md';
    const targetIsImage = IMAGE_FILE_TYPES.includes(fileType) || MEDIA_FILE_TYPES.includes(fileType);

    if (targetIsImage) {
      // Copy image to output
      const contentDir = baseContentDirectory || directory;
      const outputDir = baseOutputFolder || outputFolder;
      if (contentDir && outputDir) {
        const imageSrc = targetDir
          ? path.join(contentDir, targetDir, fileName)
          : path.join(contentDir, fileName);
        const imageOutputDir = targetDir
          ? path.join(outputDir, targetDir)
          : outputDir;
        const imageDest = path.join(imageOutputDir, fileName);
        if (!copiedAssetPaths?.has(imageDest)) {
          if (fs.existsSync(imageSrc) && (fileType !== 'svg' || !fs.existsSync(imageDest))) {
            copyBundleAsset(imageSrc, imageDest, copiedAssetPaths, createdDirs, enqueueAssetCopy);
          }
        }
      }

      const imageTargetPath = targetDir ? `${targetDir}/${fileName}` : fileName;
      const relativeImagePath = calculateRelativePath(effectivePageDir, imageTargetPath);
      const encodedPath = encodePathForUrl(relativeImagePath);

      const fragment = href.includes('#') ? href.slice(href.indexOf('#') + 1) : undefined;
      const pdfHosting = {
        hostPageDirectory: effectivePageDir,
        hostOutputDirectory: overrides?.currentPageDirectoryOverride ?? currentOutputDirectory,
        bundleNodeConfigs,
        bundleConfig,
        bundleSlug,
        routeTable,
        normalizedTitleCache,
      };
      if (isImage) {
        // Image embed ![alt](path), where the alt text may carry a size: ![alt|80](path)
        const { alt, size } = altTextAndSize(text);
        if (fileType === 'pdf') {
          return resolvedPdfEmbedHtml({ ...pdfHosting, pdfPath: imageTargetPath, src: encodedPath, fragment, allLinkResolutionMaps });
        }
        return mediaFrameHtml({ fileType, src: `${encodedPath}${fragment ? `#${fragment}` : ''}`, alt, size, title,
          pageHref: resolveTrackedLinkHref({ ...pdfHosting, resolved: resolvedInfo }) });
      } else {
        // A media link opens its dedicated page.
        const pageHref = resolveTrackedLinkHref({ ...pdfHosting, resolved: resolvedInfo });
        return `<a href="${pageHref ?? encodedPath}"${titleAttr}>${text}</a>`;
      }
    }

    // Rendered page link (Markdown or native HTML)
    const resolvedTitle = fileName.replace(/\.(?:md|html)$/i, '');
    const renderedPageFileType = fileType === 'html' ? 'html' : 'md';

    const linkConfig = configIndex.findWhitelistedFileExact(resolvedTitle, targetDir, renderedPageFileType)
      ?? configIndex.findWhitelistedFileByTitleAndType(resolvedTitle, renderedPageFileType);

    if (!linkConfig) {
      return '<span class="link-not-tracked">link not tracked</span>';
    }

    const normalizedTitle = bundleConfig && bundleSlug
      ? normalizePageTitle(linkConfig.bundleNodeName, bundleConfig, bundleSlug, normalizedTitleCache)
      : linkConfig.bundleNodeName;

    // Highlight self-links (links back to the current page) as non-clickable
    if (highlightDoNotLinkPageName &&
        (bundleConfig?.sources
          ? targetDir === effectivePageDir && resolvedTitle === highlightDoNotLinkPageName && renderedPageFileType === 'md'
          : resolvedTitle.toLowerCase() === highlightDoNotLinkPageName.toLowerCase())) {
      return `<span class="highlight-do-not-link">${normalizedTitle}</span>`;
    }

    // Centralised URL build: resolved-target → relative-href, gated by
    // whitelist. Same helper that drives the wiki-link page branch.
    const relativeUrl = resolveTrackedLinkHref({
      resolved: resolvedInfo,
      hostPageDirectory: effectivePageDir,
      bundleNodeConfigs,
      bundleConfig,
      bundleSlug,
      routeTable,
      hostOutputDirectory: currentOutputDirectory,
      normalizedTitleCache,
    });
    if (relativeUrl === null) {
      return '<span class="link-not-tracked">link not tracked</span>';
    }

    if (processingMode === 'each-page') {
      const rawSuffix = href.match(/[?#].*$/)?.[0] ?? '';
      let suffix = bundleConfig.sources || href.startsWith('source://') ? rawSuffix : '';
      if (renderedPageFileType === 'md') {
        const anchor = rawSuffix.split('#')[1];
        suffix = anchor ? markdownHrefFragment(anchor, readLinkedNote(baseContentDirectory || directory, resolvedPath, contentCache)) : '';
      }
      return `<a href="${relativeUrl}${suffix}"${titleAttr}>${text}</a>`;
    } else if (processingMode === 'single-page') {
      return `<a href="#${anchorNameFor(normalizedTitle)}"${titleAttr}>${text}</a>`;
    }

    return null;
  }

  const fragmentHtmlCache = new Map<string, string>();
  function renderMarkdownFragmentToHtml(fragment: string): string {
    const cached = fragmentHtmlCache.get(fragment);
    if (cached !== undefined) return cached;
    const convertedFragment = convertWikiLinks(fragment);
    const fragmentHtml = heldEmbeds.restore(parseMarkdown(convertedFragment));
    const result = unwrapSingleParagraph(fragmentHtml);
    fragmentHtmlCache.set(fragment, result);
    return result;
  }

  /**
   * The HTML for a note's body: its wikilinks, embeds, emoji, block anchors
   * (with `blockAnchors`) and block ids, rendered by marked.
   */
  function renderBody(mdContent: string, blockAnchors: boolean): string {
    // Comments were already removed when the note was read (getMdContent).
    let convertedContent = convertWikiLinks(inlineFootnotesToReferences(mdContent));

    // Convert :shortcode: emoji in prose (not in code, addresses or HTML tags).
    if (convertedContent.includes(':') && EMOJI_SHORTCODE_TEST.test(convertedContent)) {
      convertedContent = replaceInProse(
        convertedContent,
        /:([a-z0-9_+-]+):/gi,
        (match: string, name: string) => (nodeEmoji.has(name) ? nodeEmoji.get(name) ?? match : match)
      );
    }

    if (convertedContent.startsWith('http')) {
      const lines = convertedContent.split('\n');
      if (lines.length > 1 && lines[1].trim() === '') {
        const url = lines[0].trim();
        const convertedFirstLine = `[${url}](${url})`;
        convertedContent = convertedFirstLine + '\n' + lines.slice(1).join('\n');
      }
    }

    const markdown = styleBlockIds(convertedContent, { linkable: true });
    // Anchors are hashed from the note's own Markdown, as backlink contexts hash them.
    const anchors = blockAnchors
      ? anchoredBlocks(markdown, markdownForAnchors).map(({ block, anchor }) => ({ end: block.end, html: anchor }))
      : [];

    return withInternalLinks(
      link => markdownLinkHtml(link.isImage, link.textHtml, link.href, undefined, undefined, link.title),
      () => withPageHeadingIds(() => withBlockAnchors(markdown, anchors, () => heldEmbeds.restore(parseMarkdown(markdown))))
    );
  }

  return { convertWikiLinks, markdownLinkHtml, renderMarkdownFragmentToHtml, heldEmbeds, renderBody };
}

export function renderPageToHtml(
  directory: string,
  pageNameToPage: PageNameToPage,
  pageName: string,
  outputFilename: string,
  outputFolder: string,
  inverseLinks: InverseLinks,
  bundleConfig: BundleConfig,
  bundleConfigFile: string,
  bundleNodeConfigs: BundleNodeConfig[],
  options: RenderOptions = {},
  bundleSlug?: string,
  currentPageDirectory?: string,  // The source directory of the current page
  baseContentDirectory?: string,  // Base source-content directory for image lookups
  baseOutputFolder?: string,  // Base generated HTML directory for image output
  linkResolutionMap?: Record<string, LinkResolvedInfo>,  // Pre-computed link resolution map
  allLinkResolutionMaps?: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>  // All page link resolution maps for transclusion
): { htmlPath: string | null; htmlContent: string | null; finalHtml: string | null; srsCards: CollectedSrsCard[] } {
  const {
    processBacklinks = true,
    processingMode = 'each-page',
    showBacklinkContext = false,
    skipUninterestingLeafPages = false,
    preserveFrontmatter = false,
    showBreadcrumbs = false,
    showHoverPreview = false,
    breadcrumbPath = [],
    breadcrumbBundleNodeIds = [],
    routeTable,
    currentOutputDirectory = currentPageDirectory ?? '',
    staticAssetNames,
    sourcesExportEnabled,
    openKnowledgeFormatEnabled,
    srsEnabled = false,
    searchEnabled = false,
    folderNavigation,
    normalizedTitleCache,
    contentCache,
    transformFinalHtml,
    deferWrite = false,
    pageTemplate,
    copiedAssetPaths,
    createdDirs,
    enqueueAssetCopy,
  } = options;

  const mdPath = Page.findFullFilesystemPath(directory, pageName);
  let hasCachedRaw = false;
  if (contentCache) {
    const relPath = currentPageDirectory !== undefined && baseContentDirectory === contentCache.baseDir
      ? (currentPageDirectory ? `${currentPageDirectory}/${pageName}.md` : `${pageName}.md`)
      : path.relative(contentCache.baseDir, mdPath).split(path.sep).join('/');
    hasCachedRaw = contentCache.rawByRelPath.has(relPath);
  }
  if (!hasCachedRaw && !fs.existsSync(mdPath)) {
    logger.warn(`render_page_to_html: md_path not found: ${mdPath}`);
    return { htmlPath: null, htmlContent: null, finalHtml: null, srsCards: [] };
  }

  const initialMdContent = getMdContent(directory, pageName, false, undefined, contentCache);

  const page = pageNameToPage[bundleConfig?.sources ? makeBundleNodeKey(pageName, 'md', currentPageDirectory) : pageName];

  if (skipUninterestingLeafPages && page?.isUninterestingLeafPage()) {
    logger.debug(`Skipping ${pageName} as it is an uninteresting leaf page`);
    return { htmlPath: null, htmlContent: null, finalHtml: null, srsCards: [] };
  }

  let mdContent = customProcessPageMarkdown(initialMdContent, bundleSlug, bundleConfig);
  const markdownForAnchors = mdContent;

  const { convertWikiLinks, markdownLinkHtml, renderMarkdownFragmentToHtml, heldEmbeds, renderBody } = createNoteRenderer({
    noteMarkdown: markdownForAnchors, pageNameToPage, bundleConfig, bundleNodeConfigs, bundleSlug, directory,
    outputFolder, baseContentDirectory, baseOutputFolder, currentPageDirectory, currentOutputDirectory,
    processingMode, skipUninterestingLeafPages, linkResolutionMap, allLinkResolutionMaps, routeTable,
    normalizedTitleCache, contentCache, copiedAssetPaths, createdDirs, enqueueAssetCopy,
  });


  const collectedSrsCards: CollectedSrsCard[] = [];
  if (srsEnabled) {
    mdContent = replaceSrsCardsWithCustomElements(mdContent, renderMarkdownFragmentToHtml, (card) => {
      collectedSrsCards.push(card);
    });
  }

  let htmlContent = renderBody(mdContent, showBacklinkContext);

  function createFrontmatterTable(frontmatter: Record<string, unknown>): string | null {
    if (Object.keys(frontmatter).length === 0) {
      return null;
    }
    
    let frontmatterTable = "<table class='frontmatter'>\n";
    for (const [key, value] of Object.entries(frontmatter)) {
      const keyStr = typeof key === 'string' ? key : String(key);
      let valueStr: string;
      
      if (value === null || value === undefined) {
        valueStr = '';
      } else if (typeof value === 'string') {
        valueStr = value;
      } else if (typeof value === 'number' || typeof value === 'boolean') {
        valueStr = String(value);
      } else {
        // For objects and other types, use JSON.stringify
        try {
          valueStr = JSON.stringify(value);
        } catch {
          valueStr = '[Complex Object]';
        }
      }
      
      if (typeof valueStr === 'string' && valueStr.startsWith('"') && valueStr.endsWith('"')) {
        valueStr = valueStr.slice(1, -1);
      }
      
      let valueCell = convertWikiLinks(valueStr);
      valueCell = heldEmbeds.restore(parseMarkdown(valueCell));
      
      if (valueCell.startsWith('<p>') && valueCell.endsWith('</p>')) {
        valueCell = valueCell.slice(3, -4);
      }
      
      frontmatterTable += `<tr><td>${keyStr}</td><td>${valueCell}</td></tr>\n`;
    }
    frontmatterTable += "</table>\n";
    return frontmatterTable;
  }

  if (preserveFrontmatter) {
    const rawMdContent = getMdContent(directory, pageName, true, undefined, contentCache);
    const frontmatter = frontmatterAsDict(rawMdContent);
    const frontmatterTable = createFrontmatterTable(frontmatter);
    if (frontmatterTable) {
      htmlContent = `${frontmatterTable}\n\n<hr>\n\n${htmlContent}`;
    }
  }

  // After markdown conversion, modify the HTML to add our custom classes
  if (htmlContent.includes('<code>')) {
    htmlContent = htmlContent
      .replace(/<pre><code>/g, '<pre><code class="fenced-code">')
      .replace(/<code>/g, '<code class="inline-code">');
  }
  // After converting markdown to HTML, process mermaid diagrams
  if (htmlContent.includes('language-mermaid')) {
    htmlContent = processMermaidDiagrams(htmlContent);
  }

  // Ensure a newline after block-level closing tags (</pre>, </div>) when
  // followed by an opening tag, so the next element doesn't run into them on
  // the same line. The (?=<[^/]) lookahead avoids splitting nested closing
  // tags like </div></div>.
  if (htmlContent.includes('</pre>') || htmlContent.includes('</div>')) {
    htmlContent = htmlContent.replace(/<\/(pre|div)>(?=<[^/])/g, '</$1>\n');
  }

  // Generate backlinks HTML separately (for footer section)
  const configIndex = getBundleNodeConfigIndex(bundleNodeConfigs);
  let backlinksHtml = '';
  if (processBacklinks) {
    // Add backlinks section: the pages whose links resolved to this one.
    const backlinkList = inverseLinks[makeBundleNodeKey(pageName, 'md', currentPageDirectory)];
    if (backlinkList) {
      const backlinks = sortedBacklinks(backlinkList, bundleNodeConfigs);
      if (backlinks.length > 0) {
        if (processingMode === 'each-page') {
          backlinksHtml += "<h2>Backlinks</h2>\n<ul>\n";
        } else {
          backlinksHtml += "<h4>Backlinks</h4>\n<ul>\n";
        }
        
        for (const backlink of backlinks) {
          let shouldInclude = true;
          
          const backlinkConfig = configIndex.byKey.get(backlink);
          if (!backlinkConfig || backlinkConfig.listType !== 'whitelist') {
            shouldInclude = false;
          }
          
          if (backlink === bundleConfigFile.replace('.md', '')) {
            shouldInclude = false;
          }

          if (shouldInclude) {
            let backlinkContextHtml = '';
            
            // Get the backlink's source directory for relative path calculation
            const backlinkSourceDir = backlinkConfig?.sourceGraphSubdirectory || '';
            const backlinkName = backlinkConfig!.bundleNodeName;
            const normalizedBacklinkName = normalizePageTitle(backlinkName, bundleConfig, bundleSlug, normalizedTitleCache);

            if (showBacklinkContext && backlinkConfig?.fileType === 'md') {
              // Find the backlink content in its subdirectory
              // Use baseContentDirectory (source-content root) as the base,
              // not `directory` which is the current page's directory
              const contentRoot = baseContentDirectory || directory;
              const backlinkDir = backlinkSourceDir
                ? `${contentRoot}/${backlinkSourceDir}`
                : contentRoot;
              // Look up the backlink source page's link resolution map so that
              // wiki links inside the context block resolve correctly.
              const backlinkPageIdent = makeBundleNodeKey(backlinkName, 'md', backlinkSourceDir);
              const backlinkResolutionMap = allLinkResolutionMaps?.get(backlinkPageIdent);
              const backlinkInfo = backlinkContext(backlinkDir, backlinkName, pageName, currentPageDirectory,
                backlinkResolutionMap, contentCache);

              for (const info of backlinkInfo) {
                const anchorId = info.anchor_id;
                const block = info.content;
                const backlinkOverrides = {
                  linkResolutionMapOverride: backlinkResolutionMap,
                  currentPageDirectoryOverride: currentPageDirectory,
                };
                const withFixedLinks = convertWikiLinks(block, pageName, backlinkOverrides);
                const withFixedLinksAndBreaks = customProcessBacklinksMarkdown(withFixedLinks, bundleSlug, bundleConfig);
                const html = withInternalLinks(
                  link => markdownLinkHtml(link.isImage, link.textHtml, link.href, pageName, backlinkOverrides, link.title),
                  () => heldEmbeds.restore(parseMarkdown(withFixedLinksAndBreaks))
                );
                
                // Calculate relative path for "see in context" link
                const encodedBacklinkName = encodeURIComponent(normalizedBacklinkName);
                const conventionalTargetPath = backlinkSourceDir
                  ? `${backlinkSourceDir}/${normalizedBacklinkName}.html`
                  : `${normalizedBacklinkName}.html`;
                const plannedRoute = routeTable?.get(backlinkConfig!.bundleNodeId);
                const plannedTargetPath = plannedRoute !== conventionalTargetPath ? plannedRoute : undefined;
                const targetPath = plannedTargetPath ?? (backlinkSourceDir
                  ? `${backlinkSourceDir}/${encodedBacklinkName}.html`
                  : `${encodedBacklinkName}.html`);
                const relativeContextPath = calculateRelativePath(currentOutputDirectory, targetPath);
                const relativeContextUrl = plannedTargetPath
                  ? encodePathForUrl(relativeContextPath)
                  : relativeContextPath;
                
                backlinkContextHtml += `
              <div class="backlink-context-container">
                <div class="backlink-context">
                  ${html}
                </div>
                <a class="backlink-see-in-context" href="${relativeContextUrl}#${anchorId}"><i>see in context</i></a>
              </div>
            `;
              }
            }

          if (processingMode === 'each-page') {
            // Calculate relative path from current page to backlink page
            const encodedBacklinkName = encodeURIComponent(normalizedBacklinkName);
            const conventionalTargetPath = backlinkSourceDir
              ? `${backlinkSourceDir}/${normalizedBacklinkName}.html`
              : `${normalizedBacklinkName}.html`;
            const plannedRoute = routeTable?.get(backlinkConfig!.bundleNodeId);
            const plannedTargetPath = plannedRoute !== conventionalTargetPath ? plannedRoute : undefined;
            const targetPath = plannedTargetPath ?? (backlinkSourceDir
              ? `${backlinkSourceDir}/${encodedBacklinkName}.html`
              : `${encodedBacklinkName}.html`);
            const relativePath = calculateRelativePath(currentOutputDirectory, targetPath);
            const relativeUrl = plannedTargetPath ? encodePathForUrl(relativePath) : relativePath;
            backlinksHtml += `<li class="backlink"><a href="${relativeUrl}">${normalizedBacklinkName}</a>${backlinkContextHtml}</li>\n`;
          } else if (processingMode === 'single-page') {
            const anchor = anchorNameFor(normalizedBacklinkName);
            backlinksHtml += `<li class="backlink"><a href="#${anchor}">${normalizedBacklinkName}</a>${backlinkContextHtml}</li>\n`;
          }
          }
        }
        backlinksHtml += "</ul>\n";
      }
    }
  }

  const template = pageTemplate ?? getPageTemplate();

  const pageTitle = normalizePageTitle(pageName, bundleConfig, bundleSlug, normalizedTitleCache);

  if (processingMode === 'single-page') {
    const anchor = anchorNameFor(pageTitle);
    htmlContent = `<h2 id='${anchor}'>Page: ${pageTitle}</h2>\n` + htmlContent;
  }

  // Calculate assets prefix based on current directory depth
  // Pages in subdirectories need to go up to find the shared assets
  const depth = currentOutputDirectory ? currentOutputDirectory.split('/').filter(p => p).length : 0;
  const assetsPrefix = '../'.repeat(depth) + '_mw_assets/';

  // Generate breadcrumb HTML if enabled
  let breadcrumbHtml = '';
  if (showBreadcrumbs && breadcrumbPath.length > 1) {
    // Don't show breadcrumbs on the initial page (breadcrumbPath would just be itself)
    const breadcrumbItems: string[] = [];
    
    for (let i = 0; i < breadcrumbPath.length; i++) {
      const pathPageTitle = breadcrumbPath[i];
      const isLast = i === breadcrumbPath.length - 1;
      const normalizedTitle = normalizePageTitle(pathPageTitle, bundleConfig, bundleSlug, normalizedTitleCache);
      
      if (isLast) {
        // Current page - no link, just text
        breadcrumbItems.push(`<span class="breadcrumb-current">${normalizedTitle}</span>`);
      } else {
        // Find the source directory of this breadcrumb page to compute relative path
        const breadcrumbBundleNodeConfig = breadcrumbBundleNodeIds[i]
          ? configIndex.byId.get(breadcrumbBundleNodeIds[i])
          : configIndex.findByName(pathPageTitle);
        const breadcrumbSourceDir = breadcrumbBundleNodeConfig?.sourceGraphSubdirectory || '';
        const encodedBreadcrumbName = encodeURIComponent(normalizedTitle);
        const conventionalTargetPath = breadcrumbSourceDir
          ? `${breadcrumbSourceDir}/${normalizedTitle}.html`
          : `${normalizedTitle}.html`;
        const plannedRoute = breadcrumbBundleNodeConfig
          ? routeTable?.get(breadcrumbBundleNodeConfig.bundleNodeId)
          : undefined;
        const plannedTargetPath = plannedRoute !== conventionalTargetPath ? plannedRoute : undefined;
        const targetPath = plannedTargetPath ?? (breadcrumbSourceDir
          ? `${breadcrumbSourceDir}/${encodedBreadcrumbName}.html`
          : `${encodedBreadcrumbName}.html`);
        const relativePath = calculateRelativePath(currentOutputDirectory, targetPath);
        const relativeUrl = plannedTargetPath ? encodePathForUrl(relativePath) : relativePath;
        breadcrumbItems.push(`<a href="${relativeUrl}" class="breadcrumb-link">${normalizedTitle}</a>`);
      }
    }
    
    breadcrumbHtml = `<nav class="breadcrumbs" aria-label="Breadcrumb">${breadcrumbItems.join('<span class="breadcrumb-separator">→</span>')}</nav>`;
  }

  // Render the template with the HTML content
  const includeMermaid = htmlContent.includes('class="mermaid"') || htmlContent.includes('language-mermaid');
  const includeCallouts = htmlContent.includes('class="callout ');
  const includeExcalidraw = htmlContent.includes('meadow-excalidraw-embed') || htmlContent.includes('meadow-excalidraw-page');
  const includeSvgEmbed = htmlContent.includes('meadow-svg-embed');
  const includePdf = htmlContent.includes('meadow-pdf-embed');
  // Empty string means base was disabled; only pass to template if non-empty
  const styleCssRaw = staticAssetNames?.styleCss ?? 'style.css';
  const styleCss = styleCssRaw || undefined;
  const javascriptJsRaw = staticAssetNames?.javascriptJs ?? 'javascript.js';
  const javascriptJs = javascriptJsRaw || undefined;
  const mermaidMinJs = staticAssetNames?.mermaidMinJs ?? 'mermaid.min.js';
  const calloutsCss = staticAssetNames?.calloutsCss ?? 'callouts.css';
  const excalidrawCss = staticAssetNames?.excalidrawCss ?? 'meadow-excalidraw.css';
  const excalidrawVendorJs = staticAssetNames?.excalidrawVendorJs ?? 'excalidraw-vendor.js';
  const excalidrawJs = staticAssetNames?.excalidrawJs ?? 'meadow-excalidraw.js';
  const svgCss = staticAssetNames?.svgCss ?? 'meadow-svg.css';
  const svgJs = staticAssetNames?.svgJs ?? 'meadow-svg.js';
  const pdfAssets = pdfTemplateAssets(staticAssetNames);
  const srsCss = staticAssetNames?.srsCss
    ?? `${CUSTOMIZATION_ASSETS_DIRECTORY}/${SPACED_REPETITION_ASSETS_DIRECTORY}/srs.css`;
  const srsJs = staticAssetNames?.srsJs
    ?? `${CUSTOMIZATION_ASSETS_DIRECTORY}/${SPACED_REPETITION_ASSETS_DIRECTORY}/srs.js`;
  const searchCss = staticAssetNames?.searchCss ?? 'cust/search/search.css';
  const searchJs = staticAssetNames?.searchJs ?? 'cust/search/search.js';
  const hoverPreviewCss = staticAssetNames?.hoverPreviewCss ?? 'cust/hover_preview/hover-preview.css';
  const hoverPreviewJs = staticAssetNames?.hoverPreviewJs ?? 'cust/hover_preview/hover-preview.js';
  const folderNavigationCss = staticAssetNames?.folderNavigationCss ?? 'cust/folder_nav/folder-nav.css';
  const folderNavigationDataJs = staticAssetNames?.folderNavigationDataJs ?? 'cust/folder_nav/folder-nav-data.js';
  const folderNavigationJs = staticAssetNames?.folderNavigationJs ?? 'cust/folder_nav/folder-nav.js';
  const globalStyleCss = staticAssetNames?.globalStyleCss;
  const bundleStyleCss = staticAssetNames?.bundleStyleCss;
  const globalJavascriptJs = staticAssetNames?.globalJavascriptJs;
  const bundleJavascriptJs = staticAssetNames?.bundleJavascriptJs;
  const srsPageId = currentOutputDirectory
    ? `${currentOutputDirectory}/${outputFilename}.html`
    : `${outputFilename}.html`;
  const downloadArtifacts: Array<{ label: string; title: string; manifest_url: string; browse_url?: string }> = [];
  if (sourcesExportEnabled) {
    downloadArtifacts.push({
      label: 'sources',
      title: 'Download source files as ZIP',
      manifest_url: `${assetsPrefix}${CUSTOMIZATION_ASSETS_DIRECTORY}/${SOURCES_EXPORT_ASSETS_DIRECTORY}/${SOURCES_EXPORT_MANIFEST_FILENAME}`,
    });
  }
  if (openKnowledgeFormatEnabled) {
    downloadArtifacts.push({
      label: 'OKF',
      title: 'Open Knowledge Format package',
      manifest_url: `${assetsPrefix}${CUSTOMIZATION_ASSETS_DIRECTORY}/${OPEN_KNOWLEDGE_FORMAT_ASSETS_DIR}/${OPEN_KNOWLEDGE_FORMAT_MANIFEST_FILENAME}`,
      browse_url: `${assetsPrefix}${CUSTOMIZATION_ASSETS_DIRECTORY}/${OPEN_KNOWLEDGE_FORMAT_ASSETS_DIR}/${OPEN_KNOWLEDGE_FORMAT_BUNDLE_DIR}/index.md`,
    });
  }
  const fullPageContent = template({
    content: htmlContent,
    page_title: pageTitle,
    assets_prefix: assetsPrefix,
    breadcrumbs: breadcrumbHtml,
    backlinks: backlinksHtml,
    include_mermaid: includeMermaid,
    include_callouts: includeCallouts,
    include_excalidraw: includeExcalidraw,
    include_svg_embed: includeSvgEmbed,
    include_media: htmlContent.includes('meadow-media-frame'),
    ...mediaTemplateAssets(staticAssetNames),
    include_pdf: includePdf,
    style_css: styleCss,
    javascript_js: javascriptJs,
    global_style_css: globalStyleCss,
    bundle_style_css: bundleStyleCss,
    global_javascript_js: globalJavascriptJs,
    bundle_javascript_js: bundleJavascriptJs,
    mermaid_min_js: mermaidMinJs,
    callouts_css: calloutsCss,
    excalidraw_css: excalidrawCss,
    excalidraw_vendor_js: excalidrawVendorJs,
    excalidraw_js: excalidrawJs,
    svg_css: svgCss,
    svg_js: svgJs,
    ...pdfAssets,
    srs_css: srsCss,
    srs_js: srsJs,
    search_css: searchCss,
    search_js: searchJs,
    hover_preview_css: hoverPreviewCss,
    hover_preview_js: hoverPreviewJs,
    folder_navigation_enabled: Boolean(folderNavigation),
    folder_navigation_css: folderNavigationCss,
    folder_navigation_data_js: folderNavigationDataJs,
    folder_navigation_js: folderNavigationJs,
    folder_navigation_storage_key: folderNavigation?.storageKey ?? '',
    folder_navigation_default_open: folderNavigation?.defaultOpen !== false,
    srs_enabled: srsEnabled,
    srs_bundle_guid: bundleConfig.bundleGuid || '',
    srs_page_id: srsPageId,
    include_hover_preview: showHoverPreview,
    downloadable_artifacts_enabled: downloadArtifacts.length > 0,
    header_actions_enabled: downloadArtifacts.length > 0 || searchEnabled || Boolean(folderNavigation),
    download_artifacts: downloadArtifacts,
    search_enabled: searchEnabled,
  });

  let htmlPath: string | null = null;
  let finalHtml: string | null = null;

  if (processingMode === 'each-page') {
    const htmlFilename = `${outputFilename}.html`;
    htmlPath = path.join(outputFolder, htmlFilename);
    let finalContent = fullPageContent;
    if (bundleSlug) {
      finalContent = HooksLoader.tryExecuteHtmlPostProcessing(bundleSlug, fullPageContent, pageName, bundleConfig);
    }
    if (transformFinalHtml) {
      finalContent = transformFinalHtml(finalContent);
    }
    finalHtml = finalContent;
    if (!deferWrite) {
      fs.writeFileSync(htmlPath, finalContent);
    }

    logger.debug(`Rendered page to HTML: ${pageName}`);
  }

  return { htmlPath, htmlContent, finalHtml, srsCards: collectedSrsCards };
}

export function renderGeneratedBundleNodeToHtml(args: {
  outputRoot: string;
  outputRoute: string;
  pageTitle: string;
  bodyHtml: string;
  breadcrumbHtml: string;
  staticAssetNames?: RenderOptions['staticAssetNames'];
  bundleConfig: BundleConfig;
  bundleSlug?: string;
  sourcesExportEnabled?: boolean;
  openKnowledgeFormatEnabled?: boolean;
  searchEnabled?: boolean;
  hoverPreviewEnabled?: boolean;
  folderNavigation?: RenderOptions['folderNavigation'];
  pageTemplate?: RenderOptions['pageTemplate'];
  transformFinalHtml?: RenderOptions['transformFinalHtml'];
  deferWrite?: boolean;
  onFinalHtml?: (outputPath: string, html: string) => void;
}): string {
  const outputDirectory = path.posix.dirname(args.outputRoute) === '.' ? '' : path.posix.dirname(args.outputRoute);
  const assetsPrefix = '../'.repeat(outputDirectory.split('/').filter(Boolean).length) + '_mw_assets/';
  const assets = args.staticAssetNames;
  const downloadArtifacts: Array<{ label: string; title: string; manifest_url: string; browse_url?: string }> = [];
  if (args.sourcesExportEnabled) {
    downloadArtifacts.push({
      label: 'sources',
      title: 'Download source files as ZIP',
      manifest_url: `${assetsPrefix}${CUSTOMIZATION_ASSETS_DIRECTORY}/${SOURCES_EXPORT_ASSETS_DIRECTORY}/${SOURCES_EXPORT_MANIFEST_FILENAME}`,
    });
  }
  if (args.openKnowledgeFormatEnabled) {
    downloadArtifacts.push({
      label: 'OKF',
      title: 'Open Knowledge Format package',
      manifest_url: `${assetsPrefix}${CUSTOMIZATION_ASSETS_DIRECTORY}/${OPEN_KNOWLEDGE_FORMAT_ASSETS_DIR}/${OPEN_KNOWLEDGE_FORMAT_MANIFEST_FILENAME}`,
      browse_url: `${assetsPrefix}${CUSTOMIZATION_ASSETS_DIRECTORY}/${OPEN_KNOWLEDGE_FORMAT_ASSETS_DIR}/${OPEN_KNOWLEDGE_FORMAT_BUNDLE_DIR}/index.md`,
    });
  }
  const template = args.pageTemplate ?? getPageTemplate();
  const fullPageContent = template({
    content: args.bodyHtml,
    page_title: args.pageTitle,
    assets_prefix: assetsPrefix,
    breadcrumbs: args.breadcrumbHtml,
    backlinks: '',
    include_mermaid: false,
    include_callouts: false,
    include_excalidraw: false,
    style_css: assets?.styleCss ?? 'style.css',
    javascript_js: assets?.javascriptJs ?? 'javascript.js',
    global_style_css: assets?.globalStyleCss,
    bundle_style_css: assets?.bundleStyleCss,
    global_javascript_js: assets?.globalJavascriptJs,
    bundle_javascript_js: assets?.bundleJavascriptJs,
    mermaid_min_js: assets?.mermaidMinJs ?? 'mermaid.min.js',
    callouts_css: assets?.calloutsCss ?? 'callouts.css',
    structural_pages_css: assets?.structuralPagesCss ?? 'structural-pages.css',
    search_css: assets?.searchCss ?? 'cust/search/search.css',
    search_js: assets?.searchJs ?? 'cust/search/search.js',
    hover_preview_css: assets?.hoverPreviewCss ?? 'cust/hover_preview/hover-preview.css',
    hover_preview_js: assets?.hoverPreviewJs ?? 'cust/hover_preview/hover-preview.js',
    folder_navigation_enabled: Boolean(args.folderNavigation),
    folder_navigation_css: assets?.folderNavigationCss ?? 'cust/folder_nav/folder-nav.css',
    folder_navigation_data_js: assets?.folderNavigationDataJs ?? 'cust/folder_nav/folder-nav-data.js',
    folder_navigation_js: assets?.folderNavigationJs ?? 'cust/folder_nav/folder-nav.js',
    folder_navigation_storage_key: args.folderNavigation?.storageKey ?? '',
    folder_navigation_default_open: args.folderNavigation?.defaultOpen !== false,
    srs_enabled: false,
    include_hover_preview: args.hoverPreviewEnabled === true,
    downloadable_artifacts_enabled: downloadArtifacts.length > 0,
    header_actions_enabled: downloadArtifacts.length > 0 || args.searchEnabled || Boolean(args.folderNavigation),
    download_artifacts: downloadArtifacts,
    search_enabled: args.searchEnabled === true,
  });
  const outputPath = path.join(args.outputRoot, ...args.outputRoute.split('/'));
  let finalContent = args.bundleSlug
    ? HooksLoader.tryExecuteHtmlPostProcessing(args.bundleSlug, fullPageContent, args.pageTitle, args.bundleConfig)
    : fullPageContent;
  if (args.transformFinalHtml) {
    finalContent = args.transformFinalHtml(finalContent);
  }
  args.onFinalHtml?.(outputPath, finalContent);
  if (!args.deferWrite) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, finalContent);
  }
  return outputPath;
}

/** Backlinks in page-name order, as a reader scans them; the key orders two pages with one name. */
function sortedBacklinks(keys: string[], bundleNodeConfigs: BundleNodeConfig[]): string[] {
  const unique = [...new Set(keys)];
  const configIndex = getBundleNodeConfigIndex(bundleNodeConfigs);
  const names = new Map(unique.map(key => [key, configIndex.byKey.get(key)?.bundleNodeName ?? key]));
  const name = (key: string) => names.get(key)!;
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return unique.sort((a, b) => compare(name(a), name(b)) || compare(a, b));
}

/**
 * Builds the simple backlinks `<h2>Backlinks</h2><ul>...` block used by the
 * standalone Excalidraw and PDF pages. Only includes whitelisted sources; no
 * context blocks or "see in context" links (those add nothing for a drawing
 * or a PDF).
 */
export function renderSimpleBacklinksHtml(
  pageTitle: string,
  currentPageDirectory: string,
  inverseLinks: InverseLinks,
  bundleNodeConfigs: BundleNodeConfig[],
  bundleConfig: BundleConfig,
  bundleSlug?: string,
  routeTable?: RenderOptions['routeTable'],
  currentOutputDirectory: string = currentPageDirectory,
  fileType: string = 'excalidraw',
  normalizedTitleCache?: Map<string, string>,
): string {
  const list = inverseLinks[makeBundleNodeKey(pageTitle, fileType, currentPageDirectory)] ?? [];
  const sorted = sortedBacklinks(list, bundleNodeConfigs);
  if (sorted.length === 0) return '';

  const configIndex = getBundleNodeConfigIndex(bundleNodeConfigs);
  let html = '<h2>Backlinks</h2>\n<ul>\n';
  for (const backlink of sorted) {
    const cfg = configIndex.byKey.get(backlink);
    if (!cfg || cfg.listType !== 'whitelist') continue;
    const sourceDir = cfg.sourceGraphSubdirectory || '';
    const normName = normalizePageTitle(cfg.bundleNodeName, bundleConfig, bundleSlug, normalizedTitleCache);
    const encoded = encodeURIComponent(normName);
    const conventionalTargetPath = sourceDir ? `${sourceDir}/${normName}.html` : `${normName}.html`;
    const plannedRoute = routeTable?.get(cfg.bundleNodeId);
    const plannedTargetPath = plannedRoute !== conventionalTargetPath ? plannedRoute : undefined;
    const targetPath = plannedTargetPath ?? (sourceDir ? `${sourceDir}/${encoded}.html` : `${encoded}.html`);
    const relativePath = calculateRelativePath(currentOutputDirectory, targetPath);
    const relUrl = plannedTargetPath ? encodePathForUrl(relativePath) : relativePath;
    html += `<li class="backlink"><a href="${relUrl}">${normName}</a></li>\n`;
  }
  html += '</ul>\n';
  return html;
}

/**
 * Renders a standalone HTML page for an Excalidraw drawing. The body is a
 * placeholder container that the client renderer (meadow-excalidraw.js) fills
 * with the drawing by fetching the source markdown and calling Excalidraw's
 * own exportToSvg — same renderer the Obsidian editor uses.
 */
export function renderExcalidrawPageToHtml(args: StandalonePageArgs & {
  sourceMdPath: string;
  drawingMdHref: string; // href the client uses to fetch the source `.excalidraw.md`
  clientLinkMap?: Record<string, import('./linkModificationService.js').ExcalidrawTrackedLink>; // server-resolved wikilinks-inside-drawing
  clientUntrackedLinks?: string[]; // wikilinks-inside-drawing whose target isn't whitelisted
  clientEmbeddedFileMap?: Record<string, string>; // embedded-file wikilinks whose source files are publishable
  clientUntrackedEmbeddedFiles?: string[]; // embedded-file wikilinks whose source files are not publishable
}): string | null {
  const {
    sourceMdPath,
    drawingMdHref,
    clientLinkMap,
    clientUntrackedLinks,
    clientEmbeddedFileMap,
    clientUntrackedEmbeddedFiles,
  } = args;

  if (!fs.existsSync(sourceMdPath)) {
    logger.warn(`Excalidraw source not found: ${sourceMdPath}`);
    return null;
  }

  const linksAttr = clientLinkMap && Object.keys(clientLinkMap).length > 0
    ? ` data-meadow-excalidraw-links="${escapeHtmlAttribute(JSON.stringify(clientLinkMap))}"`
    : '';
  const untrackedAttr = clientUntrackedLinks && clientUntrackedLinks.length > 0
    ? ` data-meadow-excalidraw-untracked-links="${escapeHtmlAttribute(JSON.stringify(clientUntrackedLinks))}"`
    : '';
  const embeddedFilesAttr = clientEmbeddedFileMap && Object.keys(clientEmbeddedFileMap).length > 0
    ? ` data-meadow-excalidraw-files="${escapeHtmlAttribute(JSON.stringify(clientEmbeddedFileMap))}"`
    : '';
  const untrackedEmbeddedFilesAttr = clientUntrackedEmbeddedFiles && clientUntrackedEmbeddedFiles.length > 0
    ? ` data-meadow-excalidraw-untracked-files="${escapeHtmlAttribute(JSON.stringify(clientUntrackedEmbeddedFiles))}"`
    : '';
  const bodyHtml = `<div class="meadow-excalidraw-page" data-meadow-excalidraw-src="${drawingMdHref}"${linksAttr}${untrackedAttr}${embeddedFilesAttr}${untrackedEmbeddedFilesAttr}><span class="meadow-excalidraw-loading">Loading drawing…</span></div>`;

  return writeStandalonePage({ ...args, bodyHtml: mediaFrameHtml({ fileType: 'excalidraw', src: drawingMdHref, standalone: true, contentHtml: bodyHtml }), includeExcalidraw: true });
}

function mediaTemplateAssets(names?: import('./types.js').StaticAssetNames) {
  return { media_css: names?.mediaCss || 'meadow-media.css', media_js: names?.mediaJs || 'meadow-media.js' };
}

/** The template names of the PDF viewer's assets, as hashed in `_mw_assets`. */
function pdfTemplateAssets(staticAssetNames?: import('./types.js').StaticAssetNames) {
  return {
    pdf_css: staticAssetNames?.pdfCss || 'meadow-pdf.css',
    pdf_vendor_js: staticAssetNames?.pdfVendorJs || 'pdf-vendor.js',
    pdf_worker_js: staticAssetNames?.pdfWorkerJs || 'pdf-worker.js',
    pdf_js: staticAssetNames?.pdfJs || 'meadow-pdf.js',
  };
}

type StandalonePageArgs = {
  outputFolder: string;
  outputFilename: string; // page-title without extension
  pageTitle: string;
  currentPageDirectory: string;
  breadcrumbHtml: string;
  backlinksHtml: string;
  staticAssetNames?: import('./types.js').StaticAssetNames;
  bundleConfig: BundleConfig;
  bundleSlug?: string;
  searchEnabled: boolean;
  folderNavigation?: import('./types.js').FolderNavigationRenderOptions;
  pageTemplate?: RenderOptions['pageTemplate'];
  transformFinalHtml?: RenderOptions['transformFinalHtml'];
  deferWrite?: boolean;
  onFinalHtml?: (outputPath: string, html: string) => void;
};

/**
 * Writes a page whose body a client renderer fills: a standalone Excalidraw
 * drawing or PDF, with the bundle's breadcrumbs, backlinks, and navigation.
 */
function writeStandalonePage(args: StandalonePageArgs & {
  bodyHtml: string;
  includeExcalidraw?: boolean;
  includePdf?: boolean;
}): string {
  const {
    outputFolder,
    outputFilename,
    pageTitle,
    currentPageDirectory,
    breadcrumbHtml,
    backlinksHtml,
    staticAssetNames,
    bundleConfig,
    bundleSlug,
    searchEnabled,
    folderNavigation,
    bodyHtml,
  } = args;

  const depth = currentPageDirectory ? currentPageDirectory.split('/').filter(p => p).length : 0;
  const assetsPrefix = '../'.repeat(depth) + '_mw_assets/';

  const styleCssRaw = staticAssetNames?.styleCss ?? 'style.css';
  const styleCss = styleCssRaw || undefined;
  const javascriptJsRaw = staticAssetNames?.javascriptJs ?? 'javascript.js';
  const javascriptJs = javascriptJsRaw || undefined;
  const mermaidMinJs = staticAssetNames?.mermaidMinJs ?? 'mermaid.min.js';
  const calloutsCss = staticAssetNames?.calloutsCss ?? 'callouts.css';
  const excalidrawCss = staticAssetNames?.excalidrawCss ?? 'meadow-excalidraw.css';
  const excalidrawVendorJs = staticAssetNames?.excalidrawVendorJs ?? 'excalidraw-vendor.js';
  const excalidrawJs = staticAssetNames?.excalidrawJs ?? 'meadow-excalidraw.js';
  const searchCss = staticAssetNames?.searchCss ?? 'cust/search/search.css';
  const searchJs = staticAssetNames?.searchJs ?? 'cust/search/search.js';
  const folderNavigationCss = staticAssetNames?.folderNavigationCss ?? 'cust/folder_nav/folder-nav.css';
  const folderNavigationDataJs = staticAssetNames?.folderNavigationDataJs ?? 'cust/folder_nav/folder-nav-data.js';
  const folderNavigationJs = staticAssetNames?.folderNavigationJs ?? 'cust/folder_nav/folder-nav.js';
  const globalStyleCss = staticAssetNames?.globalStyleCss;
  const bundleStyleCss = staticAssetNames?.bundleStyleCss;
  const globalJavascriptJs = staticAssetNames?.globalJavascriptJs;
  const bundleJavascriptJs = staticAssetNames?.bundleJavascriptJs;

  const template = args.pageTemplate ?? getPageTemplate();

  const fullPageContent = template({
    content: bodyHtml,
    page_title: pageTitle,
    assets_prefix: assetsPrefix,
    breadcrumbs: breadcrumbHtml,
    backlinks: backlinksHtml,
    include_mermaid: false,
    include_callouts: false,
    include_excalidraw: args.includeExcalidraw ?? false,
    include_svg_embed: bodyHtml.includes('meadow-svg-embed'),
    svg_css: staticAssetNames?.svgCss || 'meadow-svg.css',
    svg_js: staticAssetNames?.svgJs || 'meadow-svg.js',
    include_media: bodyHtml.includes('meadow-media-frame'),
    ...mediaTemplateAssets(staticAssetNames),
    include_pdf: args.includePdf ?? false,
    ...pdfTemplateAssets(staticAssetNames),
    style_css: styleCss,
    javascript_js: javascriptJs,
    global_style_css: globalStyleCss,
    bundle_style_css: bundleStyleCss,
    global_javascript_js: globalJavascriptJs,
    bundle_javascript_js: bundleJavascriptJs,
    mermaid_min_js: mermaidMinJs,
    callouts_css: calloutsCss,
    excalidraw_css: excalidrawCss,
    excalidraw_vendor_js: excalidrawVendorJs,
    excalidraw_js: excalidrawJs,
    search_css: searchCss,
    search_js: searchJs,
    folder_navigation_enabled: Boolean(folderNavigation),
    folder_navigation_css: folderNavigationCss,
    folder_navigation_data_js: folderNavigationDataJs,
    folder_navigation_js: folderNavigationJs,
    folder_navigation_storage_key: folderNavigation?.storageKey ?? '',
    folder_navigation_default_open: folderNavigation?.defaultOpen !== false,
    srs_enabled: false,
    include_hover_preview: false,
    header_actions_enabled: searchEnabled || Boolean(folderNavigation),
    search_enabled: searchEnabled,
  });

  const htmlPath = path.join(outputFolder, `${outputFilename}.html`);
  let finalContent = fullPageContent;
  if (bundleSlug) {
    finalContent = HooksLoader.tryExecuteHtmlPostProcessing(bundleSlug, fullPageContent, pageTitle, bundleConfig);
  }
  if (args.transformFinalHtml) {
    finalContent = args.transformFinalHtml(finalContent);
  }
  args.onFinalHtml?.(htmlPath, finalContent);
  if (!args.deferWrite) {
    fs.writeFileSync(htmlPath, finalContent);
  }
  logger.debug(`Rendered standalone page to HTML: ${pageTitle}`);

  return htmlPath;
}

/**
 * Renders a standalone HTML page for a PDF. The body is a viewer that the
 * client renderer (meadow-pdf.js) fills with the PDF's pages using pdf.js,
 * with the PDF's own links going where they resolve in the bundle.
 */
export function renderPdfPageToHtml(args: StandalonePageArgs & {
  pdfHref: string; // href of the PDF file, relative to the page
  clientLinkMap: Record<string, import('./linkModificationService.js').ExcalidrawTrackedLink>;
  clientUntrackedLinks: string[];
}): string {
  const attributes = pdfViewerAttributes(args.pdfHref, { tracked: args.clientLinkMap, untracked: args.clientUntrackedLinks });
  const bodyHtml = `<div class="meadow-pdf-embed meadow-pdf-page"${attributes}><span class="meadow-pdf-loading">Loading PDF…</span></div>`;
  return writeStandalonePage({ ...args, bodyHtml: mediaFrameHtml({ fileType: 'pdf', src: args.pdfHref, standalone: true, contentHtml: bodyHtml }), includePdf: true });
}

export function renderMediaPageToHtml(args: StandalonePageArgs & { mediaHref: string; fileType: string }): string {
  return writeStandalonePage({ ...args, bodyHtml: mediaFrameHtml({ fileType: args.fileType, src: args.mediaHref, alt: args.pageTitle, standalone: true,
    contentHtml: args.fileType === 'svg' ? `<iframe class="meadow-svg-embed" src="${escapeHtmlAttribute(args.mediaHref)}" title="${escapeHtmlAttribute(args.pageTitle)}" sandbox="allow-same-origin"></iframe>` : undefined }) });
}

function contentToBlockId(content: string): string {
  const hash = createHash('sha1').update(content).digest('hex');
  return hash.substring(0, 7);
}

// Merge a footnote definition (`[^id]: ...`) with any subsequent
// indent-continuation paragraphs so marked-footnote sees them as one block.
// Without this, addBlockAnchors inserts anchors between them and the
// continuation paragraphs get parsed as indented code blocks instead.
function mergeFootnoteContinuations(
  blocks: ReturnType<typeof splitMarkdownBlocks>
): ReturnType<typeof splitMarkdownBlocks> {
  let hasFootnote = false;
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].content.startsWith('[^')) {
      hasFootnote = true;
      break;
    }
  }
  if (!hasFootnote) return blocks;

  const merged: ReturnType<typeof splitMarkdownBlocks> = [];
  let inFootnote = false;
  for (const b of blocks) {
    const startsFootnote = /^\[\^[^\]]+\]:/.test(b.content);
    const isIndentedContinuation = /^(?: {4}|\t)/.test(b.content);
    if (startsFootnote) {
      merged.push({ ...b });
      inFootnote = true;
    } else if (inFootnote && isIndentedContinuation) {
      merged[merged.length - 1].content += '\n\n' + b.content;
      merged[merged.length - 1].end = b.end;
    } else {
      merged.push({ ...b });
      inFootnote = false;
    }
  }
  return merged;
}

/**
 * Each block of the markdown content with its anchor.
 * @param mdContent - The content to anchor (may be converted with HTML links)
 * @param originalForHashing - Optional original markdown content to use for computing hashes.
 *                             If provided, hashes are computed from this content to ensure
 *                             consistency between page rendering and backlink context generation.
 */
function anchoredBlocks(mdContent: string, originalForHashing?: string): { block: BlockInfo; blockId: string; anchor: string }[] {
  const blocks = mergeFootnoteContinuations(splitMarkdownBlocks(mdContent));
  const hashBlocks = originalForHashing && originalForHashing !== mdContent
    ? mergeFootnoteContinuations(splitMarkdownBlocks(originalForHashing))
    : blocks;
  
  const anchored: { block: BlockInfo; blockId: string; anchor: string }[] = [];
  
  // Track hash occurrences to handle duplicates
  const hashCounts: Map<string, number> = new Map();
  
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    // Use the corresponding block from hashBlocks for computing the hash
    const hashBlock = hashBlocks[i] || block;
    const baseHash = contentToBlockId(hashBlock.content);
    
    // Get the current count for this hash (0 if first occurrence)
    const count = hashCounts.get(baseHash) || 0;
    hashCounts.set(baseHash, count + 1);
    
    // Only append increment for duplicates (second occurrence and beyond)
    const blockId = count === 0 ? `block-${baseHash}` : `block-${baseHash}-${count + 1}`;
    anchored.push({ block, blockId, anchor: `<a id="${blockId}" class="block-anchor"></a>` });
  }
  
  return anchored;
}

/** A block of a backlinking page, with the links it is matched by, each found once. */
class BacklinkSourceBlock {
  private linkNames?: string[];
  private linkTargets?: string[];

  constructor(readonly index: number, readonly anchorId: string, readonly content: string, private readonly definitions: Links) {}

  /** Wikilink file names and Markdown link stems, compared with page names. */
  get links(): string[] {
    if (!this.linkNames) {
      this.linkNames = this.content.includes('[[')
        ? markdownContentToPageLinkFilenames(this.content)
        : [];
      extractMarkdownLinkFilenames(this.content, this.linkNames, this.definitions);
    }
    return this.linkNames;
  }

  /** Wikilink texts and Markdown link destinations, compared with resolved link texts. */
  get targets(): string[] {
    if (!this.linkTargets) {
      const targets: string[] = [];
      if (this.content.includes('[[')) {
        for (const match of blankOutCode(this.content).matchAll(/\[\[(.*?)\]\]/g)) {
          targets.push(match[1]);
        }
      }
      const mdLinks = markdownLinkDestinations(this.content, this.definitions);
      for (let i = 0; i < mdLinks.length; i++) targets.push(mdLinks[i]);
      this.linkTargets = targets;
    }
    return this.linkTargets;
  }
}

/** A backlinking page's blocks and reference definitions, which every page it links to reads. */
class BacklinkSource {
  readonly definitionMarkdown: string;
  readonly blocks: BacklinkSourceBlock[];
  private readonly definitions: Links;
  private readonly tables = new Map<BacklinkSourceBlock, { header: string; rows: BacklinkSourceBlock[] } | null>();
  private blocksByTargetIndex?: Map<string, BacklinkSourceBlock[]>;
  private blocksByLinkNameIndex?: Map<string, BacklinkSourceBlock[]>;

  constructor(mdContent: string) {
    // Reference-style links in a block may use definitions from anywhere on the page.
    const definitions = referenceDefinitions(mdContent);
    this.definitionMarkdown = referenceDefinitionMarkdown(definitions);
    const anchored = anchoredBlocks(mdContent);
    const blocks: BacklinkSourceBlock[] = [];
    if (anchored.length === 0) {
      blocks.push(new BacklinkSourceBlock(0, '', '', definitions));
    } else {
      for (let i = 0; i < anchored.length; i++) {
        const { block, blockId, anchor } = anchored[i];
        if (!block.content.includes('\n\n') && !block.content.includes('block-anchor')) {
          blocks.push(new BacklinkSourceBlock(blocks.length, blockId, block.content.trim(), definitions));
        } else {
          const parts = `${block.content}\n${anchor}`.split('\n\n');
          for (let p = 0; p < parts.length; p++) {
            const { anchorId, content } = stripAndReturnBlockAnchorIds(parts[p]);
            blocks.push(new BacklinkSourceBlock(blocks.length, anchorId, content, definitions));
          }
        }
      }
    }
    this.blocks = blocks;
    this.definitions = definitions;
  }

  private getBlocksByTarget(): Map<string, BacklinkSourceBlock[]> {
    if (!this.blocksByTargetIndex) {
      const index = new Map<string, BacklinkSourceBlock[]>();
      for (let i = 0; i < this.blocks.length; i++) {
        const block = this.blocks[i];
        const targets = block.targets;
        if (targets.length === 0) continue;
        const seen = targets.length > 1 ? new Set<string>() : undefined;
        for (let t = 0; t < targets.length; t++) {
          const target = targets[t];
          if (seen) {
            if (seen.has(target)) continue;
            seen.add(target);
          }
          let list = index.get(target);
          if (!list) {
            list = [];
            index.set(target, list);
          }
          list.push(block);
        }
      }
      this.blocksByTargetIndex = index;
    }
    return this.blocksByTargetIndex;
  }

  private getBlocksByLinkName(): Map<string, BacklinkSourceBlock[]> {
    if (!this.blocksByLinkNameIndex) {
      const index = new Map<string, BacklinkSourceBlock[]>();
      for (let i = 0; i < this.blocks.length; i++) {
        const block = this.blocks[i];
        const links = block.links;
        if (links.length === 0) continue;
        const seen = links.length > 1 ? new Set<string>() : undefined;
        for (let l = 0; l < links.length; l++) {
          const link = links[l];
          if (seen) {
            if (seen.has(link)) continue;
            seen.add(link);
          }
          let list = index.get(link);
          if (!list) {
            list = [];
            index.set(link, list);
          }
          list.push(block);
        }
      }
      this.blocksByLinkNameIndex = index;
    }
    return this.blocksByLinkNameIndex;
  }

  matchingBlocksByTargets(matchingTexts: string[]): BacklinkSourceBlock[] {
    if (matchingTexts.length === 0) return [];
    const index = this.getBlocksByTarget();
    if (matchingTexts.length === 1) {
      return index.get(matchingTexts[0]) ?? [];
    }
    const seen = new Set<BacklinkSourceBlock>();
    const result: BacklinkSourceBlock[] = [];
    for (let i = 0; i < matchingTexts.length; i++) {
      const list = index.get(matchingTexts[i]);
      if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        const block = list[j];
        if (!seen.has(block)) {
          seen.add(block);
          result.push(block);
        }
      }
    }
    if (result.length > 1) {
      result.sort((a, b) => a.index - b.index);
    }
    return result;
  }

  matchingBlocksByLinkNames(namesToMatch: string[]): BacklinkSourceBlock[] {
    if (namesToMatch.length === 0) return [];
    const index = this.getBlocksByLinkName();
    if (namesToMatch.length === 1) {
      return index.get(namesToMatch[0]) ?? [];
    }
    const seen = new Set<BacklinkSourceBlock>();
    const result: BacklinkSourceBlock[] = [];
    for (let i = 0; i < namesToMatch.length; i++) {
      const list = index.get(namesToMatch[i]);
      if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        const block = list[j];
        if (!seen.has(block)) {
          seen.add(block);
          result.push(block);
        }
      }
    }
    if (result.length > 1) {
      result.sort((a, b) => a.index - b.index);
    }
    return result;
  }

  /**
   * The header, separator and data rows of a block that is a Markdown table,
   * or null when it is not one. A table has at least 3 lines (header,
   * separator, data row) and its separator line matches |---|.
   */
  table(block: BacklinkSourceBlock): { header: string; rows: BacklinkSourceBlock[] } | null {
    if (!this.tables.has(block)) {
      const lines = block.content.split('\n');
      this.tables.set(block, lines.length < 3 || !/^\|[\s-:|]+\|$/.test(lines[1].trim())
        ? null
        : { header: `${lines[0]}\n${lines[1]}`, rows: lines.slice(2).map((row, idx) => new BacklinkSourceBlock(idx, '', row, this.definitions)) });
    }
    return this.tables.get(block)!;
  }
}

const resolutionTextsByTargetPath = new WeakMap<Record<string, LinkResolvedInfo>, Map<string, string[]>>();

function getResolutionTextsForTarget(resolutions: Record<string, LinkResolvedInfo>, targetPath: string): string[] {
  let byTarget = resolutionTextsByTargetPath.get(resolutions);
  if (!byTarget) {
    byTarget = new Map<string, string[]>();
    for (const [text, value] of Object.entries(resolutions)) {
      const resolvedPath = value.link_resolved_target_path;
      if (!resolvedPath) continue;
      const normalized = resolvedPath.startsWith('/') ? resolvedPath.slice(1) : resolvedPath;
      let list = byTarget.get(normalized);
      if (!list) {
        list = [];
        byTarget.set(normalized, list);
      }
      list.push(text);
    }
    resolutionTextsByTargetPath.set(resolutions, byTarget);
  }
  return byTarget.get(targetPath) ?? [];
}

// Keyed by the page's Markdown, so a page is analysed once however many
// pages it links to, and an edited page is analysed again.
const backlinkSources = new Map<string, BacklinkSource>();
const MAX_BACKLINK_SOURCES = 2000;

function backlinkSource(mdContent: string): BacklinkSource {
  let source = backlinkSources.get(mdContent);
  if (!source) {
    source = new BacklinkSource(mdContent);
    if (backlinkSources.size >= MAX_BACKLINK_SOURCES) backlinkSources.delete(backlinkSources.keys().next().value!);
    backlinkSources.set(mdContent, source);
  }
  return source;
}

function backlinkContext(
  directory: string,
  backlink: string,
  thePageName: string,
  currentPageDirectory?: string,
  resolutions?: Record<string, LinkResolvedInfo>,
  contentCache?: RenderContentCache
): BacklinkContext[] {
  const source = backlinkSource(getMdContent(directory, backlink, false, undefined, contentCache));
  const matchingBlockInfo: BacklinkContext[] = [];

  let matchingBlocks: BacklinkSourceBlock[];
  let matchesRow: (row: BacklinkSourceBlock) => boolean;

  if (resolutions) {
    const targetPath = `${currentPageDirectory ? `${currentPageDirectory}/` : ''}${thePageName}.md`;
    const matchingTextList = getResolutionTextsForTarget(resolutions, targetPath);
    if (matchingTextList.length === 0) return matchingBlockInfo;
    matchingBlocks = source.matchingBlocksByTargets(matchingTextList);
    if (matchingBlocks.length === 0) return matchingBlockInfo;
    const matchingTextSet = matchingTextList.length > 1 ? new Set(matchingTextList) : undefined;
    const singleText = matchingTextList[0];
    matchesRow = (row: BacklinkSourceBlock) => matchingTextSet
      ? row.targets.some(text => matchingTextSet.has(text))
      : row.targets.includes(singleText);
  } else {
    const namesToMatch = currentPageDirectory ? [thePageName, `${currentPageDirectory}/${thePageName}`] : [thePageName];
    matchingBlocks = source.matchingBlocksByLinkNames(namesToMatch);
    if (matchingBlocks.length === 0) return matchingBlockInfo;
    matchesRow = (row: BacklinkSourceBlock) => row.links.some(link => namesToMatch.includes(link));
  }

  for (let i = 0; i < matchingBlocks.length; i++) {
    const block = matchingBlocks[i];
    // For table blocks, extract only the matching row instead of the full table.
    const table = block.content.includes('|') ? source.table(block) : null;
    const tableRow = table?.rows.find(matchesRow);
    matchingBlockInfo.push({
      anchor_id: block.anchorId,
      content: (tableRow ? `${table!.header}\n${tableRow.content}` : block.content) + source.definitionMarkdown,
    });
  }

  return matchingBlockInfo;
}

/**
 * Extracts page title stems from Markdown links in content (any form, see
 * markdownLinkDestinations), appending them to the provided links array.
 */
function extractMarkdownLinkFilenames(content: string, links: string[], definitions: Links): void {
  for (const stem of markdownLinkStems(content, definitions)) {
    if (!links.includes(stem)) {
      links.push(stem);
    }
  }
}

function stripAndReturnBlockAnchorIds(mdBlock: string): { anchorId: string; content: string } {
  // Match both old numeric format (block-\d+) and new hash format (block-[hash] or block-[hash]-[n])
  const anchorPattern = /<a id="(block-(?:\d+|[a-f0-9]{7}(?:-\d+)?))" class="block-anchor"><\/a>/;
  const match = mdBlock.match(anchorPattern);
  
  if (match) {
    const blockId = match[1];
    const content = mdBlock.replace(anchorPattern, '').trim();
    return { anchorId: blockId, content };
  }
  
  return { anchorId: '', content: mdBlock.trim() };
}

function processMermaidDiagrams(htmlContent: string): string {
  const pattern = /<pre><code class="(?:hljs )?language-mermaid">(.*?)<\/code><\/pre>/gs;

  return htmlContent.replace(pattern, (match, diagramContent) => {
    return `<div class="mermaid">${diagramContent}</div>`;
  });
}

import type { EncodedBundleNodeKey } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeKey.js';
