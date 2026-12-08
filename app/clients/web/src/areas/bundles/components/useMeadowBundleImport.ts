/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MeadowBundleImportStatus } from '../../../../../../contracts/types/shared/sourcing/meadowBundleImport.js';
import { apiRequest } from '../../../shared/utils/apiClient';

const POLL_INTERVAL_MS = 150;

/** Acquires a Meadow bundle into managed storage and follows its progress until it is ready or fails. */
export function useMeadowBundleImport(onReady?: (status: MeadowBundleImportStatus) => void) {
  const [status, setStatus] = useState<MeadowBundleImportStatus | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const generation = useRef(0);
  const readyCallback = useRef(onReady);
  readyCallback.current = onReady;
  useEffect(() => () => { generation.current += 1; }, []);

  const start = useCallback(async (input: string) => {
    const current = ++generation.current;
    setRequestError(null);
    setStatus({ importId: '', input, stage: 'locating', receivedBytes: 0 });
    try {
      const response = await apiRequest('bundles/meadow-bundle-imports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input }) });
      let value = await response.json() as MeadowBundleImportStatus & { error?: string };
      if (!response.ok) throw new Error(value.error ?? 'Could not start the import.');
      while (current === generation.current) {
        setStatus(value);
        if (value.stage === 'ready') { readyCallback.current?.(value); return; }
        if (value.stage === 'failed') return;
        await new Promise(resolve => window.setTimeout(resolve, POLL_INTERVAL_MS));
        const poll = await apiRequest(`bundles/meadow-bundle-imports/${encodeURIComponent(value.importId)}`);
        value = await poll.json() as MeadowBundleImportStatus & { error?: string };
        if (!poll.ok) throw new Error(value.error ?? 'The import stopped responding.');
      }
    } catch (error) {
      if (current !== generation.current) return;
      setStatus(null);
      setRequestError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const reset = useCallback(() => { generation.current += 1; setStatus(null); setRequestError(null); }, []);
  const active = Boolean(status && status.stage !== 'ready' && status.stage !== 'failed');
  return { status, requestError, active, start, reset };
}
