/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import path from 'node:path';
import type { BundleVersionOffer } from '../../../../../contracts/types/shared/sourcing/meadowBundleImport.js';
import { managedImportDirectory } from './meadowBundleAcquisition.js';
import { newerBundleInput } from './meadowBundleLocation.js';

/** The reminder belongs to the managed import, outside the material under review. */
function offerPath(importId: string): string {
  return path.join(path.dirname(managedImportDirectory(importId)), 'version-offer.json');
}

export function rememberedOffer(importId: string, input: string): BundleVersionOffer | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(offerPath(importId), 'utf8')) as Partial<BundleVersionOffer> | null;
    if (value?.input === input && typeof value.newerInput === 'string') return { input, newerInput: value.newerInput };
  } catch { /* No saved offer. */ }
}

export function rememberOffer(importId: string, offer?: BundleVersionOffer): void {
  if (!offer) fs.rmSync(offerPath(importId), { force: true });
  else fs.writeFileSync(offerPath(importId), JSON.stringify(offer));
}

/** Never follow a client-supplied destination. Recheck the publisher's exact
 * offer before using a decision, including when revisiting a saved reminder. */
export async function checkVersion(input: string, decisions: unknown) {
  const newerInput = await newerBundleInput(input);
  if (!newerInput) return { input };
  const offer = { input, newerInput };
  const choices = Array.isArray(decisions) ? decisions as (BundleVersionOffer & { accept: unknown })[] : [];
  const choice = choices.find(item => item?.input === input && item.newerInput === newerInput);
  if (choice?.accept === true) return { input: newerInput };
  return { input, offer, needsChoice: choice?.accept !== false };
}
