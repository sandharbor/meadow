import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureBrowserRuntime } from './browser-runtime';
import './lab.css';

interface CheckpointSummary {
  id: string;
  runId: string;
  scenario: string;
  index: number;
  message: string;
  hasServiceState: boolean;
}

const checkpointParam = new URLSearchParams(window.location.search).get('checkpoint');

function Lab() {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checkpoint, setCheckpoint] = useState<CheckpointSummary | null>(null);
  const [key, setKey] = useState(0);

  useEffect(() => {
    void (async () => {
      await ensureBrowserRuntime();
      if (checkpointParam) {
        const response = await fetch('./__lab/load-checkpoint', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packetUrl: checkpointParam }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load checkpoint');
        setCheckpoint(data.checkpoint ?? null);
      } else {
        const response = await fetch('./__lab/status');
        if (!response.ok) throw new Error((await response.json()).error);
      }
      setReady(true);
    })().catch(err => setError(err.message));
  }, []);

  async function reset() {
    setBusy(true);
    setError('');
    try {
      await ensureBrowserRuntime();
      // The worker can reset data after the static server has stopped, but the
      // replacement iframe would be blank. Check its document before resetting.
      try {
        const shell = await fetch('./app.html', { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
        if (!shell.ok || !shell.headers.get('content-type')?.includes('text/html')) throw new Error('App document unavailable');
        await shell.text();
      } catch {
        throw new Error('The app files are unavailable. Restart the static web server, then try Reset example again.');
      }
      const response = await fetch('./__lab/reset', { method: 'POST' });
      if (!response.ok) throw new Error((await response.json()).error);
      try { localStorage.removeItem('meadow.editor-checkpoint-restored'); } catch { /* ignore */ }
      setKey(value => value + 1);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  const title = checkpoint ? `Checkpoint #${checkpoint.index}` : 'Meadow Browser Lab';
  const subtitle = checkpoint
    ? `${checkpoint.message} · ${checkpoint.scenario}`
    : 'Explore the example · Curate · Generate a preview';
  const resetLabel = checkpoint ? 'Reset checkpoint' : 'Reset example';

  return <main className="lab">
    <header className="lab-toolbar">
      <div><strong>{title}</strong><span>{subtitle}</span></div>
      <button onClick={reset} disabled={!ready || busy}>{busy ? 'Resetting…' : resetLabel}</button>
    </header>
    {error
      ? <div role="alert" className="lab-message">{error}</div>
      : ready && !busy
        ? <iframe key={key} title="Meadow application" src="./app.html" />
        : <div role="status" className="lab-message">{busy ? 'Restoring the example…' : 'Loading Meadow and its graph engine…'}</div>}
    <footer>
      {checkpoint?.hasServiceState
        ? 'Browser checkpoint session: local curation, sourcing, and preview run in-browser. Captured cloud/service publishing state is not live.'
        : 'Prototype: changes stay in this browser. Git saves, publishing, and desktop file operations are unavailable.'}
    </footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Lab />);
