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
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { MeadowApplication } from './MeadowApplication';
import { initializeApiConfig } from '../utils/apiConfig';
import { logger } from '../utils/logger';
import { startBrowserSessionHeartbeat } from './browserSessionHeartbeat';
import { restoreEditorCheckpoint } from '../utils/restoreEditorCheckpoint';
import './index.css';

const initializeApp = async () => {
  startBrowserSessionHeartbeat();
  let leaving = false;
  const onPageHide = () => { leaving = true; };
  window.addEventListener('pagehide', onPageHide, { once: true });
  try {
    logger.info('Initializing API configuration...');
    await initializeApiConfig();
    await restoreEditorCheckpoint();
    logger.info('API configuration initialized successfully');
  } catch (error) {
    if (!leaving) logger.error('Failed to initialize API configuration:', error);
  }

  window.removeEventListener('pagehide', onPageHide);
  if (leaving) return;
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <MeadowApplication />
      </BrowserRouter>
    </React.StrictMode>,
  );
};

initializeApp();
