/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

export interface FeatureFlagDefinition {
  readonly label: string;
  readonly defaultEnabled: boolean;
}

export const FEATURE_FLAGS = {
  meadowBundleImport: { label: 'Meadow bundle import', defaultEnabled: false },
} as const satisfies Record<string, FeatureFlagDefinition>;

export type FeatureFlag = keyof typeof FEATURE_FLAGS;
export type FeatureFlags = Record<FeatureFlag, boolean>;
export type FeatureFlagOverrides = Partial<FeatureFlags>;

export function isFeatureFlag(value: unknown): value is FeatureFlag {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(FEATURE_FLAGS, value);
}

/** Explicit false is an override even for a feature that defaults to On. */
export function resolveFeatureFlags<Key extends string>(
  definitions: Record<Key, FeatureFlagDefinition>,
  overrides: Partial<Record<Key, boolean>> = {},
): Record<Key, boolean> {
  const resolved = {} as Record<Key, boolean>;
  for (const key of Object.keys(definitions) as Key[]) {
    resolved[key] = overrides[key] ?? definitions[key].defaultEnabled;
  }
  return resolved;
}
