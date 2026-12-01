/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { toolHref, type ToolDirectoryResponse, type ToolLink } from '../../../../../shared_code/shared_dev/toolLinks.js';

/** Header menu for moving between the development tools. Dev Tools is current. */
export function ToolMenu() {
  const [open, setOpen] = useState(false);
  const [tools, setTools] = useState<ToolLink[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const menuId = useId();
  const container = useRef<globalThis.HTMLDivElement>(null);

  const refresh = useCallback(() => {
    fetch('/api/tools')
      .then(async response => {
        const body = await response.json() as ToolDirectoryResponse & { error?: string };
        if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
        setTools(body.tools);
        setError(null);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not list tools'));
  }, []);

  useEffect(refresh, [refresh]);
  useEffect(() => {
    if (!open) return;
    refresh();
    const close = (event: globalThis.MouseEvent) => { if (!container.current?.contains(event.target as globalThis.Node)) setOpen(false); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open, refresh]);

  const item = 'flex w-full items-center gap-2 px-3 py-2 text-left text-sm';
  return <div ref={container} className="relative">
    <button
      type="button"
      aria-label="Tools"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={menuId}
      onClick={() => setOpen(value => !value)}
      className="flex h-8 w-8 items-center justify-center rounded border border-neutral-300 text-neutral-700 hover:bg-neutral-50"
    >
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
      </svg>
    </button>
    {open && <div id={menuId} role="menu" aria-label="Meadow tools" className="absolute right-0 top-full z-30 mt-1 w-60 rounded-lg border border-neutral-200 bg-white py-1 shadow-lg">
      {error && <p role="alert" className="px-3 py-2 text-xs text-red-700">{error}</p>}
      {!tools && !error && <p className="px-3 py-2 text-xs text-neutral-500">Checking tools…</p>}
      {tools?.map(tool => {
        const href = toolHref(tool, null);
        if (tool.current) {
          return <a key={tool.id} role="menuitem" href="/" aria-current="page" className={`${item} font-semibold text-brand-700 hover:bg-neutral-50`}>
            <span aria-hidden="true" className="w-3">✓</span>{tool.label}
          </a>;
        }
        if (!href) {
          return <span key={tool.id} role="menuitem" aria-disabled="true" className={`${item} cursor-not-allowed text-neutral-400`}>
            <span aria-hidden="true" className="w-3" />
            <span>{tool.label}<span className="block text-xs">{tool.unavailableReason}</span></span>
          </span>;
        }
        return <a key={tool.id} role="menuitem" href={href} className={`${item} text-neutral-800 hover:bg-neutral-50`}>
          <span aria-hidden="true" className="w-3" />{tool.label}
        </a>;
      })}
    </div>}
  </div>;
}
