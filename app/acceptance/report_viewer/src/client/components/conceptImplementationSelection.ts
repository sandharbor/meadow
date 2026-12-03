/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

const implementationKeys = ['file', 'line', 'role'] as const;

/**
 * The implementation a concept page shows, read from its address. The address
 * also carries view state such as scroll positions and tours, which changes
 * while the source is on screen and must not reopen it.
 */
export function selectedConceptImplementation(address: URLSearchParams): string {
  const selected = new URLSearchParams();
  for (const key of implementationKeys) {
    const value = address.get(key);
    if (value !== null) selected.set(key, value);
  }
  return selected.toString();
}
