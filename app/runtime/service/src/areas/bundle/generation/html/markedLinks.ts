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

// The link renderer shared by page and transclusion rendering. External links
// open in a new tab; the link text is rendered as Markdown like any other
// inline content, so `[**bold**](…)` and image badges render correctly.
//
// While a page renders, links and images are first offered to that page's
// internal link renderer, which points links to other notes at their
// generated pages. marked has already resolved reference-style links, titles
// and angle brackets by then, so every standard form of link is handled.

import { Marked, type Links, type MarkedExtension, type Token } from 'marked';
import { altTextAndSize, escapeHtmlAttribute, imageSizeStyle } from './shared.js';
import { blankOutCode } from './markdownCode.js';

/** Renders an internal link or image as HTML, or returns null to render it as written. */
export type InternalLinkRenderer = (link: { href: string; title?: string | null; textHtml: string; isImage: boolean }) => string | null;

let renderInternalLink: InternalLinkRenderer | undefined;

const ATTRIBUTE_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * A link's ` title="…"` attribute, or nothing without a title. marked leaves
 * character references in a title as written (`&ouml;`), so they are kept
 * rather than escaped again, as marked's own renderer does.
 */
export function titleAttribute(title: string | null | undefined): string {
  if (!title) return '';
  const escaped = title.replace(/[<>"']|&(?!(?:#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g, character => ATTRIBUTE_ESCAPES[character]);
  return ` title="${escaped}"`;
}

/** A link destination percent-encoded for an attribute, as marked writes one, or null if it cannot be. */
export function encodedDestination(href: string): string | null {
  try {
    return encodeURI(href).replace(/%25/g, '%');
  } catch {
    return null;
  }
}

/** Runs a render of a page's Markdown, during which links are offered to `renderer` first. */
export function withInternalLinks<T>(renderer: InternalLinkRenderer, render: () => T): T {
  const outer = renderInternalLink;
  renderInternalLink = renderer;
  try {
    return render();
  } finally {
    renderInternalLink = outer;
  }
}

export const markdownLinks: MarkedExtension = {
  renderer: {
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      const internal = renderInternalLink?.({ href, title, textHtml: text, isImage: false });
      if (internal != null) {
        return internal;
      }
      const destination = encodedDestination(href);
      if (destination === null) return text;
      const isExternal = href.startsWith('http://') || href.startsWith('https://');
      const externalAttrs = isExternal ? ' rel="noreferrer noopener" target="_blank"' : '';
      return `<a href="${destination}"${titleAttribute(title)}${externalAttrs}>${text}</a>`;
    },
    image({ href, title, text }) {
      const internal = renderInternalLink?.({ href, title, textHtml: text, isImage: true });
      if (internal != null) return internal;
      // Obsidian writes an image's size where its alt text goes: ![250](url), ![alt|250](url).
      const { alt, size } = altTextAndSize(text);
      if (!size) return false;
      const destination = encodedDestination(href);
      if (destination === null) return false;
      return `<img src="${destination}" alt="${escapeHtmlAttribute(alt)}"${imageSizeStyle(size)}${titleAttribute(title)}>`;
    }
  }
};

/**
 * A link or image whose destination has a space and no quote (a quote would
 * start a title): not a Markdown link to marked, but Obsidian accepts it, as
 * in `[text](my page.md)`. Groups: `!` for an image, the text, the destination.
 */
export const SPACED_DESTINATION_LINK = /(!?)\[([^\]]+)\]\(([^)<>"'\n]*\s[^)<>"'\n]*)\)/g;

// Links are found with a plain marked instance of their own: the page
// renderer's extensions keep per-document state (footnote numbering, for one)
// that scanning must not disturb, and none of them change what a link is.
const linkScanner = new Marked({ gfm: true });
const MAY_HAVE_BARE_URL = /:\/\/|www\.|@/i;

function hasAnyDefinitions(definitions: Links): boolean {
  for (const _ in definitions) return true;
  return false;
}

/** The page's `[label]: destination` definitions, for markdownLinkDestinations. */
export function referenceDefinitions(markdown: string): Links {
  if (!markdown.includes(']:')) return {};
  return linkScanner.lexer(markdown).links;
}

/**
 * Markdown for `definitions`, to append to an excerpt of a page so its
 * reference-style links still resolve. Definitions render as nothing.
 */
export function referenceDefinitionMarkdown(definitions: Links): string {
  return Object.entries(definitions)
    .map(([label, { href, title }]) => `\n\n[${label}]: <${href}>${title ? ` "${title.replace(/"/g, '\\"')}"` : ''}`)
    .join('');
}

/**
 * The destinations of the links in `markdown` (not wikilinks), ignoring code.
 * Links are found as marked parses them, so reference-style links, titles and
 * angle brackets are included; `definitions` supplies reference definitions
 * written elsewhere on the page. Obsidian also accepts destinations with
 * unescaped spaces, which are not Markdown links, so those are found as text.
 */
export function markdownLinkDestinations(markdown: string, definitions: Links = {}): string[] {
  const hasInline = markdown.includes('](');
  const hasRef = markdown.includes('[') && (hasAnyDefinitions(definitions) || markdown.includes(']:'));
  if (!hasInline && !hasRef && !markdown.includes('<') && !MAY_HAVE_BARE_URL.test(markdown)) {
    return [];
  }

  const destinations: string[] = [];
  const lexer = new linkScanner.Lexer(linkScanner.defaults);
  Object.assign(lexer.tokens.links, definitions);
  collectLinkDestinations(lexer.lex(markdown), destinations);
  if (hasInline) {
    for (const match of blankOutCode(markdown).matchAll(SPACED_DESTINATION_LINK)) {
      if (!match[1]) destinations.push(match[3].trim());
    }
  }
  return destinations;
}

/**
 * The file name stems of the internal links in `markdown`: `my page` for
 * `[x](./dir/my%20page.md#heading)`. External and anchor-only links are skipped.
 */
export function markdownLinkStems(markdown: string, definitions: Links = {}): string[] {
  const stems: string[] = [];
  for (const href of markdownLinkDestinations(markdown, definitions)) {
    if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('#')) continue;
    const filename = decodePercentEncoding(href.split('#')[0].split('/').pop() ?? '');
    const stem = filename.replace(/\.[^.]+$/, '');
    if (stem && !stems.includes(stem)) stems.push(stem);
  }
  return stems;
}

/** `my%20page.md` as `my page.md`; text that is not valid percent-encoding is kept as is. */
function decodePercentEncoding(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function collectLinkDestinations(tokens: Token[], destinations: string[]): void {
  for (const token of tokens) {
    // `[^1]` is a footnote reference, even where it matches a definition.
    if (token.type === 'link' && !token.raw.startsWith('[^')) destinations.push(token.href);
    if ('tokens' in token && token.tokens) collectLinkDestinations(token.tokens, destinations);
    if (token.type === 'list') {
      for (const item of token.items) collectLinkDestinations(item.tokens, destinations);
    }
    if (token.type === 'table') {
      for (const cell of token.header) collectLinkDestinations(cell.tokens, destinations);
      for (const row of token.rows) {
        for (const cell of row) collectLinkDestinations(cell.tokens, destinations);
      }
    }
  }
}
