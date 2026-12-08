/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import type { BundleSource } from '../../../../../../contracts/types/shared/bundle-config/bundleConfig.js';
import type { StartingSelection } from '../../../../../../contracts/types/shared/sourcing/startingSelection.js';
import { generateBundleNodeId } from '../../../../../../shared_code/utils/bundleNodeConfigUtils.js';
import { ImportedMeadowBundleSummary, MeadowBundleImportField, type ImportedMeadowBundle } from './MeadowBundleImportField';

export interface MeadowBundleStart {
  imported: ImportedMeadowBundle;
  sourceId: string;
  sourceName: string;
}

/** An imported bundle is one configured source whose managed folder is the only start. */
export function importedMeadowBundleSource(imported: ImportedMeadowBundle, id: string, name: string): BundleSource {
  return { id, name, directory: imported.result.directory, acquisition: { kind: 'meadow-bundle', input: imported.input, importId: imported.result.importId } };
}

export function meadowBundleStartRequest(start: MeadowBundleStart): { sources: BundleSource[]; startingSelections: StartingSelection[] } {
  return {
    sources: [importedMeadowBundleSource(start.imported, start.sourceId, start.sourceName)],
    startingSelections: [{ sourceId: start.sourceId, kind: 'folder', path: '' }],
  };
}

export function MeadowBundleStartFields({ value, onChange }: { value: MeadowBundleStart | null; onChange: (value: MeadowBundleStart | null) => void }) {
  if (!value) {
    return <MeadowBundleImportField onImported={imported => onChange({ imported, sourceId: generateBundleNodeId([]), sourceName: imported.result.suggestedSourceName })} />;
  }
  return <section className="space-y-3" aria-label="Meadow bundle start">
    <ImportedMeadowBundleSummary imported={value.imported} sourceName={value.sourceName} onChange={() => onChange(null)} />
    <label className="block text-sm font-medium text-gray-700">Source name
      <input className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 font-normal" aria-label="Imported source name" value={value.sourceName}
        onChange={event => onChange({ ...value, sourceName: event.target.value })} />
    </label>
    <p className="text-xs text-gray-500">The bundle starts from this imported folder. Its pages begin untracked so you can choose what to keep.</p>
  </section>;
}
