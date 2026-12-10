import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureBrowserRuntime } from './browser-runtime';
import './shell.css';

interface CheckpointSummary {
  id: string;
  runId: string;
  scenario: string;
  scenarioName: string;
  index: number;
  message: string;
  hasServiceState: boolean;
}

const params = new URLSearchParams(window.location.search);
const checkpointParam = params.get('checkpoint');
const checkpointMode = Boolean(checkpointParam);
const scenarioHref = sameOriginHref(params.get('from'));

/** Only follow a back-link to a page on this site. */
function sameOriginHref(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.href);
    return url.origin === window.location.origin ? url.href : null;
  } catch { return null; }
}

function Shell() {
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
        if (data.checkpoint) document.title = `Checkpoint #${data.checkpoint.index} · ${data.checkpoint.scenarioName}`;
      } else {
        const response = await fetch('./__lab/status');
        if (!response.ok) throw new Error((await response.json()).error);
      }
      setReady(true);
    })().catch(err => setError(err.message));
  }, []);

  const resetLabel = checkpointMode ? 'Reset checkpoint' : 'Reset example';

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
        throw new Error(`The app files are unavailable. Restart the static web server, then try ${resetLabel} again.`);
      }
      const response = await fetch('./__lab/reset', { method: 'POST' });
      if (!response.ok) throw new Error((await response.json()).error);
      try { localStorage.removeItem('meadow.editor-checkpoint-restored'); } catch { /* ignore */ }
      setKey(value => value + 1);
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return <main className="shell">
    <header className="shell-bar">
      <div className="shell-context">
        {checkpoint
          ? <nav className="shell-crumbs" aria-label="Checkpoint">
              <span className="shell-muted">Scenario</span>
              {scenarioHref
                ? <a href={scenarioHref} title="Back to this scenario in SpecBench">{checkpoint.scenarioName}</a>
                : <span>{checkpoint.scenarioName}</span>}
              <span className="shell-separator" aria-hidden="true">/</span>
              <strong>Checkpoint #{checkpoint.index}</strong>
            </nav>
          : checkpointMode
            ? <nav className="shell-crumbs" aria-label="Checkpoint"><strong>Checkpoint</strong></nav>
            : <nav className="shell-crumbs"><strong>Meadow</strong><span className="shell-muted">Example bundle</span></nav>}
        <p className="shell-message">
          {checkpoint ? checkpoint.message : checkpointMode ? 'Loading checkpoint…' : 'Explore the example · Curate · Generate a preview'}
        </p>
      </div>
      <button type="button" className="shell-button" onClick={reset} disabled={!ready || busy}>{busy ? 'Resetting…' : resetLabel}</button>
    </header>
    {error
      ? <div role="alert" className="shell-status shell-error">{error}</div>
      : ready && !busy
        ? <iframe key={key} title="Meadow application" src="./app.html" />
        : <div role="status" className="shell-status">{busy ? (checkpointMode ? 'Restoring the checkpoint…' : 'Restoring the example…') : 'Loading the app…'}</div>}
    <footer>
      {checkpoint?.hasServiceState
        ? 'Browser checkpoint session: local curation, sourcing, and preview run in-browser. Captured cloud/service publishing state is not live.'
        : 'Changes stay in this browser. Git saves, publishing, and desktop file operations are unavailable.'}
    </footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Shell />);
