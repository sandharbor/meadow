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

import React from 'react';
import type { SoftwareUpdateState } from '../desktopBridge';
import { softwareUpdateIndicatorLabel } from '../softwareUpdate';

interface TitleBarProps {
  softwareUpdate?: SoftwareUpdateState | null;
  onOpenSoftwareUpdate?: () => void;
}

const noDrag = { WebkitAppRegion: 'no-drag' } as React.CSSProperties;

/** Meadow's own 28px window title bar. The left end stays clear for the window controls. */
const TitleBar: React.FC<TitleBarProps> = ({ softwareUpdate = null, onOpenSoftwareUpdate }) => {
  const updateLabel = softwareUpdateIndicatorLabel(softwareUpdate);
  const failed = softwareUpdate?.phase === 'error';
  return (
    <header
      className="fixed top-0 left-0 right-0 flex items-center justify-center h-[28px] bg-gray-200 text-gray-800 select-none z-50"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <span className="text-sm font-medium">Meadow</span>
      {updateLabel && (
        <button
          type="button"
          onClick={onOpenSoftwareUpdate}
          style={noDrag}
          title={softwareUpdate?.version ? `Meadow ${softwareUpdate.version}` : 'Software Update'}
          className={`absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 h-5 px-2.5 rounded-full text-xs font-medium whitespace-nowrap tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
            failed
              ? 'bg-red-100 text-red-700 hover:bg-red-200'
              : 'bg-blue-600 text-white hover:bg-blue-700'
          }`}
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {failed
              ? <path d="M8 4.5v4M8 11.5h.01" />
              : <path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10" />}
          </svg>
          {updateLabel}
        </button>
      )}
    </header>
  );
};

export default TitleBar;
