/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
/** Filter invariants ignore the independently shareable presentation of those results. */
export function reportFilterAddress(address: string): string {
  const url = new URL(address, 'http://localhost:5275');
  const selections = new Set(['view', 'area', 'subarea', 'uisubarea', 'doc', 'pressure', 'bundle', 'mode', 'surface', 'flag', 'sourcechange', 'sourcechangesubtype', 'mix', 'review', 'reviewSort']);
  for (const key of [...url.searchParams.keys()]) if (!selections.has(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.href;
}
