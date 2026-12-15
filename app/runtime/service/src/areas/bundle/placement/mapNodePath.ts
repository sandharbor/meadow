/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import path from 'node:path';
import type { ParticipatesIn, placementHooks } from '../../../../../../concepts/index.js';
import type { BundleConfig } from '../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import type { BundleNodeConfig } from '../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import type { FilePathHook, FolderPathHook } from '../../../../../../contracts/types/shared/hooks/hooks.js';
import { sourceOutputDirectory } from '../../../../../../shared_code/utils/bundleSourceUtils.js';
import { HooksLoader } from '../../../shared/utils/hooksLoader.js';

export type PlacementHooksMeadowConceptParticipations = [
  ParticipatesIn<typeof placementHooks, 'map-node-path', typeof mapNodePath>,
];

function checkedPath(value: string, folder: boolean): string {
  if (folder && value === '') return value;
  if (typeof value !== 'string' || /^[a-z]:/i.test(value) || /[\\\0]/.test(value)
    || value.split('/').some(part => !part || part === '.' || part === '..')
    || /^_mw_assets(\/|$)/i.test(value)
    || (!folder && path.posix.extname(value).length < 2)) {
    throw new Error(`Invalid ${folder ? 'folder' : 'file'} mapping "${value}". Return a relative path using forward slashes${folder ? '' : ' and include the file extension'}.`);
  }
  return value;
}

/** Each node maps independently. An explicit folder never redirects the files it contains. */
export function mapNodePath(
  node: BundleNodeConfig, config: BundleConfig, bundleSlug?: string,
  candidate?: FilePathHook | FolderPathHook,
) {
  const directory = node.sourceId
    ? sourceOutputDirectory(config, node.sourceId, node.sourceGraphSubdirectory ?? '')
    : node.sourceGraphSubdirectory ?? '';
  const name = node.bundleNodeName;
  if (node.bundleNodeKind === 'file') {
    const type = node.fileType || 'md';
    const before = path.posix.join(directory, name + '.' + type);
    let after = before;
    if (bundleSlug) {
      const hooks = candidate ? ('mapFilePath' in candidate ? [candidate] : [])
        : HooksLoader.placementHooks(bundleSlug, 'mapFilePath', config);
      for (const hook of hooks) {
        const parts = path.posix.parse(after);
        after = checkedPath(hook.mapFilePath(bundleSlug, Object.freeze({
          directory: parts.dir, name: parts.name, fileType: parts.ext.slice(1),
        })), false);
      }
    }
    const parts = path.posix.parse(after);
    return { before, after, title: parts.name, directory: parts.dir, fileType: parts.ext.slice(1) };
  }

  let after = directory;
  if (bundleSlug && node.bundleNodeKind === 'folder') {
    const hooks = candidate ? ('mapFolderPath' in candidate ? [candidate] : [])
      : HooksLoader.placementHooks(bundleSlug, 'mapFolderPath', config);
    for (const hook of hooks) after = checkedPath(hook.mapFolderPath(bundleSlug, Object.freeze({ path: after })), true);
  }
  return { before: directory, after, title: after !== directory && after ? path.posix.basename(after) : name, directory: after };
}
