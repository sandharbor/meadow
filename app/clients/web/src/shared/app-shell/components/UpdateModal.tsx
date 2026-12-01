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

import React, { useState } from 'react';
import Modal from '../../components/Modal';
import type { MeadowDesktopBridge, SoftwareUpdateState } from '../desktopBridge';

interface UpdateModalProps {
  isOpen: boolean;
  onClose: () => void;
  state: SoftwareUpdateState | null;
}

type Request = 'checkForUpdate' | 'downloadUpdate' | 'installUpdate';

const primaryButton = 'w-full bg-blue-600 text-white py-2 px-4 rounded hover:bg-blue-700 transition-colors disabled:opacity-60 disabled:cursor-default';
const secondaryButton = 'w-full bg-gray-600 text-white py-2 px-4 rounded hover:bg-gray-700 transition-colors disabled:opacity-60 disabled:cursor-default';

const Spinner: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex flex-col items-center justify-center py-8">
    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mb-4"></div>
    <p className="text-gray-600">{label}</p>
  </div>
);

/**
 * The Software Update dialog. The desktop host owns the flow and pushes every
 * state change; this dialog only shows that state and forwards approvals.
 */
const UpdateModal: React.FC<UpdateModalProps> = ({ isOpen, onClose, state }) => {
  const [pending, setPending] = useState<Request | null>(null);

  if (!isOpen) return null;

  const request = (name: Request) => {
    const bridge: MeadowDesktopBridge | undefined = window.electronAPI;
    if (typeof bridge?.[name] !== 'function' || pending) return;
    setPending(name);
    // The resulting state arrives through the pushed state channel.
    void bridge[name]().catch(() => undefined).finally(() => setPending(null));
  };

  const renderContent = () => {
    if (!state || state.phase === 'checking') return <Spinner label="Checking for updates..." />;

    switch (state.phase) {
      case 'disabled':
        return (
          <div className="flex flex-col items-center py-8">
            <p className="text-gray-800 font-medium mb-2">Software Update is unavailable</p>
            <p className="text-gray-500 text-sm text-center">{state.reason}</p>
            <p className="text-gray-500 text-sm mt-2">You are on Meadow {state.currentVersion}.</p>
          </div>
        );

      case 'idle':
        return (
          <div className="flex flex-col items-center justify-center py-8">
            <div className="text-green-600 text-4xl mb-4">&#10003;</div>
            <p className="text-gray-800 font-medium">You&apos;re up to date!</p>
            <p className="text-gray-500 text-sm mt-2">Meadow {state.currentVersion} is the latest version.</p>
          </div>
        );

      case 'available':
        return (
          <div className="py-4">
            <p className="text-gray-800 font-medium mb-2">Meadow {state.version} is available</p>
            <p className="text-gray-500 text-sm mb-4">You are on Meadow {state.currentVersion}.</p>
            <button type="button" onClick={() => request('downloadUpdate')} disabled={pending !== null} className={primaryButton}>
              Download
            </button>
          </div>
        );

      case 'downloading': {
        const percent = state.percent ?? 0;
        return (
          <div className="flex flex-col items-center py-8">
            <p className="text-gray-600 mb-4">Downloading Meadow {state.version}...</p>
            <div
              role="progressbar"
              aria-label="Download progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="w-full bg-gray-200 rounded-full h-3 mb-2"
            >
              <div className="bg-blue-600 h-3 rounded-full transition-all duration-300" style={{ width: `${percent}%` }}></div>
            </div>
            <p className="text-gray-500 text-sm tabular-nums">{percent}%</p>
          </div>
        );
      }

      case 'ready':
        return (
          <div className="flex flex-col items-center py-8">
            <div className="text-green-600 text-4xl mb-4">&#10003;</div>
            <p className="text-gray-800 font-medium mb-2">Meadow {state.version} is ready to install</p>
            <p className="text-gray-500 text-sm mb-4 text-center">Meadow will quit, install the update, and reopen.</p>
            <button type="button" onClick={() => request('installUpdate')} disabled={pending !== null} className={primaryButton}>
              Restart to Update
            </button>
          </div>
        );

      case 'installing':
        return <Spinner label={`Restarting to install Meadow ${state.version ?? ''}...`} />;

      case 'error':
        return (
          <div className="flex flex-col items-center py-8">
            <div className="text-red-500 text-4xl mb-4">!</div>
            <p className="text-gray-800 font-medium mb-2">Update Error</p>
            <p className="text-gray-500 text-sm mb-4 text-center">{state.error}</p>
            <button
              type="button"
              onClick={() => request(state.failedOperation === 'install' ? 'installUpdate' : state.failedOperation === 'download' ? 'downloadUpdate' : 'checkForUpdate')}
              disabled={pending !== null}
              className={secondaryButton}
            >
              {state.failedOperation === 'install' ? 'Restart to Update' : 'Try Again'}
            </button>
          </div>
        );
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Software Update"
      className="w-[480px]"
    >
      {renderContent()}
    </Modal>
  );
};

export default UpdateModal;
