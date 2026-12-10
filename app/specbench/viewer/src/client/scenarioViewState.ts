/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
export interface ViewCodec<T> { parse: (value: string) => T | undefined; format: (value: T) => string }
export const textView: ViewCodec<string> = { parse: value => value, format: value => value };
export const nullableTextView: ViewCodec<string | null> = { parse: value => value || null, format: value => value ?? '' };
export const booleanView: ViewCodec<boolean> = { parse: value => value === '1' ? true : value === '0' ? false : undefined, format: value => value ? '1' : '0' };
export const numberView: ViewCodec<number> = { parse: value => value.trim() && Number.isFinite(Number(value)) ? Number(value) : undefined, format: String };
export function enumView<T extends string>(values: readonly T[]): ViewCodec<T> {
  return { parse: value => values.includes(value as T) ? value as T : undefined, format: value => value };
}
export function setView<T extends string>(values: readonly T[]): ViewCodec<Set<T>> {
  return { parse: raw => {
    if (raw === 'all') return new Set(values);
    if (raw === 'none') return new Set();
    const selected = raw.split(',');
    return selected.every(value => values.includes(value as T)) ? new Set(selected as T[]) : undefined;
  }, format: value => value.size === 0 ? 'none' : values.every(key => value.has(key)) ? 'all' : values.filter(key => value.has(key)).join(',') };
}
export function jsonView<T>(valid: (value: unknown) => boolean): ViewCodec<T> {
  return { parse: value => { try { const parsed: unknown = JSON.parse(value); return valid(parsed) ? parsed as T : undefined; } catch { return undefined; } }, format: JSON.stringify };
}
export const booleanRecordView = jsonView<Record<string, boolean>>(value => Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(v => typeof v === 'boolean')));

/** Hash exports keep their page query inside the hash; ordinary viewers use search. */
export function viewQuery(address: string): URLSearchParams {
  const url = new URL(address);
  return url.hash.startsWith('#/') ? new URL(url.hash.slice(1), url.origin).searchParams : url.searchParams;
}
export function withViewQuery(address: string, params: URLSearchParams): string {
  const url = new URL(address);
  if (url.hash.startsWith('#/')) {
    const route = new URL(url.hash.slice(1), url.origin); route.search = params.toString();
    url.hash = route.pathname + route.search;
  } else url.search = params.toString();
  return url.href;
}

export interface ReportCallout { element: string; content: string; view?: string; page?: string }
/** The annotation list stays outside each snapshot, avoiding recursive URL growth. */
export function captureCalloutView(address: string): string {
  const query = viewQuery(address); query.delete('callouts'); query.delete('callout'); return query.toString();
}
/** Replace the whole view, including omitted defaults, while retaining the tour. */
export function restoreCalloutView(query: URLSearchParams, callout: ReportCallout): void {
  if (callout.view === undefined) return; // Earlier links did not capture per-callout views.
  const saved = new URLSearchParams(callout.view);
  saved.delete('callouts'); saved.delete('callout');
  for (const key of ['callouts', 'callout']) for (const value of query.getAll(key)) saved.append(key, value);
  for (const key of [...query.keys()]) query.delete(key);
  saved.forEach((value, key) => query.append(key, value));
}
export const calloutsView = jsonView<ReportCallout[]>(value => Array.isArray(value) && value.length <= 50 && value.every(item =>
  item && typeof item.element === 'string' && item.element.length > 0 && item.element.length <= 2000 && typeof item.content === 'string' && item.content.length > 0 && item.content.length <= 4000 && (item.view === undefined || typeof item.view === 'string' && item.view.length <= 100000) && (item.page === undefined || typeof item.page === 'string' && /^\/(?!\/)[^?#]*$/.test(item.page) && item.page.length <= 2000)));
