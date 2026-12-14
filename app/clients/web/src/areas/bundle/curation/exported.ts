/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

/**
 * This area's deliberately narrow public interface.
 *
 * Prefer durable data produced by one area and consumed by the next.
 * Keep cross-area calls few and purposeful. Preserve the usual flow:
 * sourcing → curation → placement → generation → review → sharing.
 *
 * Export capabilities and contracts, not implementation conveniences.
 */

export { CurationEditor as AppShellComponentBundleNodeTabs } from './editorFacade.js';
export { useFilterState as useAppShellStateFilterState } from './editorFacade.js';
export { createUntrackedNodeSelector as appShellQueryCreateUntrackedNodeSelector } from './editorFacade.js';
