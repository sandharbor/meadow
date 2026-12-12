/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import type { BundleSource } from '../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import type { StartingSelection } from '../../../../../../contracts/types/shared/sourcing/startingSelection.js';
import { generateBundleNodeId } from '../../../../../../shared_code/utils/bundleNodeConfigUtils.js';
import { DirectoryPathInput } from '../../../shared/components/DirectoryPathInput.js';
import { StartingSelectionsFields } from '../../../shared/components/StartingSelectionsFields.js';
import { useState } from 'react';
import type { MeadowBundleImportResult } from '../../../../../../contracts/types/shared/sourcing/meadowBundleImport.js';
import { ImportedMeadowBundleSummary, MeadowBundleImportField } from './MeadowBundleImportField';
import { importedMeadowBundleSource } from './MeadowBundleStartFields';

/** Imported names start from the publisher's folder; a suffix keeps them distinct from sources already listed. */
function uniqueName(suggested: string, others: BundleSource[]): string {
  const taken = new Set(others.flatMap(source => [source.name, ...(source.aliases ?? [])]));
  if (!taken.has(suggested)) return suggested;
  for (let suffix = 2; ; suffix += 1) if (!taken.has(`${suggested}-${suffix}`)) return `${suggested}-${suffix}`;
}

export function MultiSourceBundleFields({ importsEnabled, sources, selections, onSourcesChange, onSelectionsChange, name, onNameChange }: {
  importsEnabled: boolean;
  sources: BundleSource[]; selections: StartingSelection[]; onSourcesChange: (sources: BundleSource[]) => void;
  onSelectionsChange: (selections: StartingSelection[]) => void; name: string; onNameChange: (name: string) => void;
}) {
  const [importedNames, setImportedNames] = useState<Record<string, MeadowBundleImportResult>>({});
  const [bundleSourceIds, setBundleSourceIds] = useState<ReadonlySet<string>>(new Set());
  const update = (id: string, changes: Partial<BundleSource>) => onSourcesChange(sources.map(source => source.id === id ? { ...source, ...changes } : source));
  const add = (kind: 'directory' | 'bundle') => {
    const source = { id: generateBundleNodeId(sources.map(source => source.id)), name: '', directory: '' };
    if (kind === 'bundle') setBundleSourceIds(previous => new Set([...previous, source.id]));
    onSourcesChange([...sources, source]);
    if (!selections.length) onSelectionsChange([{ sourceId: source.id, kind: kind === 'bundle' ? 'folder' : 'file', path: '' }]);
  };
  return <section className="space-y-4 text-sm" aria-label="Sources and starting selections">
    <label className="block font-medium">Bundle home title<input className="mt-1 block w-full rounded border px-3 py-2 font-normal" value={name} onChange={event => onNameChange(event.target.value)} /></label>
    <p className="text-xs text-neutral-500">Register the directories{importsEnabled && ' and Meadow bundles'} links may reach, then choose where traversal starts. Sources and starting selections are independent.</p>
    {sources.map((source, index) => <fieldset key={source.id} className="space-y-2 rounded border p-3" data-source-kind={bundleSourceIds.has(source.id) ? 'meadow-bundle' : 'directory'}>
      {bundleSourceIds.has(source.id) && <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Meadow bundle</p>}
      <label className="block">Source name<input className="mt-1 block w-full rounded border px-3 py-2" aria-label={`Source name ${index + 1}`} placeholder="notes" value={source.name} onChange={event => update(source.id, { name: event.target.value })} /></label>
      {bundleSourceIds.has(source.id)
        ? source.acquisition
          ? <ImportedMeadowBundleSummary imported={{ input: source.acquisition.input, result: { importId: source.acquisition.importId, directory: source.directory, bundleFolderName: importedNames[source.id]?.bundleFolderName ?? source.name, suggestedSourceName: source.name, fileCount: importedNames[source.id]?.fileCount ?? 0, topLevelFolders: importedNames[source.id]?.topLevelFolders ?? [] } }}
              onChange={() => update(source.id, { directory: '', acquisition: undefined })} />
          : <MeadowBundleImportField label={`Meadow bundle URL or path ${index + 1}`} onImported={imported => {
              setImportedNames(previous => ({ ...previous, [source.id]: imported.result }));
              const name = source.name || uniqueName(imported.result.suggestedSourceName, sources.filter(item => item.id !== source.id));
              update(source.id, importedMeadowBundleSource(imported, source.id, name));
            }} />
        : <div>Directory<DirectoryPathInput ariaLabel={`Source directory ${index + 1}`} dialogTitle="Choose source directory" value={source.directory} onChange={directory => update(source.id, { directory })} /></div>}
      <label className="block text-xs">Aliases, separated by commas<input className="mt-1 block w-full rounded border px-3 py-2" value={(source.aliases ?? []).join(', ')} onChange={event => update(source.id, { aliases: event.target.value.split(',').map(value => value.trim()).filter(Boolean) })} /></label>
      <button type="button" className="text-red-700 underline" onClick={() => { onSourcesChange(sources.filter(item => item.id !== source.id)); onSelectionsChange(selections.filter(item => item.sourceId !== source.id)); }}>Remove source</button>
    </fieldset>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="rounded border px-3 py-2" onClick={() => add('directory')}>Add source</button>
      {importsEnabled && <button type="button" className="rounded border px-3 py-2" onClick={() => add('bundle')}>Add Meadow bundle</button>}
    </div>
    <StartingSelectionsFields sources={sources} selections={selections} onChange={onSelectionsChange} />
  </section>;
}
