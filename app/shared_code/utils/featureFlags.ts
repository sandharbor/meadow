/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { FEATURE_FLAGS, isFeatureFlag, resolveFeatureFlags, type FeatureFlags, type FeatureFlagOverrides } from '../../contracts/types/shared/app-shell/featureFlags.js';
import { AppConfigPaths } from '../paths/appConfigPaths.js';
import { getDefaultConfigDirectory } from './appConfigUtils.js';
import { readDurableDocument, yamlDocumentCodec } from './durableDocument.js';

const codec = yamlDocumentCodec<FeatureFlagOverrides>(value => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { valid: false, diagnostic: 'Expected a mapping of feature names to booleans' };
  }
  const flags = Object.entries(value).filter(([key, enabled]) => isFeatureFlag(key) && typeof enabled === 'boolean');
  return { valid: true, value: Object.fromEntries(flags) };
});

/** Optional per-Home overrides. Never create, repair or rewrite the user's file. */
export function loadFeatureFlags(home = getDefaultConfigDirectory()): FeatureFlags {
  try {
    const result = readDurableDocument(AppConfigPaths.getFeatureFlagsFile(home), codec);
    return resolveFeatureFlags(FEATURE_FLAGS, result.status === 'valid' ? result.value : {});
  } catch {
    return resolveFeatureFlags(FEATURE_FLAGS);
  }
}
