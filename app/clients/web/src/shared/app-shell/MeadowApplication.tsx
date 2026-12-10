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

import React, { useState, useEffect, useCallback } from 'react'
import { Routes, Route } from 'react-router-dom'
import BundleEditor from './components/BundleEditor'
import { AppShellComponentBundleList as BundleList } from '../../areas/bundles/exported.js';
import TitleBar from './components/TitleBar'
import UpdateModal from './components/UpdateModal'
import { useOpenSoftwareUpdateRequests, useSoftwareUpdateState } from './softwareUpdate'
import { FindInBundlesOptions } from '../../../../../contracts/types/shared/bundle-management/findInBundlesOptions'
import { appPlacePath } from '../../../../../contracts/places/index.js'
import { PlaceProvider } from './places/PlaceProvider'
import { useOpenLink } from '../places/placeContext'

/** The desktop host's meadow://find-in-bundles links arrive as an App Place link. */
const FindInBundlesDeepLinkListener: React.FC = () => {
  const openLink = useOpenLink();

  useEffect(() => {
    if (!window.electronAPI) return;

    window.electronAPI.onOpenFindInBundles((findInBundlesOptions: FindInBundlesOptions) => {
      openLink(appPlacePath({
        page: 'bundle-list',
        surface: {
          name: 'find',
          parameters: { vault: findInBundlesOptions.vaultPath, folder: findInBundlesOptions.folderPath, page: findInBundlesOptions.pageName },
        },
      }));
    });

    return () => {
      window.electronAPI.offOpenFindInBundles();
    };
  }, [openLink]);

  return null;
};

export const MeadowApplication: React.FC = () => {
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const softwareUpdate = useSoftwareUpdateState();
  const openSoftwareUpdate = useCallback(() => setIsUpdateModalOpen(true), []);
  useOpenSoftwareUpdateRequests(openSoftwareUpdate);

  return (
    <>
      <PlaceProvider>
        <FindInBundlesDeepLinkListener />
        <TitleBar softwareUpdate={softwareUpdate} onOpenSoftwareUpdate={openSoftwareUpdate} />

        <div className="h-[calc(100vh-28px)] mt-[28px] overflow-hidden">
          <Routes>
            <Route path="/" element={<BundleList />} />
            <Route path="/bundle/:slug" element={<BundleEditor />} />
          </Routes>
        </div>
      </PlaceProvider>

      <UpdateModal
        state={softwareUpdate}
        isOpen={isUpdateModalOpen}
        onClose={() => setIsUpdateModalOpen(false)}
      />
    </>
  );
};

