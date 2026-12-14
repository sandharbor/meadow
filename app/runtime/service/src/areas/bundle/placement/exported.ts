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

export { planBundleRoutes as generationQueryPlacementPlan } from './bundleRoutePlanner.js';
export { normalizePageTitle as generationQueryNormalizedPageTitle } from './normalizePageTitle.js';
