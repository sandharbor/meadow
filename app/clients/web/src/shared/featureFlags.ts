/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { useEffect, useState } from 'react';
import { FEATURE_FLAGS, resolveFeatureFlags, type FeatureFlags } from '../../../../contracts/types/shared/app-shell/featureFlags.js';
import { apiJson } from './utils/apiClient.js';

/** Resolve once per session so the choices stay stable while the form is open. */
export function useFeatureFlags(requested: boolean): FeatureFlags | undefined {
  const [flags, setFlags] = useState<FeatureFlags>();
  useEffect(() => {
    if (!requested) return;
    const controller = new AbortController();
    void apiJson<FeatureFlags>('feature-flags', { signal: controller.signal })
      .then(setFlags).catch(() => {
        if (!controller.signal.aborted) setFlags(resolveFeatureFlags(FEATURE_FLAGS));
      });
    return () => controller.abort();
  }, [requested]);
  return flags;
}
