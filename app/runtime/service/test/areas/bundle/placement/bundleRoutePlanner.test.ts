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

import type { PlacementFile, PlacementFolder } from '../../../../../../contracts/types/shared/hooks/hooks.js';
import { describe, expect, it, vi } from 'vitest';
import type { BundleNodeConfig, BundleNodeId } from '../../../../../../contracts/types/shared/bundle-graph/bundleNodeConfig.js';
import { HooksLoader } from '../../../../src/shared/utils/hooksLoader.js';
import { mapNodePath } from '../../../../src/areas/bundle/placement/mapNodePath.js';
import { planBundleRoutes } from '../../../../src/areas/bundle/placement/bundleRoutePlanner.js';

const id = (value: string) => value as BundleNodeId;

describe('bundle route planning', () => {
  it('keeps the folder-derived entry at index and isolates non-entry structural pages', () => {
    const configs: BundleNodeConfig[] = [
      { bundleNodeKind: 'collection', bundleNodeId: id('cccccc000000'), bundleNodeName: 'Home', memberBundleNodeIds: [id('aaaaaa000000'), id('bbbbbb000000')], listType: 'whitelist' },
      { bundleNodeKind: 'folder', bundleNodeId: id('aaaaaa000000'), bundleNodeName: 'A', sourceGraphSubdirectory: 'A', listType: 'whitelist' },
      { bundleNodeKind: 'folder', bundleNodeId: id('bbbbbb000000'), bundleNodeName: 'Docs', sourceGraphSubdirectory: 'Docs', listType: 'whitelist' },
      { bundleNodeKind: 'file', bundleNodeId: id('ffffff000000'), bundleNodeName: 'index', sourceGraphSubdirectory: '', fileType: 'md', listType: 'whitelist' },
      { bundleNodeKind: 'file', bundleNodeId: id('111111000000'), bundleNodeName: 'index', sourceGraphSubdirectory: 'Docs', fileType: 'md', listType: 'whitelist' },
      { bundleNodeKind: 'file', bundleNodeId: id('222222000000'), bundleNodeName: 'INDEX', sourceGraphSubdirectory: 'docs', fileType: 'md', listType: 'whitelist' },
    ];
    const plan = planBundleRoutes(configs, { entryBundleNodeId: id('cccccc000000') });
    expect(plan.routes.get(id('cccccc000000'))).toBe('index.html');
    expect(plan.routes.get(id('ffffff000000'))).toBe('index--file-ffffff.html');
    expect(plan.routes.get(id('111111000000'))).toBe('Docs/index.html');
    expect(plan.routes.get(id('aaaaaa000000'))).toBe('_mw_gen/folderpages/a-aaaaaa000000.html');
    expect(plan.routes.get(id('bbbbbb000000'))).toBe('_mw_gen/folderpages/docs-bbbbbb000000.html');
    expect(new Set([...plan.routes.values()].map(route => route.toLowerCase())).size).toBe(plan.routes.size);
  });

  it('rejects unresolved destinations after title normalization in either input order', () => {
    const entry = { bundleNodeKind: 'file', bundleNodeId: id('eeeeee000000'), bundleNodeName: 'Entry', sourceGraphSubdirectory: 'Notes', fileType: 'md', listType: 'whitelist' } as const;
    const duplicateA = { bundleNodeKind: 'file', bundleNodeId: id('aaaaaa000000'), bundleNodeName: 'Same', sourceGraphSubdirectory: '', fileType: 'md', listType: 'whitelist' } as const;
    const duplicateB = { bundleNodeKind: 'file', bundleNodeId: id('bbbbbb000000'), bundleNodeName: 'Same', sourceGraphSubdirectory: '', fileType: 'md', listType: 'whitelist' } as const;
    const hooks = vi.spyOn(HooksLoader, 'placementHooks').mockReturnValue([{
      mapFilePath: (_slug, { directory, name }) => (directory ? directory + '/' : '') + (name === 'Other' ? 'same' : name) + '.md',
    }]);
    const other = { ...duplicateB, bundleNodeName: 'Other' };
    for (const pages of [[duplicateA, other], [other, duplicateA]]) {
      expect(() => planBundleRoutes([entry, ...pages], { entryBundleNodeId: entry.bundleNodeId }, 'collision-test'))
        .toThrow('Same.html ← Other.md, Same.md');
    }
    hooks.mockRestore();
    const plan = planBundleRoutes([entry, duplicateA, other], { entryBundleNodeId: entry.bundleNodeId });
    expect(plan.routes.get(entry.bundleNodeId)).toBe('Notes/Entry.html');
    expect(plan.routes.get(other.bundleNodeId)).toBe('Other.html');
  });

  it('uses format-qualified page routes for SVG documents', () => {
    const entry = { bundleNodeKind: 'file', bundleNodeId: id('eeeeee000000'), bundleNodeName: 'Entry', sourceGraphSubdirectory: '', fileType: 'md', listType: 'whitelist' } as const;
    const svg = { bundleNodeKind: 'file', bundleNodeId: id('ssssss000000'), bundleNodeName: 'Linked diagram', sourceGraphSubdirectory: 'images', fileType: 'svg', listType: 'whitelist' } as const;

    const plan = planBundleRoutes([entry, svg], { entryBundleNodeId: entry.bundleNodeId });

    expect(plan.routes.get(svg.bundleNodeId)).toBe('images/Linked diagram.svg.html');
  });

  it('gives same-title notes, images, audio, video, PDFs, and drawings distinct pages', () => {
    const types = ['md', 'png', 'mp3', 'mp4', 'pdf', 'excalidraw'] as const;
    const configs: BundleNodeConfig[] = types.map((fileType, index) => ({
      bundleNodeKind: 'file', bundleNodeId: id(String(index + 1).repeat(12)),
      bundleNodeName: 'Same', sourceGraphSubdirectory: 'Media', fileType, listType: 'whitelist',
    }));
    const plan = planBundleRoutes(configs, { entryBundleNodeId: configs[0].bundleNodeId });
    expect([...plan.routes.values()]).toEqual([
      'Media/Same.html', 'Media/Same.png.html', 'Media/Same.mp3.html', 'Media/Same.mp4.html',
      'Media/Same.pdf.html', 'Media/Same.excalidraw.html',
    ]);
  });

  it('uses reserved routes for generated tag pages and relocates colliding source content', () => {
    const entry = { bundleNodeKind: 'file', bundleNodeId: id('eeeeee000000'), bundleNodeName: 'Entry', sourceGraphSubdirectory: '', fileType: 'md', listType: 'whitelist' } as const;
    const generatedTag = { bundleNodeKind: 'file', bundleNodeId: id('tttttt000000'), bundleNodeName: 'tag--ideas', sourceGraphSubdirectory: 'x-tagpages', fileType: 'md', listType: 'whitelist' } as const;
    const reservedSource = { bundleNodeKind: 'file', bundleNodeId: id('ssssss000000'), bundleNodeName: 'tag--ideas', sourceGraphSubdirectory: '_mw_gen/tagpages', fileType: 'md', listType: 'whitelist' } as const;

    const plan = planBundleRoutes(
      [entry, generatedTag, reservedSource],
      { entryBundleNodeId: entry.bundleNodeId },
    );

    expect(plan.routes.get(generatedTag.bundleNodeId)).toBe('_mw_gen/tagpages/tag--ideas.html');
    expect(plan.routes.get(reservedSource.bundleNodeId))
      .toBe('_mw_gen/sourcepages/tagpages/tag--ideas.html');
  });

  it('maps only explicit folders and gives identically named files their original directories', () => {
    const folder = { bundleNodeKind: 'folder', bundleNodeId: id('aaaaaaaaaaaa'), bundleNodeName: 'Notes', sourceGraphSubdirectory: 'Notes', listType: 'whitelist' } as const;
    const collection = { bundleNodeKind: 'collection', bundleNodeId: id('cccccccccccc'), bundleNodeName: 'Home', memberBundleNodeIds: [folder.bundleNodeId], listType: 'whitelist' } as const;
    const file = { bundleNodeKind: 'file', bundleNodeId: id('bbbbbbbbbbbb'), bundleNodeName: 'Guide', sourceGraphSubdirectory: 'Notes', listType: 'whitelist', fileType: 'md' } as const;
    const second = { ...file, bundleNodeId: id('dddddddddddd'), sourceGraphSubdirectory: 'Other' };
    const mapFolderPath = vi.fn((_slug: string, folder: PlacementFolder) => {
      expect(Object.isFrozen(folder)).toBe(true);
      return 'New/Folder';
    });
    const mapFilePath = vi.fn((_slug: string, file: PlacementFile) => {
      expect(Object.isFrozen(file)).toBe(true);
      const { directory: dir, name, fileType: type } = file;
      return dir === 'Notes' ? 'Projects/Meadow/Book.' + type : dir + '/' + name + '.' + type;
    });
    const hooks = vi.spyOn(HooksLoader, 'placementHooks').mockImplementation((_slug, kind) =>
      kind === 'mapFilePath' ? [{ mapFilePath }] : [{ mapFolderPath }]);
    try {
      const plan = planBundleRoutes([collection, folder, file, second], { entryBundleNodeId: collection.bundleNodeId }, 'demo');
      expect(mapFolderPath).toHaveBeenCalledExactlyOnceWith('demo', { path: 'Notes' });
      expect(mapFilePath).toHaveBeenCalledTimes(2);
      expect(mapFilePath).toHaveBeenCalledWith('demo', { directory: 'Notes', name: 'Guide', fileType: 'md' });
      expect(plan.routes.get(folder.bundleNodeId)).toBe('New/Folder/index.html');
      expect(plan.routes.get(file.bundleNodeId)).toBe('Projects/Meadow/Book.html');
      expect(plan.routes.get(second.bundleNodeId)).toBe('Other/Guide.html');
      expect(plan.titles.get(file.bundleNodeId)).toBe('Book');
      expect(plan.titles.get(second.bundleNodeId)).toBe('Guide');
    } finally { hooks.mockRestore(); }
  });

  it.each(['../outside.md', '/absolute.md', 'C:/outside.md', 'bad\\path.md', 'no-extension', '_mw_assets/app.md'])('rejects invalid output %s', destination => {
    const file = { bundleNodeKind: 'file', bundleNodeId: id('bbbbbbbbbbbb'), bundleNodeName: 'Guide', listType: 'whitelist', fileType: 'md' } as const;
    expect(() => mapNodePath(file, {}, 'demo', { mapFilePath: () => destination })).toThrow('Invalid file mapping');
  });
});
