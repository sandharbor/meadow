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
import crypto from 'crypto';
import { sourceGraphPath } from '../../../../../../../shared_code/utils/bundleSourceUtils.js';
import { projectTrackedSourceOutput } from './sourceOutputProjection.js';
import { parseBundleNodeConfig } from '../../../../../../../shared_code/utils/bundleNodeConfigUtils.js';
import { FileBundleNodeConfig, BundleNodeConfig } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import type { BundleNodeId } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import {
  projectBundleNodeConfigsForGeneration,
  stringifyBundleNodeConfig,
} from '../../../../../../../shared_code/utils/bundleNodeConfigUtils.js';
import { BundleConfigPaths } from '../../../../../../../shared_code/paths/bundleConfigPaths.js';
import { loadBundleConfig } from '../../../../shared/utils/bundleConfigUtils.js';
import { loadAppConfig } from '../../../../../../../shared_code/utils/appConfigUtils.js';
import { resolveEffectiveGenerationOptions } from '../../../../../../../shared_code/utils/generationOptionsUtils.js';
import { getConfigDirectory } from '../../../../shared/bundle-config/bundleConfigPaths.js';
import type { BundleConfig } from '../../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import {
  normalizeTagToKey,
  rewriteObsidianTagsFromScan,
  scanObsidianTags,
  tagKeyToPageTitle,
  type ObsidianTagScanResult,
} from './tagPages.js';
import {
  ensureSrsCardGuidsInMarkdown,
  pageMatchesConfiguredSrsTags,
} from '../render-source/srsMarkdown.js';
import { logger } from '../../../../shared/utils/logging/backendLoggingUtils.js';
import { invalidateWorkingGraphCache } from '../../../../shared/utils/workingGraphUtils.js';
import { DirectoryRebuild, discardDirectory } from '../../../../shared/utils/dirOperations.js';
import { copySourceFileToTrackedSnapshot } from '../../../../shared/bundle-node/trackedSourceContentSync.js';
import { sourceFilenameIn } from '../../../../shared/bundle-node/sourceFileNames.js';
import {
  textDocumentCodec,
  writeDurableDocument,
} from '../../../../../../../shared_code/utils/durableDocument.js';

export interface PreparedGenerationSourceMaterial {
  sourceContentDirectory: string;
  bundleNodeConfigPath: string;
  tagPageCount: number;
  /** Prepared markdown contents keyed by POSIX relative path under `sourceContentDirectory`. */
  markdownByRelativePath?: Map<string, string>;
  /** Absolute file paths present under `sourceContentDirectory` (avoids re-walking downstream). */
  preparedFileList?: string[];
  /** In-memory bundle node configs matching `bundleNodeConfigPath` (avoids re-parsing YAML). */
  bundleNodeConfigs?: BundleNodeConfig[];
}

interface WalkedSourceEntry {
  relativePath: string;
  fullPath: string;
  kind: 'file' | 'other';
  isMarkdown: boolean;
}

function walkSourceTreeOnce(
  rootDir: string,
  excludeTopDirName: string
): { dirs: string[]; entries: WalkedSourceEntry[] } {
  const dirs: string[] = [''];
  const entries: WalkedSourceEntry[] = [];
  const visit = (relativeDirectory: string) => {
    const absoluteDir = relativeDirectory ? path.join(rootDir, relativeDirectory) : rootDir;
    for (const ent of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
      const relativePath = relativeDirectory ? path.join(relativeDirectory, ent.name) : ent.name;
      if (relativePath === excludeTopDirName) continue;
      const fullPath = path.join(rootDir, relativePath);
      if (ent.isDirectory()) {
        dirs.push(relativePath);
        visit(relativePath);
      } else if (ent.isFile()) {
        entries.push({
          relativePath,
          fullPath,
          kind: 'file',
          isMarkdown: ent.name.toLowerCase().endsWith('.md'),
        });
      } else {
        entries.push({
          relativePath,
          fullPath,
          kind: 'other',
          isMarkdown: false,
        });
      }
    }
  };
  visit('');
  return { dirs, entries };
}

function generatedTagBundleNodeId(
  bundleIdentity: string,
  bundleNodeName: string,
  assignedIds: Set<string>,
): BundleNodeId {
  for (let salt = 0; ; salt += 1) {
    const candidate = crypto.createHash('sha256')
      .update(`${bundleIdentity}\0${BundleConfigPaths.TAGPAGE_SOURCE_STAGING_DIR}\0${bundleNodeName}\0${salt}`)
      .digest('hex')
      .slice(0, 12);
    if (!assignedIds.has(candidate)) return candidate as BundleNodeId;
  }
}

/**
 * Ensures the tracked_page_content directory is populated with files from the source directory.
 * This copies tracked pages (based on bundle_node_config.yaml) from the source directory to
 * the bundle's raw/tracked_page_content folder, preserving the directory structure.
 *
 * @param bundleDirectory - The bundle's directory (e.g., /path/to/bundles/my-bundle)
 * @param sourceDirectory - The accepted source snapshot directory supplied by Sourcing
 */
export async function ensureTrackedPageContent(
  bundleDirectory: string,
  sourceDirectory: string
): Promise<void> {
  // This function is intentionally `async` (callers `await` it), but it performs synchronous
  // filesystem operations. Keep an `await` to satisfy @typescript-eslint/require-await.
  await Promise.resolve();
  const targetDir = BundleConfigPaths.getTrackedPageContentDir(bundleDirectory);
  const tagPagesSubdirName = BundleConfigPaths.TAGPAGE_SOURCE_STAGING_DIR;
  const bundleConfig = loadBundleConfig(bundleDirectory);
  const appConfig = loadAppConfig(getConfigDirectory());
  const generationOptions = resolveEffectiveGenerationOptions(appConfig, bundleConfig);

  // Generation reads only the canonical tracked configuration. Remove a derived
  // configuration written by earlier versions so it can never admit untracked pages.
  fs.rmSync(BundleConfigPaths.getTrackedBundleNodeConfigFile(bundleDirectory), { force: true });

  // Read bundle_node_config.yaml to get tracked page titles
  const bundleNodeConfPath = BundleConfigPaths.getBundleNodeConfigFile(bundleDirectory);
  if (!fs.existsSync(bundleNodeConfPath)) {
    logger.warn('bundle_node_config.yaml not found, skipping tracked page content sync');
    return;
  }

  const confContent = fs.readFileSync(bundleNodeConfPath, 'utf8');
  const bundleNodeConfigs = parseBundleNodeConfig(confContent);

  // Canonical record presence is the sole tracking/registration signal.
  const trackedPages = bundleNodeConfigs;

  if (trackedPages.length === 0) {
    logger.warn('No tracked pages found in bundle_node_config.yaml');
    return;
  }

  // Build expected file paths with subdirectories (excluding generated tag pages, which do not exist in sourceDirectory)
  const expectedFilePaths = new Map<string, FileBundleNodeConfig>();
  const sourceBackedTrackedPages = trackedPages.filter(
    (config): config is FileBundleNodeConfig => config.bundleNodeKind === 'file'
      && config.sourceGraphSubdirectory !== tagPagesSubdirName
  );
  for (const bundleNodeConfig of sourceBackedTrackedPages) {
    const subdir = sourceGraphPath(bundleNodeConfig.sourceId, bundleNodeConfig.sourceGraphSubdirectory || '');
    // Each copy keeps its source's own name (a drawing may be plain `.md`), so
    // links resolve in the copies as they do in the source. Orphan
    // configuration is retained for source review, but its absent bytes are
    // not generation inputs in a scoped snapshot.
    const filename = sourceFilenameIn(path.join(sourceDirectory, subdir), bundleNodeConfig);
    if (filename) expectedFilePaths.set(subdir ? path.join(subdir, filename) : filename, bundleNodeConfig);
  }

  // Clear the target directory completely to ensure clean state
  // (handles renamed/moved pages that would otherwise leave stale copies)
  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true });
  }

  logger.info(`Syncing ${expectedFilePaths.size} tracked pages...`);

  // Create target directory if needed
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  for (const source of bundleConfig.sources ?? []) fs.mkdirSync(path.join(targetDir, sourceGraphPath(source.id, '')), { recursive: true });

  // Folder nodes have no source body. Recreate only their directory shape so
  // selected/configured empty folders remain materialized for graph building.
  for (const config of trackedPages) {
    if (config.bundleNodeKind !== 'folder') continue;
    const subdirectory = sourceGraphPath(config.sourceId, config.sourceGraphSubdirectory ?? '');
    const sourceFolder = path.join(sourceDirectory, subdirectory);
    if (!fs.existsSync(sourceFolder) || !fs.statSync(sourceFolder).isDirectory()) continue;
    const targetFolder = path.join(targetDir, subdirectory);
    fs.mkdirSync(targetFolder, { recursive: true });
  }

  // Copy tracked pages from source to target, preserving directory structure
  let copiedCount = 0;
  for (const [relativePath, conf] of expectedFilePaths) {
    const fileType = conf.fileType || 'md';

    const sourcePath = path.join(sourceDirectory, relativePath);
    const targetPath = path.join(targetDir, relativePath);
    const targetSubdir = path.dirname(targetPath);

    // Create subdirectory if needed
    if (targetSubdir !== targetDir && !fs.existsSync(targetSubdir)) {
      fs.mkdirSync(targetSubdir, { recursive: true });
    }

    // Only copy if source exists
    if (fs.existsSync(sourcePath)) {
      try {
        copySourceFileToTrackedSnapshot(sourcePath, targetPath);
        if (fileType === 'md' && generationOptions.spacedRepetitionEnabled && generationOptions.spacedRepetitionTags.length > 0) {
          const markdown = fs.readFileSync(targetPath, 'utf8');
          if (pageMatchesConfiguredSrsTags(markdown, generationOptions.spacedRepetitionTags)) {
            const withGuids = ensureSrsCardGuidsInMarkdown(markdown, relativePath.split(path.sep).join('/'));
            if (withGuids.changed) writeDurableDocument({ path: targetPath, value: withGuids.markdown, codec: textDocumentCodec });
          }
        }
        copiedCount++;
      } catch (err) {
        logger.error(`Failed to copy "${conf.bundleNodeName}": ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      logger.warn(`Tracked page "${conf.bundleNodeName}" (${fileType}) not found at: ${path.join(sourceDirectory, relativePath)}`);
    }
  }

  logger.info(`Synced ${copiedCount} tracked pages to ${targetDir}`);
  invalidateWorkingGraphCache(targetDir);
}

function cleanupPreparedGenerationSourceMaterial(bundleDirectory: string): void {
  const preparedSourceContentDir = BundleConfigPaths.getPreparedSourceContentDir(bundleDirectory);
  const preparedBundleNodeConfigPath = BundleConfigPaths.getPreparedBundleNodeConfigFile(bundleDirectory);

  invalidateWorkingGraphCache(preparedSourceContentDir);

  discardDirectory(preparedSourceContentDir);
  if (fs.existsSync(preparedBundleNodeConfigPath)) {
    fs.rmSync(preparedBundleNodeConfigPath, { force: true });
  }
}

/**
 * Builds the generation-only source material used after tracked content has
 * been synced. When tag pages are needed, this creates a prepared copy of the
 * tracked source tree plus a prepared page config snapshot that includes the
 * generated tag pages. The persisted page config remains curation input.
 */
export function prepareGenerationSourceMaterial(
  bundleDirectory: string,
  options: {
    tagsEnabled: boolean;
    bundleConfig?: BundleConfig;
    preloadedMarkdownByRelPath?: ReadonlyMap<string, string>;
  }
): PreparedGenerationSourceMaterial {
  const trackedPageContentDir = BundleConfigPaths.getTrackedPageContentDir(bundleDirectory);
  const persistedBundleNodeConfigPath = BundleConfigPaths.getBundleNodeConfigFile(bundleDirectory);
  const baseBundleNodeConfigPath = persistedBundleNodeConfigPath;
  const preparedSourceContentDir = BundleConfigPaths.getPreparedSourceContentDir(bundleDirectory);
  const preparedBundleNodeConfigPath = BundleConfigPaths.getPreparedBundleNodeConfigFile(bundleDirectory);
  const tagPagesSubdirName = BundleConfigPaths.TAGPAGE_SOURCE_STAGING_DIR;
  const tagPagesDir = path.join(preparedSourceContentDir, tagPagesSubdirName);

  let fallback: PreparedGenerationSourceMaterial = {
    sourceContentDirectory: trackedPageContentDir,
    bundleNodeConfigPath: baseBundleNodeConfigPath,
    tagPageCount: 0,
  };

  if (!fs.existsSync(baseBundleNodeConfigPath) || !fs.existsSync(trackedPageContentDir)) {
    cleanupPreparedGenerationSourceMaterial(bundleDirectory);
    return fallback;
  }

  const bundleConfig = options.bundleConfig ?? loadBundleConfig(bundleDirectory);
  const storedNodes = parseBundleNodeConfig(fs.readFileSync(baseBundleNodeConfigPath, 'utf8'));
  const prepareBase = () => {
    cleanupPreparedGenerationSourceMaterial(bundleDirectory);
    if (!bundleConfig.sources) {
      fallback = {
        ...fallback,
        bundleNodeConfigs: storedNodes,
      };
      return storedNodes;
    }
    const projected = projectTrackedSourceOutput(bundleConfig, storedNodes, trackedPageContentDir, preparedSourceContentDir);
    const projectedForGen = projectBundleNodeConfigsForGeneration(projected);
    fs.mkdirSync(path.dirname(preparedBundleNodeConfigPath), { recursive: true });
    fs.writeFileSync(preparedBundleNodeConfigPath, stringifyBundleNodeConfig(projectedForGen));
    fallback = {
      sourceContentDirectory: preparedSourceContentDir,
      bundleNodeConfigPath: preparedBundleNodeConfigPath,
      tagPageCount: 0,
      bundleNodeConfigs: projectedForGen,
    };
    return projected;
  };
  // A single source's tag pages rebuild the prepared copy in place below.
  const rebuildInPlace = options.tagsEnabled && !bundleConfig.sources;
  const bundleNodeConfigs = rebuildInPlace ? storedNodes : prepareBase();
  if (!options.tagsEnabled) return fallback;

  try {
    const nonTagConfigs = bundleNodeConfigs.filter(c => (c.sourceGraphSubdirectory || '') !== tagPagesSubdirName);

    // 1) Walk source tree ONCE and scan tracked markdown once for Obsidian-style #tags
    const walked = walkSourceTreeOnce(fallback.sourceContentDirectory, tagPagesSubdirName);
    const tagKeyToExampleBody = new Map<string, string>();
    const trackedMarkdown = new Map<string, string>();
    const trackedScans = new Map<string, ObsidianTagScanResult>();
    const preloaded = !bundleConfig.sources ? options.preloadedMarkdownByRelPath : undefined;

    for (const entry of walked.entries) {
      if (!entry.isMarkdown) continue;
      const posixRel = entry.relativePath.split(path.sep).join('/');
      const md = preloaded?.get(posixRel) ?? fs.readFileSync(entry.fullPath, 'utf8');
      trackedMarkdown.set(entry.relativePath, md);
      const scan = scanObsidianTags(md);
      trackedScans.set(entry.relativePath, scan);
      for (const [key, exampleBody] of scan.tagKeyToExample.entries()) {
        if (!tagKeyToExampleBody.has(key)) tagKeyToExampleBody.set(key, exampleBody);
      }
    }

    // 2) Compute desired tag page configs
    const desiredTagPageTitles = [...tagKeyToExampleBody.keys()]
      .sort()
      .map(tagKey => tagKeyToPageTitle(tagKey));

    if (desiredTagPageTitles.length === 0) {
      if (rebuildInPlace) cleanupPreparedGenerationSourceMaterial(bundleDirectory);
      const markdownByRelativePath = new Map<string, string>();
      for (const [relPath, md] of trackedMarkdown) {
        markdownByRelativePath.set(relPath.split(path.sep).join('/'), md);
      }
      return {
        ...fallback,
        bundleNodeConfigs: fallback.bundleNodeConfigs ?? storedNodes,
        markdownByRelativePath,
        preparedFileList: walked.entries.filter(e => e.kind === 'file').map(e => e.fullPath),
      };
    }

    const assignedIds = new Set<string>(bundleNodeConfigs.map(config => config.bundleNodeId));
    const bundleIdentity = bundleConfig.bundleGuid || path.basename(bundleDirectory);
    const desiredTagPageConfigs: BundleNodeConfig[] = desiredTagPageTitles.map(bundleNodeName => {
      const bundleNodeId = generatedTagBundleNodeId(bundleIdentity, bundleNodeName, assignedIds);
      assignedIds.add(bundleNodeId);
      return {
        bundleNodeName,
        sourceGraphSubdirectory: tagPagesSubdirName,
        bundleNodeKind: 'file',
        fileType: 'md',
        bundleNodeId,
        listType: 'whitelist',
      };
    });

    const tagBodyToPageTitle = (tagBody: string) => {
      const title = tagKeyToPageTitle(normalizeTagToKey(tagBody));
      return bundleConfig.sources ? `${tagPagesSubdirName}/${title}::${bundleConfig.sources[0].name}` : title;
    };
    const tagPageContent = (tagKey: string, exampleBody: string) =>
      `<!-- auto-generated tag page for #${exampleBody || tagKey} -->\n`;

    // 3) Write the prepared page config snapshot with only current tag pages
    const preparedBundleNodeConfigs = projectBundleNodeConfigsForGeneration([
      ...nonTagConfigs,
      ...desiredTagPageConfigs,
    ]);
    fs.mkdirSync(path.dirname(preparedBundleNodeConfigPath), { recursive: true });
    fs.writeFileSync(
      preparedBundleNodeConfigPath,
      stringifyBundleNodeConfig(preparedBundleNodeConfigs),
      'utf8'
    );

    const preparedMarkdownByRelPath = new Map<string, string>();
    const preparedFileList: string[] = [];

    if (rebuildInPlace) {
      // 4) Copy tracked content into the generation-prepared source tree using the
      // already-walked directory & entry lists (zero second directory walk).
      const prepared = new DirectoryRebuild(preparedSourceContentDir);
      for (const relativeDirectory of walked.dirs) {
        prepared.mkdir(path.join(preparedSourceContentDir, relativeDirectory));
      }
      for (const entry of walked.entries) {
        const destination = path.join(preparedSourceContentDir, entry.relativePath);
        const markdown = entry.isMarkdown ? trackedMarkdown.get(entry.relativePath) : undefined;
        if (markdown !== undefined) {
          const scan = trackedScans.get(entry.relativePath);
          const finalMarkdown = scan?.hasTags
            ? rewriteObsidianTagsFromScan(markdown, scan, tagBodyToPageTitle)
            : markdown;
          prepared.writeFile(destination, finalMarkdown);
          preparedMarkdownByRelPath.set(entry.relativePath.split(path.sep).join('/'), finalMarkdown);
          preparedFileList.push(destination);
        } else if (entry.kind === 'file') {
          prepared.copyFile(entry.fullPath, destination);
          preparedFileList.push(destination);
        } else {
          prepared.copyOther(entry.fullPath, destination);
        }
      }
      prepared.mkdir(tagPagesDir);
      for (const [tagKey, exampleBody] of tagKeyToExampleBody.entries()) {
        const tagFilename = `${tagKeyToPageTitle(tagKey)}.md`;
        const content = tagPageContent(tagKey, exampleBody);
        const tagFilePath = path.join(tagPagesDir, tagFilename);
        prepared.writeFile(tagFilePath, content);
        preparedMarkdownByRelPath.set(`${tagPagesSubdirName}/${tagFilename}`, content);
        preparedFileList.push(tagFilePath);
      }
      prepared.finish();
    } else {
      // 4) Write tag page markdown files into prepared_source_content/x-tagpages
      if (fs.existsSync(tagPagesDir)) {
        fs.rmSync(tagPagesDir, { recursive: true, force: true });
      }
      fs.mkdirSync(tagPagesDir, { recursive: true });
      for (const entry of walked.entries) {
        if (entry.kind === 'file') {
          preparedFileList.push(entry.fullPath);
        }
      }
      for (const [tagKey, exampleBody] of tagKeyToExampleBody.entries()) {
        const tagFilename = `${tagKeyToPageTitle(tagKey)}.md`;
        const content = tagPageContent(tagKey, exampleBody);
        const tagFilePath = path.join(tagPagesDir, tagFilename);
        fs.writeFileSync(tagFilePath, content, 'utf8');
        preparedMarkdownByRelPath.set(`${tagPagesSubdirName}/${tagFilename}`, content);
        preparedFileList.push(tagFilePath);
      }

      // 5) Rewrite tags in prepared markdown to wikilinks pointing at tag pages
      for (const [relativePath, original] of trackedMarkdown) {
        const scan = trackedScans.get(relativePath);
        const posixRel = relativePath.split(path.sep).join('/');
        if (!scan?.hasTags) {
          preparedMarkdownByRelPath.set(posixRel, original);
          continue;
        }
        const rewritten = rewriteObsidianTagsFromScan(original, scan, tagBodyToPageTitle);
        if (rewritten !== original) {
          fs.writeFileSync(path.join(preparedSourceContentDir, relativePath), rewritten, 'utf8');
        }
        preparedMarkdownByRelPath.set(posixRel, rewritten);
      }
    }

    invalidateWorkingGraphCache(preparedSourceContentDir);

    return {
      sourceContentDirectory: preparedSourceContentDir,
      bundleNodeConfigPath: preparedBundleNodeConfigPath,
      tagPageCount: desiredTagPageTitles.length,
      markdownByRelativePath: preparedMarkdownByRelPath,
      preparedFileList,
      bundleNodeConfigs: preparedBundleNodeConfigs,
    };
  } catch (err) {
    prepareBase();
    logger.warn(`Tag page source preparation failed (continuing without tags): ${err instanceof Error ? err.message : String(err)}`);
    return fallback;
  }
}
