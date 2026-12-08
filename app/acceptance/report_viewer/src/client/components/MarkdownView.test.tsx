/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import MarkdownView, { markdownPlainText, safeHref } from './MarkdownView';

test('only absolute web and mail links are followed', () => {
  expect(safeHref('https://example.com/a')).toBe('https://example.com/a');
  expect(safeHref('mailto:team@example.com')).toBe('mailto:team@example.com');
  for (const href of ['javascript:alert(1)', 'data:text/html,hi', '/change-sets', 'relative/page', 'vbscript:x']) expect(safeHref(href)).toBeNull();
});

test('raw HTML renders as literal text and unsafe links lose their href', () => {
  const html = renderToStaticMarkup(<MarkdownView markdown={'Hello <script>alert(1)</script> [bad](javascript:alert(1)) [good](https://example.com)\n\n<img src=x onerror=alert(1)>'} anchorPrefix="cs" />);
  expect(html).not.toMatch(/<script|<img|javascript:/);
  expect(html).toContain('&lt;script&gt;');
  expect(html).toContain('<a href="https://example.com/" target="_blank" rel="noreferrer noopener"');
  expect(html).toContain('data-view-id="cs:0"');
  expect(html).toContain('data-view-id="cs:1"');
});

test('common Markdown structure is preserved', () => {
  const html = renderToStaticMarkup(<MarkdownView markdown={'# Why\n\n- **bold** item\n- `code`\n\n1. first\n\n> quoted'} />);
  expect(html).toMatch(/<h2[^>]*>Why<\/h2>/);
  expect(html).toMatch(/<ul[^>]*><li><strong>bold<\/strong> item<\/li><li><code[^>]*>code<\/code><\/li><\/ul>/);
  expect(html).toMatch(/<ol[^>]*><li>first<\/li><\/ol>/);
  expect(html).toMatch(/<blockquote[^>]*><p[^>]*>quoted<\/p><\/blockquote>/);
});

test('previews read as plain text without Markdown syntax or link targets', () => {
  expect(markdownPlainText('## Why\n\nThe assertion now **names its status**.\n\n- Updated `canonical`\n- See [the plan](https://example.com/plan)'))
    .toBe('Why — The assertion now names its status. — Updated canonical · See the plan');
});
