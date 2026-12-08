/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { Fragment, useMemo, type ReactNode } from 'react';
import { marked, type Token, type Tokens } from 'marked';

/** Only ordinary web and mail links are followed; anything else renders as plain text. */
export function safeHref(href: string): string | null {
  try {
    const url = new URL(href, 'https://meadow.invalid/');
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) && !href.startsWith('/') && url.host !== 'meadow.invalid' ? url.href : null;
  } catch { return null; }
}

function inline(tokens: Token[] | undefined, key = ''): ReactNode {
  return tokens?.map((token, index) => {
    const id = `${key}${index}`;
    switch (token.type) {
      case 'strong': return <strong key={id}>{inline((token as Tokens.Strong).tokens, id + '.')}</strong>;
      case 'em': return <em key={id}>{inline((token as Tokens.Em).tokens, id + '.')}</em>;
      case 'del': return <del key={id}>{inline((token as Tokens.Del).tokens, id + '.')}</del>;
      case 'codespan': return <code key={id} className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[0.9em]">{(token as Tokens.Codespan).text}</code>;
      case 'br': return <br key={id} />;
      case 'link': {
        const link = token as Tokens.Link, href = safeHref(link.href);
        return href ? <a key={id} href={href} target="_blank" rel="noreferrer noopener" className="text-brand-600 underline">{inline(link.tokens, id + '.')}</a>
          : <Fragment key={id}>{inline(link.tokens, id + '.')}</Fragment>;
      }
      case 'image': return <Fragment key={id}>{(token as Tokens.Image).text}</Fragment>;
      case 'text': { const text = token as Tokens.Text; return text.tokens ? <Fragment key={id}>{inline(text.tokens, id + '.')}</Fragment> : <Fragment key={id}>{text.text}</Fragment>; }
      case 'escape': return <Fragment key={id}>{(token as Tokens.Escape).text}</Fragment>;
      // Raw HTML is shown as its literal text and never interpreted.
      default: return <Fragment key={id}>{'raw' in token ? token.raw : ''}</Fragment>;
    }
  });
}

function block(token: Token, key: string, anchor?: string): ReactNode {
  const view = anchor ? { 'data-view-id': anchor } : {};
  switch (token.type) {
    case 'heading': {
      const heading = token as Tokens.Heading;
      const size = ['text-xl', 'text-lg', 'text-base', 'text-sm', 'text-sm', 'text-sm'][heading.depth - 1];
      const Tag = `h${Math.min(6, heading.depth + 1)}` as 'h2';
      return <Tag key={key} {...view} className={`mb-2 mt-4 font-semibold first:mt-0 ${size}`}>{inline(heading.tokens)}</Tag>;
    }
    case 'paragraph': return <p key={key} {...view} className="my-2">{inline((token as Tokens.Paragraph).tokens)}</p>;
    case 'list': {
      const list = token as Tokens.List;
      const items = list.items.map((item, index) => <li key={index}>{item.task && <input type="checkbox" disabled checked={item.checked} className="mr-1.5 align-middle" />}
        {item.tokens.map((child, childIndex) => child.type === 'text' ? <Fragment key={childIndex}>{inline((child as Tokens.Text).tokens ?? [child])}</Fragment> : block(child, `${key}.${index}.${childIndex}`))}</li>);
      return list.ordered ? <ol key={key} {...view} start={typeof list.start === 'number' ? list.start : undefined} className="my-2 list-decimal space-y-1 pl-6">{items}</ol>
        : <ul key={key} {...view} className="my-2 list-disc space-y-1 pl-6">{items}</ul>;
    }
    case 'code': return <pre key={key} {...view} className="my-2 overflow-auto rounded border bg-neutral-50 p-3 font-mono text-xs"><code>{(token as Tokens.Code).text}</code></pre>;
    case 'blockquote': return <blockquote key={key} {...view} className="my-2 border-l-2 border-neutral-300 pl-3 text-neutral-600">{(token as Tokens.Blockquote).tokens.map((child, index) => block(child, `${key}.${index}`))}</blockquote>;
    case 'hr': return <hr key={key} {...view} className="my-4" />;
    case 'space': return null;
    case 'table': {
      const table = token as Tokens.Table;
      return <div key={key} {...view} className="my-2 overflow-auto"><table className="text-left text-sm">
        <thead><tr>{table.header.map((cell, index) => <th key={index} className="border-b px-2 py-1 font-semibold">{inline(cell.tokens)}</th>)}</tr></thead>
        <tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex} className="border-b px-2 py-1">{inline(cell.tokens)}</td>)}</tr>)}</tbody>
      </table></div>;
    }
    default: return <p key={key} {...view} className="my-2 whitespace-pre-wrap">{'raw' in token ? token.raw : ''}</p>;
  }
}

/** A one-line plain-text summary of Markdown, for previews: link labels without targets, no markup. */
export function markdownPlainText(markdown: string): string {
  const text = (tokens: Token[] | undefined): string => (tokens ?? []).map(token => {
    if ('tokens' in token && token.tokens) return text(token.tokens as Token[]);
    if (token.type === 'list') return (token as Tokens.List).items.map(item => text(item.tokens)).join(' · ');
    if (token.type === 'image') return (token as Tokens.Image).text;
    return 'text' in token && typeof token.text === 'string' ? token.text : '';
  }).join('').replace(/\s+/g, ' ');
  return marked.lexer(markdown, { gfm: true }).map(token => text([token]).trim()).filter(Boolean).join(' — ');
}

/** Author-written Markdown, rendered from tokens without raw HTML. Top-level blocks are callout targets under `anchorPrefix`. */
export default function MarkdownView({ markdown, anchorPrefix, className = '' }: { markdown: string; anchorPrefix?: string; className?: string }) {
  const tokens = useMemo(() => marked.lexer(markdown, { gfm: true }), [markdown]);
  let index = 0;
  return <div className={`text-sm leading-relaxed text-neutral-800 [overflow-wrap:anywhere] ${className}`}>
    {tokens.map((token, position) => token.type === 'space' ? null : block(token, String(position), anchorPrefix ? `${anchorPrefix}:${index++}` : undefined))}
  </div>;
}
