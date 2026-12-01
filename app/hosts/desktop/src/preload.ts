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

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  MeadowDesktopBridge,
  SoftwareUpdateState,
} from '../../../contracts/types/shared/app-shell/desktopBridge';

function subscribe<T extends unknown[]>(channel: string, callback: (...values: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, ...values: unknown[]) => callback(...values as T);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

// The renderer's only access to the desktop host. Its shape is the shared
// MeadowDesktopBridge contract, which the web client declares as window.electronAPI.
const bridge: MeadowDesktopBridge = {
  getBackendConnection: () => ipcRenderer.invoke('get-backend-connection'),
  getTargetPageInfo: () => ipcRenderer.invoke('get-target-page-info'),

  onOpenFindInBundles: (callback) => {
    ipcRenderer.on('open-find-in-bundles', (_event, options) => callback(options));
  },
  offOpenFindInBundles: () => {
    ipcRenderer.removeAllListeners('open-find-in-bundles');
  },

  showOpenDialog: (options) => ipcRenderer.invoke('show-open-dialog', options),
  showSaveDialog: (options) => ipcRenderer.invoke('show-save-dialog', options),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),

  getUpdateState: () => ipcRenderer.invoke('software-update:status'),
  checkForUpdate: () => ipcRenderer.invoke('software-update:check'),
  downloadUpdate: () => ipcRenderer.invoke('software-update:download'),
  installUpdate: () => ipcRenderer.invoke('software-update:install'),
  onUpdateState: (callback) => subscribe<[SoftwareUpdateState]>('software-update:state', callback),
  onOpenSoftwareUpdate: (callback) => subscribe<[]>('software-update:open', callback),
};

contextBridge.exposeInMainWorld('electronAPI', bridge);
