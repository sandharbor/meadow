/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import path from 'node:path';
import { commitChangesNative } from '../../../../shared/utils/configDirectory/gitUtils/gitStatusUtils.js';
import { getConfigDirectory } from '../../../../shared/bundle-config/bundleConfigPaths.js';
import { bundleSources } from '../../../../../../../shared_code/utils/bundleSourceUtils.js';
import { rememberedOffer } from '../../../../shared/source-acquisition/bundleVersionOffers.js';
import { loadBundleConfig, saveBundleConfig } from '../../../../shared/utils/bundleConfigUtils.js';
import { refreshImportedSources } from '../../../../shared/source-acquisition/importedSources.js';
import { loadSourceBundleConfig, SourcingError, withSourcingLock } from '../../../../shared/source-snapshot/sourceSnapshots.js';

/**
 * Re-acquires imported Meadow bundles before an explicit refresh scans them.
 * Replacement holds the sourcing lock, so no capture reads a half-replaced copy.
 */
export async function refreshBundleImportedSources(bundleDirectory: string, choices?: unknown) {
  const sources = bundleSources(loadSourceBundleConfig(bundleDirectory));
  try {
    return await refreshImportedSources(sources, action => withSourcingLock(bundleDirectory, action), choices, async (source, input) => {
      const config = loadBundleConfig(bundleDirectory);
      const current = config.sources?.find(item => item.id === source.id)?.acquisition;
      if (!current || current.importId !== source.acquisition?.importId || current.input !== source.acquisition.input) {
        throw new Error('Source settings changed during refresh. Try again.');
      }
      current.input = input;
      saveBundleConfig(bundleDirectory, config);
      try {
        await commitChangesNative([path.join(bundleDirectory, 'config')], 'update imported Meadow bundle location', { configDir: getConfigDirectory() });
      } catch (error) {
        current.input = source.acquisition.input;
        saveBundleConfig(bundleDirectory, config);
        throw error;
      }
    });
  } catch (error) {
    throw new SourcingError(error instanceof Error ? error.message : String(error), 502, 'imported-source-refresh');
  }
}

export function importedSourceStatus(bundleDirectory: string) {
  const sources = bundleSources(loadSourceBundleConfig(bundleDirectory)).filter(source => source.acquisition);
  if (!sources.length) return {};
  const availableVersions = sources.flatMap(source => {
    const { importId, input } = source.acquisition!;
    const offer = rememberedOffer(importId, input);
    return offer ? [offer] : [];
  });
  return { importedSources: true, availableVersions };
}
