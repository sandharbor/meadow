/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { useEffect, useRef, useState } from 'react'
import { browserAppCheckpointUrl, isStaticExport } from '../staticExport.ts'
import { resolveDevToolsUrl } from '../devTools.ts'

type ServiceTarget = 'local' | 'hosted'

/** What Dev Tools reports for one checkpoint (GET /api/checkpoints/:runId/:scenario). */
interface CheckpointOption {
  index: number
  message: string
  openable: boolean
  unavailableReason?: string
  hostedAvailable: boolean
  hostedUnavailableReason?: string
  /** Where in the app the checkpoint was taken; the fork opens there. */
  placeDescription?: string
}

// Every checkpoint callout in a scenario asks the same question at once;
// share the in-flight request rather than sending one per callout.
const inFlight = new Map<string, Promise<{ checkpoints?: CheckpointOption[]; error?: string }>>()
function fetchCheckpointOptions(runId: string, scenario: string) {
  const key = `${runId}/${scenario}`
  let request = inFlight.get(key)
  if (!request) {
    request = resolveDevToolsUrl()
      .then(url => fetch(`${url}/api/checkpoints/${encodeURIComponent(runId)}/${encodeURIComponent(scenario)}`))
      .then(response => response.json() as Promise<{ checkpoints?: CheckpointOption[]; error?: string }>)
      .finally(() => inFlight.delete(key))
    inFlight.set(key, request)
  }
  return request
}

const TARGET_LABELS: Record<ServiceTarget, string> = { local: 'Local', hosted: 'Hosted Development' }

/**
 * Fork the scenario at a checkpoint: Dev Tools restores the saved state and
 * launches the app. Open always uses Local; the arrow offers Hosted
 * Development, disabled with its reason when it could not work. This mirrors
 * the Dev Tools split button.
 */
export function CheckpointOpenControl({ runId, scenario, index }: { runId: string; scenario: string; index: number }) {
  const [option, setOption] = useState<CheckpointOption | null>(null)
  const [unavailable, setUnavailable] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [status, setStatus] = useState<{ tone: 'busy' | 'done' | 'error'; text: string } | null>(null)
  const container = useRef<HTMLDivElement>(null)

  const browserLaunch = isStaticExport() ? browserAppCheckpointUrl(runId, scenario, index) : null

  useEffect(() => {
    if (isStaticExport()) {
      if (!browserLaunch) setUnavailable('Opening this checkpoint requires a Meadow runtime.')
      return
    }
    let cancelled = false
    setOption(null); setUnavailable(null); setStatus(null)
    fetchCheckpointOptions(runId, scenario)
      .then(data => {
        if (cancelled) return
        const found = data.checkpoints?.find(candidate => candidate.index === index)
        if (found) setOption(found)
        else setUnavailable(data.error ?? 'This run recorded no restorable checkpoint here.')
      })
      .catch(() => { if (!cancelled) setUnavailable('Dev Tools is not running. Start it with /dev (scripts/dev-and-specbench.sh).') })
    return () => { cancelled = true }
  }, [runId, scenario, index, browserLaunch])

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: MouseEvent) => { if (!container.current?.contains(event.target as globalThis.Node)) setMenuOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  const open = async (serviceTarget: ServiceTarget) => {
    setMenuOpen(false)
    setStatus({ tone: 'busy', text: 'Opening in Dev Tools…' })
    try {
      const url = await resolveDevToolsUrl()
      const response = await fetch(`${url}/api/saved-states/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: { kind: 'checkpoint', runId, scenario, checkpoint: index }, serviceTarget, launch: 'app' }),
      })
      const data = await response.json() as { error?: string }
      if (!response.ok) throw new Error(data.error ?? `Dev Tools could not open this checkpoint (${response.status})`)
      setStatus({ tone: 'done', text: `Opened in Dev Tools with ${TARGET_LABELS[serviceTarget]}` })
    } catch (error) {
      setStatus({ tone: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  }

  const targets: Record<ServiceTarget, { available: boolean; reason?: string }> = option
    ? {
        local: { available: option.openable, reason: option.unavailableReason },
        hosted: { available: option.hostedAvailable, reason: option.unavailableReason ?? option.hostedUnavailableReason },
      }
    : { local: { available: false, reason: unavailable ?? undefined }, hosted: { available: false, reason: unavailable ?? undefined } }
  const busy = status?.tone === 'busy'

  if (browserLaunch) {
    return (
      <div ref={container} className="relative flex shrink-0 items-center gap-2" data-testid="checkpoint-open-control">
        <a
          href={browserLaunch.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open checkpoint ${index} in Browser`}
          title={browserLaunch.place ? `Opens in browser at ${browserLaunch.place}` : 'Open this checkpoint in the browser app'}
          className="rounded bg-brand-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-brand-700"
        >
          Open in Browser
        </a>
        {browserLaunch.hasServiceState && (
          <span className="text-[11px] text-neutral-500">Local workflows only</span>
        )}
      </div>
    )
  }

  return (
    <div ref={container} className="relative flex shrink-0 items-center gap-2" data-testid="checkpoint-open-control">
      <div className="flex whitespace-nowrap">
        <button
          type="button"
          aria-label={`Open checkpoint ${index} in Dev Tools with Local`}
          title={targets.local.available ? (option?.placeDescription ? `Opens at ${option.placeDescription}` : undefined) : targets.local.reason}
          disabled={busy || !targets.local.available}
          onClick={() => void open('local')}
          className="rounded-l bg-brand-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-brand-700 disabled:bg-neutral-300"
        >
          Open dev
        </button>
        <button
          type="button"
          aria-label={`More ways to open checkpoint ${index}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={busy || !option}
          onClick={() => setMenuOpen(value => !value)}
          className="rounded-r border-l border-brand-400 bg-brand-600 px-1.5 py-0.5 text-[11px] font-semibold text-white hover:bg-brand-700 disabled:bg-neutral-300"
        >
          ▾ Local
        </button>
      </div>
      {menuOpen && (
        <div role="menu" className="absolute left-0 top-full z-30 mt-1 w-72 rounded border border-neutral-200 bg-white py-1 shadow-lg">
          {(['local', 'hosted'] as const).map(target => (
            <button
              key={target}
              type="button"
              role="menuitem"
              disabled={!targets[target].available}
              onClick={() => void open(target)}
              className="block w-full px-3 py-1.5 text-left text-xs text-neutral-800 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:text-neutral-400 disabled:hover:bg-white"
            >
              <span className="font-medium">{TARGET_LABELS[target]}</span>
              {target === 'local' && <span className="ml-1 text-neutral-500">(default)</span>}
              {!targets[target].available && targets[target].reason && <span className="mt-0.5 block text-neutral-500">{targets[target].reason}</span>}
            </button>
          ))}
        </div>
      )}
      {(status || (!option && unavailable)) && (
        <span role="status" className={`text-[11px] ${status?.tone === 'error' ? 'text-red-700' : status?.tone === 'done' ? 'text-emerald-700' : 'text-neutral-500'}`}>
          {status?.text ?? unavailable}
        </span>
      )}
    </div>
  )
}
