/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { describe, expect, it } from 'vitest';
import { selectedConceptImplementation } from './conceptImplementationSelection.ts';

describe('selectedConceptImplementation', () => {
  it('names the implementation by file, line and role only', () => {
    const address = new URLSearchParams({ file: 'runtime/a.ts', line: '12', role: 'capture' });
    expect(selectedConceptImplementation(address)).toBe('file=runtime%2Fa.ts&line=12&role=capture');
  });

  it('stays the same while view state in the address changes', () => {
    // Showing the source scrolls the page, and the scroll position is kept in
    // the address. That must not count as choosing a different implementation.
    const before = new URLSearchParams({ file: 'runtime/a.ts', line: '12', role: 'capture', run: 'r1' });
    const after = new URLSearchParams({ run: 'r1', scroll: '{"main":[0,480]}', role: 'capture', callouts: 't', line: '12', file: 'runtime/a.ts' });
    expect(selectedConceptImplementation(after)).toBe(selectedConceptImplementation(before));
  });

  it('selects nothing when no implementation is named', () => {
    expect(selectedConceptImplementation(new URLSearchParams({ run: 'r1', scroll: '{}' }))).toBe('');
  });
});
