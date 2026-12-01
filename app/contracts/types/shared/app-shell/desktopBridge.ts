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

import type { FindInBundlesOptions } from '../bundle-management/findInBundlesOptions.js';

/**
 * Where the desktop Software Update flow is.
 *
 * - `disabled`: this build or run cannot update; `reason` says why.
 * - `idle`: no newer release was found by the last check (or none has run yet).
 * - `checking`: a check the person asked for is running.
 * - `available`: `version` can be downloaded with the person's approval.
 * - `downloading`: `percent` of `version` has been downloaded.
 * - `ready`: `version` has its archive digest checked; restarting starts native validation and installation.
 * - `installing`: Meadow is quitting so the installer can replace it.
 * - `error`: the last requested step failed; `error` is a person-facing message.
 */
export type SoftwareUpdatePhase =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error';

export interface SoftwareUpdateState {
  phase: SoftwareUpdatePhase;
  currentVersion: string;
  /** The offered release. It is kept through download, restart and their failures. */
  version?: string;
  percent?: number;
  error?: string;
  /** The operation that failed; retries must not infer approval from a version. */
  failedOperation?: 'check' | 'download' | 'install';
  /** Why updates are disabled. */
  reason?: string;
  feedUrl?: string;
  /** True when update-override.json selected the feed. */
  overridden?: boolean;
}

export interface DesktopOpenDialogOptions {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
  properties?: Array<'openFile' | 'openDirectory' | 'multiSelections' | 'showHiddenFiles' | 'createDirectory'>;
}

export interface DesktopSaveDialogOptions {
  title?: string;
  defaultPath?: string;
  buttonLabel?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
}

/** The API the desktop preload exposes to the renderer as `window.electronAPI`. */
export interface MeadowDesktopBridge {
  getBackendConnection: () => Promise<{ baseUrl: string; capability: string }>;
  getTargetPageInfo: () => Promise<FindInBundlesOptions | null>;
  onOpenFindInBundles: (callback: (options: FindInBundlesOptions) => void) => void;
  offOpenFindInBundles: () => void;
  showOpenDialog: (options: DesktopOpenDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>;
  showSaveDialog: (options: DesktopSaveDialogOptions) => Promise<{ canceled: boolean; filePath?: string }>;
  openExternal: (url: string) => Promise<void>;
  getAppVersion: () => Promise<string>;

  /** Software Update. Each request resolves with the resulting state, which is also pushed. */
  getUpdateState: () => Promise<SoftwareUpdateState>;
  checkForUpdate: () => Promise<SoftwareUpdateState>;
  /** Downloads the available release; after a failure it checks again first. */
  downloadUpdate: () => Promise<SoftwareUpdateState>;
  /** Quits and installs a downloaded release. */
  installUpdate: () => Promise<SoftwareUpdateState>;
  /** Receives every state change. Returns an unsubscribe function. */
  onUpdateState: (callback: (state: SoftwareUpdateState) => void) => () => void;
  /** The application menu asks the renderer to show the Software Update dialog. Returns an unsubscribe function. */
  onOpenSoftwareUpdate: (callback: () => void) => () => void;
}
