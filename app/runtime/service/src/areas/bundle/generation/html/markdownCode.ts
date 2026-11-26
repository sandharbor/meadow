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

// Finds the parts of a Markdown document that are code, so that the text
// passes which run before marked (wikilinks, tags, comments, emoji, block ids)
// and the backlink scan leave code exactly as written.
//
// Block code follows CommonMark:
// - A fence is three or more backticks or tildes, optionally inside block
//   quote markers. It closes on a line with the same character, at least as
//   many of them, and nothing else. An unclosed fence runs to the end.
// - An indented code block starts with four spaces or a tab after a blank
//   line, unless it continues a list item or footnote.
//
// Inline code is a backtick run closed by the next run of exactly the same
// length within the same paragraph. A run without a partner is literal text.
// Headings and table rows are single-line paragraphs; a list item starts a
// new one.
//
// Code nested inside list items and block quotes is approximated: fences are
// recognized at any indentation, and indented code is not looked for there.
//
// Obsidian syntax escaped with a backslash is kept verbatim the same way: an
// escaped wikilink or embed (`\[[Note]]`) and an escaped tag (`\#tag`). marked
// then shows the escaped character as text.
//
// The passes that render Obsidian and Markdown syntax as HTML also keep an
// HTML block as written, as CommonMark defines one, since neither marked nor
// Obsidian renders Markdown inside it: a `<div>` line, say, through the next
// blank line, or a `<pre>` through its `</pre>`. Other passes still read it,
// so a comment there is still removed and a link there still scrubbed. HTML
// blocks are recognized outside list items and block quotes.

export interface CodeRange {
  start: number;
  end: number;
  kind: 'block' | 'inline' | 'escaped' | 'html';
}

export interface CodeScanOptions {
  /** Also keep HTML blocks as written, for passes that render Markdown syntax. */
  htmlBlocks?: boolean;
}

const FENCE_OPEN = /^((?:[ \t]*>)*)[ \t]*(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^(?:[ \t]*>)*[ \t]*(`{3,}|~{3,})[ \t]*$/;
const LIST_ITEM = /^[ \t]{0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const FOOTNOTE_DEFINITION = /^\[\^[^\]]+\]:/;
const SINGLE_LINE_BLOCK = /^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|\|)/;

function isIndentedLine(line: string): boolean {
  const c0 = line.charCodeAt(0);
  return c0 === 9 || (c0 === 32 && line.startsWith('    '));
}

// CommonMark's HTML block start conditions 1-7, each with the line that ends
// the block, or null when it ends before the next blank line.
const BLOCK_TAG_NAMES = 'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';
const HTML_BLOCK_STARTS: { start: RegExp; end: RegExp | null; interruptsParagraph: boolean }[] = [
  { start: /^ {0,3}<(?:script|pre|style|textarea)(?:\s|>|$)/i, end: /<\/(?:script|pre|style|textarea)>/i, interruptsParagraph: true },
  { start: /^ {0,3}<!--/, end: /-->/, interruptsParagraph: true },
  { start: /^ {0,3}<\?/, end: /\?>/, interruptsParagraph: true },
  { start: /^ {0,3}<![A-Za-z]/, end: />/, interruptsParagraph: true },
  { start: /^ {0,3}<!\[CDATA\[/, end: /\]\]>/, interruptsParagraph: true },
  { start: new RegExp(`^ {0,3}</?(?:${BLOCK_TAG_NAMES})(?:\\s|/?>|$)`, 'i'), end: null, interruptsParagraph: true },
  {
    start: /^ {0,3}(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)\s*$/,
    end: null,
    interruptsParagraph: false,
  },
];

// The passes over a note each find its code again, often in unchanged text.
// One map for each kind of scan, keyed by the text itself.
const recentCodeRanges = { plain: new Map<string, readonly CodeRange[]>(), htmlBlocks: new Map<string, readonly CodeRange[]>() };
const MAX_RECENT_CODE_RANGES = 256;
const EMPTY_CODE_RANGES: readonly CodeRange[] = Object.freeze([]);

const HAS_HTML_LINE_START = /(?:^|\n) {0,3}</;
const HAS_INDENTED_LINE_START = /(?:^|\n)(?: {4}|\t)/;

export function findCodeRanges(markdown: string, options: CodeScanOptions = {}): readonly CodeRange[] {
  const htmlBlocks = Boolean(options.htmlBlocks);
  const hasBacktick = markdown.includes('`');
  const hasTildeFence = markdown.includes('~~~');
  const hasEscapedSyntax = markdown.includes('\\[[') || markdown.includes('\\#');
  const hasHtmlTrigger = htmlBlocks && markdown.includes('<') && HAS_HTML_LINE_START.test(markdown);
  const hasIndentedLine = (markdown.includes('\t') || markdown.includes('    ')) && HAS_INDENTED_LINE_START.test(markdown);

  if (!hasBacktick && !hasTildeFence && !hasHtmlTrigger && !hasIndentedLine) {
    if (!hasEscapedSyntax) {
      return EMPTY_CODE_RANGES;
    }
    const recent = htmlBlocks ? recentCodeRanges.htmlBlocks : recentCodeRanges.plain;
    let ranges = recent.get(markdown);
    if (!ranges) {
      ranges = Object.freeze(findEscapedSyntax(markdown, []));
      if (recent.size >= MAX_RECENT_CODE_RANGES) recent.delete(recent.keys().next().value!);
      recent.set(markdown, ranges);
    }
    return ranges;
  }

  const recent = htmlBlocks ? recentCodeRanges.htmlBlocks : recentCodeRanges.plain;
  let ranges = recent.get(markdown);
  if (!ranges) {
    ranges = Object.freeze(scanCodeRanges(markdown, {
      hasBacktick,
      hasTildeFence,
      hasEscapedSyntax,
      hasHtmlTrigger,
      hasIndentedLine,
    }));
    if (recent.size >= MAX_RECENT_CODE_RANGES) recent.delete(recent.keys().next().value!);
    recent.set(markdown, ranges);
  }
  return ranges;
}

function scanCodeRanges(
  markdown: string,
  hints: {
    hasBacktick: boolean;
    hasTildeFence: boolean;
    hasEscapedSyntax: boolean;
    hasHtmlTrigger: boolean;
    hasIndentedLine: boolean;
  }
): CodeRange[] {
  const ranges: CodeRange[] = [];
  const lines = markdown.split('\n');
  const lineStarts: number[] = new Array(lines.length);
  let offset = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    lineStarts[idx] = offset;
    offset += lines[idx].length + 1;
  }
  const lineEnd = (index: number) => lineStarts[index] + lines[index].length;

  let paragraphStart: number | null = null;
  let paragraphEnd = 0;
  const flushParagraph = () => {
    if (paragraphStart !== null) {
      if (hints.hasBacktick) {
        const inlineRanges = findInlineCode(markdown, paragraphStart, paragraphEnd);
        for (let k = 0; k < inlineRanges.length; k++) ranges.push(inlineRanges[k]);
      }
      paragraphStart = null;
    }
  };

  let previousBlank = true;
  let continuesContainer = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    const mayBeFence = (hints.hasBacktick && line.includes('```')) || (hints.hasTildeFence && line.includes('~~~'));
    const fence = mayBeFence ? FENCE_OPEN.exec(line) : null;
    if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
      flushParagraph();
      let close = i + 1;
      const fenceChar = fence[2][0];
      const fenceLen = fence[2].length;
      const minFence = fenceChar === '`' ? '```' : '~~~';
      while (close < lines.length) {
        if (lines[close].includes(minFence)) {
          const closing = FENCE_CLOSE.exec(lines[close]);
          if (closing && closing[1][0] === fenceChar && closing[1].length >= fenceLen) break;
        }
        close++;
      }
      const last = Math.min(close, lines.length - 1);
      ranges.push({ start: lineStarts[i], end: lineEnd(last), kind: 'block' });
      i = last + 1;
      previousBlank = false;
      continue;
    }

    if (line.length === 0 || line.trim() === '') {
      flushParagraph();
      previousBlank = true;
      i++;
      continue;
    }

    const indented = hints.hasIndentedLine && isIndentedLine(line);
    if (indented && previousBlank && !continuesContainer) {
      let last = i;
      for (let next = i + 1; next < lines.length; next++) {
        if (lines[next].length === 0 || lines[next].trim() === '') continue;
        if (!isIndentedLine(lines[next])) break;
        last = next;
      }
      ranges.push({ start: lineStarts[i], end: lineEnd(last), kind: 'block' });
      i = last + 1;
      previousBlank = false;
      continue;
    }

    const inContainer = continuesContainer && (indented || !previousBlank);
    let html: { start: RegExp; end: RegExp | null; interruptsParagraph: boolean } | undefined;
    if (hints.hasHtmlTrigger && !inContainer) {
      const lt = line.indexOf('<');
      if (lt >= 0 && lt <= 3) {
        for (let h = 0; h < HTML_BLOCK_STARTS.length; h++) {
          const kind = HTML_BLOCK_STARTS[h];
          if ((kind.interruptsParagraph || paragraphStart === null) && kind.start.test(line)) {
            html = kind;
            break;
          }
        }
      }
    }
    if (html) {
      flushParagraph();
      let last = i;
      if (html.end) {
        while (last < lines.length - 1 && !html.end.test(lines[last])) last++;
      } else {
        while (last + 1 < lines.length && lines[last + 1].trim() !== '') last++;
      }
      ranges.push({ start: lineStarts[i], end: lineEnd(last), kind: 'html' });
      i = last + 1;
      previousBlank = false;
      continuesContainer = false;
      continue;
    }

    if (hints.hasIndentedLine || hints.hasHtmlTrigger || hints.hasBacktick) {
      if (LIST_ITEM.test(line) || (line.charCodeAt(0) === 91 && FOOTNOTE_DEFINITION.test(line))) {
        continuesContainer = true;
        flushParagraph();
      } else if (!indented && previousBlank) {
        continuesContainer = false;
      }

      if (SINGLE_LINE_BLOCK.test(line)) {
        flushParagraph();
        if (hints.hasBacktick) {
          const inlineRanges = findInlineCode(markdown, lineStarts[i], lineEnd(i));
          for (let k = 0; k < inlineRanges.length; k++) ranges.push(inlineRanges[k]);
        }
      } else {
        paragraphStart ??= lineStarts[i];
        paragraphEnd = lineEnd(i);
      }
    }
    previousBlank = false;
    i++;
  }
  flushParagraph();

  if (hints.hasEscapedSyntax) {
    const escaped = findEscapedSyntax(markdown, ranges);
    if (escaped.length > 0) {
      for (let k = 0; k < escaped.length; k++) ranges.push(escaped[k]);
      ranges.sort((a, b) => a.start - b.start);
    }
  }

  return ranges;
}

/** `\[[Note]]` and `\#tag` outside code, where the backslash is not itself escaped. */
function findEscapedSyntax(markdown: string, code: CodeRange[]): CodeRange[] {
  const ranges: CodeRange[] = [];
  let codeIdx = 0;
  for (const match of markdown.matchAll(/\\(?:\[\[.*?\]\]|#)/g)) {
    const start = match.index;
    let backslashes = 0;
    for (let i = start - 1; i >= 0 && markdown.charCodeAt(i) === 92; i--) backslashes++;
    if (backslashes % 2 === 1) continue;
    while (codeIdx < code.length && code[codeIdx].end <= start) codeIdx++;
    if (codeIdx < code.length && start >= code[codeIdx].start) continue;
    ranges.push({ start, end: start + match[0].length, kind: 'escaped' });
  }
  return ranges;
}

function findInlineCode(markdown: string, start: number, end: number): CodeRange[] {
  let pos = markdown.indexOf('`', start);
  if (pos < 0 || pos >= end) return [];

  const runs: { start: number; length: number }[] = [];
  while (pos >= 0 && pos < end) {
    let runEnd = pos + 1;
    while (runEnd < end && markdown.charCodeAt(runEnd) === 96) runEnd++;
    let runStart = pos;
    let backslashes = 0;
    for (let b = pos - 1; b >= start && markdown.charCodeAt(b) === 92; b--) backslashes++;
    if (backslashes % 2 === 1) runStart++; // an escaped backtick is literal
    if (runEnd > runStart) runs.push({ start: runStart, length: runEnd - runStart });
    pos = markdown.indexOf('`', runEnd);
  }

  if (runs.length < 2) return [];

  const ranges: CodeRange[] = [];
  let r = 0;
  while (r < runs.length) {
    const opening = runs[r];
    let closing = -1;
    for (let j = r + 1; j < runs.length; j++) {
      if (runs[j].length === opening.length) {
        closing = j;
        break;
      }
    }
    if (closing < 0) {
      r++;
      continue;
    }
    ranges.push({ start: opening.start, end: runs[closing].start + runs[closing].length, kind: 'inline' });
    r = closing + 1;
  }
  return ranges;
}

/** Applies `replace` to each stretch of text outside code (and escaped syntax), which is kept verbatim. */
export function mapOutsideCode(markdown: string, replace: (text: string) => string, options: CodeScanOptions = {}): string {
  const ranges = findCodeRanges(markdown, options);
  if (ranges.length === 0) return replace(markdown);
  let out = '';
  let cursor = 0;
  for (const range of ranges) {
    out += replace(markdown.slice(cursor, range.start)) + markdown.slice(range.start, range.end);
    cursor = range.end;
  }
  return out + replace(markdown.slice(cursor));
}

/**
 * Returns the text with every code character (and escaped syntax) replaced by
 * a space, newlines kept, so link and tag scanners can search it without
 * finding code, and offsets still line up with the original.
 */
export function blankOutCode(markdown: string, options: CodeScanOptions = {}): string {
  const ranges = findCodeRanges(markdown, options);
  if (ranges.length === 0) return markdown;
  let out = '';
  let cursor = 0;
  for (const range of ranges) {
    out += markdown.slice(cursor, range.start) + markdown.slice(range.start, range.end).replace(/[^\n]/g, ' ');
    cursor = range.end;
  }
  return out + markdown.slice(cursor);
}
