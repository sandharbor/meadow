import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { MeadowApplication } from '../../app/clients/web/src/shared/app-shell/MeadowApplication';
import { initializeApiConfig, setApiBaseUrl } from '../../app/clients/web/src/shared/utils/apiConfig';
import { restoreEditorCheckpoint } from '../../app/clients/web/src/shared/utils/restoreEditorCheckpoint';
import { ensureBrowserRuntime } from './browser-runtime';
import '../../app/clients/web/src/shared/app-shell/index.css';

const root = createRoot(document.getElementById('root')!);
try {
  await ensureBrowserRuntime();
  setApiBaseUrl(new URL('./api', window.location.href).pathname);
  await initializeApiConfig();
  await restoreEditorCheckpoint();
  const response = await fetch('./__lab/status');
  if (!response.ok) throw new Error('Could not initialize the browser app');
  const status = await response.json();
  const initialPath = typeof status.initialPath === 'string' ? status.initialPath : '/';
  root.render(
    <MemoryRouter initialEntries={[initialPath]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <MeadowApplication />
    </MemoryRouter>,
  );
} catch (error) {
  root.render(<div role="alert">Could not start Meadow: {(error as Error).message}</div>);
}
