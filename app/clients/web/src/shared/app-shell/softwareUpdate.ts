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

import { useEffect, useState } from 'react';
import type { SoftwareUpdateState } from './desktopBridge';

/** The desktop host's Software Update state, or null outside the desktop app. */
export function useSoftwareUpdateState(): SoftwareUpdateState | null {
  const [state, setState] = useState<SoftwareUpdateState | null>(null);

  useEffect(() => {
    const bridge = window.electronAPI;
    if (typeof bridge?.onUpdateState !== 'function' || typeof bridge.getUpdateState !== 'function') return;
    let active = true;
    let pushed = false;
    const unsubscribe = bridge.onUpdateState(next => {
      pushed = true;
      if (active) setState(next);
    });
    // A pushed change is newer than the initial status reply.
    void bridge.getUpdateState()
      .then(next => { if (active && !pushed) setState(next); })
      .catch(() => undefined);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return state;
}

/** Subscribes to the application menu's request to show the Software Update dialog. */
export function useOpenSoftwareUpdateRequests(open: () => void): void {
  useEffect(() => {
    const bridge = window.electronAPI;
    if (typeof bridge?.onOpenSoftwareUpdate !== 'function') return;
    return bridge.onOpenSoftwareUpdate(open);
  }, [open]);
}

/**
 * The title-bar indicator's label, or null when there is nothing to act on.
 * A failure is shown only once a release was offered, so a failed check on
 * its own never draws attention.
 */
export function softwareUpdateIndicatorLabel(state: SoftwareUpdateState | null): string | null {
  if (!state) return null;
  switch (state.phase) {
    case 'available':
      return state.version ? `Update to ${state.version}` : 'Update available';
    case 'downloading':
      return `Downloading ${state.percent ?? 0}%`;
    case 'ready':
      return 'Restart to update';
    case 'installing':
      return 'Restarting…';
    case 'error':
      return state.version ? 'Update failed' : null;
    default:
      return null;
  }
}
