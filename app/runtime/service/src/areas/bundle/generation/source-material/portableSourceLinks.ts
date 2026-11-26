/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import path from 'node:path';
import type { LinkResolvedInfo } from '../../../../../../../contracts/types/shared/bundle-graph/IBundleNode.js';
import { encodePathForUrl } from '../../../../../../../shared_code/utils/urlUtils.js';
import { replaceOutsideCode } from '../html/markdown.js';

export function exportedSourcePath(target: string): string {
  const relative = target.replace(/^\//, '');
  return relative.endsWith('.excalidraw') ? `${relative}.md` : relative;
}

/**
 * URL links in downloadable material address files, including format-specific
 * renames. With `only`, just the links it accepts are rewritten.
 */
export function rewriteResolvedSourceUrls(content: string, sourceOutputPath: string, resolutions: Record<string, LinkResolvedInfo> | undefined,
  outputPathForSource: (source: string) => string | undefined = source => source, rootRelative = false,
  only: (url: string, target: string) => boolean = () => true): string {
  if (!resolutions || Object.keys(resolutions).length === 0) {
    return content;
  }
  const rewrite = (url: string) => {
    const target = resolutions[url]?.link_resolved_target_path;
    if (!target || !only(url, target)) return undefined;
    const output = outputPathForSource(exportedSourcePath(target));
    if (!output) return undefined;
    const relative = rootRelative ? `/${output}` : path.posix.relative(path.posix.dirname(sourceOutputPath), output);
    return `${encodePathForUrl(relative)}${url.match(/[?#].*$/)?.[0] ?? ''}`;
  };
  let result = replaceOutsideCode(content, /(!?)\[([^\]]+)\]\(([^)]+)\)/g,
    (match: string, embed: string, label: string, url: string) => {
      const target = rewrite(url);
      return target ? `${embed}[${label}](${target})` : match;
    });
  result = replaceOutsideCode(result, /\b(href|src)(\s*=\s*)(["'])(.*?)\3/gi,
    (match: string, attribute: string, assignment: string, quote: string, url: string) => {
      const target = rewrite(url);
      return target ? `${attribute}${assignment}${quote}${target}${quote}` : match;
    });
  return result;
}

/**
 * Whether Obsidian finds a Markdown link's file with its lookup (as Linkrange
 * does) rather than at the path written, read from the linking file, as other
 * Markdown readers read it. A `./`, `../`, or `/` path reads the same anywhere.
 */
export function reliesOnObsidianLookup(url: string, sourcePath: string, target: string): boolean {
  if (/^(?:\.\.?\/|\/)/.test(url)) return false;
  const writtenPath = url.replace(/[?#].*$/, '');
  let decoded = writtenPath;
  try {
    decoded = decodeURIComponent(writtenPath);
  } catch {
    // A malformed escape is read as written.
  }
  return path.posix.normalize(path.posix.join(path.posix.dirname(sourcePath), decoded)) !== exportedSourcePath(target);
}

/**
 * Markdown links that rely on Obsidian's lookup, rewritten to their file's path
 * so that any reader finds it. Every other link is left as written.
 */
export function rewriteObsidianLookupLinks(content: string, sourcePath: string, sourceOutputPath: string,
  resolutions: Record<string, LinkResolvedInfo> | undefined,
  outputPathForSource: (source: string) => string | undefined = source => source, rootRelative = false): string {
  return rewriteResolvedSourceUrls(content, sourceOutputPath, resolutions, outputPathForSource, rootRelative,
    (url, target) => reliesOnObsidianLookup(url, sourcePath, target));
}

/** Obsidian exports use unambiguous paths within the downloaded vault. */
export function rewritePortableSourceWikilinks(content: string, resolutions?: Record<string, LinkResolvedInfo>): string {
  if (!resolutions || Object.keys(resolutions).length === 0 || !content.includes('[[')) {
    return content;
  }
  return replaceOutsideCode(content, /(!?)\[\[(.*?)\]\]/g, (match: string, embed: string, text: string) => {
    const target = resolutions[text]?.link_resolved_target_path;
    if (!target) return match;
    let suffix = text.search(/[#^|]/);
    if (suffix > 0 && text[suffix - 1] === '\\') suffix--;
    return `${embed}[[${exportedSourcePath(target)}${suffix < 0 ? '' : text.slice(suffix)}]]`;
  });
}
