/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { checkVersion, rememberOffer } from './bundleVersionOffers.js';
import type { BundleVersionOffer } from '../../../../../contracts/types/shared/sourcing/meadowBundleImport.js';
import fs from 'node:fs';
import type { BundleSource } from '../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import { acquireMeadowBundle, managedImportDirectory, MeadowBundleAcquisitionError } from './meadowBundleAcquisition.js';

const STAGE_LABELS: Record<MeadowBundleAcquisitionError['stage'], string> = {
  locating: 'locating the bundle', downloading: 'downloading', reading: 'reading local files', preparing: 'preparing sources',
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

/** Resolve all choices before changing any managed copy. */
export async function refreshImportedSources(
  sources: readonly BundleSource[],
  replace: <T>(action: () => Promise<T>) => Promise<T>,
  choices?: unknown,
  saveLocation?: (source: BundleSource, input: string) => void | Promise<void>,
): Promise<BundleVersionOffer[]> {
  const plans = [];
  const offers = new Map<string, BundleVersionOffer>();
  for (const source of sources) {
    if (!source.acquisition) continue;
    const { input, importId } = source.acquisition;
    const checked = await checkVersion(input, choices);
    if (checked.offer) {
      rememberOffer(importId, checked.offer);
      if (checked.needsChoice) offers.set(input, checked.offer);
    }
    plans.push({ source, importId, checked });
  }
  if (offers.size) return [...offers.values()];
  for (const { source, importId, checked } of plans) {
    try {
      await acquireMeadowBundle({ input: checked.input, importId, replace, installed: () => {
        if (checked.input !== source.acquisition!.input) {
          if (!saveLocation) throw new Error('Cannot save the updated source location.');
          return saveLocation(source, checked.input);
        }
      } });
      if (!checked.offer) rememberOffer(importId);
    } catch (error) {
      if (!(error instanceof MeadowBundleAcquisitionError)) throw error;
      throw new Error(`Could not refresh ${source.name} while ${STAGE_LABELS[error.stage]}: ${error.message} The previous copy is still in use.`);
    }
  }
  return [];
}
