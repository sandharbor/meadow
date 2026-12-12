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

import type { BundleNodeId } from '../bundle-graph/bundleNodeConfig.js';

export interface BundleSource {
  /** Stable within the bundle, including after rename or relocation. */
  id: string;
  name: string;
  directory: string;
  aliases?: string[];
  /**
   * Present when Meadow acquired this source from a published Meadow bundle.
   * Its directory is then a Meadow-managed copy that only explicit refresh replaces.
   */
  acquisition?: MeadowBundleAcquisition;
}

/** Where an imported Meadow bundle came from and which managed copy holds it. */
export interface MeadowBundleAcquisition {
  kind: 'meadow-bundle';
  /** The published-site URL or directory the user supplied. */
  input: string;
  /** Stable managed-copy identity; independent of the published contents. */
  importId: string;
}

export interface BundleConfig {
  /**
   * Internal-only stable identifier for this bundle.
   * - Exactly 7 characters, lowercase letters + numbers
   * - Not shown to the user in create/edit UI
   * - Used for log correlation and filtering
   */
  bundleGuid?: string;
  sourceDirectory?: string;
  sources?: BundleSource[];
  ignoredSourceNames?: string[];
  /** Once adopted, source-prefixed output survives a return to one source. */
  sourceOutputLayout?: 'multi';
  entryBundleNodeId?: BundleNodeId;
  defaultTraversalBundleNodeId?: BundleNodeId;
  defaultOutlinksDepth?: number;
  defaultInlinksDepth?: number;
  /** @deprecated Retained for reading older configuration; additions start untracked. */
  trackNewPages?: boolean;
  archivedAt?: string | null;
  bundleCreatedAt?: string;
  bundleUpdatedAt?: string;
  bundleNotes?: string;
  /** True when Meadow created this bundle through the built-in example flow. */
  createdFromExample?: boolean;
  publishSlug?: string; // Stable slug to use for published/exported filenames when present
  disabledGlobalFilters?: string[]; // Array of global filter IDs that are disabled for this bundle
  disabledGlobalHooks?: string[]; // Array of global hook types that are disabled for this bundle
  hookAppendMode?: Record<string, boolean>; // { pageTitleNormalization: true } = append mode (run global then bundle), absent/false = override
  // Bundle-generation overrides: options controlling what Meadow produces
  // when it turns this bundle's raw notes into bundle artifacts. Overrides the
  // matching app-level default; undefined = inherit.
  generationBreadcrumbsEnabled?: boolean; // Whether to render breadcrumbs (default: true)
  generationBacklinksEnabled?: boolean; // Whether to render backlinks (default: true)
  generationTagsEnabled?: boolean; // Whether to generate tag pages + convert #tags to links (default: true; requires backlinks)
  generationSearchEnabled?: boolean; // Whether to generate bundle search UI + index (default: true)
  generationHoverPreviewEnabled?: boolean; // Whether to render hover previews on links (overrides app setting)
  generationFolderNavigationEnabled?: boolean; // Whether to render the generated-bundle folder navigation sidebar (default: false)
  generationFolderNavigationDefaultOpen?: boolean; // Initial sidebar state for new visitors (default: open; bundle value overrides global)
  allowImagesToExtendToFrontier?: boolean; // Whether images linked from frontier-edge pages should be included (overrides app setting)
  generationMarkdownZipEnabled?: boolean; // Whether to generate a downloadable sources ZIP (default: false)
  generationSourceFilesEnabled?: boolean; // Whether to generate individual Meadow source files when available (default: true)
  generationOpenKnowledgeFormatEnabled?: boolean; // Whether to generate an Open Knowledge Format bundle (default: false)
  generationOpenKnowledgeFormatIndexMode?: 'generated' | 'trackedPage'; // Bundle-specific OKF index.md source selection
  generationOpenKnowledgeFormatIndexSourcePath?: string; // Source-graph-relative path used when OKF index mode is trackedPage
  generationOpenKnowledgeFormatLogMode?: 'auto' | 'none' | 'trackedPage'; // Bundle-specific OKF log.md source selection
  generationOpenKnowledgeFormatLogSourcePath?: string; // Source-graph-relative path used when OKF log mode is trackedPage
  generationSpacedRepetitionEnabled?: boolean; // Whether to render client-side spaced repetition widgets (default: false)
  generationSpacedRepetitionTags?: string[]; // Tags that identify source pages whose SRS prompts should be processed during generation
  stylePresetId?: string; // Style preset ID for this bundle (undefined = inherit from global)
  disableBaseStyleCss?: boolean; // Whether to disable the base style.css from the preset (overrides app setting)
  disableBaseJavascriptJs?: boolean; // Whether to disable the base javascript.js from the preset (overrides app setting)
}
