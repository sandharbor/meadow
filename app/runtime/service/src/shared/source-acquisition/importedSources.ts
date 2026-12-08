/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import type { BundleSource } from '../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import { acquireMeadowBundle, managedImportDirectory, MeadowBundleAcquisitionError } from './meadowBundleAcquisition.js';

const STAGE_LABELS: Record<MeadowBundleAcquisitionError['stage'], string> = {
  locating: 'locating the bundle', downloading: 'downloading', reading: 'reading the local archive', extracting: 'extracting', preparing: 'preparing sources',
};

function realpath(directory: string): string {
  try { return fs.realpathSync(directory); } catch { return directory; }
}

/** Imported sources keep their managed directory; only refresh changes its contents. */
export function validateImportedSources(sources: readonly BundleSource[], previous: readonly BundleSource[] = []): void {
  const importIds = new Set<string>();
  for (const source of sources) {
    const before = previous.find(item => item.id === source.id);
    if (!source.acquisition) {
      if (before?.acquisition) throw new Error(`${source.name} is an imported Meadow bundle; remove it and add a local source instead of changing its directory.`);
      continue;
    }
    const { acquisition } = source;
    if (acquisition.kind !== 'meadow-bundle' || typeof acquisition.input !== 'string' || !acquisition.input.trim()) throw new Error(`Enter the Meadow bundle URL or path for ${source.name}.`);
    if (importIds.has(acquisition.importId)) throw new Error('The same imported Meadow bundle copy is registered twice.');
    importIds.add(acquisition.importId);
    if (before?.acquisition && before.acquisition.importId !== acquisition.importId) throw new Error(`${source.name} must keep its managed copy.`);
    const managed = managedImportDirectory(acquisition.importId);
    if (realpath(source.directory) !== realpath(managed)) throw new Error(`${source.name} must use its Meadow-managed copy.`);
    if (!fs.existsSync(managed)) throw new Error(`The managed copy of ${source.name} is missing. Import the Meadow bundle again.`);
  }
}

/**
 * Explicit refresh re-acquires every imported source from its recorded input.
 * Background checks never call this. A failure leaves every managed copy as it was.
 */
export async function refreshImportedSources(sources: readonly BundleSource[], replace: <T>(action: () => T) => Promise<T>): Promise<void> {
  for (const source of sources) {
    if (!source.acquisition) continue;
    try {
      await acquireMeadowBundle({ input: source.acquisition.input, importId: source.acquisition.importId, replace });
    } catch (error) {
      if (!(error instanceof MeadowBundleAcquisitionError)) throw error;
      throw new Error(`Could not refresh ${source.name} while ${STAGE_LABELS[error.stage]}: ${error.message} The previous copy is still in use.`);
    }
  }
}
