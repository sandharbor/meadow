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

import { useState, useEffect, useCallback } from 'react'
import { ReportLink as Link } from '../ReportLink.tsx'
import { isStaticExport } from '../staticExport.ts'
import { RunEditor } from './RunEditor.tsx'
import { RunTabs } from './RunTabs.tsx'
import { RunCountHeadings, RunCountLegend, RunCounts, RunStatusBadge, runDuration, type Run } from './runSummary.tsx'
import {
  JobLogDialog, JobRow, buttonClass, isActiveJob, primaryButtonClass, runKey, timeAgo, useDismissedJobs, useReportTooling,
  type PublicationPlan, type ReportJob,
} from './ReportOperations.tsx'

export type { Run }

/** Saved Change Sets, counted for the section tabs. */
function useChangeSetCount(enabled: boolean) {
  const [count, setCount] = useState<number | undefined>()
  useEffect(() => {
    if (!enabled) return
    let active = true
    fetch('/api/change-sets').then(response => response.ok ? response.json() : null)
      .then(body => { if (active && body) setCount(body.changeSets.length) }).catch(() => {})
    return () => { active = false }
  }, [enabled])
  return count
}

export function useRuns() {
  const [runs, setRuns] = useState<Run[]>([])
  const [loading, setLoading] = useState(true)
  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/runs')
      if (res.ok) setRuns(await res.json())
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    void refresh()
    const interval = setInterval(() => { void refresh() }, 5000)
    return () => clearInterval(interval)
  }, [refresh])
  return { runs, loading, refresh }
}

/** Shared columns so counts and times line up from row to row on wide screens. */
const ROW_GRID = 'md:grid md:items-center md:gap-x-4'

export default function RunsList() {
  const { runs, loading, refresh } = useRuns()
  const live = !isStaticExport()
  const [archiveMode, setArchiveMode] = useState(false)
  const editable = live && !archiveMode
  const columns = editable ? 'md:grid-cols-[4.5rem_minmax(0,1fr)_6.5rem_10rem_3.5rem_2rem]' : 'md:grid-cols-[4.5rem_minmax(0,1fr)_6.5rem_10rem_3.5rem]'
  const tooling = useReportTooling(live)
  const changeSetCount = useChangeSetCount(live)
  const { isDismissed, dismiss } = useDismissedJobs()
  const [editing, setEditing] = useState<Run | null>(null)
  const [archiving, setArchiving] = useState<string | null>(null)
  const [logJob, setLogJob] = useState<ReportJob | null>(null)

  const archive = async (endpoint: string, runId: string) => {
    setArchiving(runId)
    try {
      const res = await fetch(`/api/runs/${runId}/${endpoint}`, { method: 'POST' })
      if (res.ok) {
        if (endpoint === 'archive-and-below') setArchiveMode(false)
        await refresh()
      }
    } catch {
      // ignore
    } finally {
      setArchiving(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-neutral-500 text-sm">
        Loading runs...
      </div>
    )
  }

  const { state } = tooling
  const latestE2E = state?.jobs.find(job => job.kind === 'e2e')
  const attentionJob = latestE2E && (isActiveJob(latestE2E) || (latestE2E.state !== 'complete' && !isDismissed(latestE2E.id))) ? latestE2E : null
  const sharedIn = new Map<string, PublicationPlan>()
  for (const publication of (state?.publications ?? []).filter(item => !item.remoteDeletedAt)) for (const runId of publication.runIds) { const key = runKey(publication.sourceId, runId); if (!sharedIn.has(key)) sharedIn.set(key, publication) }
  const multiSource = runs.some(item => item.sourceId !== runs[0]?.sourceId)

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 border-b border-neutral-200">
        <RunTabs sharedCount={state?.publications.length} changeSetCount={changeSetCount} />
        <div className="order-first mb-3 flex basis-full flex-wrap items-center justify-end gap-2 sm:order-none sm:basis-auto">
          {live && state?.operation && !attentionJob && <span role="status" className="text-sm text-neutral-600">{state.operation.label} in progress</span>}
          {live && <button
            onClick={() => setArchiveMode(!archiveMode)}
            className={archiveMode ? 'rounded border border-amber-300 bg-amber-100 px-3 py-1.5 text-sm text-amber-800 hover:bg-amber-200' : buttonClass}
          >
            {archiveMode ? 'Done archiving' : 'Archive…'}
          </button>}
          {live && <button className={primaryButtonClass} disabled={!state || tooling.busy} onClick={() => { void tooling.mutate('start', { kind: 'e2e' }) }}>Run specs</button>}
        </div>
      </div>
      {tooling.error && <p role="alert" className="mb-3 text-sm text-red-700">{tooling.error}</p>}
      {attentionJob && <div className="mb-3">
        <JobRow
          job={attentionJob}
          label={isActiveJob(attentionJob) ? 'SpecBench run in progress' : attentionJob.state === 'failed' ? 'SpecBench run failed' : 'SpecBench run cancelled'}
          pending={tooling.pending}
          onCancel={() => { void tooling.mutate('cancel/' + attentionJob.id, {}) }}
          onLog={() => setLogJob(attentionJob)}
          onDismiss={() => dismiss(attentionJob.id)}
        >
          {attentionJob.runId && <Link className="text-xs text-brand-700 underline" to={`/${attentionJob.runId}`}>Open run →</Link>}
        </JobRow>
      </div>}
      {runs.length === 0 && <p className="text-sm text-neutral-500">No spec runs found in the configured artifact folders.</p>}
      {runs.length > 0 && <div className={`hidden px-4 pb-1 text-[11px] font-medium uppercase tracking-wide text-neutral-400 ${ROW_GRID} ${columns}`}>
        <span />
        <span>Run</span>
        <span>Started</span>
        <RunCountHeadings />
        <span className="text-right">Time</span>
        {editable && <span />}
      </div>}
      <div className="space-y-1.5">
        {runs.map((run) => {
          const shared = sharedIn.get(runKey(run.sourceId, run.runId))
          return (
            <div key={run.runId} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <div className={`relative min-w-0 flex-1 basis-full sm:basis-auto rounded-lg border border-neutral-200 bg-white px-4 py-2.5 transition-colors hover:border-brand-300 hover:bg-brand-50 flex flex-wrap items-start gap-x-3 gap-y-1 ${ROW_GRID} ${columns}`}>
                <span className="md:justify-self-start"><RunStatusBadge run={run} /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Link to={`/${run.runId}`} className="min-w-0 font-mono text-sm font-medium text-neutral-800 [overflow-wrap:anywhere] after:absolute after:inset-0 after:content-['']">
                      {run.displayName || run.runId}
                    </Link>
                    {multiSource && <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600">{run.sourceLabel}</span>}
                    {shared && <a href={shared.url} target="_blank" rel="noreferrer" title={`Shared ${new Date(shared.createdAt).toLocaleString()}`} className="relative z-10 rounded bg-brand-50 px-1.5 py-0.5 text-xs text-brand-700 ring-1 ring-inset ring-brand-200 hover:bg-brand-100">Shared ↗</a>}
                  </div>
                  {run.displayName && <p className="break-all font-mono text-xs text-neutral-500">{run.runId}</p>}
                  {run.notes && (
                    <p className="mt-0.5 whitespace-pre-line text-xs text-neutral-500 [overflow-wrap:anywhere]">{run.notes}</p>
                  )}
                </div>
                <span aria-hidden="true" className="basis-full md:hidden" />
                <span className="text-xs text-neutral-500" title={run.createdAt ? new Date(run.createdAt).toLocaleString() : undefined}>{run.createdAt ? timeAgo(run.createdAt) : '—'}</span>
                <RunCounts run={run} columns="md:grid md:grid-cols-4 md:gap-0 md:text-right" />
                <span className="text-xs tabular-nums text-neutral-400 md:text-right">{runDuration(run)}</span>
                {editable && <button type="button" onClick={() => setEditing(run)} disabled={run.origin?.state === 'running'}
                  title={run.origin?.state === 'running' ? 'Edit when the run finishes' : 'Edit run details'}
                  aria-label={`Edit run details for ${run.displayName || run.runId}`}
                  className="relative z-10 ml-auto grid h-8 w-8 shrink-0 place-items-center rounded text-neutral-500 hover:bg-brand-100 hover:text-brand-800 focus-visible:outline-brand-600 disabled:opacity-40">
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 5l4 4M3 21l5-1L21 7a2.83 2.83 0 0 0-4-4L4 16z" />
                  </svg>
                </button>}
              </div>
              {archiveMode && (
                <div className="shrink-0 flex items-center gap-2">
                  <button
                    onClick={() => { void archive('archive', run.runId) }}
                    disabled={archiving !== null}
                    className="text-xs px-2 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-200 transition-colors disabled:opacity-50"
                  >
                    {archiving === run.runId ? 'Archiving…' : 'Archive this'}
                  </button>
                  <button
                    onClick={() => { void archive('archive-and-below', run.runId) }}
                    disabled={archiving !== null}
                    className="text-xs px-2 py-1 rounded border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-200 transition-colors disabled:opacity-50"
                  >
                    {archiving === run.runId ? 'Archiving…' : 'Archive this & below'}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <RunCountLegend className="mt-2 md:hidden" />
      {editing && <RunEditor run={editing} close={() => setEditing(null)} refresh={refresh} />}
      <JobLogDialog job={logJob} onClose={() => setLogJob(null)} />
    </div>
  )
}
