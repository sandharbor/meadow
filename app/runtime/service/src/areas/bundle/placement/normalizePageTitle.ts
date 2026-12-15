/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import type { ParticipatesIn, placementHooks } from '../../../../../../concepts/index.js';
import { BundleConfig } from '../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import { HooksLoader } from '../../../shared/utils/hooksLoader.js';
import { logBundleDebug, logBundleWarn } from '../../../shared/utils/logging/bundleLogger.js';
import { logger, LogLevel } from '../../../shared/utils/logging/backendLoggingUtils.js';

export type PlacementHooksMeadowConceptParticipations = [
  ParticipatesIn<typeof placementHooks, 'normalize-page-title', typeof normalizePageTitle>,
];

export function normalizePageTitle(
  pageTitle: string,
  bundleConfig: BundleConfig,
  bundleSlug?: string,
  normalizedTitleCache?: Map<string, string>
): string {
  if (normalizedTitleCache) {
    const cached = normalizedTitleCache.get(pageTitle);
    if (cached !== undefined) return cached;
  }

  const debugEnabled = logger.isLevelEnabled(LogLevel.Debug);
  if (debugEnabled) {
    if (bundleSlug) {
      logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Called with title: "${pageTitle}"`);
    } else {
      logger.debug(`[normalizeBundlePageTitle] Called with title: "${pageTitle}", bundleSlug: "${bundleSlug}"`);
    }
  }

  let result = pageTitle;

  // First, try to use the hook if bundleSlug is provided
  if (bundleSlug) {
    if (debugEnabled) logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Attempting to execute hook`);
    try {
      const hookResult = HooksLoader.tryExecutePageTitleNormalization(bundleSlug, pageTitle, bundleConfig);
      if (debugEnabled) logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Hook result: "${hookResult}"`);
      // If hook returned a different result, use it
      if (hookResult !== pageTitle) {
        if (debugEnabled) logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Hook transformed "${pageTitle}" -> "${hookResult}"`);
        result = hookResult;
        normalizedTitleCache?.set(pageTitle, result);
        return result;
      } else if (debugEnabled) {
        logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Hook returned same value, no transformation`);
      }
    } catch (error) {
      // Log error but continue with default logic
      logBundleWarn(bundleSlug, `Hook execution failed, falling back to default normalization logic: ${error instanceof Error ? error.message : String(error)}`);
    }
  } else if (debugEnabled) {
    logger.debug(`[normalizeBundlePageTitle] No bundleSlug provided, skipping hook execution`);
  }

  if (debugEnabled) {
    if (bundleSlug) logBundleDebug(bundleSlug, `[normalizeBundlePageTitle] Final result: "${result}"`);
    else logger.debug(`[normalizeBundlePageTitle] Final result: "${result}"`);
  }
  normalizedTitleCache?.set(pageTitle, result);
  return result;
}
