/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useState } from 'react'
import { Modal, buttonClass, primaryButtonClass, useReportTooling } from './ReportOperations.tsx'
import type { Run } from './runSummary.tsx'

export function RunEditor({ run, close, refresh }: { run: Run; close: () => void; refresh: () => Promise<void> }) {
  const [displayName, setName] = useState(run.displayName ?? '')
  const [notes, setNotes] = useState(run.notes ?? '')
  const tooling = useReportTooling(true)
  const save = async () => {
    if (await tooling.mutate(`runs/${encodeURIComponent(run.runId)}/display`, { displayName, notes })) {
      await refresh()
      close()
    }
  }
  return <Modal open labelledBy="edit-run-title" onClose={close}>
    <form className="space-y-4 text-sm" onSubmit={event => { event.preventDefault(); void save() }}>
      <h2 id="edit-run-title" className="text-lg font-bold">Edit run details</h2>
      <p className="break-all font-mono text-xs text-neutral-500">{run.runId}</p>
      <label className="block font-medium">Name
        <input autoFocus className="mt-1 block w-full rounded border p-2 font-normal" value={displayName} maxLength={200}
          placeholder="Leave blank to use the run ID" onChange={event => setName(event.target.value)} />
      </label>
      <label className="block font-medium">Description
        <textarea className="mt-1 block w-full rounded border p-2 font-normal" rows={5} maxLength={20000}
          value={notes} onChange={event => setNotes(event.target.value)} />
      </label>
      <p className="text-xs text-neutral-500">Changes appear locally and in future shares. Existing shared reports stay the same.</p>
      {tooling.error && <p role="alert" className="text-red-700">{tooling.error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={buttonClass} onClick={close}>Cancel</button>
        <button className={primaryButtonClass} disabled={!tooling.state || tooling.pending}>Save changes</button>
      </div>
    </form>
  </Modal>
}
