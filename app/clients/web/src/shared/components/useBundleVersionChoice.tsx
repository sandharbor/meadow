/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BundleVersionOffer } from '../../../../../contracts/types/shared/sourcing/meadowBundleImport.js';
import { apiRequest } from '../utils/apiClient.js';
import Modal from './Modal.js';

interface Prompt {
  offer: BundleVersionOffer;
  resolve: (accept: boolean) => void;
  reject: (error: Error) => void;
}

/** Initial imports and explicit refreshes ask the same question, once per distinct location. */
export function useBundleVersionChoice(scope: string) {
  const [prompt, setPrompt] = useState<Prompt>();
  const active = useRef<Prompt>();
  const epoch = useRef(0);
  useEffect(() => {
    setPrompt(undefined);
    const current = epoch.current;
    return () => {
      epoch.current = current + 1;
      active.current?.reject(new Error('Import closed.'));
      active.current = undefined;
    };
  }, [scope]);

  const requestWithChoice = useCallback(async <T,>(path: string, body: object): Promise<T> => {
    const started = epoch.current;
    const versionChoices: (BundleVersionOffer & { accept: boolean })[] = [];
    for (;;) {
      const response = await apiRequest(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(versionChoices.length ? { ...body, versionChoices } : body),
      });
      const value = await response.json() as T & { error?: string; versionOffers?: BundleVersionOffer[] };
      if (!response.ok) throw new Error(value.error ?? 'Could not update sources.');
      if (!value.versionOffers?.length) return value;
      for (const offer of value.versionOffers) {
        if (epoch.current !== started) throw new Error('Import closed.');
        const accept = await new Promise<boolean>((resolve, reject) => {
          active.current = { offer, resolve, reject };
          setPrompt(active.current);
        });
        versionChoices.push({ ...offer, accept });
      }
      if (epoch.current !== started) throw new Error('Import closed.');
    }
  }, []);

  const choose = (accept: boolean) => {
    active.current = undefined;
    setPrompt(undefined);
    prompt?.resolve(accept);
  };
  const versionDialog = prompt && createPortal(
    <Modal isOpen manageFocus title="Use the newer Meadow bundle?" onClose={() => choose(false)} className="w-full max-w-lg">
      <p className="text-sm">Switch to refresh from the new location. If you keep the current version, you can switch later from the editor.</p>
      <dl className="my-4 break-all text-sm">
        <dt className="font-medium">Current location</dt><dd>{prompt.offer.input}</dd>
        <dt className="mt-3 font-medium">New location</dt><dd>{prompt.offer.newerInput}</dd>
      </dl>
      <div className="flex justify-end gap-2">
        <button type="button" className="rounded border px-3 py-2" onClick={() => choose(false)}>Keep current version</button>
        <button type="button" className="rounded bg-blue-700 px-3 py-2 text-white" onClick={() => choose(true)}>Use newer version</button>
      </div>
    </Modal>, document.body);
  return { requestWithChoice, versionDialog };
}
