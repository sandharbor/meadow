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

import type { BundleNodeConfig, FileBundleNodeConfig } from '../../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import { bundleNodeConfigToKey } from '../../../../shared/bundle-node/nodeKeys.js';

export interface BundleNodeConfigIndex {
  readonly byId: ReadonlyMap<string, BundleNodeConfig>;
  readonly byKey: ReadonlyMap<string, BundleNodeConfig>;
  findFileExact(title: string, dir: string, fileType: string): FileBundleNodeConfig | undefined;
  findFileByTitleAndType(title: string, fileType: string): FileBundleNodeConfig | undefined;
  findWhitelistedFileExact(title: string, dir: string, fileType: string): FileBundleNodeConfig | undefined;
  findWhitelistedFileByTitleAndType(title: string, fileType: string): FileBundleNodeConfig | undefined;
  findByName(name: string): BundleNodeConfig | undefined;
}

const configIndexCache = new WeakMap<BundleNodeConfig[], { length: number; index: BundleNodeConfigIndex }>();

/**
 * Builds O(1) lookup maps over a sequence of bundle node configs while
 * preserving exact first-match precedence of `Array.prototype.find`.
 */
export function buildBundleNodeConfigIndex(configs: Iterable<BundleNodeConfig>): BundleNodeConfigIndex {
  const byId = new Map<string, BundleNodeConfig>();
  const byKey = new Map<string, BundleNodeConfig>();
  const byName = new Map<string, BundleNodeConfig>();
  const fileExact = new Map<string, FileBundleNodeConfig>();
  const fileByTitleAndType = new Map<string, FileBundleNodeConfig>();
  const whitelistedFileExact = new Map<string, FileBundleNodeConfig>();
  const whitelistedFileByTitleAndType = new Map<string, FileBundleNodeConfig>();

  for (const config of configs) {
    if (!byId.has(config.bundleNodeId)) {
      byId.set(config.bundleNodeId, config);
    }

    const key = bundleNodeConfigToKey(config);
    if (!byKey.has(key)) {
      byKey.set(key, config);
    }

    if (!byName.has(config.bundleNodeName)) {
      byName.set(config.bundleNodeName, config);
    }

    if (config.bundleNodeKind === 'file') {
      const dir = config.sourceGraphSubdirectory || '';
      const fileType = config.fileType || 'md';
      const exactKey = `${config.bundleNodeName}\0${dir}\0${fileType}`;
      const titleTypeKey = `${config.bundleNodeName}\0${fileType}`;

      if (!fileExact.has(exactKey)) {
        fileExact.set(exactKey, config);
      }
      if (!fileByTitleAndType.has(titleTypeKey)) {
        fileByTitleAndType.set(titleTypeKey, config);
      }
      if (config.listType === 'whitelist') {
        if (!whitelistedFileExact.has(exactKey)) {
          whitelistedFileExact.set(exactKey, config);
        }
        if (!whitelistedFileByTitleAndType.has(titleTypeKey)) {
          whitelistedFileByTitleAndType.set(titleTypeKey, config);
        }
      }
    }
  }

  return {
    byId,
    byKey,
    findFileExact(title: string, dir: string, fileType: string): FileBundleNodeConfig | undefined {
      return fileExact.get(`${title}\0${dir || ''}\0${fileType || 'md'}`);
    },
    findFileByTitleAndType(title: string, fileType: string): FileBundleNodeConfig | undefined {
      return fileByTitleAndType.get(`${title}\0${fileType || 'md'}`);
    },
    findWhitelistedFileExact(title: string, dir: string, fileType: string): FileBundleNodeConfig | undefined {
      return whitelistedFileExact.get(`${title}\0${dir || ''}\0${fileType || 'md'}`);
    },
    findWhitelistedFileByTitleAndType(title: string, fileType: string): FileBundleNodeConfig | undefined {
      return whitelistedFileByTitleAndType.get(`${title}\0${fileType || 'md'}`);
    },
    findByName(name: string): BundleNodeConfig | undefined {
      return byName.get(name);
    },
  };
}

/**
 * Returns a cached O(1) index for `configs`, rebuilding only if the array
 * reference is new or its length has changed.
 */
export function getBundleNodeConfigIndex(configs: BundleNodeConfig[]): BundleNodeConfigIndex {
  const cached = configIndexCache.get(configs);
  if (cached && cached.length === configs.length) {
    return cached.index;
  }
  const index = buildBundleNodeConfigIndex(configs);
  configIndexCache.set(configs, { length: configs.length, index });
  return index;
}
