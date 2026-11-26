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
import { fileURLToPath } from 'url';
import { performance } from 'perf_hooks';
import { setTimeout as delay, setImmediate as yieldToEventLoop } from 'timers/promises';
import { Page } from './page.js';
import {
  getPageTemplate,
  renderPageToHtml,
  renderExcalidrawPageToHtml,
  renderPdfPageToHtml,
  renderMediaPageToHtml,
  renderGeneratedBundleNodeToHtml,
  renderSimpleBacklinksHtml,
  CollectedSrsCard,
} from './htmlGenerator.js';
import { buildExcalidrawClientEmbeddedFileData, buildExcalidrawClientLinkData, copyExcalidrawEmbeddedFiles } from './linkModificationService.js';
import { calculateRelativePath, ensureDirectoryExists, normalizePageTitle } from './shared.js';
import { getBundleNodeConfigIndex } from './bundleNodeConfigIndex.js';
import {
  FolderNavigationPage,
  BundleNodeConfigMap,
  InverseLinks,
  PageNameToPage,
  PrepareScrubbedSourceResult,
  RenderContentCache,
  bundleNodeConfigToKey,
} from './types.js';
import { getBundlesDirectory, getConfigDirectory } from '../../../../shared/bundle-config/bundleConfigPaths.js';
import { parseBundleNodeConfig, resolveBundleNodeRoles } from '../../../../../../../shared_code/utils/bundleNodeConfigUtils.js';
import { BundleConfig } from '../../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import { FileType } from '../../../../../../../contracts/types/shared/bundle-graph/FileType.js';
import { BundleConfigPaths } from '../../../../../../../shared_code/paths/bundleConfigPaths.js';
import { loadBundleConfig } from '../../../../shared/utils/bundleConfigUtils.js';
import { discardDirectory, finishDiscardedDirectories } from '../../../../shared/utils/dirOperations.js';
import { loadAppConfig } from '../../../../../../../shared_code/utils/appConfigUtils.js';
import { resolveEffectiveGenerationOptions } from '../../../../../../../shared_code/utils/generationOptionsUtils.js';
import {
  invalidateWorkingGraphCache,
} from '../../../../shared/utils/workingGraphUtils.js';
import { runGenerationWorkingGraph } from '../source-material/generationWorkingGraph.js';
import type { LinkResolvedInfo } from '../../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import type { IBundleNode } from '../../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import type { IEdge } from '../../../../../../../contracts/types/shared/bundle-graph/graph.js';
import type { BundleNodeId, EncodedBundleNodeKey } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import { buildVisibleStructuralProjection, type VisibleStructuralProjection } from '../../../../../../../shared_code/utils/structuralProjection.js';
import {
  copyStaticAssetsConcurrently,
  getCachedSourceFileSha256,
  hashAndRenameStaticAssets,
  hashedAssetFilename,
  isStaticFontFile,
  type PrecompressedAssetSource,
} from './staticAssets.js';
import { createRequire } from 'module';
import { createHash } from 'crypto';

// Load highlight.js github-light theme once at module load so the preset
// stylesheet pipeline can append it to style.css (scoping the theme to code
// blocks rendered via marked-highlight).
const require_ = createRequire(import.meta.url);
const HLJS_THEME_CSS: string = (() => {
  try {
    const cssPath = require_.resolve('highlight.js/styles/github.min.css');
    return fs.readFileSync(cssPath, 'utf8');
  } catch {
    return '';
  }
})();
import {
  createSourcesExportZip,
  getSourcesExportDownloadFilename,
  writeSourcesExportManifest
} from '../../../../shared/utils/zipUtils.js';
import { backfillSrsGuidsInMarkdownDirectory, prepareSrsRenderSourceDirectory, type PreparedSrsMarkdownResult } from '../render-source/srsMarkdown.js';
import { prepareSourcesExportEntriesAsync } from '../sources-export/sourcesExport.js';
import {
  cleanupPublishedOpenKnowledgeFormatArtifacts,
  generatePublishedOpenKnowledgeFormatArtifacts
} from '../open-knowledge-format/publishedOpenKnowledgeFormat.js';
import {
  openKnowledgeFormatIndexSourceFromBundleConfig,
  openKnowledgeFormatLogSourceFromBundleConfig
} from '../open-knowledge-format/openKnowledgeFormatConfig.js';
import { prepareScrubbedSourceDirectory } from '../source-material/sourceScrubbing.js';
import { prepareGenerationSourceMaterial } from '../source-material/trackedPageContent.js';
import type { StaticAssetNames } from './types.js';
import { encodePathForUrl } from '../../../../../../../shared_code/utils/urlUtils.js';
import { logger, LogLevel } from '../../../../shared/utils/logging/backendLoggingUtils.js';
import { getPresetAssetsPath, getPresetById } from '../utils/stylePresetsLoader.js';
import { resolveCustomAssets } from '../utils/customAssetsLoader.js';
import { recordTimingMetric, timeAsync, timeSync } from '../../../../shared/telemetry/timingMetrics.js';
import {
  SEARCH_ASSETS_DIRECTORY,
  searchDocumentFromHtml,
  writePublishedBundleSearchIndexFromDocumentsAsync,
  type PublishedBundleSearchDocument,
} from './searchIndex.js';
import { renderFolderNavigationDataScript } from './folderNavigation.js';
import {
  CUSTOMIZATION_ASSETS_DIRECTORY,
  SOURCES_EXPORT_ASSETS_DIRECTORY,
  SPACED_REPETITION_ASSETS_DIRECTORY,
} from '../customizationAssets.js';
import { planBundleRoutes, routeForBundleNode } from './bundleRoutePlanner.js';
import { canonicalPageFilename, isImageFileType, isStandaloneMediaFileType } from '../../../../../../../shared_code/utils/fileTypeUtils.js';
import { sourceFilenameIn } from '../../../../shared/bundle-node/sourceFileNames.js';
import { rewriteNativeHtmlUrls } from './nativeHtml.js';
import {
  emitVersionAwarenessAssets,
  injectVersionAwarenessIntoHtml,
} from '../versioning/versionAwarenessAssets.js';
import { sourceOutputDirectory } from '../../../../../../../shared_code/utils/bundleSourceUtils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Dev constant: pause after each HTML file is generated to make progress more visible on small datasets.
// Should always be 0 in production.
const AFTER_HTML_GENERATION_PAUSE_MS = 0;

function yieldAfterPage(): Promise<void> {
  // A zero-delay timer still waits at least 1 ms per page. An immediate lets
  // preview requests and cancellation run without imposing that timer delay.
  return AFTER_HTML_GENERATION_PAUSE_MS > 0
    ? delay(AFTER_HTML_GENERATION_PAUSE_MS)
    : yieldToEventLoop();
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

interface GzipMetadata {
  source?: unknown;
  sourceSha256?: unknown;
  gzip?: unknown;
  gzipSha256?: unknown;
}

function generationMode(options: { preview?: boolean }): string {
  if (options.preview) return 'preview';
  return 'generate';
}

function getPublishedBundleSrsAssetsPath(): string {
  if (process.env.NODE_ENV === 'production' && __dirname.includes('Resources')) {
    return path.join(__dirname, 'published_bundle_utils', 'srs');
  }

  return path.join(__dirname, 'published_bundle_utils', 'srs');
}

function loadPrecompressedExcalidrawVendorAsset(sharedDirectory: string): PrecompressedAssetSource | null {
  const assetBasename = 'excalidraw-vendor.js';
  const gzipBasename = `${assetBasename}.gz`;
  const gzipPath = path.join(sharedDirectory, gzipBasename);
  const metadataPath = `${gzipPath}.meta.json`;

  if (!fs.existsSync(gzipPath) || !fs.existsSync(metadataPath)) {
    return null;
  }

  try {
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8')) as GzipMetadata;
    if (
      metadata.source !== assetBasename ||
      metadata.gzip !== gzipBasename ||
      typeof metadata.sourceSha256 !== 'string' ||
      !SHA256_HEX_RE.test(metadata.sourceSha256)
    ) {
      logger.warn(`Invalid Excalidraw vendor gzip metadata at ${metadataPath}`);
      return null;
    }

    if (metadata.gzipSha256 !== undefined && (typeof metadata.gzipSha256 !== 'string' || !SHA256_HEX_RE.test(metadata.gzipSha256))) {
      logger.warn(`Invalid Excalidraw vendor gzip checksum metadata at ${metadataPath}`);
      return null;
    }

    return {
      sourceSha256: metadata.sourceSha256.toLowerCase(),
      gzipPath,
      gzipSha256: typeof metadata.gzipSha256 === 'string' ? metadata.gzipSha256.toLowerCase() : undefined,
    };
  } catch (error) {
    logger.warn(`Unable to read Excalidraw vendor gzip metadata at ${metadataPath}: ${String(error)}`);
    return null;
  }
}

// TODO: feels like we could get this from the bundleConfig?
function extractBundleSlugFromDirectory(bundleDirectory: string): string | null {
  const bundlesDir = getBundlesDirectory();
  if (bundleDirectory.startsWith(bundlesDir + path.sep)) {
    const relativePath = bundleDirectory.substring(bundlesDir.length + 1);
    // Return the first directory component (the bundle slug)
    const parts = relativePath.split(path.sep);
    return parts[0] || null;
  }
  return null;
}

function getArtifactArchiveSlug(bundleDirectory: string, bundleConfig: BundleConfig): string {
  const configuredSlug = bundleConfig.publishSlug;
  if (typeof configuredSlug === 'string' && configuredSlug.trim()) {
    return configuredSlug.trim();
  }
  return extractBundleSlugFromDirectory(bundleDirectory) ?? path.basename(bundleDirectory);
}

/**
 * Wait for a file to exist on disk with polling.
 * This helps avoid race conditions where we signal "file ready" before the OS has flushed writes.
 */
async function waitForFileExists(filePath: string, maxWaitMs: number = 2000, pollIntervalMs: number = 50): Promise<boolean> {
  const startTime = Date.now();
  while (Date.now() - startTime < maxWaitMs) {
    if (fs.existsSync(filePath)) {
      return true;
    }
    await delay(pollIntervalMs);
  }
  return false;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function loadBundleNodeConfigMap(bundleNodeConfigFile: string): BundleNodeConfigMap {
  const nodeConfigs: BundleNodeConfigMap = {};

  if (!fs.existsSync(bundleNodeConfigFile)) {
    throw new Error(`Bundle node config file not found: ${bundleNodeConfigFile}`);
  }

  const content = fs.readFileSync(bundleNodeConfigFile, 'utf-8');

  const configs = parseBundleNodeConfig(content, bundleNodeConfigFile);
  for (const config of configs) {
    const key = bundleNodeConfigToKey(config);
    nodeConfigs[key] = config;
  }

  return nodeConfigs;
}

type RustLinkResolvedInfo = { link_resolved_target_directory: string; link_resolved_target_path: string | null; link_resolved_by_alias?: boolean };
type RustNode = {
  bundleNodeKey: string;
  bundleNodeId?: string;
  bundleNodeKind: 'file' | 'folder' | 'collection';
  bundleNodeName: string;
  sourceGraphSubdirectory?: string;
  fileType?: FileType;
  memberBundleNodeIds?: string[];
  effectiveBlacklistingBundleNodeId?: string;
  depth: number;
  remaining_depth: number;
  remaining_inlinks_depth?: number;
  path?: string[];
};
type RustEdge = { source: string; target: string; bundleEdgeKind: IEdge['bundleEdgeKind']; isBidirectional?: boolean };
type RustOutput = {
  nodes: RustNode[];
  edges: RustEdge[];
  allLinkResolutionMaps?: Record<string, Record<string, RustLinkResolvedInfo>>;
};

async function loadWorkingGraphData(options: {
  graphRoot: string;
  bundleNodeConfigPath: string;
  bundleConfig: BundleConfig;
  breadcrumbsEnabled: boolean;
}): Promise<{
  breadcrumbPaths: { [pageKey: string]: string[] };
  breadcrumbNodeKeysByNodeKey: Map<EncodedBundleNodeKey, EncodedBundleNodeKey[]>;
  allLinkResolutionMaps: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>;
  traversablePageKeys: Set<string>;
  graphNodes: IBundleNode[];
  graphEdges: IEdge[];
}> {
  const {
    graphRoot,
    bundleNodeConfigPath,
    bundleConfig,
    breadcrumbsEnabled,
  } = options;

  const breadcrumbPaths: { [pageKey: string]: string[] } = {};
  const breadcrumbNodeKeysByNodeKey = new Map<EncodedBundleNodeKey, EncodedBundleNodeKey[]>();
  let allLinkResolutionMaps: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>> = new Map();
  const traversablePageKeys: Set<string> = new Set();
  let graphNodes: IBundleNode[] = [];
  let graphEdges: IEdge[] = [];

  if (!bundleConfig.entryBundleNodeId || !bundleConfig.defaultTraversalBundleNodeId) {
    return { breadcrumbPaths, breadcrumbNodeKeysByNodeKey, allLinkResolutionMaps, traversablePageKeys, graphNodes, graphEdges };
  }

  const raw = await runGenerationWorkingGraph({
    graphRoot,
    bundleNodeConfigPath,
    entryBundleNodeId: bundleConfig.entryBundleNodeId,
    defaultTraversalBundleNodeId: bundleConfig.defaultTraversalBundleNodeId,
    defaultOutlinksDepth: bundleConfig.defaultOutlinksDepth,
    defaultInlinksDepth: bundleConfig.defaultInlinksDepth,
    frontierDepth: 0,
    allowImagesToExtendToFrontier: true,
    allowLowerDepths: false,
  }, bundleConfig);
  const output = JSON.parse(raw) as RustOutput;

  graphNodes = output.nodes.map(node => {
    const common = {
      bundleNodeKey: encodedBundleNodeKey(node.bundleNodeKey),
      ...(node.bundleNodeId && { bundleNodeId: node.bundleNodeId as BundleNodeId }),
      label: node.bundleNodeName,
      bundleNodeName: node.bundleNodeName,
      depth: node.depth,
      remaining_depth: node.remaining_depth,
      remaining_inlinks_depth: node.remaining_inlinks_depth,
      path: node.path?.map(encodedBundleNodeKey),
      ...(node.effectiveBlacklistingBundleNodeId && { effectiveBlacklistingBundleNodeId: node.effectiveBlacklistingBundleNodeId as BundleNodeId }),
      getIdent: () => node.bundleNodeKey,
    };
    if (node.bundleNodeKind === 'collection') {
      return { ...common, bundleNodeKind: 'collection', memberBundleNodeIds: (node.memberBundleNodeIds ?? []) as BundleNodeId[] };
    }
    if (node.bundleNodeKind === 'folder') {
      return { ...common, bundleNodeKind: 'folder', sourceGraphSubdirectory: node.sourceGraphSubdirectory ?? '' };
    }
    if (!node.fileType) throw new Error(`Working graph file node ${node.bundleNodeKey} has no fileType`);
    return { ...common, bundleNodeKind: 'file', sourceGraphSubdirectory: node.sourceGraphSubdirectory ?? '', fileType: node.fileType };
  });
  graphEdges = (output.edges ?? []).map(edge => ({ ...edge, source: encodedBundleNodeKey(edge.source), target: encodedBundleNodeKey(edge.target) }));
  const graphNodeByKey = new Map(output.nodes.map(node => [node.bundleNodeKey, node]));

  allLinkResolutionMaps = new Map(Object.entries(output.allLinkResolutionMaps || {}).map(([key, links]) => [encodedBundleNodeKey(key), links]));

  for (const graphNode of output.nodes) {
    traversablePageKeys.add(graphNode.bundleNodeKey);

    if (breadcrumbsEnabled && graphNode.path) {
      const nodeKeys = graphNode.path.map(encodedBundleNodeKey);
      breadcrumbNodeKeysByNodeKey.set(encodedBundleNodeKey(graphNode.bundleNodeKey), nodeKeys);
      const titlePath = graphNode.path.map(ident => {
        const pathNode = graphNodeByKey.get(ident);
        if (pathNode) return pathNode.bundleNodeName;
        const lastSlash = ident.lastIndexOf('/');
        const titleWithExt = lastSlash >= 0 ? ident.substring(lastSlash + 1) : ident;
        const lastDot = titleWithExt.lastIndexOf('.');
        return lastDot >= 0 ? titleWithExt.substring(0, lastDot) : titleWithExt;
      });
      breadcrumbPaths[graphNode.bundleNodeKey] = titlePath;
    }
  }

  return { breadcrumbPaths, breadcrumbNodeKeysByNodeKey, allLinkResolutionMaps, traversablePageKeys, graphNodes, graphEdges };
}

type WorkingGraphData = Awaited<ReturnType<typeof loadWorkingGraphData>>;

function linkKeyMatchesOmittedStem(linkKey: string, omittedStems: ReadonlySet<string>): boolean {
  if (omittedStems.size === 0) return false;
  let target = linkKey.trim();
  const pipeIdx = target.indexOf('|');
  if (pipeIdx >= 0) target = target.slice(0, pipeIdx);
  const hashIdx = target.indexOf('#');
  if (hashIdx >= 0) target = target.slice(0, hashIdx);
  const queryIdx = target.indexOf('?');
  if (queryIdx >= 0) target = target.slice(0, queryIdx);
  target = target.trim();
  if (!target) return false;
  try {
    target = decodeURIComponent(target);
  } catch {
    // Keep raw link text when percent-encoding is malformed.
  }
  const normalized = target.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = path.posix.basename(normalized).normalize('NFC').toLowerCase();
  if (!base) return false;
  if (omittedStems.has(base)) return true;
  const ext = path.posix.extname(base);
  if (ext && omittedStems.has(base.slice(0, -ext.length))) return true;
  if (base.endsWith('.excalidraw.md') && omittedStems.has(base.slice(0, -'.excalidraw.md'.length))) return true;
  return false;
}

function canElideRenderWorkingGraph(params: {
  scrubSucceeded: boolean;
  isMultiSource: boolean;
  folderDerived: boolean;
  scrubResult: PrepareScrubbedSourceResult | null;
  sourceGraphData: WorkingGraphData | null;
  bundleNodeConfs: BundleNodeConfigMap;
}): boolean {
  const {
    scrubSucceeded,
    isMultiSource,
    folderDerived,
    scrubResult,
    sourceGraphData,
    bundleNodeConfs,
  } = params;

  if (!scrubSucceeded || !scrubResult || !sourceGraphData) return false;
  if (isMultiSource || folderDerived) return false;
  if (scrubResult.excalidrawModified) return false;

  // Blacklisted frontier nodes may appear as leaf entries in Pass 1 without being
  // expanded; verify no whitelisted node's traversal path passes through one.
  for (const graphNode of sourceGraphData.graphNodes) {
    const conf = bundleNodeConfs[graphNode.bundleNodeKey];
    if (!conf || conf.listType !== 'whitelist') continue;
    if (graphNode.path) {
      for (const stepKey of graphNode.path) {
        const stepConf = bundleNodeConfs[stepKey];
        if (stepConf && stepConf.listType !== 'whitelist') {
          return false;
        }
      }
    }
  }

  const keptNormalizedPaths = new Set<string>();
  for (const keptPath of scrubResult.keptGraphPaths) {
    keptNormalizedPaths.add(keptPath);
    if (keptPath.endsWith('.excalidraw.md')) {
      keptNormalizedPaths.add(keptPath.slice(0, -3));
    }
  }

  for (const [pageKey, linkMap] of sourceGraphData.allLinkResolutionMaps.entries()) {
    const conf = bundleNodeConfs[pageKey];
    if (!conf || conf.listType !== 'whitelist' || !sourceGraphData.traversablePageKeys.has(pageKey)) {
      continue;
    }
    const scrubbedForPage = scrubResult.scrubbedWikilinksByPage.get(pageKey);
    for (const [linkKey, resolved] of Object.entries(linkMap)) {
      if (scrubbedForPage?.has(linkKey)) {
        if (resolved.link_resolved_target_path) {
          const target = resolved.link_resolved_target_path.replace(/^\//, '');
          if (keptNormalizedPaths.has(target)) {
            return false;
          }
        }
        continue;
      }
      if (resolved.link_resolved_target_path) {
        const target = resolved.link_resolved_target_path.replace(/^\//, '');
        if (!keptNormalizedPaths.has(target) && !target.startsWith('source://')) {
          return false;
        }
      } else if (linkKeyMatchesOmittedStem(linkKey, scrubResult.omittedFileStems)) {
        return false;
      }
    }
  }

  return true;
}

const MAX_CONCURRENT_HTML_WRITES = 32;
const MAX_CONCURRENT_ASSET_COPIES = 32;
const YIELD_PAGE_BATCH_SIZE = 8;
const YIELD_INTERVAL_MS = 4;

interface GenerateHtmlOptions {
  /** Operation-specific destination used by the version lifecycle staging service. */
  outputDirectory: string;
  preview?: boolean;
  startPage?: { title: string; directory?: string; sourceId?: string };
  startPagePath?: string; // relative HTML path to prioritize (e.g., "subdir/Page Name.html")
  onStartPageRendered?: (info: { title: string; directory: string; relativeHtmlPath: string }) => void;
  shouldCancel?: () => boolean;
  onProgress?: (info: {
    stage: 'preparing' | 'copying-shared' | 'scanning-links' | 'computing-breadcrumbs' | 'rendering-pages' | 'complete';
    message: string;
    current?: number;
    total?: number;
    percent?: number;
  }) => void;
}

/**
 * Directories that generation rebuilds are discarded in the background while
 * it continues; each is deleted before generation returns.
 */
export async function generateHtmlForBundle(
  bundleDirectory: string,
  options: GenerateHtmlOptions
): Promise<GenerationEmission> {
  try {
    return await renderBundleHtml(bundleDirectory, options);
  } finally {
    await finishDiscardedDirectories();
  }
}

async function renderBundleHtml(
  bundleDirectory: string,
  options: GenerateHtmlOptions
): Promise<GenerationEmission> {
  logger.info(`Processing bundle: ${bundleDirectory}`);

  const emitProgress = (info: {
    stage: 'preparing' | 'copying-shared' | 'scanning-links' | 'computing-breadcrumbs' | 'rendering-pages' | 'complete';
    message: string;
    current?: number;
    total?: number;
    percent?: number;
  }) => {
    try {
      options.onProgress?.(info);
    } catch (err) {
      logger.warn(`[generateHtmlForBundle] onProgress callback threw (ignored): ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  emitProgress({ stage: 'preparing', message: 'Preparing HTML render...' });
  
  // Extract the bundle slug from the directory path
  const bundleSlug = extractBundleSlugFromDirectory(bundleDirectory);
  const mode = generationMode(options);
  const timingLabels = { mode, bundle_slug: bundleSlug ?? 'unknown' };
  const recordStageTiming = (stage: string, startMs: number, extra?: Record<string, string | number | boolean>) => {
    recordTimingMetric('bundle.generation.stage', performance.now() - startMs, {
      ...timingLabels,
      stage,
      ...extra,
    });
  };
  
  // Load bundle configuration
  const bundleConfig = timeSync('bundle.generation.stage', { ...timingLabels, stage: 'load_bundle_config' }, () =>
    loadBundleConfig(bundleDirectory)
  );
  
  const trackedPageContentDirectory = BundleConfigPaths.getTrackedPageContentDir(bundleDirectory);
  const renderSourceContentDirectory = BundleConfigPaths.getRenderSourceContentDir(bundleDirectory);
  const legacyRenderSourceContentDirectory = BundleConfigPaths.getLegacyRenderSourceContentDir(bundleDirectory);
  const scrubbedSourceContentDirectory = BundleConfigPaths.getScrubbedSourceContentDir(bundleDirectory);
  
  const generatedHtmlDirectory = options.outputDirectory;
  
  const debugEnabled = logger.isLevelEnabled(LogLevel.Debug);
  const normalizedTitleCache = new Map<string, string>();
  let appConfig!: ReturnType<typeof loadAppConfig>;
  const generationOptions = timeSync('bundle.generation.stage', { ...timingLabels, stage: 'resolve_generation_options' }, () => {
    appConfig = loadAppConfig(getConfigDirectory());
    return resolveEffectiveGenerationOptions(appConfig, bundleConfig);
  });

  let backfillSrsResult: PreparedSrsMarkdownResult | null = null;
  if (generationOptions.tagsEnabled && generationOptions.spacedRepetitionEnabled) {
    try {
      backfillSrsResult = timeSync('bundle.generation.stage', { ...timingLabels, stage: 'backfill_srs_guids' }, () =>
        backfillSrsGuidsInMarkdownDirectory(
          trackedPageContentDirectory,
          generationOptions.spacedRepetitionTags
        )
      );
    } catch (error) {
      logger.warn(`Error backfilling SRS GUIDs before source preparation: ${String(error)}`);
    }
  }

  const preparedSourceMaterial = timeSync('bundle.generation.stage', { ...timingLabels, stage: 'prepare_generation_source_material' }, () =>
    prepareGenerationSourceMaterial(bundleDirectory, {
      tagsEnabled: generationOptions.tagsEnabled,
      bundleConfig,
      preloadedMarkdownByRelPath: backfillSrsResult?.markdownByRelativePath,
    })
  );
  let sourceContentDirectory = preparedSourceMaterial.sourceContentDirectory;
  let sourceMarkdownByRelPath = preparedSourceMaterial.markdownByRelativePath;
  let preparedFileList = preparedSourceMaterial.preparedFileList;

  const bundleNodeConfPath = preparedSourceMaterial.bundleNodeConfigPath;
  const bundleNodeConfs = timeSync('bundle.generation.stage', { ...timingLabels, stage: 'parse_bundle_node_config' }, () => {
    if (preparedSourceMaterial.bundleNodeConfigs) {
      const nodeConfigs: BundleNodeConfigMap = {};
      for (const config of preparedSourceMaterial.bundleNodeConfigs) {
        nodeConfigs[bundleNodeConfigToKey(config)] = config;
      }
      return nodeConfigs;
    }
    return loadBundleNodeConfigMap(bundleNodeConfPath);
  });
  const bundleNodeConfigsArray = Object.values(bundleNodeConfs);
  const { entryNode, defaultTraversalNode } = resolveBundleNodeRoles(
    bundleNodeConfigsArray,
    bundleConfig,
    BundleConfigPaths.getBundleConfigFile(bundleDirectory),
  );
  const routePlan = planBundleRoutes(bundleNodeConfigsArray, bundleConfig, bundleSlug || undefined, normalizedTitleCache);

  if (generationOptions.spacedRepetitionEnabled) {
    try {
      timeSync('bundle.generation.stage', { ...timingLabels, stage: 'prepare_srs_render_source' }, () => {
        const srsResult = prepareSrsRenderSourceDirectory(
          sourceContentDirectory,
          renderSourceContentDirectory,
          generationOptions.spacedRepetitionTags,
          sourceMarkdownByRelPath,
          {
            alreadyBackfilledMatchedPaths: (!bundleConfig.sources && backfillSrsResult)
              ? backfillSrsResult.matchedPageRelativePaths
              : undefined,
          }
        );
        if (fs.existsSync(renderSourceContentDirectory)) {
          sourceContentDirectory = renderSourceContentDirectory;
          sourceMarkdownByRelPath = srsResult.markdownByRelativePath;
          preparedFileList = srsResult.preparedFileList;
        }
      });
    } catch (error) {
      logger.error(`Error preparing SRS render source: ${String(error)}`);
      sourceContentDirectory = preparedSourceMaterial.sourceContentDirectory;
      preparedFileList = preparedSourceMaterial.preparedFileList;
    }
  } else if (fs.existsSync(renderSourceContentDirectory)) {
    timeSync('bundle.generation.stage', { ...timingLabels, stage: 'remove_srs_render_source' }, () => {
      fs.rmSync(renderSourceContentDirectory, { recursive: true, force: true });
    });
  }

  if (fs.existsSync(legacyRenderSourceContentDirectory)) {
    timeSync('bundle.generation.stage', { ...timingLabels, stage: 'remove_legacy_srs_render_source' }, () => {
      fs.rmSync(legacyRenderSourceContentDirectory, { recursive: true, force: true });
    });
  }

  // Generation roots are rebuilt synchronously. Invalidate explicitly rather
  // than waiting for filesystem watch callbacks before traversing them.
  invalidateWorkingGraphCache(sourceContentDirectory);
  
  // Markdown pages use Meadow's renderer. Native HTML pages are emitted by a
  // separate pass below so their document structure remains intact.
  const whitelistedMdPageKeys = Object.keys(bundleNodeConfs).filter(key => {
    const conf = bundleNodeConfs[key];
    return conf.bundleNodeKind === 'file' && conf.listType === 'whitelist' && conf.fileType === 'md';
  });

  const entryNodeName = entryNode.bundleNodeName;
  const entryNodeSourceGraphSubdirectory = entryNode.sourceGraphSubdirectory || '';
  const breadcrumbsEnabled = generationOptions.breadcrumbsEnabled;

  // Start Pass 1 working graph immediately so it overlaps with output directory
  // prep, asset copying, and static asset hashing (which depend only on bundleNodeConfs).
  emitProgress({ stage: 'preparing', message: 'Preparing scrubbed source content...' });
  const sourceGraphPromise = timeAsync(
    'bundle.generation.stage',
    { ...timingLabels, stage: 'load_scrub_working_graph' },
    () => loadWorkingGraphData({
      graphRoot: sourceContentDirectory,
      bundleNodeConfigPath: bundleNodeConfPath,
      bundleConfig,
      breadcrumbsEnabled,
    })
  );
  // Prevent unhandledRejection if Pass 1 fails while overlapped asset prep runs.
  sourceGraphPromise.catch(() => undefined);

  // Create and clean the current generated HTML directory.
  const prepareOutputStart = performance.now();
  discardDirectory(generatedHtmlDirectory);
  fs.mkdirSync(generatedHtmlDirectory, { recursive: true });

  const assetsDirectory = path.join(generatedHtmlDirectory, '_mw_assets');
  fs.mkdirSync(assetsDirectory, { recursive: true });
  recordStageTiming('prepare_output_directories', prepareOutputStart);
  const emittedOutputs = new EmittedOutputRecorder(generatedHtmlDirectory);

  // Resolve the effective style preset using already-loaded bundleConfig and appConfig.
  const effectivePresetId = (bundleConfig.stylePresetId && getPresetById(bundleConfig.stylePresetId))
    ? bundleConfig.stylePresetId
    : (appConfig.globalStylePresetId && getPresetById(appConfig.globalStylePresetId))
      ? appConfig.globalStylePresetId
      : 'classic';
  const presetDirectory = getPresetAssetsPath(effectivePresetId);

  if (debugEnabled) {
    logger.debug(`Using style preset: ${effectivePresetId}`);
    logger.debug(`Preset directory: ${presetDirectory}`);
    logger.debug(`Preset directory exists: ${fs.existsSync(presetDirectory)}`);
  }

  emitProgress({ stage: 'copying-shared', message: 'Copying shared assets...' });

  // Copy preset, custom, and shared assets directly to their pre-hashed destination
  // filenames concurrently using cached SHA-256 digests, eliminating post-copy renameSync.
  const copyAssetsStart = performance.now();
  const staticCopyPairs: Array<{ source: string; destination: string }> = [];
  const preHashedByDestPath = new Map<string, string>();
  const preHashedFontEntries: Array<{ logicalDestPath: string; oldBasename: string; newBasename: string }> = [];
  const preHashedExtraEntries: Array<{ logicalDestPath: string; oldBasename: string; newBasename: string }> = [];
  const inMemoryCssSources: {
    styleCss?: string;
    globalStyleCss?: string;
    bundleStyleCss?: string;
  } = {};

  const queuePreHashedCopy = (srcPath: string, logicalDestPath: string): string => {
    const digest = getCachedSourceFileSha256(srcPath);
    const oldBasename = path.basename(logicalDestPath);
    const newBasename = hashedAssetFilename(oldBasename, digest);
    const hashedDestPath = path.join(path.dirname(logicalDestPath), newBasename);
    staticCopyPairs.push({ source: srcPath, destination: hashedDestPath });
    preHashedByDestPath.set(logicalDestPath, newBasename);
    return newBasename;
  };

  const collectPresetDirectoryCopies = (srcDir: string, dstDir: string, isInsideFonts: boolean): void => {
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const srcPath = path.join(srcDir, entry.name);
      const dstPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(dstPath, { recursive: true });
        collectPresetDirectoryCopies(srcPath, dstPath, isInsideFonts);
      } else if (entry.isFile()) {
        if (isInsideFonts && isStaticFontFile(dstPath)) {
          const newBasename = queuePreHashedCopy(srcPath, dstPath);
          preHashedFontEntries.push({
            logicalDestPath: dstPath,
            oldBasename: entry.name,
            newBasename,
          });
        } else {
          staticCopyPairs.push({ source: srcPath, destination: dstPath });
        }
      }
    }
  };

  const collectRawDirectoryMap = (srcDir: string, dstDir: string, targetMap: Map<string, string>): void => {
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const srcPath = path.join(srcDir, entry.name);
      const dstPath = path.join(dstDir, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(dstPath, { recursive: true });
        collectRawDirectoryMap(srcPath, dstPath, targetMap);
      } else if (entry.isFile()) {
        targetMap.set(dstPath, srcPath);
      }
    }
  };

  if (fs.existsSync(presetDirectory)) {
    try {
      const items = fs.readdirSync(presetDirectory, { withFileTypes: true });
      if (debugEnabled) logger.debug(`Found preset items: ${items.map(i => i.name).join(', ')}`);

      for (const item of items) {
        if (generationOptions.baseStyleCssDisabled && item.name === 'style.css') {
          if (debugEnabled) logger.debug(`Skipping base style.css (disabled)`);
          continue;
        }
        if (generationOptions.baseJavascriptJsDisabled && item.name === 'javascript.js') {
          if (debugEnabled) logger.debug(`Skipping base javascript.js (disabled)`);
          continue;
        }

        const srcPath = path.join(presetDirectory, item.name);
        const dstPath = path.join(assetsDirectory, item.name);

        if (item.isFile()) {
          if (item.name === 'style.css') {
            let css = fs.readFileSync(srcPath, 'utf8');
            if (HLJS_THEME_CSS) {
              css += `\n/* highlight.js github theme */\n${HLJS_THEME_CSS}\n`;
            }
            inMemoryCssSources.styleCss = css;
          } else if (item.name === 'javascript.js') {
            queuePreHashedCopy(srcPath, dstPath);
          } else {
            staticCopyPairs.push({ source: srcPath, destination: dstPath });
          }
        } else if (item.isDirectory()) {
          fs.mkdirSync(dstPath, { recursive: true });
          collectPresetDirectoryCopies(srcPath, dstPath, item.name === 'fonts');
        }
      }
    } catch (error) {
      logger.error(`Error copying preset files: ${String(error)}`);
    }
  } else {
    logger.warn(`Preset directory not found at ${presetDirectory}`);
  }

  // Resolve and copy custom assets (user-provided CSS/JS that loads after base)
  const configDir = getConfigDirectory();
  const customAssets = resolveCustomAssets(configDir, bundleDirectory);

  if (customAssets.globalStyleCssPath) {
    inMemoryCssSources.globalStyleCss = fs.readFileSync(customAssets.globalStyleCssPath, 'utf8');
  }
  if (customAssets.bundleStyleCssPath) {
    inMemoryCssSources.bundleStyleCss = fs.readFileSync(customAssets.bundleStyleCssPath, 'utf8');
  }
  if (customAssets.globalJavascriptJsPath) {
    queuePreHashedCopy(customAssets.globalJavascriptJsPath, path.join(assetsDirectory, 'global-javascript.js'));
  }
  if (customAssets.bundleJavascriptJsPath) {
    queuePreHashedCopy(customAssets.bundleJavascriptJsPath, path.join(assetsDirectory, 'bundle-javascript.js'));
  }

  // Copy extra files (images, fonts, etc.) from custom_assets dirs
  // Global first, then bundle overlay (bundle files with same name override global)
  const extraOutputDir = path.join(assetsDirectory, 'extra');
  const hasExtraFiles = customAssets.globalExtraFilesDir || customAssets.bundleExtraFilesDir;
  if (hasExtraFiles) {
    const extraCopyByDst = new Map<string, string>();
    const collectExtras = (sourceDir: string) => {
      if (!fs.existsSync(sourceDir)) return;
      const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === 'style.css' || entry.name === 'javascript.js') continue;
        const srcPath = path.join(sourceDir, entry.name);
        const dstPath = path.join(extraOutputDir, entry.name);
        if (entry.isFile()) {
          extraCopyByDst.set(dstPath, srcPath);
        } else if (entry.isDirectory()) {
          fs.mkdirSync(dstPath, { recursive: true });
          collectRawDirectoryMap(srcPath, dstPath, extraCopyByDst);
        }
      }
    };
    if (customAssets.globalExtraFilesDir) collectExtras(customAssets.globalExtraFilesDir);
    if (customAssets.bundleExtraFilesDir) collectExtras(customAssets.bundleExtraFilesDir);
    const sortedExtras = [...extraCopyByDst.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    for (const [logicalDestPath, source] of sortedExtras) {
      const newBasename = queuePreHashedCopy(source, logicalDestPath);
      preHashedExtraEntries.push({
        logicalDestPath,
        oldBasename: path.basename(logicalDestPath),
        newBasename,
      });
    }
  }

  const sharedDirectory = path.join(__dirname, 'shared');
  const queueSharedAsset = (src: string, dst: string, warnLabel?: string) => {
    if (fs.existsSync(src)) {
      queuePreHashedCopy(src, dst);
    } else if (warnLabel) {
      logger.warn(`${warnLabel} not found at ${src}`);
    }
  };

  queueSharedAsset(path.join(sharedDirectory, 'mermaid.min.js'), path.join(assetsDirectory, 'mermaid.min.js'), 'mermaid.min.js');
  queueSharedAsset(path.join(sharedDirectory, 'callouts.css'), path.join(assetsDirectory, 'callouts.css'), 'callouts.css');

  let bundleHasStructuralPages = false;
  let bundleHasExcalidraw = false;
  let bundleHasPdf = false;
  let bundleHasStandaloneMedia = false;
  let bundleHasSvg = false;
  for (const conf of bundleNodeConfigsArray) {
    if (conf.listType !== 'whitelist') continue;
    if (conf.bundleNodeKind !== 'file') {
      bundleHasStructuralPages = true;
      continue;
    }
    if (conf.fileType === 'excalidraw') {
      bundleHasExcalidraw = true;
      bundleHasStandaloneMedia = true;
    } else if (conf.fileType === 'pdf') {
      bundleHasPdf = true;
      bundleHasStandaloneMedia = true;
    } else if (conf.fileType === 'svg') {
      bundleHasSvg = true;
    }
    if (isStandaloneMediaFileType(conf.fileType ?? '')) {
      bundleHasStandaloneMedia = true;
    }
  }

  if (bundleHasStructuralPages) {
    queueSharedAsset(
      path.join(sharedDirectory, 'structural-pages.css'),
      path.join(assetsDirectory, 'structural-pages.css'),
      'structural-pages.css'
    );
  }

  if (generationOptions.folderNavigationEnabled) {
    const folderNavigationDirectory = path.join(assetsDirectory, CUSTOMIZATION_ASSETS_DIRECTORY, 'folder_nav');
    fs.mkdirSync(folderNavigationDirectory, { recursive: true });
    for (const asset of ['folder-nav.css', 'folder-nav.js']) {
      queueSharedAsset(path.join(sharedDirectory, asset), path.join(folderNavigationDirectory, asset), asset);
    }
  }

  if (generationOptions.searchEnabled) {
    const searchAssetsDirectory = path.join(assetsDirectory, CUSTOMIZATION_ASSETS_DIRECTORY, SEARCH_ASSETS_DIRECTORY);
    fs.mkdirSync(searchAssetsDirectory, { recursive: true });
    for (const assetName of ['search.js', 'search.css']) {
      queuePreHashedCopy(path.join(sharedDirectory, assetName), path.join(searchAssetsDirectory, assetName));
    }
  }

  if (generationOptions.hoverPreviewEnabled) {
    const hoverPreviewDirectory = path.join(assetsDirectory, CUSTOMIZATION_ASSETS_DIRECTORY, 'hover_preview');
    fs.mkdirSync(hoverPreviewDirectory, { recursive: true });
    for (const asset of ['hover-preview.css', 'hover-preview.js']) {
      queueSharedAsset(path.join(sharedDirectory, asset), path.join(hoverPreviewDirectory, asset), asset);
    }
  }

  const precompressedStaticAssetSources: Record<string, PrecompressedAssetSource> = {};
  if (bundleHasExcalidraw) {
    const precompressedExcalidrawVendor = loadPrecompressedExcalidrawVendorAsset(sharedDirectory);
    for (const asset of ['meadow-excalidraw.css', 'excalidraw-vendor.js', 'meadow-excalidraw.js']) {
      const src = path.join(sharedDirectory, asset);
      const dst = path.join(assetsDirectory, asset);
      if (asset === 'excalidraw-vendor.js') {
        if (precompressedExcalidrawVendor) {
          precompressedStaticAssetSources[asset] = precompressedExcalidrawVendor;
          if (debugEnabled) logger.debug(`Deferred ${asset} copy until hashed gzip write`);
        } else if (fs.existsSync(src)) {
          // Fallback uncompressed vendor bundle still needs gzipping in hashAndRenameStaticAssets.
          staticCopyPairs.push({ source: src, destination: dst });
        } else {
          logger.warn(`${asset} not found at ${src}`);
        }
        continue;
      }
      queueSharedAsset(src, dst, asset);
    }
  }

  if (bundleHasPdf) {
    for (const asset of ['meadow-pdf.css', 'pdf-vendor.js', 'pdf-worker.js', 'meadow-pdf.js']) {
      queueSharedAsset(path.join(sharedDirectory, asset), path.join(assetsDirectory, asset), asset);
    }
  }

  if (bundleHasStandaloneMedia) {
    for (const asset of ['meadow-media.css', 'meadow-media.js']) {
      queuePreHashedCopy(path.join(sharedDirectory, asset), path.join(assetsDirectory, asset));
    }
  }

  if (bundleHasSvg) {
    for (const asset of ['meadow-svg.css', 'meadow-svg.js']) {
      queueSharedAsset(path.join(sharedDirectory, asset), path.join(assetsDirectory, asset), asset);
    }
  }

  if (generationOptions.spacedRepetitionEnabled) {
    const srsAssetsDirectory = getPublishedBundleSrsAssetsPath();
    const srsOutputDirectory = path.join(
      assetsDirectory,
      CUSTOMIZATION_ASSETS_DIRECTORY,
      SPACED_REPETITION_ASSETS_DIRECTORY
    );
    fs.mkdirSync(srsOutputDirectory, { recursive: true });
    for (const assetName of ['srs.js', 'srs.css']) {
      queueSharedAsset(path.join(srsAssetsDirectory, assetName), path.join(srsOutputDirectory, assetName), `SRS asset ${assetName}`);
    }
  }

  // Pre-create all unique output directories concurrently alongside static asset copies
  // while Pass 1 working graph runs in parallel, recording every ancestor in createdHtmlDirs.
  const createdHtmlDirs = new Set<string>([generatedHtmlDirectory]);
  const recordCreatedDirAncestors = (dir: string): void => {
    let current = dir;
    while (current && !createdHtmlDirs.has(current)) {
      createdHtmlDirs.add(current);
      if (current === generatedHtmlDirectory) break;
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  };
  const precreateOutputDirs = new Set<string>();
  for (const conf of bundleNodeConfigsArray) {
    if (conf.listType !== 'whitelist') continue;
    const plannedRoute = routePlan.routes.get(conf.bundleNodeId);
    if (plannedRoute) {
      const routeDir = path.posix.dirname(plannedRoute);
      if (routeDir !== '.') {
        precreateOutputDirs.add(path.join(generatedHtmlDirectory, ...routeDir.split('/')));
      }
    }
    if (conf.bundleNodeKind === 'file' && conf.sourceGraphSubdirectory) {
      precreateOutputDirs.add(path.join(generatedHtmlDirectory, ...conf.sourceGraphSubdirectory.split('/')));
    }
  }

  await Promise.all([
    copyStaticAssetsConcurrently(staticCopyPairs),
    ...Array.from(precreateOutputDirs, async (dir) => {
      await fs.promises.mkdir(dir, { recursive: true });
      recordCreatedDirAncestors(dir);
    }),
  ]);
  recordStageTiming('copy_assets', copyAssetsStart, { has_excalidraw: bundleHasExcalidraw });

  // Finalize static asset names (rewriting & writing CSS directly to hashed filenames,
  // reusing all pre-hashed copied assets without renameSync).
  const preHashedFontRenameMap = new Map<string, string>();
  preHashedFontEntries.sort((a, b) => (a.logicalDestPath < b.logicalDestPath ? -1 : a.logicalDestPath > b.logicalDestPath ? 1 : 0));
  for (const font of preHashedFontEntries) {
    preHashedFontRenameMap.set(font.oldBasename, font.newBasename);
  }
  const preHashedExtraRenameMap = new Map<string, string>();
  for (const extra of preHashedExtraEntries) {
    preHashedExtraRenameMap.set(extra.oldBasename, extra.newBasename);
  }
  let staticAssetNames: StaticAssetNames | undefined;
  try {
    staticAssetNames = timeSync('bundle.generation.stage', { ...timingLabels, stage: 'hash_static_assets' }, () =>
      hashAndRenameStaticAssets(assetsDirectory, {
        precompressedSourceAssets: precompressedStaticAssetSources,
        preHashedAssets: {
          byDestPath: preHashedByDestPath,
          fontRenameMap: preHashedFontRenameMap,
          extraRenameMap: preHashedExtraRenameMap,
          inMemoryCssSources,
        },
      })
    );
  } catch (error) {
    logger.error(`Error hashing/renaming shared assets: ${String(error)}`);
    staticAssetNames = undefined;
  }

  // Meadow processing stage -- bundle files generation -- source scrubbing.
  // Everything downstream of this point reads from scrubbed_source_content,
  // which contains only publishable traversable files with unsafe links removed.
  let scrubbedTraversablePageKeys: Set<string> = new Set();
  // Configured source files admitted across the publish boundary.
  let scrubbedAdmittedBundleNodeIds: BundleNodeId[] = [];
  let scrubbedAllLinkResolutionMaps: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>> = new Map();
  let sourceStructuralProjection: VisibleStructuralProjection | null = null;
  let sourceGraphNodes: IBundleNode[] = [];
  let sourceGraphDataResult: WorkingGraphData | null = null;
  let scrubResult: PrepareScrubbedSourceResult | null = null;
  let scrubSucceeded = false;
  try {
    const sourceGraphData = await sourceGraphPromise;
    sourceGraphDataResult = sourceGraphData;
    scrubbedTraversablePageKeys = sourceGraphData.traversablePageKeys;
    scrubbedAllLinkResolutionMaps = sourceGraphData.allLinkResolutionMaps;
    sourceGraphNodes = sourceGraphData.graphNodes;
    if (routePlan.folderDerived) {
      sourceStructuralProjection = buildVisibleStructuralProjection(
        sourceGraphData.graphNodes,
        sourceGraphData.graphEdges,
        bundleNodeConfigsArray,
        bundleConfig.entryBundleNodeId!,
      );
    }

    const bundleNodeConfigsArrayForScrubbing = bundleNodeConfigsArray.filter(conf => {
      const key = bundleNodeConfigToKey(conf);
      return conf.bundleNodeKind === 'file' && scrubbedTraversablePageKeys.has(key);
    });
    scrubbedAdmittedBundleNodeIds = bundleNodeConfigsArrayForScrubbing
      .filter(conf => conf.listType === 'whitelist' && conf.sourceGraphSubdirectory !== BundleConfigPaths.TAGPAGE_SOURCE_STAGING_DIR)
      .map(conf => conf.bundleNodeId);

    scrubResult = timeSync('bundle.generation.stage', { ...timingLabels, stage: 'prepare_scrubbed_source' }, () =>
      prepareScrubbedSourceDirectory(
        sourceContentDirectory,
        scrubbedSourceContentDirectory,
        scrubbedTraversablePageKeys,
        bundleNodeConfs,
        bundleNodeConfigsArrayForScrubbing,
        scrubbedAllLinkResolutionMaps,
        sourceMarkdownByRelPath,
        preparedFileList
      )
    );
    scrubSucceeded = true;
    if (debugEnabled) logger.debug(`Prepared scrubbed source content at ${scrubbedSourceContentDirectory}`);
  } catch (err) {
    if (routePlan.folderDerived) throw err;
    logger.warn(`Could not prepare scrubbed source content (will render an empty publishable set): ${err instanceof Error ? err.message : String(err)}`);
    scrubResult = timeSync('bundle.generation.stage', { ...timingLabels, stage: 'prepare_empty_scrubbed_source' }, () =>
      prepareScrubbedSourceDirectory(
        sourceContentDirectory,
        scrubbedSourceContentDirectory,
        new Set(),
        bundleNodeConfs,
        [],
        new Map()
      )
    );
  }

  const renderContentDirectory = scrubbedSourceContentDirectory;
  invalidateWorkingGraphCache(renderContentDirectory);

  // Key breadcrumbPaths by pageKey (title|directory|file_type) to handle duplicate titles correctly
  let breadcrumbPaths: { [pageKey: string]: string[] } = {};
  let breadcrumbNodeKeysByNodeKey = new Map<EncodedBundleNodeKey, EncodedBundleNodeKey[]>();
  let allLinkResolutionMaps: Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>> = new Map();
  // Track which pages are reachable via traversal - only these should have HTML generated
  let traversablePageKeys: Set<string> = new Set();
  let renderGraphNodes: IBundleNode[] = [];
  let structuralProjection: VisibleStructuralProjection | null = sourceStructuralProjection;

  // Generation only reads the scrubbed source directory from here on.
  // Reuse Pass 1's working graph when scrubbing provably cannot alter traversal,
  // breadcrumbs, or surviving link resolutions; otherwise run Pass 2.
  try {
    emitProgress({
      stage: 'computing-breadcrumbs',
      message: breadcrumbsEnabled ? 'Creating traversal and breadcrumbs...' : 'Creating traversal...'
    });
    const renderGraphStart = performance.now();
    if (
      canElideRenderWorkingGraph({
        scrubSucceeded,
        isMultiSource: Boolean(bundleConfig.sources),
        folderDerived: routePlan.folderDerived,
        scrubResult,
        sourceGraphData: sourceGraphDataResult,
        bundleNodeConfs,
      })
    ) {
      const reused = sourceGraphDataResult!;
      const keptScrubResult = scrubResult!;
      const whitelistedTraversableKeys = new Set<string>();
      for (const key of reused.traversablePageKeys) {
        const conf = bundleNodeConfs[key];
        if (!conf || conf.listType === 'whitelist') {
          whitelistedTraversableKeys.add(key);
        }
      }
      traversablePageKeys = whitelistedTraversableKeys;
      renderGraphNodes = reused.graphNodes.filter(node => whitelistedTraversableKeys.has(node.bundleNodeKey));
      const filteredBreadcrumbPaths: { [pageKey: string]: string[] } = {};
      for (const [key, titlePath] of Object.entries(reused.breadcrumbPaths)) {
        if (whitelistedTraversableKeys.has(key)) {
          filteredBreadcrumbPaths[key] = titlePath;
        }
      }
      breadcrumbPaths = filteredBreadcrumbPaths;
      const filteredBreadcrumbNodeKeys = new Map<EncodedBundleNodeKey, EncodedBundleNodeKey[]>();
      for (const [key, nodeKeys] of reused.breadcrumbNodeKeysByNodeKey.entries()) {
        if (whitelistedTraversableKeys.has(key)) {
          filteredBreadcrumbNodeKeys.set(key, nodeKeys);
        }
      }
      breadcrumbNodeKeysByNodeKey = filteredBreadcrumbNodeKeys;
      const filteredLinkResolutionMaps = new Map<EncodedBundleNodeKey, Record<string, LinkResolvedInfo>>();
      for (const [pageKey, linkMap] of reused.allLinkResolutionMaps.entries()) {
        const conf = bundleNodeConfs[pageKey];
        if (!conf || conf.listType !== 'whitelist' || !traversablePageKeys.has(pageKey)) {
          continue;
        }
        const scrubbedForPage = keptScrubResult.scrubbedWikilinksByPage.get(pageKey);
        if (!scrubbedForPage || scrubbedForPage.size === 0) {
          filteredLinkResolutionMaps.set(pageKey, linkMap);
        } else {
          const filtered: Record<string, LinkResolvedInfo> = {};
          for (const [linkKey, info] of Object.entries(linkMap)) {
            if (!scrubbedForPage.has(linkKey)) {
              filtered[linkKey] = info;
            }
          }
          filteredLinkResolutionMaps.set(pageKey, filtered);
        }
      }
      allLinkResolutionMaps = filteredLinkResolutionMaps;
      recordStageTiming('load_render_working_graph', renderGraphStart, {
        breadcrumbs_enabled: breadcrumbsEnabled,
        elided: true,
      });
    } else {
      const renderGraphData = await timeAsync(
        'bundle.generation.stage',
        { ...timingLabels, stage: 'load_render_working_graph', breadcrumbs_enabled: breadcrumbsEnabled },
        () => loadWorkingGraphData({
          graphRoot: renderContentDirectory,
          bundleNodeConfigPath: bundleNodeConfPath,
          bundleConfig,
          breadcrumbsEnabled,
        })
      );
      breadcrumbPaths = renderGraphData.breadcrumbPaths;
      breadcrumbNodeKeysByNodeKey = renderGraphData.breadcrumbNodeKeysByNodeKey;
      allLinkResolutionMaps = renderGraphData.allLinkResolutionMaps;
      traversablePageKeys = renderGraphData.traversablePageKeys;
      renderGraphNodes = renderGraphData.graphNodes;
      if (routePlan.folderDerived) {
        structuralProjection = buildVisibleStructuralProjection(
          renderGraphData.graphNodes,
          renderGraphData.graphEdges,
          bundleNodeConfigsArray,
          bundleConfig.entryBundleNodeId!,
        );
        const renderGraphNodeByKey = new Map(renderGraphData.graphNodes.map(node => [node.bundleNodeKey, node]));
        for (const [nodeKey, structuralPath] of structuralProjection.breadcrumbNodeKeysByNodeKey) {
          breadcrumbNodeKeysByNodeKey.set(nodeKey, structuralPath);
          breadcrumbPaths[nodeKey] = structuralPath
            .map(key => renderGraphNodeByKey.get(key)?.bundleNodeName)
            .filter((name): name is string => Boolean(name));
        }
      }
    }

    if (debugEnabled) {
      logger.debug(`Loaded link resolution maps for ${allLinkResolutionMaps.size} pages from working_graph`);
      if (breadcrumbsEnabled) {
        logger.debug(`Computed breadcrumb paths for ${Object.keys(breadcrumbPaths).length} pages using working graph`);
      }
      logger.debug(`Found ${traversablePageKeys.size} traversable pages (only these will have HTML generated)`);
    }
  } catch (err) {
    if (routePlan.folderDerived) throw err;
    logger.warn(`Could not load working_graph data for link resolution and breadcrumbs (will proceed without it): ${err instanceof Error ? err.message : String(err)}`);
  }

  // Filter bundle page configs to only include pages in the working graph.
  // This ensures links to tracked-but-not-in-graph pages show as "link not tracked".
  const bundleNodeConfigsArrayForLinks = bundleNodeConfigsArray.filter(conf => {
    const key = bundleNodeConfigToKey(conf);
    return traversablePageKeys.has(key);
  });
  const linksConfigIndex = getBundleNodeConfigIndex(bundleNodeConfigsArrayForLinks);

  // Generate sources export ZIP if enabled. Prepare the export directory now,
  // then overlap async ZIP compression + manifest writing with page rendering.
  let sourcesExportEnabled = false;
  let sourcesExportZipActive = false;
  let sourcesExportZipPromise: Promise<void> | null = null;
  if (generationOptions.sourcesExportEnabled) {
    const sourcesExportStart = performance.now();
    try {
      const sourcesExportDir = BundleConfigPaths.getSourcesExportDir(bundleDirectory);
      const legacySourcesExportDir = path.join(bundleDirectory, 'build', 'markdown_export');
      const legacySourcesExportOutputDir = path.join(assetsDirectory, 'md-export');
      discardDirectory(sourcesExportDir);
      if (fs.existsSync(legacySourcesExportDir)) {
        fs.rmSync(legacySourcesExportDir, { recursive: true, force: true });
      }
      if (fs.existsSync(legacySourcesExportOutputDir)) {
        fs.rmSync(legacySourcesExportOutputDir, { recursive: true, force: true });
      }
      const { entries: exportedEntries, diskWritePromise } = prepareSourcesExportEntriesAsync(
        scrubbedSourceContentDirectory,
        sourcesExportDir,
        allLinkResolutionMaps,
        Boolean(bundleConfig.sources),
        bundleNodeConfigsArray,
        {
          scrubbedMarkdownByRelPath: scrubResult?.scrubbedMarkdownByRelPath,
          exportDirAlreadyClean: true,
        }
      );
      diskWritePromise.catch(() => undefined);

      const sourcesExportOutputDir = path.join(
        assetsDirectory,
        CUSTOMIZATION_ASSETS_DIRECTORY,
        SOURCES_EXPORT_ASSETS_DIRECTORY
      );
      fs.mkdirSync(sourcesExportOutputDir, { recursive: true });
      const sourcesExportSlug = getArtifactArchiveSlug(bundleDirectory, bundleConfig);
      sourcesExportEnabled = true;
      sourcesExportZipActive = true;
      sourcesExportZipPromise = (async () => {
        try {
          const [, zipResult] = await Promise.all([
            diskWritePromise,
            createSourcesExportZip(sourcesExportDir, sourcesExportOutputDir, {
              archiveRootDirectory: sourcesExportSlug,
              preloadedEntries: exportedEntries,
            }),
          ]);
          writeSourcesExportManifest(sourcesExportOutputDir, zipResult, {
            downloadFilename: getSourcesExportDownloadFilename(sourcesExportSlug),
          });
          if (zipResult) {
            logger.info(`Generated sources export ZIP: ${zipResult}`);
          } else {
            sourcesExportEnabled = false;
          }
        } catch (error) {
          logger.error(`Error generating sources export ZIP: ${String(error)}`);
        } finally {
          sourcesExportZipActive = false;
          recordStageTiming('sources_export', sourcesExportStart);
        }
      })();
    } catch (error) {
      logger.error(`Error generating sources export ZIP: ${String(error)}`);
      recordStageTiming('sources_export', sourcesExportStart);
    }
  } else {
    timeSync('bundle.generation.stage', { ...timingLabels, stage: 'sources_export_cleanup' }, () => {
      const sourcesExportOutputDir = path.join(
        assetsDirectory,
        CUSTOMIZATION_ASSETS_DIRECTORY,
        SOURCES_EXPORT_ASSETS_DIRECTORY
      );
      if (fs.existsSync(sourcesExportOutputDir)) {
        fs.rmSync(sourcesExportOutputDir, { recursive: true, force: true });
      }
      const legacySourcesExportOutputDir = path.join(assetsDirectory, 'md-export');
      if (fs.existsSync(legacySourcesExportOutputDir)) {
        fs.rmSync(legacySourcesExportOutputDir, { recursive: true, force: true });
      }
      // Clean up intermediate directory if it exists
      const sourcesExportDir = BundleConfigPaths.getSourcesExportDir(bundleDirectory);
      if (fs.existsSync(sourcesExportDir)) {
        fs.rmSync(sourcesExportDir, { recursive: true, force: true });
      }
      const legacySourcesExportDir = path.join(bundleDirectory, 'build', 'markdown_export');
      if (fs.existsSync(legacySourcesExportDir)) {
        fs.rmSync(legacySourcesExportDir, { recursive: true, force: true });
      }
    });
  }

  let openKnowledgeFormatEnabled = false;
  if (generationOptions.openKnowledgeFormatEnabled) {
    try {
      await timeAsync('bundle.generation.stage', { ...timingLabels, stage: 'open_knowledge_format' }, async () => {
        const entryRuntimeKey = bundleNodeConfigToKey(entryNode);
        const entryChildren = sourceStructuralProjection?.childrenByNodeKey.get(encodedBundleNodeKey(entryRuntimeKey)) ?? [];
        const sourceNodeByKey = new Map(sourceGraphNodes.map(node => [node.bundleNodeKey, node]));
        const generatedIndexMarkdown = entryNode.bundleNodeKind === 'file'
          ? undefined
          : `---\nokf_version: "0.1"\n---\n\n# ${entryNode.bundleNodeName}\n\n${entryChildren
              .map(childKey => sourceNodeByKey.get(childKey))
              .filter((node): node is IBundleNode => Boolean(node))
              .map(node => `- ${node.bundleNodeName}`)
              .join('\n')}\n`;
        const result = await generatePublishedOpenKnowledgeFormatArtifacts({
          bundleDirectory,
          assetsDirectory,
          scrubbedSourceContentDirectory,
          bundleNodeConfigs: bundleNodeConfigsArrayForLinks,
          allLinkResolutionMaps,
          sourceQualified: Boolean(bundleConfig.sources),
          entryNodeName,
          entrySourceGraphSubdirectory: entryNodeSourceGraphSubdirectory,
          indexSource: openKnowledgeFormatIndexSourceFromBundleConfig(bundleConfig),
          logSource: openKnowledgeFormatLogSourceFromBundleConfig(bundleConfig),
          generatedIndexMarkdown,
          archiveRootDirectory: getArtifactArchiveSlug(bundleDirectory, bundleConfig),
        });
        if (result.enabled) {
          openKnowledgeFormatEnabled = true;
          logger.info(`Generated OKF ZIP: ${result.zipFilename}`);
        }
      });
    } catch (error) {
      logger.error(`Error generating OKF bundle: ${String(error)}`);
    }
  } else {
    timeSync('bundle.generation.stage', { ...timingLabels, stage: 'open_knowledge_format_cleanup' }, () => {
      cleanupPublishedOpenKnowledgeFormatArtifacts({ bundleDirectory, assetsDirectory });
    });
  }

  // Build the inverse_links mappings by scanning every traversable file that
  // links to others (Markdown, native HTML, SVG, Excalidraw drawings, and
  // PDFs). This excludes orphaned tracked pages (isTracked: true but
  // isInWorkingGraph: false).
  const inverseLinks: InverseLinks = {};
  const pageNameToPage: PageNameToPage = {};

  emitProgress({ stage: 'scanning-links', message: 'Scanning links for backlinks...' });
  const scanLinksStart = performance.now();
  const traversableLinkScanPageKeys = Object.keys(bundleNodeConfs).map(encodedBundleNodeKey).filter(pageKey => {
    const conf = bundleNodeConfs[pageKey];
    const ft = conf.fileType;
    const isScannable = conf.bundleNodeKind === 'file'
      && (ft === 'md' || ft === 'html' || ft === 'svg' || ft === 'excalidraw' || ft === 'pdf');
    return isScannable && conf.listType === 'whitelist' && traversablePageKeys.has(pageKey);
  });
  // Each file by its path in the source graph, which is how links name the
  // file they resolved to.
  const fileKeyByGraphPath = new Map(Object.keys(bundleNodeConfs).map(encodedBundleNodeKey)
    .filter(key => bundleNodeConfs[key].bundleNodeKind === 'file')
    .map(key => [bundleNodeKeySourceGraphPath(key), key]));
  const keptGraphPaths = scrubResult?.keptGraphPaths;
  for (const pageKey of traversableLinkScanPageKeys) {
    const conf = bundleNodeConfs[pageKey];
    const subdir = conf.sourceGraphSubdirectory || '';
    const knownMdPath = conf.fileType === 'md'
      ? (subdir ? `${subdir}/${conf.bundleNodeName}.md` : `${conf.bundleNodeName}.md`)
      : undefined;
    const existsInRenderDir = (knownMdPath && keptGraphPaths?.has(knownMdPath))
      || Boolean(sourceFilenameIn(path.join(renderContentDirectory, subdir), conf));
    if (!existsInRenderDir) {
      continue;
    }

    // Backlinks follow each link's resolved target, which keeps the file type
    // (and the source, in multi-source builds): a page links to the page its
    // link found, however the link was written, and two pages that share a
    // name are told apart. Titles are labels, never identities.
    for (const resolved of Object.values(allLinkResolutionMaps.get(pageKey) ?? {})) {
      const target = resolved.link_resolved_target_path;
      if (!target) continue;
      const targetKey = fileKeyByGraphPath.get(target.replace(/^\//, ''));
      if (!targetKey) continue;
      const inlinks = inverseLinks[targetKey] ??= [];
      if (!inlinks.includes(pageKey)) inlinks.push(pageKey);
    }
    pageNameToPage[bundleConfig.sources ? pageKey : conf.bundleNodeName] = new Page();
  }
  recordStageTiming('scan_backlinks', scanLinksStart, { page_count: traversableLinkScanPageKeys.length });

  // Second pass: generate HTML for each traversable page into the current generated artifact.
  // Only pages reachable via the working graph traversal will have HTML generated
  const traversableMdPageKeys = whitelistedMdPageKeys.filter(pageKey => traversablePageKeys.has(pageKey));
  const traversableExcalidrawPageKeys = Object.keys(bundleNodeConfs).filter(key => {
    const conf = bundleNodeConfs[key];
    return conf.listType === 'whitelist' && conf.fileType === 'excalidraw' && traversablePageKeys.has(key);
  });
  const traversablePdfPageKeys = Object.keys(bundleNodeConfs).filter(key => {
    const conf = bundleNodeConfs[key];
    return conf.bundleNodeKind === 'file' && conf.listType === 'whitelist' && conf.fileType === 'pdf' && traversablePageKeys.has(key);
  });
  const traversableMediaPageKeys = Object.keys(bundleNodeConfs).filter(key => {
    const conf = bundleNodeConfs[key];
    return conf.bundleNodeKind === 'file' && conf.listType === 'whitelist' && isStandaloneMediaFileType(conf.fileType) && traversablePageKeys.has(key);
  });
  const traversableHtmlPageKeys = Object.keys(bundleNodeConfs).filter(key => {
    const conf = bundleNodeConfs[key];
    return conf.bundleNodeKind === 'file'
      && conf.listType === 'whitelist'
      && conf.fileType === 'html'
      && traversablePageKeys.has(key);
  });
  const traversableAssetPageKeys = Object.keys(bundleNodeConfs).filter(key => {
    const conf = bundleNodeConfs[key];
    return conf.bundleNodeKind === 'file'
      && conf.listType === 'whitelist'
      && conf.fileType !== 'md'
      && conf.fileType !== 'html'
      && conf.fileType !== 'excalidraw'
      && traversablePageKeys.has(key);
  });
  const traversableStructuralPageKeys = Object.keys(bundleNodeConfs).filter(key => {
    const conf = bundleNodeConfs[key];
    return conf.bundleNodeKind !== 'file' && conf.listType === 'whitelist' && traversablePageKeys.has(key);
  });
  const traversableRenderablePageKeys = [
    ...traversableStructuralPageKeys,
    ...traversableMdPageKeys,
    ...traversableHtmlPageKeys,
    ...traversableExcalidrawPageKeys,
    ...traversablePdfPageKeys,
    ...traversableMediaPageKeys,
  ];
  const renderNodeByKey = new Map(renderGraphNodes.map(node => [node.bundleNodeKey, node]));
  const renderNodeById = new Map(
    renderGraphNodes
      .filter((node): node is IBundleNode & { bundleNodeId: BundleNodeId } => Boolean(node.bundleNodeId))
      .map(node => [node.bundleNodeId, node])
  );
  const folderNavigationPages: FolderNavigationPage[] = generationOptions.folderNavigationEnabled
    ? [...new Map(traversableRenderablePageKeys
      .filter(pageKey => bundleNodeConfs[pageKey].sourceGraphSubdirectory !== BundleConfigPaths.TAGPAGE_SOURCE_STAGING_DIR)
      .map(pageKey => {
        const conf = bundleNodeConfs[pageKey];
        const normalizedTitle = normalizePageTitle(conf.bundleNodeName, bundleConfig, bundleSlug || undefined, normalizedTitleCache);
        const outputPath = routeForBundleNode(conf, routePlan.routes);
        const directory = path.posix.dirname(outputPath) === '.' ? '' : path.posix.dirname(outputPath);
        if (!routePlan.folderDerived) {
          return [outputPath, { directory, normalizedTitle, outputPath }] as const;
        }
        const runtimeNode = renderNodeById.get(conf.bundleNodeId);
        const parentKey = runtimeNode && structuralProjection
          ? structuralProjection.parentByNodeKey.get(runtimeNode.bundleNodeKey)
          : undefined;
        const parentBundleNodeId = parentKey
          ? renderNodeByKey.get(parentKey)?.bundleNodeId
          : undefined;
        return [outputPath, {
          directory,
          normalizedTitle,
          outputPath,
          bundleNodeId: conf.bundleNodeId,
          parentBundleNodeId,
          bundleNodeKind: conf.bundleNodeKind,
          isEntry: conf.bundleNodeId === entryNode.bundleNodeId,
        }] as const;
      })).values()]
    : [];
  const folderNavigationStorageKey = bundleConfig.bundleGuid ? `meadow-folder-nav:${bundleConfig.bundleGuid}` : '';

  if (generationOptions.folderNavigationEnabled) {
    const folderNavigationDir = path.join(
      assetsDirectory,
      CUSTOMIZATION_ASSETS_DIRECTORY,
      'folder_nav'
    );
    fs.mkdirSync(folderNavigationDir, { recursive: true });
    fs.writeFileSync(
      path.join(folderNavigationDir, 'folder-nav-data.js'),
      renderFolderNavigationDataScript(folderNavigationPages),
      'utf8'
    );
    if (staticAssetNames) {
      staticAssetNames.folderNavigationDataJs = 'cust/folder_nav/folder-nav-data.js';
    }
  }

  // Determine which page to render first (for fast preview UX)
  const requestedStartTitle = options.startPage?.title;
  const requestedStartDir = options.startPage?.sourceId
    ? sourceOutputDirectory(bundleConfig, options.startPage.sourceId, options.startPage.directory ?? '')
    : options.startPage?.directory ?? '';
  const defaultStartTitle = defaultTraversalNode.bundleNodeName;
  const defaultStartDir = defaultTraversalNode.sourceGraphSubdirectory || '';

  const startTitle = requestedStartTitle || defaultStartTitle;
  const startDir = requestedStartTitle ? requestedStartDir : defaultStartDir;

  // If a startPagePath was provided (e.g. "subdir/My Page.html"), find the matching page key
  let startPageKey: string | undefined;
  if (options.startPagePath) {
    const targetPath = decodeURIComponent(options.startPagePath);
    startPageKey = traversableRenderablePageKeys.find(k => {
      const c = bundleNodeConfs[k];
      return routeForBundleNode(c, routePlan.routes) === targetPath;
    });
  }

  if (!startPageKey && startTitle) {
    startPageKey = traversableRenderablePageKeys.find(k => {
      const c = bundleNodeConfs[k];
      return c.bundleNodeName === startTitle && (c.sourceGraphSubdirectory || '') === (startDir || '');
    });
  }

  // Render start page first, then the rest deterministically.
  const mdRenderOrder: string[] = startPageKey && traversableMdPageKeys.includes(startPageKey)
    ? [startPageKey, ...traversableMdPageKeys.filter(k => k !== startPageKey)]
    : [...traversableMdPageKeys];
  const excalidrawRenderOrder: string[] = startPageKey && traversableExcalidrawPageKeys.includes(startPageKey)
    ? [startPageKey, ...traversableExcalidrawPageKeys.filter(k => k !== startPageKey)]
    : [...traversableExcalidrawPageKeys];
  const htmlRenderOrder: string[] = startPageKey && traversableHtmlPageKeys.includes(startPageKey)
    ? [startPageKey, ...traversableHtmlPageKeys.filter(k => k !== startPageKey)]
    : [...traversableHtmlPageKeys];
  const structuralRenderOrder: string[] = startPageKey && traversableStructuralPageKeys.includes(startPageKey)
    ? [startPageKey, ...traversableStructuralPageKeys.filter(key => key !== startPageKey)]
    : [...traversableStructuralPageKeys];

  const totalToRender = structuralRenderOrder.length
    + mdRenderOrder.length
    + htmlRenderOrder.length
    + excalidrawRenderOrder.length
    + traversablePdfPageKeys.length
    + traversableMediaPageKeys.length
    + traversableAssetPageKeys.length;
  let renderedOrSkipped = 0;
  let lastPercent = -1;
  emitProgress({ stage: 'rendering-pages', message: `Rendering HTML pages...`, current: 0, total: totalToRender, percent: 0 });

  const allCollectedSrsCards: Array<CollectedSrsCard & { pageId: string; pageTitle: string }> = [];

  let startPageRenderedEmitted = false;
  const configById = new Map(bundleNodeConfigsArray.map(config => [config.bundleNodeId, config]));
  const pageTemplate = getPageTemplate();
  const contentCache: RenderContentCache = {
    rawByRelPath: scrubResult?.scrubbedMarkdownByRelPath ?? new Map<string, string>(),
    cleanedByPath: new Map<string, string>(),
    baseDir: renderContentDirectory,
  };
  const copiedAssetPaths = new Set<string>();
  const knownHtmlFiles = new Set<string>();
  const searchDocByRoute = new Map<string, PublishedBundleSearchDocument | null>();
  const alreadyInjectedVersionAwareness = new Map<string, string | null>();
  const ensureHtmlDir = (dir: string): void => {
    ensureDirectoryExists(dir, createdHtmlDirs);
  };
  const recordRenderedHtmlPage = (outputRoute: string, finalHtml: string, bundleNodeId: string): void => {
    knownHtmlFiles.add(outputRoute);
    alreadyInjectedVersionAwareness.set(outputRoute, bundleNodeId);
    if (generationOptions.searchEnabled) {
      searchDocByRoute.set(outputRoute, searchDocumentFromHtml(finalHtml, outputRoute));
    }
  };
  const inFlightHtmlWrites = new Set<Promise<void>>();
  let htmlWriteError: unknown = null;
  const enqueueHtmlWrite = (filePath: string, content: string): void => {
    const writePromise = fs.promises.writeFile(filePath, content, 'utf8')
      .catch((err: unknown) => {
        if (htmlWriteError === null) {
          htmlWriteError = err;
        }
      })
      .finally(() => {
        inFlightHtmlWrites.delete(writePromise);
      });
    inFlightHtmlWrites.add(writePromise);
  };
  const throttleHtmlWrites = async (): Promise<void> => {
    if (inFlightHtmlWrites.size >= MAX_CONCURRENT_HTML_WRITES) {
      await Promise.race(inFlightHtmlWrites);
      if (htmlWriteError !== null) throw htmlWriteError;
    }
  };
  const flushAllHtmlWrites = async (): Promise<void> => {
    if (inFlightHtmlWrites.size > 0) {
      await Promise.all(inFlightHtmlWrites);
    }
    if (htmlWriteError !== null) throw htmlWriteError;
  };
  const inFlightAssetCopies = new Set<Promise<void>>();
  let assetCopyError: unknown = null;
  const enqueueAssetCopy = (src: string, dest: string): void => {
    const copyPromise = fs.promises.copyFile(src, dest)
      .catch((err: unknown) => {
        if (assetCopyError === null) {
          assetCopyError = err;
        }
      })
      .finally(() => {
        inFlightAssetCopies.delete(copyPromise);
      });
    inFlightAssetCopies.add(copyPromise);
  };
  const throttleAssetCopies = async (): Promise<void> => {
    if (inFlightAssetCopies.size >= MAX_CONCURRENT_ASSET_COPIES) {
      await Promise.race(inFlightAssetCopies);
      if (assetCopyError !== null) throw assetCopyError;
    }
  };
  const flushAllAssetCopies = async (): Promise<void> => {
    if (inFlightAssetCopies.size > 0) {
      await Promise.all(inFlightAssetCopies);
    }
    if (assetCopyError !== null) throw assetCopyError;
  };
  let pagesSinceYield = 0;
  let lastYieldMs = performance.now();
  const maybeYieldAfterPage = async (forceYield: boolean): Promise<void> => {
    pagesSinceYield += 1;
    // When background ZIP archiving is actively running, yield each page so
    // archiver's per-entry event-loop callbacks drain concurrently with rendering.
    if (
      forceYield
      || sourcesExportZipActive
      || AFTER_HTML_GENERATION_PAUSE_MS > 0
      || pagesSinceYield >= YIELD_PAGE_BATCH_SIZE
      || performance.now() - lastYieldMs >= YIELD_INTERVAL_MS
    ) {
      pagesSinceYield = 0;
      await yieldAfterPage();
      lastYieldMs = performance.now();
    }
  };
  const breadcrumbNodeKeysFor = (pageKey: string): EncodedBundleNodeKey[] =>
    breadcrumbNodeKeysByNodeKey.get(encodedBundleNodeKey(pageKey)) ?? [];

  const outputDirectoryForRoute = (route: string): string => {
    const directory = path.posix.dirname(route);
    return directory === '.' ? '' : directory;
  };

  const structuralChildIcon = (kind: IBundleNode['bundleNodeKind']): string => {
    if (kind === 'folder' || kind === 'collection') {
      return '<span class="structural-child-icon" aria-hidden="true">'
        + '<svg viewBox="0 0 24 24" focusable="false">'
        + '<path d="M2.75 6.75A2.75 2.75 0 0 1 5.5 4h4.1l2.1 2.25h6.8a2.75 2.75 0 0 1 2.75 2.75v8.25A2.75 2.75 0 0 1 18.5 20h-13a2.75 2.75 0 0 1-2.75-2.75Z" fill="currentColor" opacity=".18"/>'
        + '<path d="M3 7h17.5M5.5 4.25h4l2.1 2.25h6.9A2.5 2.5 0 0 1 21 9v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17V6.75a2.5 2.5 0 0 1 2.5-2.5Z" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"/>'
        + '</svg></span>';
    }
    return '<span class="structural-child-icon" aria-hidden="true">'
      + '<svg viewBox="0 0 24 24" focusable="false">'
      + '<path d="M6.25 2.75h7l4.5 4.5v14h-11.5Z" fill="currentColor" opacity=".12"/>'
      + '<path d="M13.25 2.75v4.5h4.5m-11.5-4.5h7l4.5 4.5v14h-11.5Z" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"/>'
      + '<path d="M9 12h6M9 15.5h6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.5"/>'
      + '</svg></span>';
  };

  const copyStructuralFileAsset = (config: Extract<typeof bundleNodeConfigsArray[number], { bundleNodeKind: 'file' }>): string | undefined => {
    const sourceFilename = canonicalPageFilename(config.bundleNodeName, config.fileType);
    const sourcePath = config.sourceGraphSubdirectory
      ? path.join(renderContentDirectory, ...config.sourceGraphSubdirectory.split('/'), sourceFilename)
      : path.join(renderContentDirectory, sourceFilename);
    if (!fs.existsSync(sourcePath)) return undefined;

    const digest = createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex').slice(0, 8);
    const extension = path.extname(sourceFilename);
    const outputRelativePath = path.posix.join(
      '_mw_assets',
      CUSTOMIZATION_ASSETS_DIRECTORY,
      'structural-previews',
      `${config.bundleNodeId}.${digest}${extension}`,
    );
    const outputPath = path.join(generatedHtmlDirectory, ...outputRelativePath.split('/'));
    ensureHtmlDir(path.dirname(outputPath));
    if (!fs.existsSync(outputPath)) fs.copyFileSync(sourcePath, outputPath);
    emittedOutputs.claim(outputRelativePath, config.bundleNodeId, 'structural-preview');
    return outputRelativePath;
  };

  const structuralBreadcrumbHtml = (bundleNodeKey: EncodedBundleNodeKey, currentRoute: string): string => {
    if (!breadcrumbsEnabled || !structuralProjection) return '';
    const keys = structuralProjection.breadcrumbNodeKeysByNodeKey.get(bundleNodeKey) ?? [];
    if (keys.length <= 1) return '';
    const currentDirectory = outputDirectoryForRoute(currentRoute);
    const items = keys.map((key, index) => {
      const node = renderNodeByKey.get(key);
      if (!node) return '';
      const label = escapeHtml(node.bundleNodeName);
      if (index === keys.length - 1) return `<span class="breadcrumb-current">${label}</span>`;
      const config = node.bundleNodeId ? configById.get(node.bundleNodeId) : undefined;
      if (!config) return '';
      const href = encodePathForUrl(calculateRelativePath(currentDirectory, routeForBundleNode(config, routePlan.routes)));
      return `<a href="${href}" class="breadcrumb-link">${label}</a>`;
    }).filter(Boolean);
    return `<nav class="breadcrumbs" aria-label="Breadcrumb">${items.join('<span class="breadcrumb-separator">→</span>')}</nav>`;
  };

  const emitRenderProgressIfChanged = () => {
    const percent = totalToRender > 0 ? Math.floor((renderedOrSkipped / totalToRender) * 100) : 100;
    if (percent !== lastPercent) {
      lastPercent = percent;
      emitProgress({
        stage: 'rendering-pages',
        message: `Rendering HTML pages...`,
        current: renderedOrSkipped,
        total: totalToRender,
        percent
      });
    }
  };

  try {
  for (const pageKey of structuralRenderOrder) {
    if (options.shouldCancel?.()) break;
    const config = bundleNodeConfs[pageKey];
    const node = renderNodeByKey.get(encodedBundleNodeKey(pageKey));
    if (!node || !structuralProjection) {
      throw new Error(`Cannot render structural bundle node ${pageKey}: visible projection is unavailable`);
    }
    const outputRoute = routeForBundleNode(config, routePlan.routes);
    const outputDirectory = outputDirectoryForRoute(outputRoute);
    const children = (structuralProjection.childrenByNodeKey.get(node.bundleNodeKey) ?? [])
      .map(childKey => renderNodeByKey.get(childKey))
      .filter((child): child is IBundleNode => Boolean(child?.bundleNodeId && configById.has(child.bundleNodeId)));
    const childItems = children.map(child => {
      const childConfig = configById.get(child.bundleNodeId!)!;
      const pageRoute = routeForBundleNode(childConfig, routePlan.routes);
      const directAssetRoute = childConfig.bundleNodeKind === 'file'
        && childConfig.fileType !== 'md'
        && childConfig.fileType !== 'html'
        && childConfig.fileType !== 'excalidraw'
        ? copyStructuralFileAsset(childConfig)
        : undefined;
      const targetRoute = childConfig.fileType && (isStandaloneMediaFileType(childConfig.fileType) || childConfig.fileType === 'pdf') ? pageRoute : directAssetRoute ?? pageRoute;
      const href = encodePathForUrl(calculateRelativePath(outputDirectory, targetRoute));
      const imageLike = childConfig.bundleNodeKind === 'file' && isImageFileType(childConfig.fileType);
      const preview = imageLike && childConfig.fileType === 'excalidraw'
        ? `<span class="structural-child-preview structural-child-preview-excalidraw"><iframe src="${href}?meadow-thumbnail=1" title="Preview of ${escapeHtml(child.bundleNodeName)}" loading="lazy" tabindex="-1" aria-hidden="true"></iframe></span>`
        : imageLike && directAssetRoute
          ? `<span class="structural-child-preview structural-child-preview-image"><img src="${encodePathForUrl(calculateRelativePath(outputDirectory, directAssetRoute))}" alt="" loading="lazy"></span>`
          : '';
      const fileTypeAttr = childConfig.bundleNodeKind === 'file'
        ? ` data-file-type="${escapeHtml(childConfig.fileType)}"`
        : '';
      return `<li class="structural-child structural-child-${child.bundleNodeKind}${preview ? ' structural-child-has-preview' : ''}"${fileTypeAttr}>`
        + `<a class="structural-child-link" href="${href}">${structuralChildIcon(child.bundleNodeKind)}<span class="structural-child-name">${escapeHtml(child.bundleNodeName)}</span></a>`
        + preview
        + '</li>';
    });
    const bodyHtml = childItems.length > 0
        ? `<ul class="structural-children">${childItems.join('')}</ul>`
        : '<p class="structural-empty">No pages in this folder are included in this bundle.</p>';
    const isStart = !startPageRenderedEmitted && (startPageKey ? pageKey === startPageKey : renderedOrSkipped === 0);
    const htmlPath = renderGeneratedBundleNodeToHtml({
      outputRoot: generatedHtmlDirectory,
      outputRoute,
      pageTitle: config.bundleNodeName,
      bodyHtml,
      breadcrumbHtml: structuralBreadcrumbHtml(encodedBundleNodeKey(pageKey), outputRoute),
      staticAssetNames,
      bundleConfig,
      bundleSlug: bundleSlug || undefined,
      sourcesExportEnabled,
      openKnowledgeFormatEnabled,
      searchEnabled: generationOptions.searchEnabled,
      hoverPreviewEnabled: generationOptions.hoverPreviewEnabled,
      folderNavigation: generationOptions.folderNavigationEnabled ? { storageKey: folderNavigationStorageKey, defaultOpen: generationOptions.folderNavigationDefaultOpen } : undefined,
      pageTemplate,
      transformFinalHtml: (html) => injectVersionAwarenessIntoHtml(html, outputRoute, config.bundleNodeId),
      deferWrite: !isStart,
      onFinalHtml: (outputPath, finalHtml) => {
        recordRenderedHtmlPage(outputRoute, finalHtml, config.bundleNodeId);
        if (!isStart) {
          ensureHtmlDir(path.dirname(outputPath));
          enqueueHtmlWrite(outputPath, finalHtml);
        }
      },
    });
    emittedOutputs.claim(outputRoute, config.bundleNodeId, 'page');
    if (isStart && await waitForFileExists(htmlPath)) {
      startPageRenderedEmitted = true;
      options.onStartPageRendered?.({
        title: config.bundleNodeName,
        directory: config.sourceGraphSubdirectory ?? '',
        relativeHtmlPath: outputRoute,
      });
    }
    renderedOrSkipped += 1;
    emitRenderProgressIfChanged();
    await throttleHtmlWrites();
    await maybeYieldAfterPage(isStart);
  }

  // Copy traversable native assets before signaling that any native HTML page
  // is ready. Seed copiedAssetPaths and overlap binary asset copies asynchronously
  // so embedded images are never copied a second time during markdown rendering.
  for (const pageKey of traversableAssetPageKeys) {
    if (options.shouldCancel?.()) break;
    const config = bundleNodeConfs[pageKey];
    if (config.bundleNodeKind !== 'file') continue;
    const sourceFilename = canonicalPageFilename(config.bundleNodeName, config.fileType);
    const relativePath = config.sourceGraphSubdirectory
      ? path.posix.join(config.sourceGraphSubdirectory, sourceFilename)
      : sourceFilename;
    const sourcePath = path.join(renderContentDirectory, ...relativePath.split('/'));
    const outputPath = path.join(generatedHtmlDirectory, ...relativePath.split('/'));
    if (keptGraphPaths?.has(relativePath) || fs.existsSync(sourcePath)) {
      ensureHtmlDir(path.dirname(outputPath));
      copiedAssetPaths.add(outputPath);
      if (config.fileType === 'svg') {
        const content = fs.readFileSync(sourcePath, 'utf8');
        const rewritten = rewriteNativeHtmlUrls({
          content,
          currentOutputDirectory: config.sourceGraphSubdirectory || '',
          linkResolutionMap: allLinkResolutionMaps.get(bundleNodeConfigToKey(config)),
          bundleNodeConfigs: bundleNodeConfigsArrayForLinks,
          bundleConfig,
          bundleSlug: bundleSlug || undefined,
          routeTable: routePlan.routes,
        });
        enqueueHtmlWrite(outputPath, rewritten);
        await throttleHtmlWrites();
      } else {
        enqueueAssetCopy(sourcePath, outputPath);
        await throttleAssetCopies();
      }
      emittedOutputs.claim(relativePath, config.bundleNodeId, 'asset');
    } else {
      logger.warn(`Native bundle asset not found: ${sourcePath}`);
    }
    renderedOrSkipped += 1;
    emitRenderProgressIfChanged();
  }
  if (htmlRenderOrder.length > 0) {
    await flushAllAssetCopies();
  }

  const renderNativeHtmlPage = async (pageKey: string) => {
    const conf = bundleNodeConfs[pageKey];
    if (conf.bundleNodeKind !== 'file' || conf.fileType !== 'html') return;
    const subdir = conf.sourceGraphSubdirectory || '';
    const sourcePath = subdir
      ? path.join(renderContentDirectory, ...subdir.split('/'), `${conf.bundleNodeName}.html`)
      : path.join(renderContentDirectory, `${conf.bundleNodeName}.html`);
    const outputRoute = routeForBundleNode(conf, routePlan.routes);
    const outputDirectory = outputDirectoryForRoute(outputRoute);
    const outputPath = path.join(generatedHtmlDirectory, ...outputRoute.split('/'));

    if (!fs.existsSync(sourcePath)) {
      logger.warn(`Native HTML source not found for ${conf.bundleNodeName} at ${sourcePath}`);
      renderedOrSkipped += 1;
      emitRenderProgressIfChanged();
      return;
    }

    const content = fs.readFileSync(sourcePath, 'utf8');
    const rewritten = rewriteNativeHtmlUrls({
      content,
      currentOutputDirectory: outputDirectory,
      linkResolutionMap: allLinkResolutionMaps.get(bundleNodeConfigToKey(conf)),
      bundleNodeConfigs: bundleNodeConfigsArrayForLinks,
      bundleConfig,
      bundleSlug: bundleSlug || undefined,
      routeTable: routePlan.routes,
    });
    const finalHtml = injectVersionAwarenessIntoHtml(rewritten, outputRoute, conf.bundleNodeId);
    const isStart = !startPageRenderedEmitted && startPageKey === pageKey;
    ensureHtmlDir(path.dirname(outputPath));
    recordRenderedHtmlPage(outputRoute, finalHtml, conf.bundleNodeId);
    if (isStart) {
      fs.writeFileSync(outputPath, finalHtml, 'utf8');
    } else {
      enqueueHtmlWrite(outputPath, finalHtml);
    }
    emittedOutputs.claim(outputRoute, conf.bundleNodeId, 'page');

    if (isStart && await waitForFileExists(outputPath)) {
      startPageRenderedEmitted = true;
      options.onStartPageRendered?.({
        title: conf.bundleNodeName,
        directory: subdir,
        relativeHtmlPath: outputRoute,
      });
    }
    renderedOrSkipped += 1;
    emitRenderProgressIfChanged();
    await throttleHtmlWrites();
    await maybeYieldAfterPage(isStart);
  };

  const renderNativeHtmlStart = performance.now();
  for (const pageKey of htmlRenderOrder) {
    if (options.shouldCancel?.()) break;
    await renderNativeHtmlPage(pageKey);
  }
  recordStageTiming('render_native_html_pages', renderNativeHtmlStart, { page_count: htmlRenderOrder.length });

  // Breadcrumbs for a standalone drawing or PDF page, built with the same
  // lookup as renderPageToHtml.
  const standaloneBreadcrumbHtml = (pageKey: string, outputDirectory: string): string => {
    const conf = bundleNodeConfs[pageKey];
    const breadcrumbPath = breadcrumbPaths[pageKey] || [];
    const isEntryNode = conf.bundleNodeId === entryNode.bundleNodeId;
    const showBreadcrumbs = breadcrumbsEnabled && !isEntryNode && breadcrumbPath.length > 1;
    if (!showBreadcrumbs) return '';
    const items: string[] = [];
    for (let i = 0; i < breadcrumbPath.length; i++) {
      const t = breadcrumbPath[i];
      const isLast = i === breadcrumbPath.length - 1;
      const normTitle = normalizePageTitle(t, bundleConfig, bundleSlug || undefined, normalizedTitleCache);
      if (isLast) {
        items.push(`<span class="breadcrumb-current">${normTitle}</span>`);
      } else {
        const breadcrumbKey = breadcrumbNodeKeysFor(pageKey)[i];
        const breadcrumbNodeId = breadcrumbKey ? renderNodeByKey.get(breadcrumbKey)?.bundleNodeId : undefined;
        const bcConf = breadcrumbNodeId
          ? linksConfigIndex.byId.get(breadcrumbNodeId)
          : linksConfigIndex.findByName(t);
        const bcDir = bcConf?.sourceGraphSubdirectory || '';
        const encoded = encodeURIComponent(normTitle);
        const conventionalTargetPath = bcDir ? `${bcDir}/${normTitle}.html` : `${normTitle}.html`;
        const plannedRoute = bcConf && routePlan.routes.has(bcConf.bundleNodeId)
          ? routeForBundleNode(bcConf, routePlan.routes)
          : undefined;
        const plannedTargetPath = plannedRoute !== conventionalTargetPath ? plannedRoute : undefined;
        const targetPath = plannedTargetPath ?? (bcDir ? `${bcDir}/${encoded}.html` : `${encoded}.html`);
        // Compute a relative href from this page's directory.
        const fromDir = outputDirectory;
        const fromParts = fromDir ? fromDir.split('/').filter(Boolean) : [];
        const toParts = targetPath.split('/');
        let common = 0;
        while (common < fromParts.length && common < toParts.length - 1 && fromParts[common] === toParts[common]) common++;
        const up = '../'.repeat(fromParts.length - common);
        const relativePath = up + toParts.slice(common).join('/');
        const relative = plannedTargetPath ? encodePathForUrl(relativePath) : relativePath;
        items.push(`<a href="${relative}" class="breadcrumb-link">${normTitle}</a>`);
      }
    }
    return `<nav class="breadcrumbs" aria-label="Breadcrumb">${items.join('<span class="breadcrumb-separator">→</span>')}</nav>`;
  };

  // Reports the start page once it is on disk, then counts a standalone page
  // as rendered.
  const finishStandalonePage = async (pageKey: string, htmlPath: string | null, outputRoute: string) => {
    const conf = bundleNodeConfs[pageKey];
    let wasStart = false;
    if (!startPageRenderedEmitted) {
      const isStart = startPageKey ? pageKey === startPageKey : renderedOrSkipped === 0;
      if (isStart && htmlPath) {
        wasStart = true;
        if (options.onStartPageRendered) {
          await flushAllAssetCopies();
        }
        const fileExists = await waitForFileExists(htmlPath);
        if (fileExists) {
          startPageRenderedEmitted = true;
          const relativeHtmlPath = outputRoute;
          try {
            options.onStartPageRendered?.({ title: conf.bundleNodeName, directory: conf.sourceGraphSubdirectory || '', relativeHtmlPath });
          } catch (err) {
            logger.warn(`[generateHtmlForBundle] onStartPageRendered callback threw (ignored): ${err instanceof Error ? err.message : String(err)}`);
          }
        } else {
          logger.warn(`[generateHtmlForBundle] Timed out waiting for start page file to exist: ${htmlPath}`);
        }
      }
    }

    renderedOrSkipped += 1;
    emitRenderProgressIfChanged();
    await throttleHtmlWrites();
    await throttleAssetCopies();
    await maybeYieldAfterPage(wasStart);
  };

  const renderStandaloneExcalidrawPage = async (pageKey: string) => {
    const conf = bundleNodeConfs[pageKey];
    const subdir = conf.sourceGraphSubdirectory || '';
    const outputRoute = routeForBundleNode(conf, routePlan.routes);
    const outputDirectory = outputDirectoryForRoute(outputRoute);
    // A drawing is `<title>.excalidraw.md`, or plain `<title>.md`, in the source.
    const drawingDirectory = path.join(renderContentDirectory, subdir);
    const sourceMdPath = path.join(drawingDirectory, sourceFilenameIn(drawingDirectory, conf) ?? `${conf.bundleNodeName}.excalidraw.md`);

    const outputSubdir = outputDirectory
      ? path.join(generatedHtmlDirectory, ...outputDirectory.split('/'))
      : generatedHtmlDirectory;
    ensureHtmlDir(outputSubdir);

    const normalizedOutputFilename = path.posix.basename(outputRoute, '.html');

    const breadcrumbHtml = standaloneBreadcrumbHtml(pageKey, outputDirectory);

    const backlinksHtml = generationOptions.backlinksEnabled
      ? renderSimpleBacklinksHtml(
          conf.bundleNodeName,
          subdir,
          inverseLinks,
          bundleNodeConfigsArrayForLinks,
          bundleConfig,
          bundleSlug || undefined,
          routePlan.routes,
          outputDirectory,
          'excalidraw',
          normalizedTitleCache,
        )
      : '';

    // Copy the source .excalidraw.md alongside the page so the client can
    // fetch it by relative path. Embeds in other pages already trigger a
    // copy via linkOrImageHtml, but this loop covers Excalidraw pages that
    // never get embedded.
    const sourceMdDest = path.join(outputSubdir, `${conf.bundleNodeName}.excalidraw.md`);
    if (fs.existsSync(sourceMdPath) && !fs.existsSync(sourceMdDest)) {
      fs.copyFileSync(sourceMdPath, sourceMdDest);
    }
    if (fs.existsSync(sourceMdPath) && fs.existsSync(sourceMdDest)) {
      emittedOutputs.claim(path.posix.join(outputDirectory, `${conf.bundleNodeName}.excalidraw.md`), conf.bundleNodeId, 'drawing-data');
    }
    const drawingMdHref = encodePathForUrl(`${conf.bundleNodeName}.excalidraw.md`);

    // Pre-resolve the wikilinks living inside this Excalidraw drawing using
    // the working-graph data. The client renderer reads this map to set the
    // right href on each linked text element, instead of re-implementing
    // Obsidian's link-resolution rules in JavaScript.
    const excalidrawIdent = makeBundleNodeKey(conf.bundleNodeName, 'excalidraw', subdir);
    const { tracked: clientLinkMap, untracked: clientUntrackedLinks } = buildExcalidrawClientLinkData({
      excalidrawPageIdent: excalidrawIdent,
      hostPageDirectory: outputDirectory,
      bundleNodeConfigs: bundleNodeConfigsArrayForLinks,
      allLinkResolutionMaps,
      bundleConfig,
      bundleSlug: bundleSlug || undefined,
      routeTable: routePlan.routes,
      hostOutputDirectory: outputDirectory,
      normalizedTitleCache,
    });
    const { tracked: clientEmbeddedFileMap, untracked: clientUntrackedEmbeddedFiles } = buildExcalidrawClientEmbeddedFileData({
      excalidrawPageIdent: excalidrawIdent,
      hostPageDirectory: subdir,
      bundleNodeConfigs: bundleNodeConfigsArrayForLinks,
      allLinkResolutionMaps,
    });
    copyExcalidrawEmbeddedFiles({
      excalidrawPageIdent: excalidrawIdent,
      contentDir: renderContentDirectory,
      outputDir: generatedHtmlDirectory,
      bundleNodeConfigs: bundleNodeConfigsArrayForLinks,
      allLinkResolutionMaps,
      copiedAssetPaths,
      createdDirs: createdHtmlDirs,
      enqueueAssetCopy,
    });

    const isStart = !startPageRenderedEmitted && (startPageKey ? pageKey === startPageKey : renderedOrSkipped === 0);
    const htmlPath = renderExcalidrawPageToHtml({
      sourceMdPath,
      outputFolder: outputSubdir,
      outputFilename: normalizedOutputFilename,
      pageTitle: normalizePageTitle(conf.bundleNodeName, bundleConfig, bundleSlug || undefined, normalizedTitleCache),
      currentPageDirectory: outputDirectory,
      drawingMdHref,
      clientLinkMap,
      clientUntrackedLinks,
      clientEmbeddedFileMap,
      clientUntrackedEmbeddedFiles,
      breadcrumbHtml,
      backlinksHtml,
      staticAssetNames,
      bundleConfig,
      bundleSlug: bundleSlug || undefined,
      searchEnabled: generationOptions.searchEnabled,
      folderNavigation: generationOptions.folderNavigationEnabled ? {
        storageKey: folderNavigationStorageKey,
        defaultOpen: generationOptions.folderNavigationDefaultOpen,
      } : undefined,
      pageTemplate,
      transformFinalHtml: (html) => injectVersionAwarenessIntoHtml(html, outputRoute, conf.bundleNodeId),
      deferWrite: !isStart,
      onFinalHtml: (outputPath, finalHtml) => {
        recordRenderedHtmlPage(outputRoute, finalHtml, conf.bundleNodeId);
        if (!isStart) {
          ensureHtmlDir(path.dirname(outputPath));
          enqueueHtmlWrite(outputPath, finalHtml);
        }
      },
    });
    if (htmlPath) emittedOutputs.claim(outputRoute, conf.bundleNodeId, 'page');
    await finishStandalonePage(pageKey, htmlPath, outputRoute);
  };

  const renderStandalonePdfPage = async (pageKey: string) => {
    const conf = bundleNodeConfs[pageKey];
    const subdir = conf.sourceGraphSubdirectory || '';
    const outputRoute = routeForBundleNode(conf, routePlan.routes);
    const outputDirectory = outputDirectoryForRoute(outputRoute);
    const outputSubdir = outputDirectory
      ? path.join(generatedHtmlDirectory, ...outputDirectory.split('/'))
      : generatedHtmlDirectory;
    ensureHtmlDir(outputSubdir);
    const normalizedOutputFilename = path.posix.basename(outputRoute, '.html');

    const backlinksHtml = generationOptions.backlinksEnabled
      ? renderSimpleBacklinksHtml(
          conf.bundleNodeName,
          subdir,
          inverseLinks,
          bundleNodeConfigsArrayForLinks,
          bundleConfig,
          bundleSlug || undefined,
          routePlan.routes,
          outputDirectory,
          'pdf',
          normalizedTitleCache,
        )
      : '';

    // The PDF itself is copied with the other native assets, at its source path.
    const pdfFilename = canonicalPageFilename(conf.bundleNodeName, 'pdf');
    const pdfHref = encodePathForUrl(calculateRelativePath(outputDirectory, subdir ? `${subdir}/${pdfFilename}` : pdfFilename));

    // The links inside the PDF, resolved by the working graph, as for an
    // Excalidraw drawing's links.
    const { tracked: clientLinkMap, untracked: clientUntrackedLinks } = buildExcalidrawClientLinkData({
      excalidrawPageIdent: bundleNodeConfigToKey(conf),
      hostPageDirectory: outputDirectory,
      bundleNodeConfigs: bundleNodeConfigsArrayForLinks,
      allLinkResolutionMaps,
      bundleConfig,
      bundleSlug: bundleSlug || undefined,
      routeTable: routePlan.routes,
      hostOutputDirectory: outputDirectory,
      normalizedTitleCache,
    });

    const isStart = !startPageRenderedEmitted && (startPageKey ? pageKey === startPageKey : renderedOrSkipped === 0);
    const htmlPath = renderPdfPageToHtml({
      outputFolder: outputSubdir,
      outputFilename: normalizedOutputFilename,
      pageTitle: normalizePageTitle(conf.bundleNodeName, bundleConfig, bundleSlug || undefined, normalizedTitleCache),
      currentPageDirectory: outputDirectory,
      pdfHref,
      clientLinkMap,
      clientUntrackedLinks,
      breadcrumbHtml: standaloneBreadcrumbHtml(pageKey, outputDirectory),
      backlinksHtml,
      staticAssetNames,
      bundleConfig,
      bundleSlug: bundleSlug || undefined,
      searchEnabled: generationOptions.searchEnabled,
      folderNavigation: generationOptions.folderNavigationEnabled ? {
        storageKey: folderNavigationStorageKey,
        defaultOpen: generationOptions.folderNavigationDefaultOpen,
      } : undefined,
      pageTemplate,
      transformFinalHtml: (html) => injectVersionAwarenessIntoHtml(html, outputRoute, conf.bundleNodeId),
      deferWrite: !isStart,
      onFinalHtml: (outputPath, finalHtml) => {
        recordRenderedHtmlPage(outputRoute, finalHtml, conf.bundleNodeId);
        if (!isStart) {
          ensureHtmlDir(path.dirname(outputPath));
          enqueueHtmlWrite(outputPath, finalHtml);
        }
      },
    });
    emittedOutputs.claim(outputRoute, conf.bundleNodeId, 'page');
    await finishStandalonePage(pageKey, htmlPath, outputRoute);
  };

  const renderStandaloneMediaPage = async (pageKey: string) => {
    const conf = bundleNodeConfs[pageKey];
    const subdir = conf.sourceGraphSubdirectory || '';
    const route = routeForBundleNode(conf, routePlan.routes);
    const outputDirectory = outputDirectoryForRoute(route);
    const outputFolder = path.join(generatedHtmlDirectory, outputDirectory);
    ensureHtmlDir(outputFolder);
    const filename = canonicalPageFilename(conf.bundleNodeName, conf.fileType);
    const mediaHref = encodePathForUrl(calculateRelativePath(outputDirectory, subdir ? `${subdir}/${filename}` : filename));
    const isStart = !startPageRenderedEmitted && (startPageKey ? pageKey === startPageKey : renderedOrSkipped === 0);
    const htmlPath = renderMediaPageToHtml({
      outputFolder, outputFilename: path.posix.basename(route, '.html'),
      pageTitle: normalizePageTitle(conf.bundleNodeName, bundleConfig, bundleSlug || undefined, normalizedTitleCache),
      currentPageDirectory: outputDirectory, mediaHref, fileType: conf.fileType!,
      breadcrumbHtml: standaloneBreadcrumbHtml(pageKey, outputDirectory),
      backlinksHtml: generationOptions.backlinksEnabled ? renderSimpleBacklinksHtml(conf.bundleNodeName, subdir, inverseLinks,
        bundleNodeConfigsArrayForLinks, bundleConfig, bundleSlug || undefined, routePlan.routes, outputDirectory, conf.fileType, normalizedTitleCache) : '',
      staticAssetNames, bundleConfig, bundleSlug: bundleSlug || undefined, searchEnabled: generationOptions.searchEnabled,
      folderNavigation: generationOptions.folderNavigationEnabled ? { storageKey: folderNavigationStorageKey, defaultOpen: generationOptions.folderNavigationDefaultOpen } : undefined,
      pageTemplate,
      transformFinalHtml: (html) => injectVersionAwarenessIntoHtml(html, route, conf.bundleNodeId),
      deferWrite: !isStart,
      onFinalHtml: (outputPath, finalHtml) => {
        recordRenderedHtmlPage(route, finalHtml, conf.bundleNodeId);
        if (!isStart) {
          ensureHtmlDir(path.dirname(outputPath));
          enqueueHtmlWrite(outputPath, finalHtml);
        }
      },
    });
    emittedOutputs.claim(route, conf.bundleNodeId, 'page');
    await finishStandalonePage(pageKey, htmlPath, route);
  };
  if (startPageKey && traversableMediaPageKeys.includes(startPageKey) && !options.shouldCancel?.()) {
    await renderStandaloneMediaPage(startPageKey);
  }

  if (startPageKey && traversablePdfPageKeys.includes(startPageKey) && !options.shouldCancel?.()) {
    await renderStandalonePdfPage(startPageKey);
  }

  if (startPageKey && traversableExcalidrawPageKeys.includes(startPageKey)) {
    if (options.shouldCancel?.()) {
      logger.warn('[generateHtmlForBundle] Cancel requested; stopping render loop early');
    } else {
      await timeAsync(
        'bundle.generation.stage',
        { ...timingLabels, stage: 'render_start_excalidraw_page' },
        () => renderStandaloneExcalidrawPage(startPageKey)
      );
    }
  }

  const renderMarkdownStart = performance.now();
  for (const pageKey of mdRenderOrder) {
    if (options.shouldCancel?.()) {
      logger.warn('[generateHtmlForBundle] Cancel requested; stopping render loop early');
      break;
    }
    
    const conf = bundleNodeConfs[pageKey];
    const subdir = conf.sourceGraphSubdirectory || '';
    const outputRoute = routeForBundleNode(conf, routePlan.routes);
    const outputDirectory = outputDirectoryForRoute(outputRoute);
    const posixRelPath = subdir ? `${subdir}/${conf.bundleNodeName}.md` : `${conf.bundleNodeName}.md`;
    const pageContentPath = subdir
      ? path.join(renderContentDirectory, subdir, `${conf.bundleNodeName}.md`)
      : path.join(renderContentDirectory, `${conf.bundleNodeName}.md`);

    if (!contentCache.rawByRelPath.has(posixRelPath) && !fs.existsSync(pageContentPath)) {
      logger.warn(`Page content file not found for ${conf.bundleNodeName} at ${pageContentPath}`);
      renderedOrSkipped += 1;
      emitRenderProgressIfChanged();
      continue;
    }
    
    // Normalize the output filename to match how links are normalized
    const normalizedOutputFilename = path.posix.basename(outputRoute, '.html');
    
    // Create output subdirectory if needed
    const outputSubdir = outputDirectory
      ? path.join(generatedHtmlDirectory, ...outputDirectory.split('/'))
      : generatedHtmlDirectory;
    ensureHtmlDir(outputSubdir);
    
    // Source directory includes subdirectory for finding the markdown file
    const sourceDir = subdir 
      ? path.join(renderContentDirectory, subdir)
      : renderContentDirectory;
    
    // Get the link resolution map for this page
    // Page ident format is "directory/title.fileType" or "/title.fileType" for root
    const pageIdent = makeBundleNodeKey(conf.bundleNodeName, 'md', subdir);
    const linkResolutionMap = allLinkResolutionMaps.get(pageIdent);

    // Determine if this is the initial page (no breadcrumbs for initial page)
    // Match by title AND directory to handle duplicate titles correctly
    const isEntryNode = conf.bundleNodeId === entryNode.bundleNodeId;
    // Look up breadcrumb path by pageKey to handle duplicate titles correctly
    const breadcrumbPath = breadcrumbPaths[pageKey] || [];
    
    // Use effective publish options (bundle override -> global -> default)
    const showBreadcrumbs = breadcrumbsEnabled && !isEntryNode && breadcrumbPath.length > 0;
    const showBacklinks = generationOptions.backlinksEnabled;
    const isStart = !startPageRenderedEmitted && (startPageKey ? pageKey === startPageKey : renderedOrSkipped === 0);

    // Generate into the current artifact (with subdirectory).
    const { htmlPath, finalHtml, srsCards } = renderPageToHtml(
      sourceDir,  // Source directory (includes subdir for finding the .md file)
      pageNameToPage,
      conf.bundleNodeName,  // current_page_name
      normalizedOutputFilename,  // output_filename
      outputSubdir,  // output folder (may be subdirectory)
      inverseLinks,
      bundleConfig,
      '',  // bundle_config_file
      bundleNodeConfigsArrayForLinks,
      {
        processBacklinks: showBacklinks,
        processingMode: 'each-page',
        showBacklinkContext: true,
        skipUninterestingLeafPages: false,
        preserveFrontmatter: false,
        showBreadcrumbs,
        showHoverPreview: generationOptions.hoverPreviewEnabled,
        breadcrumbPath,
        breadcrumbBundleNodeIds: breadcrumbNodeKeysFor(pageKey)
          ?.map(key => renderNodeByKey.get(key)?.bundleNodeId)
          .filter((id): id is BundleNodeId => Boolean(id)) ?? [],
        routeTable: routePlan.routes,
        currentOutputDirectory: outputDirectory,
        entryNodeName,
        staticAssetNames,
        sourcesExportEnabled,
        openKnowledgeFormatEnabled,
        srsEnabled: generationOptions.spacedRepetitionEnabled,
        searchEnabled: generationOptions.searchEnabled,
        folderNavigation: generationOptions.folderNavigationEnabled ? {
          storageKey: folderNavigationStorageKey,
          defaultOpen: generationOptions.folderNavigationDefaultOpen,
        } : undefined,
        normalizedTitleCache,
        contentCache,
        copiedAssetPaths,
        createdDirs: createdHtmlDirs,
        enqueueAssetCopy,
        pageTemplate,
        transformFinalHtml: (html) => injectVersionAwarenessIntoHtml(html, outputRoute, conf.bundleNodeId),
        deferWrite: !isStart,
      },
      bundleSlug || undefined,
      subdir,  // current page's source directory
      renderContentDirectory,  // base content directory for image lookups
      generatedHtmlDirectory,  // base output directory for image output
      linkResolutionMap,
      allLinkResolutionMaps
    );

    if (htmlPath) {
      if (finalHtml !== null) {
        recordRenderedHtmlPage(outputRoute, finalHtml, conf.bundleNodeId);
        if (!isStart) {
          enqueueHtmlWrite(htmlPath, finalHtml);
        }
      }
      emittedOutputs.claim(outputRoute, conf.bundleNodeId, 'page');
      if (debugEnabled) logger.debug(`Generated HTML for: ${conf.bundleNodeName} in ${subdir || 'root'}`);
    }

    if (generationOptions.spacedRepetitionEnabled && srsCards.length > 0) {
      const srsPageId = outputRoute;
      for (const card of srsCards) {
        allCollectedSrsCards.push({
          ...card,
          pageId: srsPageId,
          pageTitle: normalizedOutputFilename,
        });
      }
    }

    // Emit callback once the first (start) page is rendered so callers can show preview immediately.
    if (isStart && htmlPath) {
      if (options.onStartPageRendered) {
        await flushAllAssetCopies();
      }
      // Wait for file to actually exist on disk before signaling ready
      // This avoids race conditions where the frontend tries to load before the OS has flushed the write
      const fileExists = await waitForFileExists(htmlPath);
      if (fileExists) {
        startPageRenderedEmitted = true;
        const relativeHtmlPath = outputRoute;
        try {
          options.onStartPageRendered?.({ title: conf.bundleNodeName, directory: subdir, relativeHtmlPath });
        } catch (err) {
          logger.warn(`[generateHtmlForBundle] onStartPageRendered callback threw (ignored): ${err instanceof Error ? err.message : String(err)}`);
        }
      } else {
        logger.warn(`[generateHtmlForBundle] Timed out waiting for start page file to exist: ${htmlPath}`);
      }
    }

    renderedOrSkipped += 1;
    emitRenderProgressIfChanged();
    await throttleHtmlWrites();
    await throttleAssetCopies();

    // Yield periodically so the server can respond to preview requests without
    // imposing a per-page event-loop turn on every page.
    await maybeYieldAfterPage(isStart);
  }
  recordStageTiming('render_markdown_pages', renderMarkdownStart, { page_count: mdRenderOrder.length });

  // Standalone Excalidraw HTML pages (so direct navigation works and breadcrumbs
  // pointing at an Excalidraw drawing resolve to a real page). The body is the
  // inline-rendered SVG; the standard page shell wraps breadcrumbs and footer.
  const renderExcalidrawStart = performance.now();
  for (const pageKey of excalidrawRenderOrder) {
    if (pageKey === startPageKey && startPageRenderedEmitted) {
      continue;
    }
    if (options.shouldCancel?.()) {
      logger.warn('[generateHtmlForBundle] Cancel requested; stopping render loop early');
      break;
    }
    await renderStandaloneExcalidrawPage(pageKey);
  }
  recordStageTiming('render_excalidraw_pages', renderExcalidrawStart, { page_count: excalidrawRenderOrder.length });

  // Standalone PDF pages, each showing its PDF with pdf.js.
  const renderPdfStart = performance.now();
  for (const pageKey of traversablePdfPageKeys) {
    if (pageKey === startPageKey && startPageRenderedEmitted) {
      continue;
    }
    if (options.shouldCancel?.()) {
      logger.warn('[generateHtmlForBundle] Cancel requested; stopping render loop early');
      break;
    }
    await renderStandalonePdfPage(pageKey);
  }
  recordStageTiming('render_pdf_pages', renderPdfStart, { page_count: traversablePdfPageKeys.length });

  for (const pageKey of traversableMediaPageKeys) {
    if (pageKey === startPageKey && startPageRenderedEmitted) continue;
    if (options.shouldCancel?.()) break;
    await renderStandaloneMediaPage(pageKey);
  }

  if (generationOptions.spacedRepetitionEnabled && allCollectedSrsCards.length > 0) {
    timeSync('bundle.generation.stage', { ...timingLabels, stage: 'write_srs_manifest', card_count: allCollectedSrsCards.length }, () => {
      const bundleGuid = bundleConfig.bundleGuid || '';
      const globalCards = allCollectedSrsCards.map(c => ({
        guid: c.guid,
        kind: c.kind,
        promptHtml: c.promptHtml,
        answerHtml: c.answerHtml,
        siblingGroup: c.siblingGroup,
        pageId: c.pageId,
        pageTitle: c.pageTitle,
      }));
      const srsOutputDirectory = path.join(
        assetsDirectory,
        CUSTOMIZATION_ASSETS_DIRECTORY,
        SPACED_REPETITION_ASSETS_DIRECTORY
      );
      fs.mkdirSync(srsOutputDirectory, { recursive: true });
      fs.writeFileSync(
        path.join(srsOutputDirectory, 'srs-all-cards.json'),
        JSON.stringify({ version: 1, bundleGuid, cards: globalCards })
      );
    });
  }

  // Overlap async search shard writes with draining pending async HTML writes and asset copies.
  const searchIndexPromise = generationOptions.searchEnabled
    ? timeAsync(
        'bundle.generation.stage',
        { ...timingLabels, stage: 'write_search_index' },
        () => {
          const searchDocs: PublishedBundleSearchDocument[] = [];
          for (const doc of searchDocByRoute.values()) {
            if (doc !== null) searchDocs.push(doc);
          }
          return writePublishedBundleSearchIndexFromDocumentsAsync(
            assetsDirectory,
            searchDocs,
            { indexDirAlreadyClean: true }
          );
        }
      )
    : null;

  const [searchIndexResult] = await Promise.all([
    searchIndexPromise ?? Promise.resolve(null),
    flushAllHtmlWrites(),
    flushAllAssetCopies(),
  ]);
  if (searchIndexResult) {
    logger.info(
      `Generated search index for ${searchIndexResult.documentCount} pages in ${searchIndexResult.shardCount} shards`
    );
  }

  const emittedOutputOwners = emittedOutputs.owners();
  const versionAwareness = await timeAsync(
    'bundle.generation.stage',
    { ...timingLabels, stage: 'write_version_awareness_assets' },
    () => emitVersionAwarenessAssets({
      outputDirectory: generatedHtmlDirectory,
      pageOwners: emittedOutputs.pageOwners(emittedOutputOwners),
      entryRoute: routeForBundleNode(entryNode, routePlan.routes),
      alreadyInjected: alreadyInjectedVersionAwareness,
      knownHtmlFiles: [...knownHtmlFiles],
    })
  );
  logger.info(`Generated reader awareness route index at ${versionAwareness.routeIndexPath}`);

  if (sourcesExportZipPromise) {
    await sourcesExportZipPromise;
  }

  emitProgress({ stage: 'complete', message: 'HTML render complete', current: renderedOrSkipped, total: totalToRender, percent: 100 });

  // Archives carry every admitted source file; otherwise only rendered nodes are included.
  const renderedBundleNodeIds = new Set(bundleNodeConfigsArrayForLinks.map(conf => conf.bundleNodeId));
  const includedBundleNodeIds = sourcesExportEnabled || openKnowledgeFormatEnabled
    ? scrubbedAdmittedBundleNodeIds
    : scrubbedAdmittedBundleNodeIds.filter(bundleNodeId => renderedBundleNodeIds.has(bundleNodeId));
  return {
    owners: emittedOutputOwners,
    includedBundleNodeIds: [...new Set(includedBundleNodeIds)].sort(),
  };
  } finally {
    if (inFlightHtmlWrites.size > 0) {
      await Promise.allSettled(inFlightHtmlWrites);
    }
    if (inFlightAssetCopies.size > 0) {
      await Promise.allSettled(inFlightAssetCopies);
    }
    if (sourcesExportZipPromise) {
      await sourcesExportZipPromise;
    }
  }
}

/** What one generation emitted, recorded where its files were written. */
export interface GenerationEmission {
  owners: GeneratedOutputOwnership[];
  /** Configured source files admitted to the generated artifact. */
  includedBundleNodeIds: BundleNodeId[];
} 

import { encodedBundleNodeKey } from '../../../../../../../shared_code/utils/bundleNodeKey.js';

import { bundleNodeKeySourceGraphPath } from '../../../../../../../shared_code/utils/bundleNodeKey.js';

import { makeBundleNodeKey } from '../../../../shared/bundle-node/nodeKeys.js';

import { EmittedOutputRecorder } from './emittedOutputRecorder.js';

import type { GeneratedOutputOwnership } from '../../../../../../../contracts/types/shared/generated-bundle-versioning/generatedOutputIdentity.js';
