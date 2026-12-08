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

export const BUNDLE_MODES = [
  "single-file",
  "single-folder",
  "multiple-folders",
  "mixed-starts",
  "meadow-bundle",
] as const;

export type BundleMode = (typeof BUNDLE_MODES)[number];

/** A scenario declares one starting shape, or several when it combines them explicitly. */
export type BundleModeDeclaration = BundleMode | readonly BundleMode[];

export function declaredBundleModes(declaration: BundleModeDeclaration): BundleMode[] {
  return typeof declaration === "string" ? [declaration] : [...declaration];
}

export function isBundleMode(value: unknown): value is BundleMode {
  return BUNDLE_MODES.includes(value as BundleMode);
}
