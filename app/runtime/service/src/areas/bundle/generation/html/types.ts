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

import { BundleNodeConfig } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import type { EncodedBundleNodeKey } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeKey.js';
import type { BundleRouteTable } from '../../../../../../../contracts/types/areas/bundle/shared-placement-generation/placementPlan.js';
export { makeBundleNodeKey, bundleNodeConfigToKey } from '../../../../shared/bundle-node/nodeKeys.js';

export interface RenderContentCache {
  /** Raw markdown text keyed by POSIX relative path under `baseDir` (without a leading slash). */
  rawByRelPath: Map<string, string>;
  /** Cleaned markdown text (frontmatter and comments removed) keyed by absolute file path. */
  cleanedByPath: Map<string, string>;
  /** Base directory that `rawByRelPath` keys are relative to. */
  baseDir: string;
}

export interface PrepareScrubbedSourceResult {
  /** Scrubbed markdown text keyed by POSIX relative path (without a leading slash). */
  scrubbedMarkdownByRelPath: Map<string, string>;
  /** POSIX relative paths of all files kept in the scrubbed source directory. */
  keptGraphPaths: Set<string>;
  /** Lowercased NFC basenames and stems of files omitted during scrubbing. */
  omittedFileStems: Set<string>;
  /** Per-page set of wikilink inner texts replaced during scrubbing. */
  scrubbedWikilinksByPage: Map<EncodedBundleNodeKey, Set<string>>;
  /** True if any kept Excalidraw file was modified during scrubbing. */
  excalidrawModified: boolean;
}

export interface BundleNodeConfigMap {
  [pageKey: string]: BundleNodeConfig;
}

export interface LinkInfo {
  type: 'image' | 'page';
  filename: string;
  alternative_name?: string;
  section?: string;
  size?: string;
  /** An embed's options after `#`, such as `page=3&height=400` for a PDF. */
  fragment?: string;
}

/** Each page's node key, with the keys of the pages whose links resolved to it. */
export interface InverseLinks {
  [targetPageKey: string]: string[];
}

export interface PageNameToPage {
  [pageName: string]: SimplePage;
}

export interface SimplePage {
  isUninterestingLeafPage(): boolean;
}

export interface RenderOptions {
  processBacklinks?: boolean;
  processingMode?: 'each-page' | 'single-page';
  showBacklinkContext?: boolean;
  skipUninterestingLeafPages?: boolean;
  preserveFrontmatter?: boolean;
  showBreadcrumbs?: boolean;
  showHoverPreview?: boolean;
  breadcrumbPath?: string[]; // Array of rendered page titles representing the traversal path
  breadcrumbBundleNodeIds?: string[];
  routeTable?: BundleRouteTable;
  currentOutputDirectory?: string;
  entryNodeName?: string;
  /**
   * The generated relative paths for shared/static assets (css/js/mermaid) that should be referenced by
   * rendered HTML pages. Most are content-addressed; intentionally mutable data assets may use stable paths.
   * When omitted, defaults to the legacy filenames (style.css, javascript.js, mermaid.min.js).
   */
  staticAssetNames?: StaticAssetNames;
  sourcesExportEnabled?: boolean;
  openKnowledgeFormatEnabled?: boolean;
  srsEnabled?: boolean;
  searchEnabled?: boolean;
  folderNavigation?: FolderNavigationRenderOptions;
  /** Display names from Placement, keyed by stable bundle node ID. */
  mappedTitles?: ReadonlyMap<string, string>;
  /** Per-generation in-memory markdown content cache. */
  contentCache?: RenderContentCache;
  /** Optional final HTML transform run before writing (e.g. version-awareness injection). */
  transformFinalHtml?: (html: string) => string;
  /** When true, skip synchronous disk write and let the caller write the returned HTML. */
  deferWrite?: boolean;
  /** Pre-compiled Handlebars page template reused across pages in a generation run. */
  pageTemplate?: (ctx: Record<string, unknown>) => string;
  /** Per-generation set of destination asset paths already copied during this run. */
  copiedAssetPaths?: Set<string>;
  /** Per-generation set of output directories known to already exist on disk. */
  createdDirs?: Set<string>;
  /** Optional async asset copy scheduler so embedded assets avoid synchronous stat/copy. */
  enqueueAssetCopy?: (src: string, dest: string) => void;
}

export interface FolderNavigationPage {
  directory: string;
  normalizedTitle: string;
  outputPath: string;
  bundleNodeId?: string;
  parentBundleNodeId?: string;
  bundleNodeKind?: 'file' | 'folder' | 'collection';
  isEntry?: boolean;
}

export interface FolderNavigationRenderOptions {
  storageKey: string;
  defaultOpen?: boolean;
}

export interface StaticAssetNames {
  styleCss: string;
  javascriptJs: string;
  mermaidMinJs: string;
  calloutsCss: string;
  structuralPagesCss: string;
  excalidrawCss: string;
  excalidrawVendorJs: string;
  excalidrawJs: string;
  mediaCss?: string;
  mediaJs?: string;
  svgCss?: string;
  svgJs?: string;
  pdfCss?: string;
  pdfVendorJs?: string;
  pdfWorkerJs?: string;
  pdfJs?: string;
  srsCss?: string;
  srsJs?: string;
  searchCss?: string;
  searchJs?: string;
  hoverPreviewCss?: string;
  hoverPreviewJs?: string;
  folderNavigationCss?: string;
  folderNavigationDataJs?: string;
  folderNavigationJs?: string;
  globalStyleCss?: string;
  bundleStyleCss?: string;
  globalJavascriptJs?: string;
  bundleJavascriptJs?: string;
}

export interface BacklinkContext {
  anchor_id: string;
  content: string;
}

export interface BlockInfo {
  type: 'header' | 'code' | 'paragraph';
  content: string;
  /** The offset just after the block's last character in the Markdown it was split from. */
  end: number;
} 
