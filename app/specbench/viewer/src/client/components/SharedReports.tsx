/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { useEffect, useId, useRef, useState } from 'react';
import type { PublicationTiming } from '../../server/reportPublication.ts';
import { ReportLink as Link } from '../ReportLink.tsx';
import { useRuns } from './RunsList.tsx';
import { RunTabs } from './RunTabs.tsx';
import { useChangeSets } from './ChangeSets.tsx';
import { changeSetName } from '../../changeSetName.ts';
import { RunHoverCard } from './RunHoverCard.tsx';
import {
  DescriptionField, JobLogDialog, JobRow, Modal, ShareDialog, buttonClass, isActiveJob, primaryButtonClass, runKey, timeAgo, useDismissedJobs, useReportTooling,
  type PublicationPlan, type ReportJob,
} from './ReportOperations.tsx';

const publicationKey = (item: PublicationPlan) => item.sourceId + '/' + item.id;
const publicationEndpoint = (item: PublicationPlan, action: string) => `publications/${encodeURIComponent(item.sourceId)}/${encodeURIComponent(item.id)}/${action}`;
const contents = (plan: PublicationPlan) => [`${plan.runIds.length} run(s)`, plan.changeSetIds?.length && `${plan.changeSetIds.length} change set(s)`].filter(Boolean).join(' and ');
const publicationSubject = (plan?: PublicationPlan) => plan ? plan.description || `${contents(plan)} to ${plan.label}` : '';
function jobLabel(job: ReportJob): string {
  const active = isActiveJob(job);
  if (job.kind === 'unpublish') return `${active ? 'Deleting' : job.state === 'failed' ? 'Deletion failed:' : 'Deletion cancelled:'} ${publicationSubject(job.plan)}`;
  return `${active ? 'Publishing' : job.state === 'failed' ? 'Publication failed:' : 'Publication cancelled:'} ${job.plan ? `${contents(job.plan)} to ${job.plan.label}` : '0 run(s)'}`;
}

function duration(ms: number) {
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  return `${hours ? hours + 'h ' : ''}${Math.floor(seconds / 60) % 60}m ${seconds % 60}s`;
}

const timingButton = 'text-xs font-medium tabular-nums text-brand-700 underline decoration-brand-300 underline-offset-2 hover:text-brand-900';

function TimingDialog({ timing, live, onClose }: { timing?: PublicationTiming; live: boolean; onClose: () => void }) {
  return <Modal open={Boolean(timing)} onClose={onClose} labelledBy="sharing-time-title">
    {timing && <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="sharing-time-title" className="text-lg font-bold">Time to share</h2>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-brand-800">{duration(timing.elapsedMs)}
            {live && <span className="ml-2 text-sm font-normal">so far</span>}
          </p>
        </div>
        <button className={buttonClass} onClick={onClose}>Close</button>
      </div>
      <p className="mt-2 text-sm text-neutral-600">From starting the job through public URL verification. Tasks run in parallel and can overlap.</p>
      <ol aria-label="Sharing timeline" className="mt-5 space-y-3">
        {timing.tasks.map(({ name, startMs, endMs, total, complete }) => {
          const scale = Math.max(1, timing.elapsedMs);
          const elapsed = startMs === undefined ? 0 : Math.max(0, (endMs ?? timing.elapsedMs) - startMs);
          return <li key={name}>
            <div className="mb-1 flex flex-wrap justify-between gap-x-2 text-sm">
              <span>{name}{complete && total > 1 && <span className="ml-2 text-xs text-neutral-500">× {total.toLocaleString()}</span>}</span>
              <span className="font-medium tabular-nums">{startMs === undefined ? 'Waiting' : duration(elapsed)}</span>
            </div>
            <div className="relative h-2 overflow-hidden rounded-full bg-neutral-100" aria-hidden="true">
              {startMs !== undefined && <div className={`absolute h-full min-w-[2px] rounded-full ${complete ? 'bg-brand-600' : 'animate-pulse bg-brand-400'}`}
                style={{ left: `${100 * startMs / scale}%`, width: `${100 * elapsed / scale}%` }} />}
            </div>
          </li>;
        })}
      </ol>
      <div className="mt-2 flex justify-between text-xs tabular-nums text-neutral-500"><span>0s</span><span>{duration(timing.elapsedMs)}</span></div>
      {Boolean(timing.copied) && <p className="mt-4 border-t pt-3 text-xs text-neutral-600">S3 copied {timing.copied!.toLocaleString()} unchanged files directly from a previous share.</p>}
    </>}
  </Modal>;
}

/** The per-publication "…" menu. */
function PublicationMenu({ item, onEdit, onDelete }: { item: PublicationPlan; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as HTMLElement)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);
  const choose = (action: () => void) => () => { setOpen(false); action(); };
  const menuItem = 'block w-full px-3 py-1.5 text-left text-sm hover:bg-neutral-50';
  return <div ref={ref} className="relative">
    <button type="button" className={buttonClass} aria-label={`More actions for ${publicationSubject(item)}`} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(value => !value)}>…</button>
    {open && <div id={menuId} role="menu" className="absolute right-0 top-full z-30 mt-1 min-w-[180px] rounded border border-neutral-200 bg-white py-1 shadow-lg">
      <button type="button" role="menuitem" className={`${menuItem} text-neutral-800`} onClick={choose(onEdit)}>Edit description</button>
      <button type="button" role="menuitem" className={`${menuItem} text-red-700`} onClick={choose(onDelete)}>Delete…</button>
    </div>}
  </div>;
}

function EditDescriptionDialog({ item, onClose, pending, error, mutate }: {
  item: PublicationPlan | null; onClose: () => void; pending: boolean; error: string; mutate: (endpoint: string, body: unknown) => Promise<unknown>;
}) {
  const [description, setDescription] = useState('');
  useEffect(() => { setDescription(item?.description ?? ''); }, [item]);
  return <Modal open={Boolean(item)} onClose={onClose} labelledBy="edit-description-title">
    <h2 id="edit-description-title" className="mb-4 text-lg font-bold">Edit description</h2>
    <DescriptionField value={description} onChange={setDescription} disabled={pending} autoFocus />
    {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
    <div className="flex justify-end gap-2">
      <button className={buttonClass} onClick={onClose}>Cancel</button>
      <button className={primaryButtonClass} disabled={pending} onClick={() => { void mutate(publicationEndpoint(item!, 'description'), { description }).then(value => { if (value) onClose(); }); }}>Save</button>
    </div>
  </Modal>;
}

/** Delete the published files, the local record, or both; both are chosen to start. */
function DeletePublicationDialog({ item, onClose, busy, pending, error, mutate }: {
  item: PublicationPlan | null; onClose: () => void; busy: boolean; pending: boolean; error: string; mutate: (endpoint: string, body: unknown) => Promise<unknown>;
}) {
  const [remote, setRemote] = useState(true);
  const [local, setLocal] = useState(true);
  useEffect(() => { if (item) { setRemote(!item.remoteDeletedAt); setLocal(true); } }, [item]);
  const remoteGone = Boolean(item?.remoteDeletedAt);
  const blocked = remote && busy;
  return <Modal open={Boolean(item)} onClose={onClose} labelledBy="delete-publication-title">
    <h2 id="delete-publication-title" className="mb-1 text-lg font-bold">Delete shared report</h2>
    <p className="mb-4 text-sm text-neutral-600 [overflow-wrap:anywhere]">{publicationSubject(item ?? undefined)}</p>
    <label className={`mb-3 flex gap-3 rounded-lg border p-3 text-sm ${remoteGone ? 'opacity-60' : 'cursor-pointer'}`}>
      <input type="checkbox" className="mt-0.5" checked={remote} disabled={remoteGone || pending} onChange={event => setRemote(event.target.checked)} />
      <span className="min-w-0">
        <span className="block font-medium text-neutral-800">Remote: delete the published files</span>
        <span className="block break-all font-mono text-xs text-neutral-600">s3://{item?.bucket}/{item?.prefix}/</span>
        <span className="mt-1 block text-xs text-neutral-500">{remoteGone ? 'Already deleted.' : 'Anyone with the link loses access. Copies the CDN has cached can stay reachable until they expire.'}</span>
      </span>
    </label>
    <label className="mb-3 flex cursor-pointer gap-3 rounded-lg border p-3 text-sm">
      <input type="checkbox" className="mt-0.5" checked={local} disabled={pending} onChange={event => setLocal(event.target.checked)} />
      <span className="min-w-0">
        <span className="block font-medium text-neutral-800">Local: remove it from this Shared list</span>
        <span className="mt-1 block text-xs text-neutral-500">{!remote && !remoteGone ? 'The link keeps working, but this list will no longer show it.' : 'Its description and run list are forgotten.'}</span>
      </span>
    </label>
    {blocked && <p className="mb-3 text-sm text-neutral-600">Deleting remote files waits for the current operation to finish.</p>}
    {error && <p role="alert" className="mb-3 text-sm text-red-700">{error}</p>}
    <div className="flex justify-end gap-2">
      <button className={buttonClass} onClick={onClose}>Cancel</button>
      <button className="rounded border border-red-700 bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50" disabled={(!remote && !local) || blocked || pending}
        onClick={() => { void mutate(publicationEndpoint(item!, 'delete'), { remote, local }).then(value => { if (value) onClose(); }); }}>Delete</button>
    </div>
  </Modal>;
}

/** Static snapshots of selected runs, and the background jobs that publish them. */
export default function SharedReports() {
  const { runs } = useRuns();
  const tooling = useReportTooling();
  const { isDismissed, dismiss } = useDismissedJobs();
  const [sharing, setSharing] = useState(false);
  const [logJob, setLogJob] = useState<ReportJob | null>(null);
  const [timingKey, setTimingKey] = useState('');
  const [copied, setCopied] = useState('');
  const [editing, setEditing] = useState<PublicationPlan | null>(null);
  const [deleting, setDeleting] = useState<PublicationPlan | null>(null);
  const { state } = tooling;
  // Older records name runs from the destination source; newer ones carry listed, source-qualified IDs.
  const localRuns = new Map(runs.flatMap(run => [[runKey(run.sourceId, run.runId), run], [run.runId, run]]));
  const { changeSets } = useChangeSets();
  const localChangeSets = new Map((changeSets ?? []).map(changeSet => [changeSet.id, changeSet]));
  const jobs = (state?.jobs ?? []).filter(job => job.kind !== 'e2e' && (isActiveJob(job) || (job.state !== 'complete' && !job.retriedAs && !isDismissed(job.id))));
  const publications = state?.publications ?? [];
  const live = jobs.find(job => job.kind === 'publish' && isActiveJob(job) && job.plan && publicationKey(job.plan) === timingKey);
  const timing = publications.find(item => publicationKey(item) === timingKey)?.timing
    ?? (live?.progress?.tasks && { elapsedMs: live.elapsedMs ?? 0, tasks: live.progress.tasks });
  const multiSource = Boolean(state && state.sources.length > 1);
  const copy = (url: string) => { void navigator.clipboard.writeText(url).then(() => { setCopied(url); setTimeout(() => setCopied(value => value === url ? '' : value), 1500); }); };

  return <div className="mx-auto max-w-6xl p-4 sm:p-6">
    <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 border-b border-neutral-200">
      <RunTabs sharedCount={publications.length} changeSetCount={changeSets?.length} />
      <div className="order-first mb-3 flex basis-full justify-end sm:order-none sm:basis-auto">
        <button className={primaryButtonClass} disabled={!state || tooling.busy || !runs.length} onClick={() => setSharing(true)}>Share…</button>
      </div>
    </div>
    <p className="mb-4 text-sm text-neutral-500">Each share publishes a static snapshot of the selected runs and change sets to a configured S3 destination.</p>
    {tooling.error && !sharing && !editing && !deleting && <p role="alert" className="mb-3 text-sm text-red-700">{tooling.error}</p>}
    {jobs.length > 0 && <div className="mb-4 space-y-1.5">{jobs.map(job => <JobRow
      key={job.id}
      job={job}
      label={jobLabel(job)}
      pending={tooling.pending}
      onCancel={() => { void tooling.mutate('cancel/' + job.id, {}); }}
      onLog={() => setLogJob(job)}
      onDismiss={() => dismiss(job.id)}
      onRetry={() => { void tooling.mutate('retry/' + job.id, {}); }}
      retryDisabled={tooling.busy}
    >
      {job.kind === 'publish' && isActiveJob(job) && job.plan && job.progress?.tasks && job.elapsedMs !== undefined &&
        <button className={timingButton} aria-haspopup="dialog" onClick={() => setTimingKey(publicationKey(job.plan!))}>{duration(job.elapsedMs)} elapsed</button>}
    </JobRow>)}</div>}
    {state && publications.length === 0 && <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-8 text-center text-sm text-neutral-500">
      Nothing has been shared yet. Choose <strong className="font-medium text-neutral-700">Share…</strong> to publish selected completed runs as a static website.
    </div>}
    {publications.length > 0 && <ul className="space-y-1.5" aria-label="Publication history">
      {publications.map(item => <li key={publicationKey(item)} className="rounded-lg border border-neutral-200 bg-white px-4 py-3 text-sm md:grid md:grid-cols-[9rem_minmax(0,1fr)_auto] md:items-start md:gap-x-4">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 md:mb-0 md:block">
          <div className="font-medium text-neutral-800" title={new Date(item.createdAt).toLocaleString()}>{timeAgo(item.createdAt)}</div>
          <div className="text-xs text-neutral-500">{new Date(item.createdAt).toLocaleDateString()}{multiSource && <> · {item.label}</>}</div>
          {item.timing && <button className={timingButton} aria-haspopup="dialog" onClick={() => setTimingKey(publicationKey(item))}>
            Shared in {duration(item.timing.elapsedMs)}
          </button>}
        </div>
        <div className="min-w-0">
          {item.description && <p className="mb-1.5 whitespace-pre-line text-neutral-800 [overflow-wrap:anywhere]">{item.description}</p>}
          {item.changeSetIds?.length ? <div className="mb-1.5 flex flex-wrap gap-1.5">{item.changeSetIds.map(id => { const local = localChangeSets.get(id); return local
            ? <Link key={id} to={`/change-sets/${encodeURIComponent(id)}`} className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-900 hover:bg-amber-100">Change set: {changeSetName(local)}</Link>
            : <span key={id} title="This Change Set is no longer saved locally." className="rounded bg-neutral-50 px-1.5 py-0.5 text-xs text-neutral-400 line-through">Change set {id}</span>; })}</div> : null}
          <div className="flex flex-wrap gap-1.5">{item.runIds.map(runId => { const local = localRuns.get(runKey(item.sourceId, runId)) ?? localRuns.get(runId); return local
            ? <RunHoverCard key={runId} run={local} showSource={multiSource}><Link to={`/${local.runId}`} className="rounded bg-neutral-100 px-1.5 py-0.5 font-mono text-xs text-neutral-700 hover:bg-brand-50 hover:text-brand-700">{runId}</Link></RunHoverCard>
            : <span key={runId} title="This run is no longer in the local artifact folders." className="rounded bg-neutral-50 px-1.5 py-0.5 font-mono text-xs text-neutral-400 line-through">{runId}</span>; })}
          </div>
          {item.remoteDeletedAt
            ? <p className="mt-1.5 text-xs text-neutral-500"><span className="mr-2 rounded bg-neutral-200 px-1.5 py-0.5 font-medium text-neutral-700">Files deleted</span><span className="break-all line-through">{item.url}</span></p>
            : <a href={item.url} target="_blank" rel="noreferrer" className="mt-1.5 block break-all text-xs text-neutral-500 hover:text-brand-700">{item.url}</a>}
        </div>
        <div className="mt-2 flex gap-2 md:mt-0">
          {!item.remoteDeletedAt && <>
            <button className={buttonClass} onClick={() => copy(item.url)}>{copied === item.url ? 'Copied' : 'Copy link'}</button>
            <a href={item.url} target="_blank" rel="noreferrer" className={buttonClass}>Open ↗</a>
          </>}
          <PublicationMenu item={item} onEdit={() => setEditing(item)} onDelete={() => setDeleting(item)} />
        </div>
      </li>)}
    </ul>}
    <TimingDialog timing={timing} live={Boolean(live)} onClose={() => setTimingKey('')} />
    <ShareDialog open={sharing} onClose={() => setSharing(false)} runs={runs} state={state} busy={tooling.busy} error={tooling.error} mutate={tooling.mutate} />
    <JobLogDialog job={logJob} onClose={() => setLogJob(null)} />
    <EditDescriptionDialog item={editing} onClose={() => setEditing(null)} pending={tooling.pending} error={tooling.error} mutate={tooling.mutate} />
    <DeletePublicationDialog item={deleting} onClose={() => setDeleting(null)} busy={tooling.busy} pending={tooling.pending} error={tooling.error} mutate={tooling.mutate} />
  </div>;
}
