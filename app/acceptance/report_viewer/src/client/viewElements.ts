/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
/** Semantic anchors first; a structural path is the fallback within this viewer version. */
export function elementReference(element: Element): string {
  const candidates: string[] = [];
  for (const name of ['data-view-id', 'data-testid', 'data-source-line', 'data-file-path', 'aria-label', 'id']) {
    const value = element.getAttribute(name);
    if (!value) continue;
    const anchor = `[${name}=${JSON.stringify(value)}]`;
    const pane = element.closest('[data-testid]');
    if (pane && pane !== element) candidates.push(`[data-testid=${JSON.stringify(pane.getAttribute('data-testid'))}] ${anchor}`);
    candidates.push(anchor);
  }
  for (const selector of candidates) if (document.querySelectorAll(selector).length === 1) return selector;
  if (element === document.body) return 'body';
  const parent = element.parentElement;
  if (!parent) return 'html';
  const siblings = [...parent.children].filter(child => child.tagName === element.tagName);
  return `${elementReference(parent)} > ${element.tagName.toLowerCase()}:nth-of-type(${siblings.indexOf(element) + 1})`;
}
export function findViewElement(reference: string): HTMLElement | null {
  try { const element = document.querySelector(reference); return element instanceof HTMLElement ? element : null; } catch { return null; }
}
