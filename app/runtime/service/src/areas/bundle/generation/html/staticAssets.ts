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
import { createHash } from 'crypto';
import { performance } from 'perf_hooks';
import type { StaticAssetNames } from './types.js';
import { recordTimingMetric } from '../../../../shared/telemetry/timingMetrics.js';
import { deterministicGzip, writeCompressionManifest } from '../../../../../../../shared_code/utils/compressionManifestUtils.js';
import {
  CUSTOMIZATION_ASSETS_DIRECTORY,
  SPACED_REPETITION_ASSETS_DIRECTORY,
} from '../customizationAssets.js';

/**
 * Pre-gzip these shared assets at generation time. The excalidraw vendor
 * bundle is 7.7 MB raw — over the 4 MB per-file publish ceiling — but ~2.4 MB
 * gzipped. Pre-compressing once at generation (rather than at preview-serve
 * or publish time) means the bytes on disk are exactly what the browser
 * receives in production, so preview is a true preview. The local-export
 * path re-inflates these so file:// users still get parseable JS.
 */
const PRE_GZIPPED_BASENAMES = new Set(['excalidraw-vendor.js']);

interface ContentDigest {
  digest: string;
  bytes: Buffer;
}

interface RenameWithHashResult {
  oldBasename: string;
  newBasename: string;
  newPath: string;
  contentDigest: string;
}

interface RenameWithHashAndContentResult extends RenameWithHashResult {
  bytes: Buffer;
}

export interface PrecompressedAssetSource {
  sourceSha256: string;
  gzipPath: string;
  gzipSha256?: string;
}

export interface PreHashedStaticAssets {
  /** Map from unhashed destination path -> already-copied hashed basename. */
  byDestPath: ReadonlyMap<string, string>;
  /** Pre-hashed font oldBasename -> newBasename (in deterministic sorted path order). */
  fontRenameMap?: ReadonlyMap<string, string>;
  /** Pre-hashed extra file oldBasename -> newBasename (in deterministic sorted path order). */
  extraRenameMap?: ReadonlyMap<string, string>;
  /** In-memory CSS contents to rewrite font/extra refs and write directly to their hashed paths. */
  inMemoryCssSources?: {
    styleCss?: string;
    globalStyleCss?: string;
    bundleStyleCss?: string;
  };
}

interface HashStaticAssetsOptions {
  precompressedSourceAssets?: Record<string, PrecompressedAssetSource>;
  /** Map from copied destination path to original unmodified source path for SHA-256 caching. */
  sourcePathByDestPath?: ReadonlyMap<string, string>;
  /** Assets already copied directly to their hashed destination filenames during copy_assets. */
  preHashedAssets?: PreHashedStaticAssets;
}

export function hashedAssetFilename(basename: string, digest: string): string {
  const ext = path.extname(basename);
  const base = path.basename(basename, ext);
  return `${base}.${digest.slice(0, 8)}${ext}`;
}

export function isStaticFontFile(filePath: string): boolean {
  return isFontFile(filePath);
}

interface CachedSourceDigest {
  stamp: string;
  digest: string;
}

const sourceDigestCache = new Map<string, CachedSourceDigest>();
const MAX_SOURCE_DIGEST_CACHE = 2_000;

function statStamp(stat: fs.BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

export function getCachedSourceFileSha256(sourcePath: string): string {
  const stamp = statStamp(fs.statSync(sourcePath, { bigint: true }));
  const cached = sourceDigestCache.get(sourcePath);
  if (cached && cached.stamp === stamp) {
    return cached.digest;
  }
  const bytes = fs.readFileSync(sourcePath);
  const digest = createHash('sha256').update(bytes).digest('hex');
  sourceDigestCache.delete(sourcePath);
  if (sourceDigestCache.size >= MAX_SOURCE_DIGEST_CACHE) {
    sourceDigestCache.delete(sourceDigestCache.keys().next().value!);
  }
  sourceDigestCache.set(sourcePath, { stamp, digest });
  return digest;
}

export async function copyStaticAssetsConcurrently(
  copies: ReadonlyArray<{ source: string; destination: string }>
): Promise<void> {
  if (copies.length === 0) return;
  const createdDirs = new Set<string>();
  for (const { destination } of copies) {
    const dir = path.dirname(destination);
    if (!createdDirs.has(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      createdDirs.add(dir);
    }
  }
  await Promise.all(copies.map(({ source, destination }) => fs.promises.copyFile(source, destination)));
}

function readContentDigest(filePath: string): ContentDigest {
  const bytes = fs.readFileSync(filePath);
  const digest = createHash('sha256').update(bytes).digest('hex');
  return { digest, bytes };
}

function renameWithHash(
  filePath: string,
  sourcePathByDestPath?: ReadonlyMap<string, string>
): RenameWithHashResult {
  const sourcePath = sourcePathByDestPath?.get(filePath);
  const digest = sourcePath
    ? getCachedSourceFileSha256(sourcePath)
    : readContentDigest(filePath).digest;
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  const base = path.basename(filePath, ext);
  const hash = digest.slice(0, 8);
  const newBasename = `${base}.${hash}${ext}`;
  const newPath = path.join(dir, newBasename);
  fs.renameSync(filePath, newPath);
  return { oldBasename: path.basename(filePath), newBasename, newPath, contentDigest: digest };
}

function renameWithHashAndContent(filePath: string): RenameWithHashAndContentResult {
  const { digest, bytes } = readContentDigest(filePath);
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  const base = path.basename(filePath, ext);
  const hash = digest.slice(0, 8);
  const newBasename = `${base}.${hash}${ext}`;
  const newPath = path.join(dir, newBasename);
  fs.renameSync(filePath, newPath);
  return { oldBasename: path.basename(filePath), newBasename, newPath, contentDigest: digest, bytes };
}

function renameWithHashIfExists(
  filePath: string,
  sourcePathByDestPath?: ReadonlyMap<string, string>
): string | undefined {
  if (!fs.existsSync(filePath)) {
    return undefined;
  }
  return renameWithHash(filePath, sourcePathByDestPath).newBasename;
}

function writePrecompressedSourceAsset(outputDir: string, assetBasename: string, source: PrecompressedAssetSource): string {
  const ext = path.extname(assetBasename);
  const base = path.basename(assetBasename, ext);
  const newBasename = `${base}.${source.sourceSha256.slice(0, 8)}${ext}`;
  const writeStart = performance.now();
  fs.copyFileSync(source.gzipPath, path.join(outputDir, newBasename));
  recordTimingMetric('bundle.static_assets.stage', performance.now() - writeStart, {
    stage: 'gzip_precompressed_asset',
    asset: assetBasename,
    precomputed: true,
  });
  return newBasename;
}

function listFilesRecursively(rootDir: string): string[] {
  const out: string[] = [];
  const stack: string[] = [rootDir];
  while (stack.length) {
    const dir = stack.pop()!;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) out.push(full);
    }
  }
  return out;
}

function isFontFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ext === '.woff' || ext === '.woff2' || ext === '.ttf' || ext === '.eot' || ext === '.otf';
}

/**
 * Hashes and renames the "static" assets in a rendered bundle folder.
 *
 * - Renames shared CSS/JS assets (including nested SRS and search runtime assets),
 *   `mermaid.min.js`, and all font files under `fonts/` by inserting
 *   `.<sha256_8>` before the extension. The frequently changing folder-navigation
 *   data keeps a stable filename so routine page additions do not rewrite every
 *   generated HTML page.
 * - Rewrites `style.css` font URLs to point at the renamed font files using a **relative**
 *   `fonts/<font>.<hash>.<ext>` path.
 *
 * Returns the new relative paths for shared assets so HTML rendering can reference them.
 */
export function hashAndRenameStaticAssets(outputDir: string, options: HashStaticAssetsOptions = {}): StaticAssetNames {
  const sourcePaths = options.sourcePathByDestPath;
  const preHashed = options.preHashedAssets;
  const preHashedByDestPath = preHashed?.byDestPath;
  const fontsDir = path.join(outputDir, 'fonts');
  const fontRenameMap: Map<string, string> = new Map(); // oldBasename -> newBasename

  if (preHashed?.fontRenameMap) {
    for (const [oldBasename, newBasename] of preHashed.fontRenameMap.entries()) {
      fontRenameMap.set(oldBasename, newBasename);
    }
  } else if (fs.existsSync(fontsDir) && fs.statSync(fontsDir).isDirectory()) {
    const fontFiles = listFilesRecursively(fontsDir).filter(isFontFile);
    // Deterministic ordering for deterministic renames in logs/tests.
    fontFiles.sort();
    for (const fontPath of fontFiles) {
      const { oldBasename, newBasename } = renameWithHash(fontPath, sourcePaths);
      fontRenameMap.set(oldBasename, newBasename);
    }
  }

  const rewriteStyleCssFonts = (cssInput: string): string => {
    let css = cssInput;
    // First: ensure "absolute /shared/fonts" and "/fonts" become relative "fonts/".
    css = css.split('/shared/fonts/').join('fonts/');
    css = css.split('shared/fonts/').join('fonts/');
    css = css.split('/fonts/').join('fonts/');

    // Then: apply hashed font basenames.
    for (const [oldBasename, newBasename] of fontRenameMap.entries()) {
      const replacements = [
        `fonts/${oldBasename}`,
        `/fonts/${oldBasename}`,
        `/shared/fonts/${oldBasename}`,
        `shared/fonts/${oldBasename}`,
      ];
      for (const needle of replacements) {
        css = css.split(needle).join(`fonts/${newBasename}`);
      }
    }
    return css;
  };

  const writeHashedCssInMemory = (basename: string, css: string): string => {
    const digest = createHash('sha256').update(css, 'utf8').digest('hex');
    const newBasename = hashedAssetFilename(basename, digest);
    fs.writeFileSync(path.join(outputDir, newBasename), css, 'utf8');
    return newBasename;
  };

  const resolveOptionalHashed = (filePath: string): string | undefined => {
    if (preHashedByDestPath) {
      return preHashedByDestPath.get(filePath);
    }
    return renameWithHashIfExists(filePath, sourcePaths);
  };

  const resolveRequiredHashed = (filePath: string): string => {
    const known = preHashedByDestPath?.get(filePath);
    if (known !== undefined) {
      return known;
    }
    return renameWithHash(filePath, sourcePaths).newBasename;
  };

  // Rewrite style.css font references before hashing/writing it.
  let styleCss = '';
  const stylePath = path.join(outputDir, 'style.css');
  if (preHashed?.inMemoryCssSources) {
    if (preHashed.inMemoryCssSources.styleCss !== undefined) {
      styleCss = writeHashedCssInMemory('style.css', rewriteStyleCssFonts(preHashed.inMemoryCssSources.styleCss));
    }
  } else if (fs.existsSync(stylePath)) {
    const css = rewriteStyleCssFonts(fs.readFileSync(stylePath, 'utf8'));
    fs.writeFileSync(stylePath, css, 'utf8');
    styleCss = renameWithHashIfExists(stylePath) ?? '';
  }

  // style.css and javascript.js may not exist if base is disabled
  const javascriptJs = resolveOptionalHashed(path.join(outputDir, 'javascript.js')) ?? '';
  const mermaidMinJs = resolveRequiredHashed(path.join(outputDir, 'mermaid.min.js'));
  const calloutsCss = resolveRequiredHashed(path.join(outputDir, 'callouts.css'));
  const structuralPagesCss = resolveOptionalHashed(path.join(outputDir, 'structural-pages.css')) ?? '';
  const excalidrawCss = resolveOptionalHashed(path.join(outputDir, 'meadow-excalidraw.css')) ?? '';
  const excalidrawJs = resolveOptionalHashed(path.join(outputDir, 'meadow-excalidraw.js')) ?? '';
  const mediaCss = resolveOptionalHashed(path.join(outputDir, 'meadow-media.css')) ?? '';
  const mediaJs = resolveOptionalHashed(path.join(outputDir, 'meadow-media.js')) ?? '';
  const svgCss = resolveOptionalHashed(path.join(outputDir, 'meadow-svg.css')) ?? '';
  const svgJs = resolveOptionalHashed(path.join(outputDir, 'meadow-svg.js')) ?? '';
  const pdfCss = resolveOptionalHashed(path.join(outputDir, 'meadow-pdf.css')) ?? '';
  const pdfVendorJs = resolveOptionalHashed(path.join(outputDir, 'pdf-vendor.js')) ?? '';
  const pdfWorkerJs = resolveOptionalHashed(path.join(outputDir, 'pdf-worker.js')) ?? '';
  const pdfJs = resolveOptionalHashed(path.join(outputDir, 'meadow-pdf.js')) ?? '';

  // Hash for the URL was computed on the raw bytes (above), so the URL stays
  // stable across compression form. Now overwrite the on-disk bytes with the
  // gzipped form and record it in the manifest.
  const gzipPaths: string[] = [];
  let excalidrawVendorJs = '';
  const excalidrawVendorSource = options.precompressedSourceAssets?.['excalidraw-vendor.js'];
  if (excalidrawVendorSource && fs.existsSync(excalidrawVendorSource.gzipPath)) {
    excalidrawVendorJs = writePrecompressedSourceAsset(outputDir, 'excalidraw-vendor.js', excalidrawVendorSource);
    gzipPaths.push(excalidrawVendorJs);
  } else {
    const excalidrawVendorPath = path.join(outputDir, 'excalidraw-vendor.js');
    const excalidrawVendorResult = fs.existsSync(excalidrawVendorPath)
      ? renameWithHashAndContent(excalidrawVendorPath)
      : undefined;
    excalidrawVendorJs = excalidrawVendorResult?.newBasename ?? '';
    if (excalidrawVendorResult && PRE_GZIPPED_BASENAMES.has(excalidrawVendorResult.oldBasename)) {
      const gzipStart = performance.now();
      const gzippedBytes = deterministicGzip(excalidrawVendorResult.bytes);
      recordTimingMetric('bundle.static_assets.stage', performance.now() - gzipStart, {
        stage: 'gzip_precompressed_asset',
        asset: excalidrawVendorResult.oldBasename,
        precomputed: false,
      });
      fs.writeFileSync(excalidrawVendorResult.newPath, gzippedBytes);
      gzipPaths.push(excalidrawVendorJs);
    }
  }
  const srsDir = path.join(
    outputDir,
    CUSTOMIZATION_ASSETS_DIRECTORY,
    SPACED_REPETITION_ASSETS_DIRECTORY
  );
  const srsCssBase = resolveOptionalHashed(path.join(srsDir, 'srs.css'));
  const srsJsBase = resolveOptionalHashed(path.join(srsDir, 'srs.js'));
  const srsCss = srsCssBase
    ? `${CUSTOMIZATION_ASSETS_DIRECTORY}/${SPACED_REPETITION_ASSETS_DIRECTORY}/${srsCssBase}`
    : undefined;
  const srsJs = srsJsBase
    ? `${CUSTOMIZATION_ASSETS_DIRECTORY}/${SPACED_REPETITION_ASSETS_DIRECTORY}/${srsJsBase}`
    : undefined;

  const searchDir = path.join(outputDir, CUSTOMIZATION_ASSETS_DIRECTORY, 'search');
  const searchCssBase = resolveOptionalHashed(path.join(searchDir, 'search.css'));
  const searchJsBase = resolveOptionalHashed(path.join(searchDir, 'search.js'));
  const searchCss = searchCssBase ? `cust/search/${searchCssBase}` : undefined;
  const searchJs = searchJsBase ? `cust/search/${searchJsBase}` : undefined;

  const hoverPreviewDir = path.join(outputDir, CUSTOMIZATION_ASSETS_DIRECTORY, 'hover_preview');
  const hoverPreviewCssBase = resolveOptionalHashed(path.join(hoverPreviewDir, 'hover-preview.css'));
  const hoverPreviewJsBase = resolveOptionalHashed(path.join(hoverPreviewDir, 'hover-preview.js'));
  const hoverPreviewCss = hoverPreviewCssBase ? `cust/hover_preview/${hoverPreviewCssBase}` : undefined;
  const hoverPreviewJs = hoverPreviewJsBase ? `cust/hover_preview/${hoverPreviewJsBase}` : undefined;

  const folderNavigationDir = path.join(outputDir, CUSTOMIZATION_ASSETS_DIRECTORY, 'folder_nav');
  const folderNavigationCssBase = resolveOptionalHashed(path.join(folderNavigationDir, 'folder-nav.css'));
  const folderNavigationJsBase = resolveOptionalHashed(path.join(folderNavigationDir, 'folder-nav.js'));
  const folderNavigationCss = folderNavigationCssBase ? `cust/folder_nav/${folderNavigationCssBase}` : undefined;
  const folderNavigationDataJs = preHashedByDestPath
    ? undefined
    : fs.existsSync(path.join(folderNavigationDir, 'folder-nav-data.js'))
      ? 'cust/folder_nav/folder-nav-data.js'
      : undefined;
  const folderNavigationJs = folderNavigationJsBase ? `cust/folder_nav/${folderNavigationJsBase}` : undefined;

  // Hash extra files first so we can rewrite references in custom CSS
  const extraDir = path.join(outputDir, 'extra');
  const extraRenameMap: Map<string, string> = new Map();
  if (preHashed?.extraRenameMap) {
    for (const [oldBasename, newBasename] of preHashed.extraRenameMap.entries()) {
      extraRenameMap.set(oldBasename, newBasename);
    }
  } else if (fs.existsSync(extraDir) && fs.statSync(extraDir).isDirectory()) {
    const extraFiles = listFilesRecursively(extraDir);
    extraFiles.sort();
    for (const extraFilePath of extraFiles) {
      const { oldBasename, newBasename } = renameWithHash(extraFilePath, sourcePaths);
      extraRenameMap.set(oldBasename, newBasename);
    }
  }

  // Custom assets: global and bundle CSS/JS (both can coexist for append mode)
  // Rewrite font and extra file references in custom CSS before hashing
  function rewriteCustomCssRefsText(cssInput: string): string {
    let css = cssInput;
    css = css.split('/shared/fonts/').join('fonts/');
    css = css.split('shared/fonts/').join('fonts/');
    css = css.split('/fonts/').join('fonts/');
    for (const [oldBasename, newBasename] of fontRenameMap.entries()) {
      css = css.split(`fonts/${oldBasename}`).join(`fonts/${newBasename}`);
    }
    for (const [oldBase, newBase] of extraRenameMap.entries()) {
      css = css.split(`extra/${oldBase}`).join(`extra/${newBase}`);
    }
    return css;
  }

  function rewriteCustomCssRefs(cssPath: string): void {
    if (!fs.existsSync(cssPath)) return;
    const css = rewriteCustomCssRefsText(fs.readFileSync(cssPath, 'utf8'));
    fs.writeFileSync(cssPath, css, 'utf8');
  }

  let globalStyleCss: string | undefined;
  let bundleStyleCss: string | undefined;
  if (preHashed?.inMemoryCssSources) {
    if (preHashed.inMemoryCssSources.globalStyleCss !== undefined) {
      globalStyleCss = writeHashedCssInMemory(
        'global-style.css',
        rewriteCustomCssRefsText(preHashed.inMemoryCssSources.globalStyleCss)
      );
    }
    if (preHashed.inMemoryCssSources.bundleStyleCss !== undefined) {
      bundleStyleCss = writeHashedCssInMemory(
        'bundle-style.css',
        rewriteCustomCssRefsText(preHashed.inMemoryCssSources.bundleStyleCss)
      );
    }
  } else {
    const globalStylePath = path.join(outputDir, 'global-style.css');
    const bundleStylePath = path.join(outputDir, 'bundle-style.css');
    rewriteCustomCssRefs(globalStylePath);
    rewriteCustomCssRefs(bundleStylePath);
    globalStyleCss = renameWithHashIfExists(globalStylePath);
    bundleStyleCss = renameWithHashIfExists(bundleStylePath);
  }

  const globalJavascriptJs = resolveOptionalHashed(path.join(outputDir, 'global-javascript.js'));
  const bundleJavascriptJs = resolveOptionalHashed(path.join(outputDir, 'bundle-javascript.js'));

  // Only emit the manifest when there's something pre-compressed — consumers
  // already handle a missing manifest as "nothing special, treat normally."
  if (gzipPaths.length > 0) {
    writeCompressionManifest(outputDir, { gzip: gzipPaths });
  }

  return { mediaCss, mediaJs, styleCss, javascriptJs, mermaidMinJs, calloutsCss, structuralPagesCss, excalidrawCss, excalidrawVendorJs, excalidrawJs, svgCss, svgJs, pdfCss, pdfVendorJs, pdfWorkerJs, pdfJs, srsCss, srsJs, searchCss, searchJs, hoverPreviewCss, hoverPreviewJs, folderNavigationCss, folderNavigationDataJs, folderNavigationJs, globalStyleCss, bundleStyleCss, globalJavascriptJs, bundleJavascriptJs };
}
