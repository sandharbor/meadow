/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { useState } from 'react';
import type { MeadowBundleImportResult, MeadowBundleImportStage, MeadowBundleImportStatus } from '../../../../../../contracts/types/shared/sourcing/meadowBundleImport.js';
import { Spinner } from '../../../shared/components/Spinner';
import { useMeadowBundleImport } from './useMeadowBundleImport';

export interface ImportedMeadowBundle {
  input: string;
  result: MeadowBundleImportResult;
}

type VisibleStage = Exclude<MeadowBundleImportStage, 'ready' | 'failed'>;

const STAGE_LABELS: Record<VisibleStage, string> = {
  locating: 'Locating bundle',
  downloading: 'Downloading',
  reading: 'Reading local archive',
  extracting: 'Extracting',
  preparing: 'Preparing sources',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stagesFor(input: string): VisibleStage[] {
  return ['locating', /^https?:\/\//i.test(input.trim()) ? 'downloading' : 'reading', 'extracting', 'preparing'];
}

function ImportProgress({ status }: { status: MeadowBundleImportStatus }) {
  const stages = stagesFor(status.input);
  const current = status.stage === 'failed' ? status.failedStage ?? 'locating' : status.stage === 'ready' ? undefined : status.stage;
  const currentIndex = current ? stages.indexOf(current) : stages.length;
  const transferring = current === 'downloading' || current === 'reading';
  return <div className="space-y-2" aria-label="Meadow bundle import progress">
    <ol className="space-y-1 text-sm">
      {stages.map((stage, index) => {
        const state = index < currentIndex ? 'done' : index === currentIndex ? (status.stage === 'failed' ? 'failed' : 'active') : 'pending';
        return <li key={stage} data-stage={stage} data-state={state} className={`flex items-center gap-2 ${state === 'pending' ? 'text-gray-400' : state === 'failed' ? 'text-red-700' : 'text-gray-800'}`}>
          <span className="inline-flex w-4 justify-center" aria-hidden="true">{state === 'done' ? '✓' : state === 'active' ? <Spinner /> : state === 'failed' ? '✕' : '·'}</span>
          <span>{STAGE_LABELS[stage]}</span>
        </li>;
      })}
    </ol>
    {transferring && status.stage !== 'failed' && <div className="space-y-1">
      {status.totalBytes ? <div role="progressbar" aria-label="Archive transfer" aria-valuemin={0} aria-valuemax={status.totalBytes} aria-valuenow={status.receivedBytes} className="h-2 overflow-hidden rounded bg-gray-200">
        <div className="h-full bg-blue-500 transition-[width]" style={{ width: `${Math.min(100, (status.receivedBytes / status.totalBytes) * 100)}%` }} />
      </div> : null}
      <p className="text-xs text-gray-500" data-testid="meadow-bundle-transfer">{status.totalBytes ? `${formatBytes(status.receivedBytes)} of ${formatBytes(status.totalBytes)}` : `${formatBytes(status.receivedBytes)} received`}</p>
    </div>}
  </div>;
}

/** Describes the managed folder that becomes one folder start. */
export function ImportedMeadowBundleSummary({ imported, sourceName, onChange }: { imported: ImportedMeadowBundle; sourceName?: string; onChange?: () => void }) {
  const { result } = imported;
  return <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm" aria-label="Imported Meadow bundle" data-testid="imported-meadow-bundle">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="font-medium text-emerald-900">Imported {result.bundleFolderName}</p>
        <p className="text-emerald-800">{result.fileCount} {result.fileCount === 1 ? 'file' : 'files'}{result.topLevelFolders.length ? ` in ${result.topLevelFolders.join(', ')}` : ''}</p>
        {sourceName !== undefined && <p className="mt-1 font-mono text-xs text-emerald-900">Folder start: {sourceName || 'source'}://</p>}
        <p className="mt-1 truncate text-xs text-emerald-700" title={imported.input}>From {imported.input}</p>
      </div>
      {onChange && <button type="button" className="shrink-0 text-emerald-800 underline" onClick={onChange}>Import a different bundle</button>}
    </div>
  </div>;
}

/** One field for a published-site URL, ZIP URL, published-site folder, or ZIP path. */
export function MeadowBundleImportField({ label = 'Meadow bundle URL or path', initialInput = '', onImported }: {
  label?: string; initialInput?: string; onImported: (imported: ImportedMeadowBundle) => void;
}) {
  const [input, setInput] = useState(initialInput);
  const { status, requestError, active, start } = useMeadowBundleImport(value => {
    if (value.result) onImported({ input: value.input, result: value.result });
  });
  const failed = status?.stage === 'failed';
  const failedLabel = failed && status.failedStage ? STAGE_LABELS[status.failedStage] : undefined;
  return <div className="space-y-3">
    <div className="block text-sm font-medium text-gray-700"><span>{label}</span>
      <div className="mt-1 flex items-center gap-2">
        <input
          type="text"
          aria-label={label}
          className="min-w-0 flex-1 rounded-md border border-gray-300 px-3 py-2 font-normal focus:outline-none focus:ring-2 focus:ring-inset focus:ring-blue-500"
          placeholder="https://example.com/my-bundle/ or /path/to/bundle.zip"
          value={input}
          disabled={active}
          onChange={event => setInput(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (input.trim() && !active) void start(input.trim()); } }}
        />
        <button type="button" disabled={active || !input.trim()} onClick={() => void start(input.trim())} className="whitespace-nowrap rounded-md border border-gray-300 bg-gray-100 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-200 disabled:opacity-50">
          {failed ? 'Retry import' : 'Import bundle'}
        </button>
      </div>
    </div>
    <p className="text-xs text-gray-500">A published Meadow site, a Sources Export ZIP URL, a published site folder, or a ZIP file. Meadow keeps its own copy and refreshes it only when you ask.</p>
    {status && <ImportProgress status={status} />}
    {failed && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{failedLabel ? `${failedLabel} failed: ` : ''}{status.error}</p>}
    {requestError && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{requestError}</p>}
  </div>;
}
