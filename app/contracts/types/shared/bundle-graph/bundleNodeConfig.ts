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

import type { FileType } from './FileType.js';

declare const bundleNodeIdBrand: unique symbol;

/** Stable identity assigned only when a node is configured. */
export type BundleNodeId = string & { readonly [bundleNodeIdBrand]: true };

export type { BundleNodeKey, EncodedBundleNodeKey } from './bundleNodeKey.js';

interface BaseBundleNodeConfig {
  bundleNodeName: string;
  bundleNodeId: BundleNodeId;
  listType: 'blacklist' | 'whitelist';
}

interface TraversalBundleNodeConfig {
  outlinksDepth?: number;
  inlinksDepth?: number;
}

export interface TrackingEvidence {
  trackedAt: string;
  sourceContentDigest: `sha256:${string}`;
  effectivelySensitive: boolean;
}

export interface FileBundleNodeConfig extends BaseBundleNodeConfig, TraversalBundleNodeConfig {
  sourceId?: string;
  sourceGraphSubdirectory?: string;
  bundleNodeKind: 'file';
  fileType: FileType;
  trackingEvidence?: TrackingEvidence;
}

export interface FolderBundleNodeConfig extends BaseBundleNodeConfig, TraversalBundleNodeConfig {
  sourceId?: string;
  sourceGraphSubdirectory: string;
  bundleNodeKind: 'folder';
  fileType?: never;
  memberBundleNodeIds?: never;
  trackingEvidence?: never;
}

export interface CollectionBundleNodeConfig extends BaseBundleNodeConfig {
  sourceId?: never;
  bundleNodeKind: 'collection';
  sourceGraphSubdirectory?: never;
  fileType?: never;
  outlinksDepth?: never;
  inlinksDepth?: never;
  memberBundleNodeIds: BundleNodeId[];
  trackingEvidence?: never;
}

export type BundleNodeConfig =
  | FileBundleNodeConfig
  | FolderBundleNodeConfig
  | CollectionBundleNodeConfig;

export type BundleNodeKind = BundleNodeConfig['bundleNodeKind'];

export interface BundleNodeConfigDocument {
  nodes: BundleNodeConfig[];
}

import type { bundleNodeId, collectionNode, fileNode, folderNode, ParticipatesIn } from '../../../../concepts/index.js';
export type BundleNodeIdentityMeadowConceptParticipations = [
  ParticipatesIn<typeof bundleNodeId, 'declare-identity', BundleNodeId>,
];
export type BundleNodeConfigMeadowConceptParticipations = [
  ParticipatesIn<typeof fileNode, 'configuration', FileBundleNodeConfig>,
  ParticipatesIn<typeof folderNode, 'configuration', FolderBundleNodeConfig>,
  ParticipatesIn<typeof collectionNode, 'configuration', CollectionBundleNodeConfig>,
];
