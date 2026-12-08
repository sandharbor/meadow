/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { bundleSources } from '../../../../../../../shared_code/utils/bundleSourceUtils.js';
import { refreshImportedSources } from '../../../../shared/source-acquisition/importedSources.js';
import { loadSourceBundleConfig, SourcingError, withSourcingLock } from '../../../../shared/source-snapshot/sourceSnapshots.js';

/**
 * Re-acquires imported Meadow bundles before an explicit refresh scans them.
 * Replacement holds the sourcing lock, so no capture reads a half-replaced copy.
 */
export async function refreshBundleImportedSources(bundleDirectory: string): Promise<void> {
  const sources = bundleSources(loadSourceBundleConfig(bundleDirectory));
  try {
    await refreshImportedSources(sources, action => withSourcingLock(bundleDirectory, () => Promise.resolve(action())));
  } catch (error) {
    throw new SourcingError(error instanceof Error ? error.message : String(error), 502, 'imported-source-refresh');
  }
}

export function bundleHasImportedSources(bundleDirectory: string): boolean {
  return bundleSources(loadSourceBundleConfig(bundleDirectory)).some(source => source.acquisition);
}
