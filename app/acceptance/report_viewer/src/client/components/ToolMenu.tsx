import { ReportLink as Link } from '../ReportLink.tsx';
/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react'

import { toolHref, type ToolDirectoryResponse, type ToolLink } from '../../../../../shared_code/shared_dev/toolLinks.ts'

/** The base path the viewer is mounted under on a shared origin, if any. */
export function mountedBase(): string | null {
  return document.querySelector('meta[name="meadow-report-base"]')?.getAttribute('content') || null
}

/** Header menu for moving between the development tools. E2E Reports is current. */
export const ToolMenu: React.FC = () => {
  const [open, setOpen] = useState(false)
  const [tools, setTools] = useState<ToolLink[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const menuId = useId()
  const ref = useRef<HTMLDivElement>(null)

  const refresh = useCallback(() => {
    fetch('/api/tools')
      .then(async response => {
        const body = await response.json() as ToolDirectoryResponse & { error?: string }
        if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)
        setTools(body.tools)
        setError(null)
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Could not list tools'))
  }, [])

  useEffect(refresh, [refresh])
  useEffect(() => {
    if (!open) return
    refresh()
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as HTMLElement)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape) }
  }, [open, refresh])

  const base = mountedBase()
  const item = 'flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs'
  return (
    <div ref={ref} className="relative flex items-center">
      <button
        type="button"
        aria-label="Tools"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(value => !value)}
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
      >
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
        </svg>
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label="Meadow tools" className="absolute top-full right-0 z-30 mt-1 min-w-[200px] rounded border border-neutral-200 bg-white py-1 shadow-lg">
          {error && <p role="alert" className="px-3 py-1 text-xs text-red-700">{error}</p>}
          {!tools && !error && <p className="px-3 py-1 text-xs text-neutral-500">Checking tools…</p>}
          {tools?.map(tool => {
            if (tool.current) {
              return (
                <Link key={tool.id} role="menuitem" to="/" aria-current="page" onClick={() => setOpen(false)} className={`${item} font-semibold text-brand-700 hover:bg-neutral-50`}>
                  <span aria-hidden="true" className="w-3">✓</span>{tool.label}
                </Link>
              )
            }
            const href = toolHref(tool, base)
            if (!href) {
              return (
                <span key={tool.id} role="menuitem" aria-disabled="true" className={`${item} cursor-not-allowed text-neutral-400`}>
                  <span aria-hidden="true" className="w-3" />
                  <span>{tool.label}<span className="block text-[11px]">{tool.unavailableReason}</span></span>
                </span>
              )
            }
            return (
              <a key={tool.id} role="menuitem" href={href} className={`${item} text-neutral-800 hover:bg-neutral-50`}>
                <span aria-hidden="true" className="w-3" />{tool.label}
              </a>
            )
          })}
        </div>
      )}
    </div>
  )
}
