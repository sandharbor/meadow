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

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { Parser } from 'htmlparser2';
import { encodePathForUrl } from '../../../../../../../shared_code/utils/urlUtils.js';
import { CUSTOMIZATION_ASSETS_DIRECTORY } from '../customizationAssets.js';

export const SEARCH_ASSETS_DIRECTORY = 'search';
export const SEARCH_INDEX_DIRECTORY = 'index';
export const SEARCH_SHARD_COUNT = 256;

export interface PublishedBundleSearchDocument {
  /** Normalized title shown on the generated page. */
  t: string;
  /** URL-encoded path relative to the generated-bundle root. */
  p: string;
  /** Visible main-content text, excluding the page-title heading. */
  b: string;
}

function walkHtmlFiles(rootDirectory: string): string[] {
  if (!fs.existsSync(rootDirectory)) return [];

  const files: string[] = [];
  const pending = [rootDirectory];
  while (pending.length > 0) {
    const directory = pending.pop()!;
    const entries = fs.readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (filePath !== path.join(rootDirectory, '_mw_assets')) {
          pending.push(filePath);
        }
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
        files.push(filePath);
      }
    }
  }

  return files.sort();
}

function normalizeVisibleText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

const UNSEARCHABLE_TAGS = new Set(['script', 'style', 'template', 'noscript']);
const COMPLEX_MAIN_RE = /&|meadow-media-toolbar|<!|<\/?(?:script|style|template|noscript|main)\b/i;

function isUnsearchable(name: string, attributes: Record<string, string>): boolean {
  return UNSEARCHABLE_TAGS.has(name) || (attributes.class?.split(/\s+/).includes('meadow-media-toolbar') ?? false);
}

function isTagNameTerminator(code: number): boolean {
  return code === 62 || code === 32 || code === 9 || code === 10 || code === 13 || code === 47;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Tight char-scanner for `<main>...</main>` interiors that contain no HTML
 * entities, comments, excluded tags, nested `<main>`, or `meadow-media-toolbar`.
 * Returns `null` if any unexpected syntax requires full `htmlparser2` handling.
 */
function scanSimpleMainInner(mainInner: string): { headingText: string; bodyText: string } | null {
  const len = mainInner.length;
  let i = 0;
  let textStart = 0;
  let h1Depth = 0;
  let h1Done = false;
  const headingParts: string[] = [];
  const bodyParts: string[] = [];

  while (i < len) {
    const lt = mainInner.indexOf('<', i);
    if (lt === -1) {
      if (textStart < len) {
        const chunk = mainInner.slice(textStart);
        if (h1Depth > 0) headingParts.push(chunk);
        else bodyParts.push(chunk);
      }
      break;
    }
    const nextCh = lt + 1 < len ? mainInner.charCodeAt(lt + 1) : 0;
    if (!isAsciiLetter(nextCh) && nextCh !== 47) {
      return null;
    }
    if (lt > textStart) {
      const chunk = mainInner.slice(textStart, lt);
      if (h1Depth > 0) headingParts.push(chunk);
      else bodyParts.push(chunk);
    }

    let gt = lt + 1;
    let quote = 0;
    while (gt < len) {
      const ch = mainInner.charCodeAt(gt);
      if (quote !== 0) {
        if (ch === quote) quote = 0;
      } else if (ch === 34 || ch === 39) {
        quote = ch;
      } else if (ch === 62) {
        break;
      }
      gt++;
    }
    if (gt >= len) {
      return null;
    }

    if (!h1Done) {
      if (h1Depth === 0) {
        if ((nextCh === 104 || nextCh === 72) && lt + 2 < gt && mainInner.charCodeAt(lt + 2) === 49) {
          const after = lt + 3 < gt ? mainInner.charCodeAt(lt + 3) : 62;
          if (isTagNameTerminator(after)) {
            if (mainInner.charCodeAt(gt - 1) === 47) {
              h1Done = true;
            } else {
              h1Depth = 1;
            }
          }
        }
      } else if (nextCh === 47) {
        if (lt + 3 < gt) {
          const c1 = mainInner.charCodeAt(lt + 2);
          const c2 = mainInner.charCodeAt(lt + 3);
          if ((c1 === 104 || c1 === 72) && c2 === 49) {
            const after = lt + 4 < gt ? mainInner.charCodeAt(lt + 4) : 62;
            if (isTagNameTerminator(after)) {
              h1Depth -= 1;
              if (h1Depth === 0) h1Done = true;
            }
          }
        }
      } else if ((nextCh === 104 || nextCh === 72) && lt + 2 < gt && mainInner.charCodeAt(lt + 2) === 49) {
        // Nested <h1> inside <h1> — let htmlparser2 handle exact tag-nesting rules.
        return null;
      }
    }

    i = gt + 1;
    textStart = i;
  }

  return {
    headingText: headingParts.join(''),
    bodyText: bodyParts.join(''),
  };
}

function parseWithHtmlParser2(
  html: string,
  relativeHtmlPath: string
): PublishedBundleSearchDocument | null {
  // One entry for each open element: whether it starts the region it names.
  type Open = { head: boolean; title: boolean; main: boolean; h1: boolean; excluded: boolean };
  const open: Open[] = [];
  let headSeen = false;
  let inHead = false;
  let titleState: 'before' | 'in' | 'done' = 'before';
  let mainState: 'before' | 'in' | 'done' = 'before';
  let h1State: 'before' | 'in' | 'done' = 'before';
  let excludedDepth = 0;
  let stopped = false;
  const titleText: string[] = [];
  const headingText: string[] = [];
  const bodyText: string[] = [];

  const parser = new Parser({
    onopentag(name, attributes) {
      if (stopped) return;
      const entry: Open = { head: false, title: false, main: false, h1: false, excluded: false };
      if (open.length === 1 && !headSeen) {
        // The document's head is its root element's first element child.
        headSeen = true;
        entry.head = name === 'head';
        inHead = entry.head;
      }
      if (inHead && titleState === 'before' && name === 'title') {
        titleState = 'in';
        entry.title = true;
      }
      if (mainState === 'before' && name === 'main') {
        mainState = 'in';
        entry.main = true;
      } else if (mainState === 'in') {
        if (h1State === 'before' && name === 'h1') {
          h1State = 'in';
          entry.h1 = true;
        }
        if (entry.h1 || isUnsearchable(name, attributes)) {
          entry.excluded = true;
          excludedDepth += 1;
        }
      }
      open.push(entry);
    },
    ontext(text) {
      if (stopped) return;
      if (titleState === 'in') titleText.push(text);
      if (mainState !== 'in') return;
      if (h1State === 'in') headingText.push(text);
      if (excludedDepth === 0) bodyText.push(text);
    },
    onclosetag() {
      if (stopped) return;
      const entry = open.pop();
      if (!entry) return;
      if (entry.head) inHead = false;
      if (entry.title) titleState = 'done';
      if (entry.main) {
        mainState = 'done';
        if (headSeen && !inHead) {
          stopped = true;
          parser.pause();
        }
      }
      if (entry.h1) h1State = 'done';
      if (entry.excluded) excludedDepth -= 1;
    },
  }, { lowerCaseAttributeNames: false, decodeEntities: true, xmlMode: false });
  parser.write(html);
  if (!stopped) parser.end();

  if (mainState === 'before') return null;
  const title = normalizeVisibleText(titleText.join(''))
    || normalizeVisibleText(headingText.join(''));
  if (!title) return null;

  return {
    t: title,
    p: encodePathForUrl(relativeHtmlPath.split(path.sep).join('/')),
    b: normalizeVisibleText(bodyText.join('')),
  };
}

/**
 * The page's search document, read in one pass over its parse: the document
 * title (the first `<title>` in `<head>`), and the text of the first `<main>`
 * without its first `<h1>` (the page title, whose text is the fallback title)
 * or any script, style, template, noscript or media toolbar. The tree is the
 * one a DOM built from the same parser would have.
 */
export function searchDocumentFromHtml(
  html: string,
  relativeHtmlPath: string
): PublishedBundleSearchDocument | null {
  // Fast slice path for standard HTML documents (`<html><head>...</head>...<main>...</main>...`):
  // skips tokenizing `<head>`, `<aside>`, `<header>`, search modal, and `<footer>`.
  const headCloseIdx = html.indexOf('</head>');
  if (headCloseIdx > 0) {
    const htmlOpenIdx = html.indexOf('<html');
    const headOpenIdx = htmlOpenIdx >= 0 ? html.indexOf('<head', htmlOpenIdx + 5) : -1;
    if (htmlOpenIdx >= 0 && headOpenIdx > htmlOpenIdx && headOpenIdx < headCloseIdx) {
      const mainOpenIdx = html.indexOf('<main', headCloseIdx + 7);
      if (mainOpenIdx > headCloseIdx) {
        const afterMainName = mainOpenIdx + 5 < html.length ? html.charCodeAt(mainOpenIdx + 5) : 0;
        if (isTagNameTerminator(afterMainName)) {
          const betweenHeadAndMain = html.slice(headCloseIdx + 7, mainOpenIdx);
          if (
            !betweenHeadAndMain.includes('<!--')
            && !betweenHeadAndMain.includes('<script')
            && !betweenHeadAndMain.includes('<SCRIPT')
            && !betweenHeadAndMain.includes('<MAIN')
          ) {
            const headSlice = html.slice(headOpenIdx, headCloseIdx);
            const titleOpenIdx = headSlice.indexOf('<title>');
            const titleCloseIdx = titleOpenIdx >= 0 ? headSlice.indexOf('</title>', titleOpenIdx + 7) : -1;
            const rawTitle = titleOpenIdx >= 0 && titleCloseIdx > titleOpenIdx
              ? headSlice.slice(titleOpenIdx + 7, titleCloseIdx)
              : null;
            const hasSimpleTitle = rawTitle !== null && !rawTitle.includes('&') && !rawTitle.includes('<');

            const mainTagEnd = html.indexOf('>', mainOpenIdx + 5);
            const mainCloseIdx = mainTagEnd > mainOpenIdx ? html.indexOf('</main>', mainTagEnd + 1) : -1;
            if (
              hasSimpleTitle
              && mainTagEnd > mainOpenIdx
              && html.charCodeAt(mainTagEnd - 1) !== 47
              && mainCloseIdx > mainTagEnd
            ) {
              const mainInner = html.slice(mainTagEnd + 1, mainCloseIdx);
              if (!COMPLEX_MAIN_RE.test(mainInner)) {
                const scanned = scanSimpleMainInner(mainInner);
                if (scanned !== null) {
                  const title = normalizeVisibleText(rawTitle) || normalizeVisibleText(scanned.headingText);
                  if (!title) return null;
                  return {
                    t: title,
                    p: encodePathForUrl(relativeHtmlPath.split(path.sep).join('/')),
                    b: normalizeVisibleText(scanned.bodyText),
                  };
                }
              }
            }

            // Sliced `htmlparser2` fallback: still skips `<aside>`, `<header>`, search modal, and `<footer>`.
            const titleSnippet = rawTitle !== null ? `<title>${rawTitle}</title>` : '';
            if (rawTitle !== null || (!headSlice.includes('<title') && !headSlice.includes('<TITLE'))) {
              const sliced = `<html><head>${titleSnippet}</head><body>${html.slice(mainOpenIdx)}`;
              return parseWithHtmlParser2(sliced, relativeHtmlPath);
            }
          }
        }
      }
    }
  }

  return parseWithHtmlParser2(html, relativeHtmlPath);
}

export function collectPublishedBundleSearchDocuments(
  generatedBundleDirectory: string,
  renderedHtmlByRelativePath?: ReadonlyMap<string, string>
): PublishedBundleSearchDocument[] {
  if (renderedHtmlByRelativePath) {
    const documents: PublishedBundleSearchDocument[] = [];
    for (const [relativeHtmlPath, html] of renderedHtmlByRelativePath.entries()) {
      const normalized = relativeHtmlPath.split(path.sep).join('/');
      if (
        normalized === '_mw_assets'
        || normalized.startsWith('_mw_assets/')
        || !normalized.toLowerCase().endsWith('.html')
      ) {
        continue;
      }
      const document = searchDocumentFromHtml(html, normalized);
      if (document !== null) {
        documents.push(document);
      }
    }
    return documents.sort((left, right) => left.p.localeCompare(right.p));
  }

  return walkHtmlFiles(generatedBundleDirectory)
    .map(filePath => {
      const relativeHtmlPath = path.relative(generatedBundleDirectory, filePath);
      return searchDocumentFromHtml(fs.readFileSync(filePath, 'utf8'), relativeHtmlPath);
    })
    .filter((document): document is PublishedBundleSearchDocument => document !== null)
    .sort((left, right) => left.p.localeCompare(right.p));
}

export function searchShardId(relativeHtmlPath: string): string {
  const shardNumber = createHash('sha256').update(relativeHtmlPath).digest()[0] % SEARCH_SHARD_COUNT;
  return shardNumber.toString(16).padStart(2, '0');
}

export function copyPublishedBundleSearchAssets(
  sharedAssetsDirectory: string,
  generatedAssetsDirectory: string
): void {
  const searchAssetsDirectory = path.join(
    generatedAssetsDirectory,
    CUSTOMIZATION_ASSETS_DIRECTORY,
    SEARCH_ASSETS_DIRECTORY
  );
  fs.mkdirSync(searchAssetsDirectory, { recursive: true });

  for (const assetName of ['search.js', 'search.css']) {
    fs.copyFileSync(
      path.join(sharedAssetsDirectory, assetName),
      path.join(searchAssetsDirectory, assetName)
    );
  }
}

function buildSearchIndexShards(
  generatedBundleDirectory: string,
  renderedHtmlByRelativePath?: ReadonlyMap<string, string>
): {
  documentCount: number;
  shardIds: string[];
  shards: Map<string, PublishedBundleSearchDocument[]>;
} {
  const documents = collectPublishedBundleSearchDocuments(
    generatedBundleDirectory,
    renderedHtmlByRelativePath
  );
  const shards = new Map<string, PublishedBundleSearchDocument[]>();

  for (const document of documents) {
    const shardId = searchShardId(document.p);
    const shardDocuments = shards.get(shardId) ?? [];
    shardDocuments.push(document);
    shards.set(shardId, shardDocuments);
  }

  return {
    documentCount: documents.length,
    shardIds: [...shards.keys()].sort(),
    shards,
  };
}

export function writePublishedBundleSearchIndex(
  generatedBundleDirectory: string,
  generatedAssetsDirectory: string,
  renderedHtmlByRelativePath?: ReadonlyMap<string, string>
): { documentCount: number; shardCount: number } {
  const { documentCount, shardIds, shards } = buildSearchIndexShards(
    generatedBundleDirectory,
    renderedHtmlByRelativePath
  );

  const indexDirectory = path.join(
    generatedAssetsDirectory,
    CUSTOMIZATION_ASSETS_DIRECTORY,
    SEARCH_ASSETS_DIRECTORY,
    SEARCH_INDEX_DIRECTORY
  );
  fs.rmSync(indexDirectory, { recursive: true, force: true });
  fs.mkdirSync(indexDirectory, { recursive: true });

  for (const shardId of shardIds) {
    const shardDocuments = shards.get(shardId)!;
    fs.writeFileSync(
      path.join(indexDirectory, `shard-${shardId}.js`),
      `window.__meadowSearchReceiveShard(${JSON.stringify(shardDocuments)});\n`,
      'utf8'
    );
  }

  fs.writeFileSync(
    path.join(indexDirectory, 'manifest.js'),
    `window.__meadowSearchReceiveManifest(${JSON.stringify({ version: 1, shards: shardIds })});\n`,
    'utf8'
  );

  return { documentCount, shardCount: shardIds.length };
}

export async function writePublishedBundleSearchIndexFromDocumentsAsync(
  generatedAssetsDirectory: string,
  documents: ReadonlyArray<PublishedBundleSearchDocument>,
  options?: { indexDirAlreadyClean?: boolean }
): Promise<{ documentCount: number; shardCount: number }> {
  const sortedDocuments = [...documents].sort((left, right) => left.p.localeCompare(right.p));
  const shards = new Map<string, PublishedBundleSearchDocument[]>();

  for (const document of sortedDocuments) {
    const shardId = searchShardId(document.p);
    const shardDocuments = shards.get(shardId) ?? [];
    shardDocuments.push(document);
    shards.set(shardId, shardDocuments);
  }

  const shardIds = [...shards.keys()].sort();
  const indexDirectory = path.join(
    generatedAssetsDirectory,
    CUSTOMIZATION_ASSETS_DIRECTORY,
    SEARCH_ASSETS_DIRECTORY,
    SEARCH_INDEX_DIRECTORY
  );
  if (!options?.indexDirAlreadyClean) {
    await fs.promises.rm(indexDirectory, { recursive: true, force: true });
  }
  await fs.promises.mkdir(indexDirectory, { recursive: true });

  const writes: Array<Promise<void>> = shardIds.map(shardId => {
    const shardDocuments = shards.get(shardId)!;
    return fs.promises.writeFile(
      path.join(indexDirectory, `shard-${shardId}.js`),
      `window.__meadowSearchReceiveShard(${JSON.stringify(shardDocuments)});\n`,
      'utf8'
    );
  });
  writes.push(
    fs.promises.writeFile(
      path.join(indexDirectory, 'manifest.js'),
      `window.__meadowSearchReceiveManifest(${JSON.stringify({ version: 1, shards: shardIds })});\n`,
      'utf8'
    )
  );
  await Promise.all(writes);

  return { documentCount: sortedDocuments.length, shardCount: shardIds.length };
}

export async function writePublishedBundleSearchIndexAsync(
  generatedBundleDirectory: string,
  generatedAssetsDirectory: string,
  renderedHtmlByRelativePath?: ReadonlyMap<string, string>,
  options?: { indexDirAlreadyClean?: boolean }
): Promise<{ documentCount: number; shardCount: number }> {
  const documents = collectPublishedBundleSearchDocuments(
    generatedBundleDirectory,
    renderedHtmlByRelativePath
  );
  return writePublishedBundleSearchIndexFromDocumentsAsync(
    generatedAssetsDirectory,
    documents,
    options
  );
}
