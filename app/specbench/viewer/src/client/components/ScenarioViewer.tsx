import { ReportLink as Link } from '../ReportLink.tsx';
import { useScenarioSetting } from '../useScenarioViewState.ts'
import { booleanView, enumView, setView, nullableTextView, booleanRecordView } from '../scenarioViewState.ts'
import { createContext, useContext } from 'react'
import { reportAssetUrl } from '../staticExport.ts'
import { useGitBranches, type BranchRevision } from './useGitBranches'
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

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { highlight, languages } from 'prismjs'
import { highlightTypeScriptLines } from './highlightTypeScript'
import 'prismjs/components/prism-yaml'
import 'prismjs/components/prism-json'
import 'prismjs/themes/prism.css'
import type { TestSourceLocations, CheckpointSourceBlock } from '../../testSourceLocations.ts'
import type { ReviewLine } from '../../reviewProjection.ts'
import { setupTimelineBoundary } from '../../setupTimeline.ts'
import type { TestSourceChange } from '../../../../specs/src/artifacts/testSourceChanges.ts'
import { TestSourceChangeModal } from './TestSourceChangeModal.tsx'
import type { WorkflowStepCheck, WorkflowStepEvidence } from '../../../../specs/src/artifacts/workflowStepChecks.ts'
import { stepCheckStatus, stepCheckStatusColors, stepCheckStatusLabels, type StepCheckStatus } from '../workflowStepStatus.ts'
import { CopyReferenceButton } from './CopyReferenceButton.tsx'
import { ScenarioText, scenarioPromptContext } from './ScenarioText.tsx'
import { featureFlagStates, scenarioFlagLabel } from '../featureFlagFilters.ts'
import { ScenarioMetadata } from './ScenarioMetadata.tsx'
import { useScenarioConceptDetails } from './ScenarioConceptDetails.tsx'
import type { ConceptText } from '../../../../../concepts/types.js'
import {
  DEFAULT_PLAYBACK_SPEED_PERCENT,
  MAX_PLAYBACK_SPEED_PERCENT,
  MIN_PLAYBACK_SPEED_PERCENT,
  adjacentVideoFrameTime,
  computeStateRepoRecordDiffs,
  diffHighlight,
  escapeHtml,
  formatTime,
  isBinary,
  normalizePlaybackSpeedPercent,
  parseStateRepoAsFiles,
  realTimeToVideo,
  setMediaPlaybackSpeed,
  videoTimeToReal,
} from '../helpers.ts'
import { CheckpointOpenControl } from './CheckpointOpenControl.tsx'
import { bundleModeLabel, scenarioBundleModes, type BundleMode } from '../../bundleModes.ts'
import { DocumentPillFrame } from './DocumentFilterPill.tsx'
import { startingSelectionDocumentIds, startingSelectionConceptIds } from '../filterDocuments.ts'
import { groupSubAreas, groupUiSubAreas } from '../subAreaGroups.ts'

// --- Types ---

interface FullscreenVideoElement extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void
  webkitDisplayingFullscreen?: boolean
}

interface KeyFrame {
  codeRevision?: string
  uncommittedCode?: boolean
  docId: string
  filename: string
  timestamp?: string
  checkpointId?: number
}

interface Manifest {
  testName: string
  description?: string
  nameText?: ConceptText
  sections?: import('../../../../../concepts/acceptance.js').ScenarioSection[]
  descriptionText?: ConceptText
  startTime?: string
  endTime?: string
  bundleMode?: BundleMode | null
  bundleModes?: BundleMode[]
  featureFlags?: Record<string, boolean>
  featureFlagDefaults?: Record<string, boolean>
  logs: LogEntry[]
  conceptIds?: string[]
  appAreaDocIds?: string[]
  subAreaDocIds?: string[]
  designPressureIds?: string[]
  status?: string
  workflowStepChecks?: WorkflowStepCheck[]
  workflowStepEvidence?: WorkflowStepEvidence[]
  keyFrames?: KeyFrame[]
  /** Frame rate of the scenario's video; older runs recorded 25. */
  videoFramesPerSecond?: number
}

interface WorkflowStepLabel {
  name: string
  number: number
  total: number
  workflowName: string
}

interface LogEntry {
  timestamp?: string
  source: string
  level: string
  message: string
}

interface StateCommit {
  timestamp: string
  commitHash: string
  commitMessage: string
  changedFiles: string[]
}

interface CheckpointMessage {
  timestamp: string
  message: string
}

interface ConceptView {
  id: string
  name: string
  description: string
  isContribution?: boolean
  subAreas?: { areaId: string; order: number }[]
  kind?: string
  appAreaIds?: string[]
  parentId?: string
}

interface AppAreaView {
  id: string
  name: string
  description: string
  parentId?: string
}

interface TestSourceFixtureReference {
  name: string
  line: number
}

interface TestSourceFixtureModalState {
  name: string
  content: string | null
  error: string | null
}

interface StateRepoMeta {
  name: string
  displayName?: string
  pathPrefix?: string
  tableNameSuffixRegex?: string
  recordKeyMap?: Record<string, string[]>
  eventsLikeTables?: string[]
}

interface ProcessedTick {
  timestamp: string
  tickIndex: number
  isCheckpoint: boolean
  checkpointMessage?: string
  sourceCommand?: { id: number; file: string; line: number; column: number; endLine: number; text: string; status: 'running' | 'completed' | 'failed' }
  fileCount: number
  uncommittedCount: number
  uncommittedFiles: { path: string; status: string }[]
  uncommittedFileContents?: Record<string, string>
  ignoredFiles?: string[]
  ignoredFileContents?: Record<string, string>
  gitHeadSha?: string
  addedFiles: string[]
  removedFiles: string[]
  changedUncommitted: boolean
  changedGitHead: boolean
  changedGitBranches?: boolean
  s3KeyCount: number
  s3AddedKeys: string[]
  s3ModifiedKeys: string[]
  s3RemovedKeys: string[]
  s3Changed: boolean
  s3ObjectContents?: Record<string, string>
  stateRecordCount?: number
  stateAddedRecords?: string[]
  stateModifiedRecords?: string[]
  stateRemovedRecords?: string[]
  stateChanged?: boolean
  stateRecordContents?: Record<string, string>
}

type FileChangeLens = 'tick' | 'git'
type ChangeView = 'all' | 'custom'
type ChangeTone = 'added' | 'modified' | 'removed' | 'tick' | 'git' | 'uncommitted' | 'checkpoint' | 'neutral' | 'state' | 's3'

interface FileDelta {
  added: string[]
  modified: string[]
  removed: string[]
}

interface SummaryItem {
  key: string
  text: string
  tone: ChangeTone
  strong?: boolean
  italic?: boolean
  fileModeMarkers?: FileChangeLens[]
  onClick?: (event: React.MouseEvent<HTMLElement>) => void
}

interface FileTimelineItem {
  tickArrayIndex: number
  items: SummaryItem[]
  meta?: string
}

type ActiveTab = 'logs' | 'files' | 'test-code' | 'state' | 's3' | 'otel'
type TelemetryTab = 'spans' | 'slowest' | 'groups'

interface TelemetryEvent {
  version?: number
  type?: string
  timestamp?: string
  name?: string
  durationMs?: number
  status?: string
  labels?: Record<string, unknown>
}

interface TelemetryResponse {
  events?: TelemetryEvent[]
  malformedLineCount?: number
  fileExists?: boolean
}

interface TelemetryGroup {
  key: string
  name: string
  count: number
  totalMs: number
  avgMs: number
  maxMs: number
}

interface TelemetrySummary {
  eventCount: number
  timedSumMs: number
  wallRangeMs: number
  maxDurationMs: number
  slowest: TelemetryEvent | null
  groups: TelemetryGroup[]
}

const FILE_CHANGE_LENSES: { key: FileChangeLens; label: string }[] = [
  { key: 'tick', label: 'Tick' },
  { key: 'git', label: 'Git' },
]

function telemetryDurationMs(event: TelemetryEvent): number {
  return typeof event.durationMs === 'number' && Number.isFinite(event.durationMs)
    ? Math.max(0, event.durationMs)
    : 0
}

function telemetryStage(event: TelemetryEvent): string | null {
  const stage = event.labels?.stage
  return typeof stage === 'string' && stage ? stage : null
}

function telemetryDisplayName(event: TelemetryEvent): string {
  const base = event.name || '(unnamed)'
  const stage = telemetryStage(event)
  return stage ? `${base} / ${stage}` : base
}

function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '-'
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`
  if (ms >= 100) return `${ms.toFixed(0)}ms`
  if (ms >= 10) return `${ms.toFixed(1)}ms`
  return `${ms.toFixed(2)}ms`
}

function formatTelemetryValue(value: unknown): string {
  if (value == null) return 'null'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function formatTelemetryLabels(labels?: Record<string, unknown>, omit = new Set<string>()): string {
  const entries = Object.entries(labels || {}).filter(([key]) => !omit.has(key))
  return entries.map(([key, value]) => `${key}=${formatTelemetryValue(value)}`).join('  ')
}

function telemetryEventStartMs(event: TelemetryEvent): number | null {
  if (!event.timestamp) return null
  const endMs = Date.parse(event.timestamp)
  if (!Number.isFinite(endMs)) return null
  return endMs - telemetryDurationMs(event)
}

function formatTelemetryOffset(event: TelemetryEvent, scenarioStartMs: number): string {
  const eventStartMs = telemetryEventStartMs(event)
  if (eventStartMs == null) return '-'
  if (!scenarioStartMs) {
    return new Date(eventStartMs).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  }
  const offsetSeconds = (eventStartMs - scenarioStartMs) / 1000
  return `${offsetSeconds >= 0 ? '+' : ''}${offsetSeconds.toFixed(2)}s`
}

function getTelemetryIndexAtOrBefore(events: TelemetryEvent[], realTime: number): number {
  let eventIndex = -1
  for (let i = 0; i < events.length; i++) {
    const eventStartMs = telemetryEventStartMs(events[i])
    if (eventStartMs == null) continue
    if (eventStartMs <= realTime) eventIndex = i
    else break
  }
  return eventIndex
}

function computeTelemetrySummary(events: TelemetryEvent[]): TelemetrySummary {
  let timedSumMs = 0
  let maxDurationMs = 0
  let slowest: TelemetryEvent | null = null
  let minStartMs = Infinity
  let maxEndMs = -Infinity
  const groups = new Map<string, Omit<TelemetryGroup, 'avgMs'>>()

  for (const event of events) {
    const durationMs = telemetryDurationMs(event)
    timedSumMs += durationMs
    if (durationMs > maxDurationMs) {
      maxDurationMs = durationMs
      slowest = event
    }

    if (event.timestamp) {
      const endMs = Date.parse(event.timestamp)
      if (Number.isFinite(endMs)) {
        minStartMs = Math.min(minStartMs, endMs - durationMs)
        maxEndMs = Math.max(maxEndMs, endMs)
      }
    }

    const name = telemetryDisplayName(event)
    const key = `${event.name || '(unnamed)'}\u0000${telemetryStage(event) || ''}`
    const group = groups.get(key) || { key, name, count: 0, totalMs: 0, maxMs: 0 }
    group.count += 1
    group.totalMs += durationMs
    group.maxMs = Math.max(group.maxMs, durationMs)
    groups.set(key, group)
  }

  return {
    eventCount: events.length,
    timedSumMs,
    wallRangeMs: Number.isFinite(minStartMs) && Number.isFinite(maxEndMs) ? Math.max(0, maxEndMs - minStartMs) : 0,
    maxDurationMs,
    slowest,
    groups: [...groups.values()]
      .map((group) => ({ ...group, avgMs: group.count > 0 ? group.totalMs / group.count : 0 }))
      .sort((a, b) => b.totalMs - a.totalMs),
  }
}

function normalizeGitStatus(status: string): 'new' | 'modified' | 'deleted' {
  const normalized = status.trim().toLowerCase()
  if (normalized === 'new' || normalized === 'added' || normalized === 'untracked' || status.includes('?') || status.includes('A')) return 'new'
  if (normalized === 'deleted' || normalized === 'removed' || status.includes('D')) return 'deleted'
  return 'modified'
}

function applyStatus(map: Map<string, FileStatus>, path: string, status: FileStatus) {
  const rank: Record<FileStatus, number> = {
    committed: 0,
    'just-committed': 1,
    'uncommitted-modified': 2,
    'uncommitted-new': 3,
    removed: 4,
  }
  const current = map.get(path)
  if (!current || rank[status] > rank[current]) {
    map.set(path, status)
  }
}

function sortedUnion(...lists: string[][]): string[] {
  return [...new Set(lists.flat().filter(Boolean))].sort()
}

function activeLenses<T extends string>(view: ChangeView, selected: Set<T>, available: readonly { key: T; label: string }[]): T[] {
  if (view === 'all') return available.map((l) => l.key)
  return available.map((l) => l.key).filter((key) => selected.has(key))
}

function lensLabel(lens: FileChangeLens): string {
  return lens.charAt(0).toUpperCase() + lens.slice(1)
}

function countLabel(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function deltaSummaryItems(delta: FileDelta, keyPrefix: string, noun = 'file'): SummaryItem[] {
  const items: SummaryItem[] = []
  if (delta.added.length > 0) items.push({ key: `${keyPrefix}-added`, text: `+${countLabel(delta.added.length, noun)}`, tone: 'added', strong: true })
  if (delta.modified.length > 0) items.push({ key: `${keyPrefix}-modified`, text: `~${countLabel(delta.modified.length, noun)}`, tone: 'modified', strong: true })
  if (delta.removed.length > 0) items.push({ key: `${keyPrefix}-removed`, text: `-${countLabel(delta.removed.length, noun)}`, tone: 'removed', strong: true })
  return items
}

const SUMMARY_TONE_CLASSES: Record<ChangeTone, string> = {
  added: 'bg-blue-50 text-blue-700 border-blue-200',
  modified: 'bg-amber-50 text-amber-700 border-amber-200',
  removed: 'bg-red-50 text-red-700 border-red-200',
  tick: 'bg-purple-50 text-purple-700 border-purple-200',
  git: 'bg-brand-50 text-brand-700 border-brand-300',
  uncommitted: 'bg-amber-50 text-amber-800 border-amber-200',
  checkpoint: 'bg-orange-50 text-orange-700 border-orange-200',
  neutral: 'bg-neutral-50 text-neutral-500 border-neutral-200',
  state: 'bg-amber-50 text-amber-700 border-amber-200',
  s3: 'bg-emerald-50 text-emerald-700 border-emerald-200',
}

const FILE_MODE_MARKER_META: Record<FileChangeLens, { label: string; className: string }> = {
  tick: { label: 'T', className: 'bg-purple-100 text-purple-700 border-purple-200' },
  git: { label: 'G', className: 'bg-brand-100 text-brand-700 border-brand-200' },
}

function SummaryChip({ item }: { item: SummaryItem }) {
  return (
    <span
      className={`min-w-0 overflow-hidden text-ellipsis whitespace-nowrap rounded-full border px-1.5 py-0.5 inline-flex items-center gap-1 ${
        SUMMARY_TONE_CLASSES[item.tone]
      } ${item.strong ? 'font-bold' : 'font-medium'} ${item.italic ? 'italic' : ''} ${
        item.onClick ? 'cursor-pointer hover:brightness-95 transition-[filter]' : ''
      }`}
      onClick={item.onClick}
    >
      <span>{item.text}</span>
      {item.fileModeMarkers && item.fileModeMarkers.length > 0 && (
        <span className="inline-flex items-center gap-0.5">
          {item.fileModeMarkers.map((mode) => (
            <span
              key={mode}
              className={`rounded-full border px-1 text-[9px] leading-3 font-black ${FILE_MODE_MARKER_META[mode].className}`}
            >
              {FILE_MODE_MARKER_META[mode].label}
            </span>
          ))}
        </span>
      )}
    </span>
  )
}

function TickSummaryLine({
  tickNumber,
  items,
  isCheckpoint = false,
  checkpointMessage,
  emptyText = 'no changes',
}: {
  tickNumber: number
  items: SummaryItem[]
  isCheckpoint?: boolean
  checkpointMessage?: string
  emptyText?: string
}) {
  const visibleItems = items.length > 0
    ? items
    : [{ key: 'empty', text: emptyText, tone: 'neutral', italic: true } satisfies SummaryItem]
  const showCheckpointMarker = isCheckpoint || Boolean(checkpointMessage)

  return (
    <span className="flex items-center gap-1.5 min-w-0 overflow-hidden text-[11px] font-normal">
      <span className="rounded-full border border-purple-200 bg-purple-50 px-1.5 py-0.5 font-bold text-purple-700 whitespace-nowrap">
        tick {tickNumber}
        {showCheckpointMarker && (
          <span className="ml-1 rounded-full border border-orange-200 bg-orange-100 px-1 text-[9px] leading-3 font-black text-orange-700 align-middle">
            S
          </span>
        )}
        :
      </span>
      {showCheckpointMarker && (
        <>
          {checkpointMessage && (
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap rounded-full border border-orange-200 bg-orange-50 px-1.5 py-0.5 font-bold text-orange-700">
              {checkpointMessage}
            </span>
          )}
        </>
      )}
      <span className="flex items-center gap-1.5 min-w-0 overflow-hidden">
        {visibleItems.map((item) => <SummaryChip key={item.key} item={item} />)}
      </span>
    </span>
  )
}


// --- Component ---

function centerWithinPanel(panel: HTMLElement | null, selector: string) {
  const entry = panel?.querySelector(selector)
  if (!panel || !entry) return
  const panelBounds = panel.getBoundingClientRect()
  const entryBounds = entry.getBoundingClientRect()
  panel.scrollTo({
    top: panel.scrollTop + entryBounds.top - panelBounds.top - (panel.clientHeight - entryBounds.height) / 2,
    behavior: 'smooth',
  })
}

export default function ScenarioViewer() {
  const { runId, testSlug } = useParams<{ runId: string; testSlug: string }>()
  const API = `/api/${runId}/${testSlug}`
  const gitBranches = useGitBranches(API)

  // Core state
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [homeCommits, setHomeCommits] = useState<StateCommit[]>([])
  const [stateCommits, setStateCommits] = useState<StateCommit[]>([])
  const [stateRepoMeta, setStateRepoMeta] = useState<StateRepoMeta | null>(null)
  const [s3Commits, setS3Commits] = useState<StateCommit[]>([])
  const [checkpointMessages, setCheckpointMessages] = useState<CheckpointMessage[]>([])
  const [pressures, setPressures] = useState<ConceptView[]>([])
  const [concepts, setConcepts] = useState<ConceptView[]>([])

  // Index states
  const [currentHomeCommitIndex, setCurrentHomeCommitIndex] = useState(-1)
  const [currentStateIndex, setCurrentStateIndex] = useState(-1)
  const [currentS3Index, setCurrentS3Index] = useState(-1)
  const [currentMessageIndex, setCurrentMessageIndex] = useState(-1)

  // UI state
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 1023px)').matches)
  const [selectedTab, setActiveTab] = useScenarioSetting<ActiveTab>('tab', 'test-code', enumView(['logs', 'files', 'test-code', 'state', 's3', 'otel']))
  const activeTab = !isMobile && selectedTab === 'logs' ? 'test-code' : selectedTab

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)')
    const update = () => setIsMobile(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  const [checkpointDropdownOpen, setCheckpointDropdownOpen] = useScenarioSetting('openTicks', false, booleanView)
  const [logFilter, setLogFilter] = useScenarioSetting('logs', 'all', enumView(['all', 'backend', 'frontend'] as const))
  const [levelFilter, setLevelFilter] = useScenarioSetting<Set<string>>('levels', () => new Set(['DEBUG', 'INFO', 'WARN', 'ERROR', 'LOG']), setView(['DEBUG', 'INFO', 'WARN', 'ERROR', 'LOG']))
  const [levelDropdownOpen, setLevelDropdownOpen] = useScenarioSetting('openLevels', false, booleanView)
  const [currentS3Key, setCurrentS3Key] = useScenarioSetting<string | null>('s3Object', null, nullableTextView)
  const [commitListOpen, setCommitListOpen] = useScenarioSetting('openFiles', false, booleanView)
  const [s3ListOpen, setS3ListOpen] = useScenarioSetting('openS3', false, booleanView)
  const [stateListOpen, setStateListOpen] = useScenarioSetting('openState', false, booleanView)
  const [playing, setPlaying] = useState(false)
  const [fullscreenError, setFullscreenError] = useState<string | null>(null)
  const [playSpeed, setPlaySpeed] = useScenarioSetting('speed', DEFAULT_PLAYBACK_SPEED_PERCENT, { parse: value => normalizePlaybackSpeedPercent(value), format: String })
  const [timeDisplay, setTimeDisplay] = useState('0:00 / 0:00')
  const [timelinePercent, setTimelinePercent] = useState(0)
  const [fileStatusFilter, setFileStatusFilter] = useScenarioSetting<Set<string>>('fileStatus', () => new Set(['added', 'removed', 'changed', 'unchanged', 'just-committed', 'uncommitted-new', 'uncommitted-modified', 'committed']), setView(['added', 'removed', 'changed', 'unchanged', 'just-committed', 'uncommitted-new', 'uncommitted-modified', 'committed']))
  const [fileChangeView, setFileChangeView] = useScenarioSetting<ChangeView>('fileView', 'custom', enumView(['all', 'custom']))
  const [fileChangeLenses, setFileChangeLenses] = useScenarioSetting<Set<FileChangeLens>>('files', () => new Set(['tick', 'git']), setView(['tick', 'git']))
  const [filePaneSelection, setFilePaneSelection] = useState<{ mode: FileChangeLens; filePath: string; nonce: number } | null>(null)
  const [currentTickIndex, setCurrentTickIndex] = useState(-1)
  // A linked check location, e.g. from a workflow step's evidence list.
  const [linkedLine] = useScenarioSetting('line', 0, { parse: value => /^\d+$/.test(value) ? Number(value) : undefined, format: String })
  const [linkedTick, setLinkedTick] = useScenarioSetting('tick', 0, { parse: value => /^\d+$/.test(value) ? Number(value) : undefined, format: String })
  const writtenTick = useRef<number | null>(null)
  const resettingLinkedTick = useRef(false)
  const [ticks, setTicks] = useState<ProcessedTick[]>([])
  const [tickFileListing, setTickFileListing] = useState<Record<number, string[]>>({})
  const [s3KeyListing, setS3KeyListing] = useState<Record<number, string[]>>({})

  // Content state
  const [fileList, setFileList] = useState<string[]>([])
  const [appAreas, setAppAreas] = useState<AppAreaView[]>([])
  const [stateTables, setStateTables] = useState<Record<string, string>>({})
  const [prevStateTables, setPrevStateTables] = useState<Record<string, string>>({})
  const [stateCommitDeltas, setStateCommitDeltas] = useState<Record<number, FileDelta>>({})
  const [currentStateRecordPath, setCurrentStateRecordPath] = useScenarioSetting<string | null>('record', null, nullableTextView)
  const [stateDiffMode, setStateDiffMode] = useScenarioSetting('stateDiff', true, booleanView)
  const [s3Objects, setS3Objects] = useState<Record<string, string>>({})
  const [prevS3Objects, setPrevS3Objects] = useState<Record<string, string>>({})
  const [s3DiffMode, setS3DiffMode] = useScenarioSetting('s3Diff', true, booleanView)
  const [testSource, setTestSource] = useState('')
  const [sourceDisplay, setSourceDisplay] = useState<{ source: string; commandLines: number[] } | null>(null)
  const [reviewView, setReviewView] = useState<{ lines: ReviewLine[]; simplifies: boolean } | null>(null)
  const [showCaptureCode, setShowCaptureCode] = useScenarioSetting('captureCode', false, booleanView)
  const { openConcept, details: scenarioConceptDetails } = useScenarioConceptDetails(runId, true)
  const [sourceLocations, setSourceLocations] = useState<TestSourceLocations>({ testLine: null, checkpoints: [] })
  const [testSourceFixtureReferences, setTestSourceFixtureReferences] = useState<TestSourceFixtureReference[]>([])
  const [testSourceFixtureModal, setTestSourceFixtureModal] = useState<TestSourceFixtureModalState | null>(null)
  const [testSourceChanges, setTestSourceChanges] = useState<TestSourceChange[]>([])
  const [workflowStepLabels, setWorkflowStepLabels] = useState<Map<string, WorkflowStepLabel>>(new Map())
  const [sourceChangeModal, setSourceChangeModal] = useState<TestSourceChange | null>(null)
  const [telemetryEvents, setTelemetryEvents] = useState<TelemetryEvent[]>([])
  const [telemetryMalformedLineCount, setTelemetryMalformedLineCount] = useState(0)
  const [highlightedTelemetryIndex, setHighlightedTelemetryIndex] = useState(-1)
  const [activeTelemetryTab, setActiveTelemetryTab] = useScenarioSetting<TelemetryTab>('otel', 'spans', enumView(['spans', 'slowest', 'groups']))
  const [highlightedLogIndex, setHighlightedLogIndex] = useState(-1)
  const [hoveredDocId, setHoveredDocId] = useState<string | null>(null)
  const [hoveredKeyFrame, setHoveredKeyFrame] = useState<{ docId: string; filename: string; x: number; y: number; aspectRatio: number } | null>(null)
  const showKeyFramePreview = (frame: KeyFrame, element: HTMLElement) => {
    const rect = element.getBoundingClientRect()
    const image = element instanceof HTMLImageElement ? element : element.querySelector('img')
    setHoveredKeyFrame({ docId: frame.docId, filename: frame.filename, x: rect.left + rect.width / 2, y: rect.top,
      aspectRatio: image?.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 1.6 })
  }

  // Refs
  const videoRef = useRef<HTMLVideoElement>(null)
  const logEntriesRef = useRef<HTMLDivElement>(null)
  const telemetryEntriesRef = useRef<HTMLDivElement>(null)
  const testCodeRef = useRef<HTMLPreElement>(null)
  const autoFollowRef = useRef(true)
  const scrubTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const levelDropdownRef = useRef<HTMLDivElement>(null)
  const explicitTickJumpRef = useRef<{ index: number; videoTime: number } | null>(null)

  // Caches
  const homeCommitFileCacheRef = useRef(new Map<string, string[]>())
  const homeCommitContentCacheRef = useRef(new Map<string, string>())
  const stateContentCacheRef = useRef(new Map<string, Record<string, string>>())
  const s3ContentCacheRef = useRef(new Map<string, Record<string, string>>())

  // Derived from stateRepoMeta — used for display and API URLs.
  const stateRepoName = stateRepoMeta?.name ?? null
  const stateDisplayName = stateRepoMeta?.displayName ?? 'Structured state'

  // Sync playback rate to video element when speed changes
  useEffect(() => {
    if (videoRef.current) {
      setMediaPlaybackSpeed(videoRef.current, playSpeed)
    }
  }, [playSpeed])

  // Native controls remain available while the custom player is outside the fullscreen view.
  useEffect(() => {
    const video = videoRef.current as FullscreenVideoElement | null
    if (!video) return
    const updateControls = () => {
      video.controls = document.fullscreenElement === video || Boolean(video.webkitDisplayingFullscreen)
    }
    const endNativeFullscreen = () => { video.controls = false }
    document.addEventListener('fullscreenchange', updateControls)
    video.addEventListener('webkitendfullscreen', endNativeFullscreen)
    return () => {
      document.removeEventListener('fullscreenchange', updateControls)
      video.removeEventListener('webkitendfullscreen', endNativeFullscreen)
    }
  }, [manifest])

  const enterVideoFullscreen = async () => {
    const video = videoRef.current as FullscreenVideoElement | null
    if (!video) return
    setFullscreenError(null)
    video.controls = true
    try {
      if (document.fullscreenEnabled && video.requestFullscreen) {
        await video.requestFullscreen()
      } else if (video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen()
      } else {
        throw new Error('Fullscreen unavailable')
      }
    } catch {
      video.controls = false
      setFullscreenError('Full screen is unavailable. You can still play the video here.')
    }
  }

  const startTime = manifest?.startTime ? new Date(manifest.startTime).getTime() : 0

  const toRealTime = useCallback((videoSeconds: number) => {
    return videoTimeToReal(startTime, videoSeconds)
  }, [startTime])

  const toVideoTime = useCallback((realMs: number) => {
    return realTimeToVideo(startTime, realMs)
  }, [startTime])

  const telemetrySummary = useMemo(() => computeTelemetrySummary(telemetryEvents), [telemetryEvents])
  const slowestTelemetryEvents = useMemo(
    () => [...telemetryEvents]
      .sort((a, b) => telemetryDurationMs(b) - telemetryDurationMs(a))
      .slice(0, 12),
    [telemetryEvents],
  )
  const chronologicalTelemetryEvents = useMemo(
    () => [...telemetryEvents].sort((a, b) => {
      const aStart = telemetryEventStartMs(a) ?? 0
      const bStart = telemetryEventStartMs(b) ?? 0
      return aStart - bStart
    }),
    [telemetryEvents],
  )
  const highlightedTelemetryEvent = highlightedTelemetryIndex >= 0
    ? chronologicalTelemetryEvents[highlightedTelemetryIndex] ?? null
    : null

  // --- Data fetching ---

  const fetchFileList = useCallback(async (hash: string): Promise<string[]> => {
    const cache = homeCommitFileCacheRef.current
    if (cache.has(hash)) return cache.get(hash)!
    const res = await fetch(`${API}/home-commit/${hash}`)
    const files: string[] = await res.json()
    cache.set(hash, files)
    return files
  }, [API])

  const fetchFileContent = useCallback(async (hash: string, filePath: string): Promise<string> => {
    const key = `${hash}:${filePath}`
    const cache = homeCommitContentCacheRef.current
    if (cache.has(key)) return cache.get(key)!
    const res = await fetch(`${API}/home-commit/${hash}/file/${encodeURIComponent(filePath)}`)
    if (!res.ok) throw new Error(`File not found at ${hash}: ${filePath}`)
    const content = await res.text()
    cache.set(key, content)
    return content
  }, [API])

  const fetchStateData = useCallback(async (hash: string): Promise<Record<string, string>> => {
    if (!stateRepoName) return {}
    const cache = stateContentCacheRef.current
    const cacheKey = `${stateRepoName}:${hash}`
    if (cache.has(cacheKey)) return cache.get(cacheKey)!
    const res = await fetch(`${API}/state-commit/${stateRepoName}/${hash}`)
    const data: Record<string, string> = await res.json()
    cache.set(cacheKey, data)
    return data
  }, [API, stateRepoName])

  const fetchS3Data = useCallback(async (hash: string): Promise<Record<string, string>> => {
    const cache = s3ContentCacheRef.current
    if (cache.has(hash)) return cache.get(hash)!
    const res = await fetch(`${API}/minio-commit/${hash}`)
    const data: Record<string, string> = await res.json()
    cache.set(hash, data)
    return data
  }, [API])

  // --- Acceptance concepts ---

  useEffect(() => {
    fetch(`/api/concepts?run=${encodeURIComponent(runId ?? '')}`)
      .then((r) => r.ok ? r.json() : [])
      .then((d) => setConcepts(d))
      .catch(() => {})
    fetch(`/api/app-areas?run=${encodeURIComponent(runId ?? '')}`)
      .then((r) => r.ok ? r.json() : [])
      .then((d) => setAppAreas(d))
      .catch(() => {})
    fetch(`/api/documents?run=${encodeURIComponent(runId ?? '')}`)
      .then(response => response.ok ? response.json() : null)
      .then(catalog => {
        setPressures(catalog?.documents.filter((document: { documentKind: string }) => document.documentKind === 'design-pressure') ?? [])
        const documents = (catalog?.documents ?? []) as { id: string; name: string; documentKind: string; stepIds?: string[]; workflowId?: string }[]
        const labels = new Map<string, WorkflowStepLabel>()
        for (const workflow of documents.filter(document => document.documentKind === 'workflow')) {
          workflow.stepIds?.forEach((stepId, index) => {
            const step = documents.find(document => document.id === stepId)
            if (step) labels.set(stepId, { name: step.name, number: index + 1, total: workflow.stepIds!.length, workflowName: workflow.name })
          })
        }
        setWorkflowStepLabels(labels)
      })
      .catch(() => {})
  }, [runId])

  const matchingDocs = useMemo(() => {
    const docIds = manifest?.conceptIds || []
    if (docIds.length === 0) return []
    return concepts.filter((doc) => docIds.includes(doc.id) && !startingSelectionConceptIds.some(id => id === doc.id) && !manifest?.subAreaDocIds?.includes(doc.id) && !(doc.kind === 'ui-sub-area' && doc.appAreaIds?.some(id => manifest?.appAreaDocIds?.includes(id))))
  }, [concepts, manifest])

  const matchingAppAreas = useMemo(() => {
    const docIds = manifest?.appAreaDocIds || []
    if (docIds.length === 0) return []
    return appAreas.filter((doc) => docIds.includes(doc.id))
  }, [appAreas, manifest])

  const matchingSubAreaGroups = useMemo(() => groupSubAreas(matchingAppAreas,
    concepts.filter(doc => manifest?.subAreaDocIds?.includes(doc.id))), [matchingAppAreas, concepts, manifest])

  const matchingUiSubAreaGroups = useMemo(() => groupUiSubAreas(matchingAppAreas,
    concepts.filter(doc => manifest?.conceptIds?.includes(doc.id) || manifest?.subAreaDocIds?.includes(doc.id))), [matchingAppAreas, concepts, manifest])

  const parseOptions = useMemo(() => ({
    recordKeyMap: stateRepoMeta?.recordKeyMap,
    eventsLikeTables: stateRepoMeta?.eventsLikeTables,
    tableNameSuffixRegex: stateRepoMeta?.tableNameSuffixRegex,
  }), [stateRepoMeta])

  const getCommitIndexAtOrBefore = useCallback((commitsToSearch: StateCommit[], realTime: number): number => {
    let commitIndex = -1
    for (let i = 0; i < commitsToSearch.length; i++) {
      if (new Date(commitsToSearch[i].timestamp).getTime() <= realTime) commitIndex = i
      else break
    }
    return commitIndex
  }, [])

  const getCheckpointMessageIndexAtOrBefore = useCallback((messages: CheckpointMessage[], realTime: number): number => {
    let messageIndex = -1
    for (let i = 0; i < messages.length; i++) {
      if (new Date(messages[i].timestamp).getTime() <= realTime) messageIndex = i
      else break
    }
    return messageIndex
  }, [])

  const timelineCheckpointMessages = useMemo(() => {
    const tickCheckpoints = ticks
      .filter((tick) => tick.isCheckpoint && tick.checkpointMessage)
      .map((tick) => ({
        timestamp: tick.timestamp,
        message: tick.checkpointMessage!,
      }))

    return tickCheckpoints.length > 0 ? tickCheckpoints : checkpointMessages
  }, [checkpointMessages, ticks])

  const getS3CommitIndexForTick = useCallback((tick: ProcessedTick, fallbackIndex: number): number => {
    if (!tick.s3Changed || s3Commits.length === 0) return fallbackIndex

    const changedKeys = sortedUnion(tick.s3AddedKeys || [], tick.s3ModifiedKeys || [], tick.s3RemovedKeys || [])
    if (changedKeys.length === 0) return fallbackIndex

    const changedSet = new Set(changedKeys)
    const tickTime = new Date(tick.timestamp).getTime()
    const matchingIndex = s3Commits.findIndex((commit) => (
      new Date(commit.timestamp).getTime() >= tickTime &&
      commit.changedFiles.some((filePath) => changedSet.has(filePath))
    ))

    return matchingIndex >= 0 ? matchingIndex : fallbackIndex
  }, [s3Commits])

  // --- Initialize ---

  useEffect(() => {
    let mounted = true

    async function init() {
      const [manifestRes, homeCommitsRes, stateReposRes, s3Res, testSourceRes, telemetryRes] = await Promise.all([
        fetch(`${API}/manifest`),
        fetch(`${API}/home-commits`),
        fetch(`${API}/state-repos`),
        fetch(`${API}/minio-commits`),
        fetch(`${API}/test-source`),
        fetch(`${API}/backend-telemetry`),
      ])

      if (!mounted) return

      const manifestData: Manifest = await manifestRes.json()
      const homeCommitsData: StateCommit[] = await homeCommitsRes.json()
      const stateRepos: StateRepoMeta[] = await stateReposRes.json()
      const s3Data: StateCommit[] = await s3Res.json()
      const testSourceData = await testSourceRes.json() as {
        source?: string
        display?: { source: string; commandLines: number[] }
        checkpointBlocks?: CheckpointSourceBlock[]
        review?: { lines: ReviewLine[]; simplifies: boolean }
        locations?: TestSourceLocations
        fixtures?: TestSourceFixtureReference[]
        sourceChanges?: TestSourceChange[]
      }
      const telemetryData: TelemetryResponse = telemetryRes.ok ? await telemetryRes.json() : {}

      // Pick the first extension state repo (if any) as the source for
      // the structured-state tab. Multi-repo support can come later.
      const firstRepo = stateRepos[0] ?? null
      let stateData: StateCommit[] = []
      if (firstRepo) {
        const r = await fetch(`${API}/state-commits/${firstRepo.name}`)
        stateData = await r.json()
      }

      setManifest(manifestData)
      setHomeCommits(homeCommitsData)
      setStateRepoMeta(firstRepo)
      setStateCommits(stateData)
      setS3Commits(s3Data)
      setTestSource(testSourceData.source || '')
      setSourceDisplay(testSourceData.display ?? null)
      setReviewView(testSourceData.review ?? null)
      setShowCaptureCode(false)
      setTestSourceChanges(testSourceData.sourceChanges ?? [])
      setSourceChangeModal(null)
      setSourceLocations(testSourceData.locations ?? { testLine: null, checkpoints: [] })
      setTestSourceFixtureReferences(
        Array.isArray(testSourceData.fixtures)
          ? testSourceData.fixtures.filter((fixture) => (
              typeof fixture?.name === 'string' && Number.isInteger(fixture.line)
            ))
          : [],
      )
      setTelemetryEvents(Array.isArray(telemetryData.events) ? telemetryData.events : [])
      setTelemetryMalformedLineCount(telemetryData.malformedLineCount || 0)

      // Extract tick data from manifest
      const rawManifest = manifestData as unknown as Record<string, unknown>
      if (rawManifest.ticks) setTicks(rawManifest.ticks as ProcessedTick[])
      if (rawManifest.tickFileListing) setTickFileListing(rawManifest.tickFileListing as Record<number, string[]>)
      if (rawManifest.s3KeyListing) setS3KeyListing(rawManifest.s3KeyListing as Record<number, string[]>)

      // Build checkpoint messages
      const seenMessages = new Set<string>()
      const msgs: CheckpointMessage[] = []
      for (const meta of [...stateData, ...s3Data]) {
        if (meta.commitMessage && !seenMessages.has(meta.commitMessage)) {
          seenMessages.add(meta.commitMessage)
          msgs.push({ timestamp: meta.timestamp, message: meta.commitMessage })
        }
      }
      msgs.sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      setCheckpointMessages(msgs)

      const hasTickData = rawManifest.ticks && (rawManifest.ticks as unknown[]).length > 0
      // When tick data is available, let video sync set the indices at the
      // right time. Before the first commit, the active commit index must stay
      // at -1 so the UI can show "no commit yet" instead of leaking commit 0.
      if (homeCommitsData.length > 0 && !hasTickData) setCurrentHomeCommitIndex(0)
      else setCurrentHomeCommitIndex(-1)
      if (stateData.length > 0 && !hasTickData) setCurrentStateIndex(0)
      else setCurrentStateIndex(-1)
      if (s3Data.length > 0 && !hasTickData) setCurrentS3Index(0)
      else setCurrentS3Index(-1)
    }

    init().catch((err) => console.error('Failed to initialize:', err))
    return () => { mounted = false }
  }, [API, runId, setShowCaptureCode])

  // --- Update file display when commit index changes ---

  useEffect(() => {
    if (currentHomeCommitIndex < 0 || homeCommits.length === 0) {
      setFileList([])
      return
    }

    const snap = homeCommits[currentHomeCommitIndex]

    fetchFileList(snap.commitHash).then((files) => {
      setFileList(files)
    }).catch(() => setFileList([]))
  }, [currentHomeCommitIndex, homeCommits, fetchFileList])

  // --- Update state-repo display ---

  useEffect(() => {
    if (currentStateIndex < 0 || stateCommits.length === 0) {
      setStateTables({})
      setPrevStateTables({})
      return
    }

    const snap = stateCommits[currentStateIndex]
    fetchStateData(snap.commitHash)
      .then((tables) => setStateTables(tables))
      .catch(() => setStateTables({}))

    // Fetch previous commit for diffing
    if (currentStateIndex > 0) {
      const prevSnap = stateCommits[currentStateIndex - 1]
      fetchStateData(prevSnap.commitHash)
        .then((tables) => setPrevStateTables(tables))
        .catch(() => setPrevStateTables({}))
    } else {
      setPrevStateTables({})
    }
  }, [currentStateIndex, stateCommits, fetchStateData])

  useEffect(() => {
    let cancelled = false

    async function loadStateCommitDeltas() {
      if (!stateRepoName || stateCommits.length === 0) {
        setStateCommitDeltas({})
        return
      }

      const deltas = await Promise.all(stateCommits.map(async (commit, index) => {
        const currentTables = await fetchStateData(commit.commitHash)
        const currentParsed = parseStateRepoAsFiles(currentTables, parseOptions)
        const previousParsed = index > 0
          ? parseStateRepoAsFiles(await fetchStateData(stateCommits[index - 1].commitHash), parseOptions)
          : { paths: [], contents: {} }
        return [index, computeStateRepoRecordDiffs(
          currentParsed.paths,
          currentParsed.contents,
          previousParsed.paths,
          previousParsed.contents,
        )] as const
      }))

      if (!cancelled) setStateCommitDeltas(Object.fromEntries(deltas))
    }

    loadStateCommitDeltas().catch(() => {
      if (!cancelled) setStateCommitDeltas({})
    })

    return () => { cancelled = true }
  }, [fetchStateData, parseOptions, stateRepoName, stateCommits])

  // --- Update S3 display ---

  useEffect(() => {
    if (currentS3Index < 0 || s3Commits.length === 0) {
      setS3Objects({})
      setPrevS3Objects({})
      return
    }

    const snap = s3Commits[currentS3Index]
    let cancelled = false
    fetchS3Data(snap.commitHash)
      .then((objects) => {
        if (cancelled) return
        setS3Objects(objects)
        // Tick history includes removed objects and their previous contents.
        // A background commit read must not clear that tick's selection.
        if (ticks.length === 0) setCurrentS3Key((prev) => (prev && prev in objects) ? prev : null)
      })
      .catch(() => { if (!cancelled) setS3Objects({}) })

    // Fetch previous commit for diffing
    if (currentS3Index > 0) {
      const prevSnap = s3Commits[currentS3Index - 1]
      fetchS3Data(prevSnap.commitHash)
        .then((objects) => { if (!cancelled) setPrevS3Objects(objects) })
        .catch(() => { if (!cancelled) setPrevS3Objects({}) })
    } else {
      setPrevS3Objects({})
    }
    return () => { cancelled = true }
  }, [currentS3Index, s3Commits, fetchS3Data, ticks.length, setCurrentS3Key])


  // --- Sync repo commit indices when tick changes ---
  // This ensures navigating to a tick (e.g. clicking in the tick list) updates
  // the commit-based data even when the video is paused and timeupdate won't fire.

  useEffect(() => {
    if (currentTickIndex < 0 || currentTickIndex >= ticks.length) return
    const tickTime = new Date(ticks[currentTickIndex].timestamp).getTime()

    // Sync MeadowHome file commit index
    if (homeCommits.length > 0) {
      const fileIdx = getCommitIndexAtOrBefore(homeCommits, tickTime)
      setCurrentHomeCommitIndex((current) => current === fileIdx ? current : fileIdx)
    }

    // Sync state-repo commit index
    if (stateCommits.length > 0) {
      const dynIdx = getCommitIndexAtOrBefore(stateCommits, tickTime)
      if (dynIdx !== currentStateIndex) setCurrentStateIndex(dynIdx)
    }

    // Sync S3 commit index
    if (s3Commits.length > 0) {
      const tick = ticks[currentTickIndex]
      let s3Idx = getCommitIndexAtOrBefore(s3Commits, tickTime)
      s3Idx = getS3CommitIndexForTick(tick, s3Idx)
      if (s3Idx !== currentS3Index) setCurrentS3Index(s3Idx)
    }

    const messageIdx = getCheckpointMessageIndexAtOrBefore(timelineCheckpointMessages, tickTime)
    setCurrentMessageIndex((current) => current === messageIdx ? current : messageIdx)
  }, [currentTickIndex, ticks, homeCommits, stateCommits, s3Commits, currentStateIndex, currentS3Index, timelineCheckpointMessages, getCommitIndexAtOrBefore, getS3CommitIndexForTick, getCheckpointMessageIndexAtOrBefore])

  // --- Video sync ---

  const syncToVideoTime = useCallback(() => {
    const video = videoRef.current
    if (!video || !manifest) return

    const explicitTickJump = explicitTickJumpRef.current
    if (explicitTickJump) {
      const delta = video.currentTime - explicitTickJump.videoTime
      if (delta < 0 && Math.abs(delta) < 0.35) return
      explicitTickJumpRef.current = null
    }

    const realTime = toRealTime(video.currentTime)
    let tickIdx = -1
    if (ticks.length > 0) {
      for (let i = 0; i < ticks.length; i++) {
        const tickTime = new Date(ticks[i].timestamp).getTime()
        if (tickTime <= realTime) tickIdx = i
        else break
      }
    }

    // Find matching file commit
    const snapIdx = getCommitIndexAtOrBefore(homeCommits, realTime)
    if (snapIdx !== currentHomeCommitIndex) {
      setCurrentHomeCommitIndex(snapIdx)
    }

    // Find matching state-repo commit
    const stateIdx = getCommitIndexAtOrBefore(stateCommits, realTime)
    if (stateIdx !== currentStateIndex) {
      setCurrentStateIndex(stateIdx)
    }

    // Find matching S3 commit
    let s3Idx = getCommitIndexAtOrBefore(s3Commits, realTime)
    if (tickIdx >= 0) {
      s3Idx = getS3CommitIndexForTick(ticks[tickIdx], s3Idx)
    }
    if (s3Idx !== currentS3Index) {
      setCurrentS3Index(s3Idx)
    }

    // Update checkpoint indicator
    const msgIdx = getCheckpointMessageIndexAtOrBefore(timelineCheckpointMessages, realTime)
    setCurrentMessageIndex(msgIdx)

    // Update tick index
    if (tickIdx >= 0 && tickIdx !== currentTickIndex) {
      setCurrentTickIndex(tickIdx)
    }

    const telemetryIdx = getTelemetryIndexAtOrBefore(chronologicalTelemetryEvents, realTime)
    setHighlightedTelemetryIndex(telemetryIdx)

    // Highlight log
    if (manifest.logs.length > 0) {
      const filteredLogs = manifest.logs.filter(
        (l) => (logFilter === 'all' || l.source === logFilter) && levelFilter.has(l.level)
      )
      let closest = -1
      let closestDist = Infinity
      for (let i = 0; i < filteredLogs.length; i++) {
        const ts = filteredLogs[i].timestamp
        if (ts) {
          const dist = Math.abs(new Date(ts).getTime() - realTime)
          if (dist < closestDist) {
            closestDist = dist
            closest = i
          }
        }
      }
      setHighlightedLogIndex(closest)
    }
  }, [manifest, homeCommits, stateCommits, s3Commits, timelineCheckpointMessages, ticks, chronologicalTelemetryEvents, toRealTime, logFilter, levelFilter, currentHomeCommitIndex, currentStateIndex, currentS3Index, currentTickIndex, getCommitIndexAtOrBefore, getS3CommitIndexForTick, getCheckpointMessageIndexAtOrBefore])

  // Video timeupdate handler
  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (!video) return

    if (video.duration) {
      setTimelinePercent((video.currentTime / video.duration) * 100)
      setTimeDisplay(`${formatTime(video.currentTime)} / ${formatTime(video.duration)}`)
    }

    if (scrubTimerRef.current) clearTimeout(scrubTimerRef.current)
    scrubTimerRef.current = setTimeout(() => syncToVideoTime(), 100)
  }, [syncToVideoTime])

  const selectedSourceCommand = ticks[currentTickIndex]?.sourceCommand
  const sourceHighlightBackground = ticks[currentTickIndex]?.isCheckpoint === false ? 'bg-purple-50' : 'bg-orange-50'
  const sourceMarkerColors = ticks[currentTickIndex]?.isCheckpoint ? 'border-orange-200 text-orange-700' : 'border-purple-200 text-purple-700'
  const sourceTimelineMarkers = useMemo(() => {
    const markers = new Map<number, { ticks: number[]; checkpoints: number[] }>()
    const occurrences = new Map<string, number>()
    ticks.forEach((tick, index) => {
      const message = tick.checkpointMessage ?? ''
      const occurrence = occurrences.get(message) ?? 0
      if (tick.isCheckpoint) occurrences.set(message, occurrence + 1)
      const matches = sourceLocations.checkpoints.filter(location => location.message === message)
      const line = tick.sourceCommand?.line ?? (tick.isCheckpoint ? matches[Math.min(occurrence, matches.length - 1)]?.line : undefined)
      if (line === undefined) return
      const events = markers.get(line) ?? { ticks: [], checkpoints: [] }
      events[tick.isCheckpoint ? 'checkpoints' : 'ticks'].push(index + 1)
      markers.set(line, events)
    })
    return markers
  }, [ticks, sourceLocations])

  // Command locations follow ticks; older runs retain checkpoint highlighting.
  const highlightedSourceLine = useMemo(() => {
    if (selectedSourceCommand) return selectedSourceCommand.line
    const message = timelineCheckpointMessages[currentMessageIndex]?.message
    if (!message) return sourceLocations.testLine
    const matches = sourceLocations.checkpoints.filter(location => location.message === message)
    const occurrence = timelineCheckpointMessages.slice(0, currentMessageIndex)
      .filter(checkpoint => checkpoint.message === message).length
    return matches[Math.min(occurrence, matches.length - 1)]?.line ?? null
  }, [currentMessageIndex, timelineCheckpointMessages, sourceLocations, selectedSourceCommand])

  useEffect(() => {
    if (activeTab !== 'test-code' || highlightedSourceLine === null) return
    centerWithinPanel(testCodeRef.current, `[data-source-line="${highlightedSourceLine}"]`)
  }, [highlightedSourceLine, activeTab, testSource, showCaptureCode])

  const openTestSourceFixture = useCallback(async (name: string) => {
    setTestSourceFixtureModal({ name, content: null, error: null })
    try {
      const response = await fetch(`${API}/test-source-fixture/${encodeURIComponent(name)}`)
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error || `Unable to load ${name}`)
      }
      const rawContent = await response.text()
      let formattedContent = rawContent
      try {
        formattedContent = JSON.stringify(JSON.parse(rawContent), null, 2)
      } catch {
        // Preserve the captured text if a fixture is intentionally malformed.
      }
      setTestSourceFixtureModal((current) => (
        current?.name === name
          ? { name, content: formattedContent, error: null }
          : current
      ))
    } catch (error) {
      setTestSourceFixtureModal((current) => (
        current?.name === name
          ? { name, content: null, error: error instanceof Error ? error.message : String(error) }
          : current
      ))
    }
  }, [API])

  const testSourceFixturesByLine = useMemo(() => {
    const byLine = new Map<number, TestSourceFixtureReference[]>()
    for (const fixture of testSourceFixtureReferences) {
      const lineFixtures = byLine.get(fixture.line) ?? []
      lineFixtures.push(fixture)
      byLine.set(fixture.line, lineFixtures)
    }
    return byLine
  }, [testSourceFixtureReferences])

  const testSourceChangesByLine = useMemo(() => {
    const byLine = new Map<number, TestSourceChange[]>()
    for (const change of testSourceChanges) {
      const changes = byLine.get(change.line) ?? []
      changes.push(change)
      byLine.set(change.line, changes)
    }
    return byLine
  }, [testSourceChanges])

  // Declared step checks keyed by their first line; status comes only from this run's evidence.
  const workflowStepChecksByLine = useMemo(() => {
    const byLine = new Map<number, { check: WorkflowStepCheck; status: StepCheckStatus }[]>()
    if (!manifest) return byLine
    for (const check of manifest.workflowStepChecks ?? []) {
      const checks = byLine.get(check.line) ?? []
      checks.push({ check, status: stepCheckStatus(check, { status: manifest.status ?? '', workflowStepEvidence: manifest.workflowStepEvidence }) })
      byLine.set(check.line, checks)
    }
    return byLine
  }, [manifest])

  useEffect(() => {
    if (activeTab !== 'test-code' || !linkedLine || !testSource) return
    centerWithinPanel(testCodeRef.current, `[data-source-line="${linkedLine}"]`)
  }, [linkedLine, activeTab, testSource, showCaptureCode])

  // --- Auto-scroll highlighted log ---

  useEffect(() => {
    if (!autoFollowRef.current || highlightedLogIndex < 0) return
    centerWithinPanel(logEntriesRef.current, `[data-idx="${highlightedLogIndex}"]`)
  }, [highlightedLogIndex, activeTab, isMobile])

  useEffect(() => {
    if (activeTab !== 'otel' || activeTelemetryTab !== 'spans' || highlightedTelemetryIndex < 0) return
    centerWithinPanel(telemetryEntriesRef.current, `[data-otel-idx="${highlightedTelemetryIndex}"]`)
  }, [activeTab, activeTelemetryTab, highlightedTelemetryIndex])

  // --- Tick helpers ---

  const hasTicks = ticks.length > 0
  const homeCommitIndexByHash = useMemo(() => {
    const byHash = new Map<string, number>()
    homeCommits.forEach((snap, index) => byHash.set(snap.commitHash, index))
    return byHash
  }, [homeCommits])
  const getHomeCommitIndexForGitHead = useCallback((gitHeadSha?: string): number => {
    if (!gitHeadSha) return -1
    return homeCommitIndexByHash.get(gitHeadSha) ?? -1
  }, [homeCommitIndexByHash])

  // Compute per-tick changes across all state types (Files, structured state, S3)
  const tickStateChanges = useMemo(() => {
    const changes: Record<number, { files: boolean; state: boolean; s3: boolean; checkpoint: boolean; checkpointMessage?: string }> = {}
    const hasTickStateDataLocal = ticks.some((tick) => tick.stateRecordContents !== undefined)
    for (let i = 0; i < ticks.length; i++) {
      const tick = ticks[i]
      const tickTime = new Date(tick.timestamp).getTime()

      // Files changed?
      const filesChanged = tick.addedFiles.length > 0 || tick.removedFiles.length > 0 || tick.changedUncommitted || tick.changedGitHead || Boolean(tick.changedGitBranches)

      // State changed? Prefer tick-level record data when the artifact
      // captured it; older artifacts fall back to state-repo commits.
      let stateChanged = false
      if (hasTickStateDataLocal && tick.stateChanged !== undefined) {
        stateChanged = Boolean(tick.stateChanged)
      } else if (stateCommits.length > 0) {
        const getStateIdx = (ts: number) => {
          let idx = -1
          for (let j = 0; j < stateCommits.length; j++) {
            if (new Date(stateCommits[j].timestamp).getTime() <= ts) idx = j
            else break
          }
          return idx
        }
        const currentStateIdxLocal = getStateIdx(tickTime)
        if (i === 0) {
          stateChanged = currentStateIdxLocal >= 0 && stateCommits[currentStateIdxLocal]?.changedFiles?.length > 0
        } else {
          const prevTickTime = new Date(ticks[i - 1].timestamp).getTime()
          const prevStateIdxLocal = getStateIdx(prevTickTime)
          stateChanged = currentStateIdxLocal !== prevStateIdxLocal && currentStateIdxLocal >= 0 && stateCommits[currentStateIdxLocal]?.changedFiles?.length > 0
        }
      }

      // S3 changed? Use tick-level data if available, fallback to commit-based
      let s3Changed = false
      if (tick.s3Changed !== undefined) {
        s3Changed = tick.s3Changed
      } else if (s3Commits.length > 0) {
        const getS3Idx = (ts: number) => {
          let idx = -1
          for (let j = 0; j < s3Commits.length; j++) {
            if (new Date(s3Commits[j].timestamp).getTime() <= ts) idx = j
            else break
          }
          return idx
        }
        const currentS3Idx = getS3Idx(tickTime)
        if (i === 0) {
          s3Changed = currentS3Idx >= 0
        } else {
          const prevTickTime = new Date(ticks[i - 1].timestamp).getTime()
          s3Changed = currentS3Idx !== getS3Idx(prevTickTime)
        }
      }

      changes[i] = {
        files: filesChanged,
        state: stateChanged,
        s3: s3Changed,
        checkpoint: tick.isCheckpoint,
        checkpointMessage: tick.checkpointMessage,
      }
    }
    return changes
  }, [ticks, stateCommits, s3Commits])

  // Checkpoints are numbered in call order, matching the saved states that
  // Dev Tools can open for this scenario.
  const currentCheckpointNumber = useMemo((): number | null => {
    if (ticks.length === 0) return currentMessageIndex >= 0 ? currentMessageIndex + 1 : null
    if (currentTickIndex < 0 || !tickStateChanges[currentTickIndex]?.checkpoint) return null
    let number = 0
    for (let i = 0; i <= currentTickIndex; i++) if (tickStateChanges[i]?.checkpoint) number++
    return number
  }, [ticks.length, currentMessageIndex, currentTickIndex, tickStateChanges])

  // The checkpoint a source callout opens: the selected one when it ran on
  // this line (a loop can reach one line several times), else the line's
  // recorded checkpoint, else its first checkpoint tick.
  const checkpointNumberForSourceBlock = (block: { line: number; message: string; checkpointId?: number }): number | null => {
    if (currentCheckpointNumber !== null && highlightedSourceLine === block.line) return currentCheckpointNumber
    if (block.checkpointId !== undefined) return block.checkpointId
    if (ticks.length === 0) {
      const index = timelineCheckpointMessages.findIndex(checkpoint => checkpoint.message === block.message)
      return index >= 0 ? index + 1 : null
    }
    const tickNumber = sourceTimelineMarkers.get(block.line)?.checkpoints[0]
    if (tickNumber === undefined) return null
    let number = 0
    for (let i = 0; i < tickNumber; i++) if (tickStateChanges[i]?.checkpoint) number++
    return number
  }

  const interestingTickIndices = useMemo(() =>
    ticks
      .filter((_, i) => {
        const c = tickStateChanges[i]
        const command = ticks[i].sourceCommand
        const previous = ticks[i - 1]?.sourceCommand
        const commandChanged = command && (command.id !== previous?.id || command.status !== previous?.status)
        return commandChanged || (c && (c.files || c.state || c.s3 || c.checkpoint))
      })
      .map(t => t.tickIndex),
    [ticks, tickStateChanges]
  )

  const getTickFilesAtIndex = useCallback((idx: number): string[] => {
    for (let i = idx; i >= 0; i--) {
      if (tickFileListing[i]) return tickFileListing[i]
    }
    return []
  }, [tickFileListing])

  const getTickWorkingFilesAtIndex = useCallback((idx: number): string[] => {
    if (idx < 0 || idx >= ticks.length) return []
    const deleted = new Set((ticks[idx].uncommittedFiles || [])
      .filter((f) => !f.path.endsWith('/') && normalizeGitStatus(f.status) === 'deleted')
      .map((f) => f.path))
    const tracked = getTickFilesAtIndex(idx).filter((filePath) => !deleted.has(filePath))
    const uncommitted = (ticks[idx].uncommittedFiles || [])
      .filter((f) => !f.path.endsWith('/') && normalizeGitStatus(f.status) !== 'deleted')
      .map((f) => f.path)
    return sortedUnion(tracked, uncommitted)
  }, [getTickFilesAtIndex, ticks])

  const getS3KeysAtIndex = useCallback((idx: number): string[] => {
    for (let i = idx; i >= 0; i--) {
      if (s3KeyListing[i]) return s3KeyListing[i]
    }
    return []
  }, [s3KeyListing])

  const getS3ObjectContentsAtIndex = useCallback((idx: number): Record<string, string> | null => {
    for (let i = idx; i >= 0; i--) {
      const contents = ticks[i]?.s3ObjectContents
      if (contents) return contents
    }
    return null
  }, [ticks])

  const getTickFileDelta = useCallback((idx: number): FileDelta => {
    if (idx < 0 || idx >= ticks.length) return { added: [], modified: [], removed: [] }

    const currentFiles = new Set(getTickWorkingFilesAtIndex(idx))
    const previousFiles = idx > 0 ? new Set(getTickWorkingFilesAtIndex(idx - 1)) : new Set<string>()
    const currentUncommitted = new Map((ticks[idx].uncommittedFiles || []).map((f) => [f.path, f.status]))
    const previousUncommitted = idx > 0
      ? new Map((ticks[idx - 1].uncommittedFiles || []).map((f) => [f.path, f.status]))
      : new Map<string, string>()
    // Merge uncommitted + ignored content maps so the diff detector
    // catches edits to gitignored files (resources.local.yaml etc.),
    // which never appear in git status and thus never show up in
    // uncommittedFiles.
    const currentContents = {
      ...(ticks[idx].uncommittedFileContents || {}),
      ...(ticks[idx].ignoredFileContents || {}),
    }
    const previousContents = idx > 0
      ? {
          ...(ticks[idx - 1].uncommittedFileContents || {}),
          ...(ticks[idx - 1].ignoredFileContents || {}),
        }
      : {}

    const added: string[] = []
    const modified: string[] = []
    const removed: string[] = []

    for (const filePath of currentFiles) {
      if (!previousFiles.has(filePath)) {
        added.push(filePath)
        continue
      }

      const currentStatus = currentUncommitted.get(filePath)
      const previousStatus = previousUncommitted.get(filePath)
      const normalizedCurrent = currentStatus ? normalizeGitStatus(currentStatus) : null
      if (normalizedCurrent === 'deleted') {
        removed.push(filePath)
      } else if (currentContents[filePath] !== undefined && previousContents[filePath] !== undefined) {
        if (currentContents[filePath] !== previousContents[filePath]) modified.push(filePath)
      } else if (normalizedCurrent === 'modified' && currentStatus !== previousStatus) {
        modified.push(filePath)
      }
    }

    for (const filePath of previousFiles) {
      if (!currentFiles.has(filePath)) removed.push(filePath)
    }

    return {
      added: added.sort(),
      modified: modified.sort(),
      removed: sortedUnion(removed),
    }
  }, [getTickWorkingFilesAtIndex, ticks])

  const getGitUncommittedDelta = useCallback((idx: number): FileDelta => {
    if (idx < 0 || idx >= ticks.length) return { added: [], modified: [], removed: [] }
    const added: string[] = []
    const modified: string[] = []
    const removed: string[] = []

    for (const file of ticks[idx].uncommittedFiles || []) {
      if (file.path.endsWith('/')) continue
      const normalized = normalizeGitStatus(file.status)
      if (normalized === 'new') added.push(file.path)
      else if (normalized === 'deleted') removed.push(file.path)
      else modified.push(file.path)
    }

    return {
      added: added.sort(),
      modified: modified.sort(),
      removed: removed.sort(),
    }
  }, [ticks])

  // --- State-repo record-level parsing and diffs ---

  const stateParsed = useMemo(
    () => parseStateRepoAsFiles(stateTables, parseOptions), [stateTables, parseOptions]
  )
  const prevStateParsed = useMemo(
    () => parseStateRepoAsFiles(prevStateTables, parseOptions), [prevStateTables, parseOptions]
  )
  const stateDiffs = useMemo(
    () => computeStateRepoRecordDiffs(
      stateParsed.paths, stateParsed.contents,
      prevStateParsed.paths, prevStateParsed.contents,
    ),
    [stateParsed, prevStateParsed]
  )

  const hasTickStateData = useMemo(
    () => ticks.some((tick) => tick.stateRecordContents !== undefined),
    [ticks]
  )

  const getStateCommitIndexForTick = useCallback((idx: number): number => {
    if (idx < 0 || idx >= ticks.length) return -1
    const tickTime = new Date(ticks[idx].timestamp).getTime()
    return getCommitIndexAtOrBefore(stateCommits, tickTime)
  }, [getCommitIndexAtOrBefore, stateCommits, ticks])

  const getTickStateRecordContentsAtIndex = useCallback((idx: number): Record<string, string> | null => {
    for (let i = idx; i >= 0; i--) {
      const contents = ticks[i]?.stateRecordContents
      if (contents) return contents
    }
    return null
  }, [ticks])

  const getTickStateRecordDelta = useCallback((idx: number): FileDelta => {
    if (idx < 0 || idx >= ticks.length) return { added: [], modified: [], removed: [] }
    const tick = ticks[idx]
    return {
      added: [...(tick.stateAddedRecords || [])].sort(),
      modified: [...(tick.stateModifiedRecords || [])].sort(),
      removed: [...(tick.stateRemovedRecords || [])].sort(),
    }
  }, [ticks])

  const getStateCommitDeltaForTick = useCallback((idx: number): FileDelta => {
    const commitIndex = getStateCommitIndexForTick(idx)
    return commitIndex >= 0
      ? stateCommitDeltas[commitIndex] ?? { added: [], modified: [], removed: [] }
      : { added: [], modified: [], removed: [] }
  }, [getStateCommitIndexForTick, stateCommitDeltas])

  const getStateSummaryItems = useCallback((tickArrayIndex: number, keyPrefix = 'state'): SummaryItem[] => {
    if (hasTickStateData) {
      return deltaSummaryItems(getTickStateRecordDelta(tickArrayIndex), keyPrefix, 'record')
    }
    return deltaSummaryItems(getStateCommitDeltaForTick(tickArrayIndex), keyPrefix, 'record')
  }, [getStateCommitDeltaForTick, getTickStateRecordDelta, hasTickStateData])

  const getTickFileSummaryItems = useCallback((tickArrayIndex: number, keyPrefix = 'tick'): SummaryItem[] => (
    deltaSummaryItems(getTickFileDelta(tickArrayIndex), keyPrefix)
  ), [getTickFileDelta])

  const getGitSummaryItems = useCallback((tickArrayIndex: number): SummaryItem[] => {
    if (tickArrayIndex < 0 || tickArrayIndex >= ticks.length) return []
    const tick = ticks[tickArrayIndex]
    if (gitBranches.branch) {
      const revision = gitBranches.revisionAt(tickArrayIndex)
      return revision && gitBranches.changedAt(tickArrayIndex) ? [{ key: 'git-commit', text: `commit ${revision.commitHash.slice(0, 7)} — ${revision.commitMessage}`, tone: 'git', strong: true }] : []
    }
    if (tick.changedGitHead) {
      const snapIndex = getHomeCommitIndexForGitHead(tick.gitHeadSha)
      const snap = snapIndex >= 0 ? homeCommits[snapIndex] : null
      return [{
        key: 'git-commit',
        text: snap ? `commit ${snap.commitHash.slice(0, 7)} — ${snap.commitMessage || '(no message)'}` : 'new commit',
        tone: 'git',
        strong: true,
      }]
    }
    if (tick.changedUncommitted) {
      if (tick.uncommittedCount === 0) {
        return [{ key: 'git-clean', text: 'working tree clean', tone: 'neutral', italic: true }]
      }
      return [
        {
          key: 'git-uncommitted',
          text: `${tick.uncommittedCount} uncommitted:`,
          tone: 'uncommitted',
          strong: true,
        },
        ...deltaSummaryItems(getGitUncommittedDelta(tickArrayIndex), 'git-uncommitted'),
      ]
    }
    return []
  }, [getGitUncommittedDelta, getHomeCommitIndexForGitHead, homeCommits, ticks, gitBranches])

  const getFileModeSummaryItems = useCallback((mode: FileChangeLens, tickArrayIndex: number, keyPrefix: string = mode): SummaryItem[] => {
    if (tickArrayIndex < 0 || tickArrayIndex >= ticks.length) return []
    if (mode === 'tick') {
      return getTickFileSummaryItems(tickArrayIndex, keyPrefix)
    }
    return getGitSummaryItems(tickArrayIndex)
  }, [getGitSummaryItems, getTickFileSummaryItems, ticks])

  const getFileModeOverviewItems = useCallback((tickArrayIndex: number, modes: FileChangeLens[]): SummaryItem[] => {
    if (tickArrayIndex < 0 || tickArrayIndex >= ticks.length) return []
    const items: SummaryItem[] = []
    for (const mode of modes) {
      if (mode === 'tick' && getTickFileSummaryItems(tickArrayIndex, `overview-tick-${tickArrayIndex}`).length > 0) {
        items.push({ key: `overview-tick-${tickArrayIndex}`, text: 'Tick', tone: 'tick', strong: true })
      }
      if (mode === 'git' && getGitSummaryItems(tickArrayIndex).length > 0) {
        items.push({ key: `overview-git-${tickArrayIndex}`, text: 'Git', tone: 'git', strong: true })
      }
    }
    return items
  }, [getGitSummaryItems, getTickFileSummaryItems, ticks])

  const getChangedFileModes = useCallback((tickArrayIndex: number): FileChangeLens[] => {
    if (tickArrayIndex < 0 || tickArrayIndex >= ticks.length) return []
    return FILE_CHANGE_LENSES
      .map(({ key }) => key)
      .filter((mode) => getFileModeSummaryItems(mode, tickArrayIndex, `main-files-${mode}-${tickArrayIndex}`).length > 0)
  }, [getFileModeSummaryItems, ticks])

  const getFileModeTimelineItems = useCallback((mode: FileChangeLens): FileTimelineItem[] => {
    return ticks.flatMap((tick, tickArrayIndex) => {
      const items = getFileModeSummaryItems(mode, tickArrayIndex, `${mode}-history-${tickArrayIndex}`)
      if (items.length === 0 && !tick.isCheckpoint) return []
      return [{
        tickArrayIndex,
        items,
        meta: mode === 'git'
          ? `${gitBranches.branch ? gitBranches.revisionAt(tickArrayIndex)?.files.length ?? 0 : getTickWorkingFilesAtIndex(tickArrayIndex).length} files`
          : new Date(tick.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      }]
    })
  }, [getFileModeSummaryItems, getTickWorkingFilesAtIndex, ticks, gitBranches])

  const selectTickIndex = useCallback((tickArrayIndex: number) => {
    if (tickArrayIndex < 0 || tickArrayIndex >= ticks.length) return
    setCurrentTickIndex(tickArrayIndex)
    writtenTick.current = tickArrayIndex + 1
    setLinkedTick(tickArrayIndex + 1)
    const tickTime = new Date(ticks[tickArrayIndex].timestamp).getTime()
    const video = videoRef.current
    const videoTime = Math.max(0, toVideoTime(tickTime))
    explicitTickJumpRef.current = { index: tickArrayIndex, videoTime }
    if (video) video.currentTime = videoTime
  }, [ticks, toVideoTime, setLinkedTick])

  useEffect(() => {
    if (!ticks.length || writtenTick.current === linkedTick) return
    if (!linkedTick) {
      if (writtenTick.current === null) return;
      resettingLinkedTick.current = true
      explicitTickJumpRef.current = null
      videoRef.current?.pause()
      if (videoRef.current) videoRef.current.currentTime = 0
      setCurrentTickIndex(-1)
      return
    }
    if (linkedTick > ticks.length) { writtenTick.current = 0; setLinkedTick(0); return }
    videoRef.current?.pause()
    selectTickIndex(linkedTick - 1)
  }, [linkedTick, ticks, selectTickIndex, setLinkedTick])
  useEffect(() => {
    if (resettingLinkedTick.current) {
      if (currentTickIndex < 0) { resettingLinkedTick.current = false; writtenTick.current = 0 }
      return
    }
    if (currentTickIndex < 0 || (linkedTick > 0 && writtenTick.current !== linkedTick)) return
    const next = currentTickIndex + 1
    if (next !== linkedTick) { writtenTick.current = next; setLinkedTick(next) }
  }, [currentTickIndex, linkedTick, setLinkedTick])

  const showFileInTickView = useCallback((filePath: string) => {
    setFileChangeView('custom')
    setFileChangeLenses((current) => {
      const next = new Set(current)
      next.add('tick')
      return next
    })
    setFilePaneSelection((current) => ({
      mode: 'tick',
      filePath,
      nonce: (current?.nonce ?? 0) + 1,
    }))
  }, [setFileChangeLenses, setFileChangeView])

  const navigateTick = useCallback((direction: number) => {
    const video = videoRef.current
    if (!video || !video.duration || ticks.length === 0) return
    video.pause()

    const current = currentTickIndex
    if (direction > 0) {
      for (let i = current + 1; i < ticks.length; i++) {
        if (interestingTickIndices.includes(ticks[i].tickIndex) || i === ticks.length - 1) {
          selectTickIndex(i)
          return
        }
      }
    } else {
      for (let i = current - 1; i >= 0; i--) {
        if (interestingTickIndices.includes(ticks[i].tickIndex) || i === 0) {
          selectTickIndex(i)
          return
        }
      }
    }
  }, [ticks, currentTickIndex, interestingTickIndices, selectTickIndex])

  // --- Keyboard shortcuts ---

  useEffect(() => {
    const navigateFrame = (direction: -1 | 1) => {
      const video = videoRef.current
      if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return
      video.pause()
      explicitTickJumpRef.current = null
      video.currentTime = adjacentVideoFrameTime(video.currentTime, video.duration, direction, manifest?.videoFramesPerSecond)
    }

    const navigateCheckpoint = (direction: number) => {
      const video = videoRef.current
      if (!video || !video.duration) return

      const navPoints = [0]
      for (const snap of timelineCheckpointMessages) {
        const videoSec = toVideoTime(new Date(snap.timestamp).getTime())
        if (videoSec > 0 && videoSec < video.duration) {
          navPoints.push(videoSec)
        }
      }
      navPoints.push(video.duration)

      const current = video.currentTime
      const EPSILON = 0.05

      video.pause()
      if (direction > 0) {
        for (const pt of navPoints) {
          if (pt > current + EPSILON) { video.currentTime = pt; return }
        }
      } else {
        for (let i = navPoints.length - 1; i >= 0; i--) {
          if (navPoints[i] < current - EPSILON) { video.currentTime = navPoints[i]; return }
        }
      }
    }

    const handler = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if (e.target instanceof HTMLElement && e.target.closest('dialog, input, textarea, select, [contenteditable="true"], [role="textbox"]')) return
      if (e.code === 'Space' && e.target === document.body) {
        e.preventDefault()
        const video = videoRef.current
        if (video) {
          if (video.paused) video.play()
          else video.pause()
        }
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault()
        if (e.shiftKey) navigateFrame(-1)
        else if (hasTicks) navigateTick(-1)
        else navigateCheckpoint(-1)
      } else if (e.code === 'ArrowRight') {
        e.preventDefault()
        if (e.shiftKey) navigateFrame(1)
        else if (hasTicks) navigateTick(1)
        else navigateCheckpoint(1)
      }
    }

    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [timelineCheckpointMessages, toVideoTime, hasTicks, navigateTick, manifest?.videoFramesPerSecond])

  // --- Close level dropdown on outside click ---

  useEffect(() => {
    if (!levelDropdownOpen) return
    const handler = (e: MouseEvent) => {
      if (levelDropdownRef.current && !levelDropdownRef.current.contains(e.target as HTMLElement)) {
        setLevelDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [levelDropdownOpen, setLevelDropdownOpen])

  // --- Timeline markers ---

  const setupPhase = sourceLocations.sections?.steps.find(step => manifest?.sections?.some(section => section.id === step.id && section.type === 'setup'))
  const firstTestPhase = sourceLocations.sections?.steps.find(step => step.id === manifest?.sections?.find(section => section.type === 'test')?.id)
  const setupBoundary = setupTimelineBoundary({ setupEndLine: setupPhase?.closingEnd, firstTestLine: firstTestPhase?.start,
    ticks, sourceCheckpoints: sourceLocations.checkpoints, checkpoints: timelineCheckpointMessages })
  const setupTimelinePercent = setupBoundary !== null && manifest?.startTime && videoRef.current?.duration
    ? Math.max(0, Math.min(100, toVideoTime(setupBoundary) / videoRef.current.duration * 100)) : 0
  // One mask dims the track, progress, markers, and thumbnails without changing hit targets.
  const setupTimelineMask = setupTimelinePercent > 0
    ? `linear-gradient(to right, rgba(0,0,0,0.6) ${setupTimelinePercent}%, #000 ${setupTimelinePercent}%)` : undefined

  const timelineMarkers = (() => {
    const video = videoRef.current
    if (!video?.duration) return null
    const markers: React.ReactNode[] = []

    // Colored dots for ticks with state changes
    for (let i = 0; i < ticks.length; i++) {
      const tick = ticks[i]
      const changes = tickStateChanges[i]
      if (!changes || tick.isCheckpoint) continue
      const types: { color: string; key: string }[] = []
      if (changes.files) types.push({ color: 'bg-brand-400', key: 'f' })
      if (changes.s3) types.push({ color: 'bg-emerald-400', key: 's' })
      if (changes.state) types.push({ color: 'bg-amber-400', key: 'd' })
      if (types.length === 0) continue
      const tickTime = new Date(tick.timestamp).getTime()
      const videoSec = toVideoTime(tickTime)
      const pct = (videoSec / video.duration) * 100
      if (pct >= 0 && pct <= 100) {
        // Tick line
        markers.push(
          <div
            key={`tickline-${tick.tickIndex}`}
            className="absolute bg-brand-500/30"
            style={{ left: `${pct}%`, top: 0, bottom: 0, width: '1px' }}
          />
        )
        // Fixed-position dots: bottom=files, middle=s3, top=state
        const dotSize = 6
        const slots = [
          { key: 'f', color: 'bg-brand-400', active: changes.files, bottom: 2 },
          { key: 'd', color: 'bg-amber-400', active: changes.state, bottom: 2 + dotSize + 1 },
          { key: 's', color: 'bg-emerald-400', active: changes.s3, bottom: 2 + (dotSize + 1) * 2 },
        ]
        for (const slot of slots) {
          if (!slot.active) continue
          markers.push(
            <div
              key={`tick-${tick.tickIndex}-${slot.key}`}
              className={`absolute rounded-full ${slot.color}`}
              style={{ left: `${pct}%`, bottom: `${slot.bottom}px`, width: `${dotSize}px`, height: `${dotSize}px`, transform: 'translateX(-50%)' }}
            />
          )
        }
      }
    }

    // Checkpoint markers (larger, darker)
    for (let i = 0; i < timelineCheckpointMessages.length; i++) {
      const snapTime = new Date(timelineCheckpointMessages[i].timestamp).getTime()
      const videoSec = toVideoTime(snapTime)
      const pct = (videoSec / video.duration) * 100
      if (pct >= 0 && pct <= 100) {
        markers.push(
          <div
            key={`snap-${i}`}
            className="absolute top-0 w-0.5 h-full bg-orange-600/50"
            style={{ left: `${pct}%` }}
          />
        )
      }
    }

    return markers
  })()

  // --- Render helpers ---

  if (!manifest) {
    return (
      <div className="flex items-center justify-center h-full text-neutral-500 text-sm">
        Loading scenario...
      </div>
    )
  }

  const filteredLogs = manifest.logs.filter(
    (l) => (logFilter === 'all' || l.source === logFilter) && levelFilter.has(l.level)
  )

  const headerTimeRange = (() => {
    if (!manifest.startTime || !manifest.endTime) return ''
    const s = new Date(manifest.startTime)
    const e = new Date(manifest.endTime)
    const dur = ((e.getTime() - s.getTime()) / 1000).toFixed(1)
    return `${s.toLocaleTimeString()} - ${e.toLocaleTimeString()} (${dur}s)`
  })()

  const currentTick = hasTicks && currentTickIndex >= 0 ? ticks[currentTickIndex] : null
  const currentTickHomeCommitIndex = currentTick ? getHomeCommitIndexForGitHead(currentTick.gitHeadSha) : -1
  const currentFileHomeCommitIndex = currentTick ? currentTickHomeCommitIndex : currentHomeCommitIndex
  const currentSnap = currentFileHomeCommitIndex >= 0 ? homeCommits[currentFileHomeCommitIndex] : null
  const activeFileModes = activeLenses(fileChangeView, fileChangeLenses, FILE_CHANGE_LENSES)

  const flagStates = featureFlagStates(manifest.featureFlags).map(term => ({
    term, label: scenarioFlagLabel(term, manifest.featureFlagDefaults),
  }))
  const startingModes = scenarioBundleModes(manifest)
  const hasScenarioMetadata = Boolean(flagStates.length || startingModes.length || matchingAppAreas.length || matchingDocs.length)
  const displayedProse = !showCaptureCode && manifest.nameText ? sourceLocations.scenarioProse : undefined

  const logsPanel = (
        <div role="region" aria-label="Scenario logs" className="flex-1 min-h-0 min-w-0 flex flex-col">
          <div className="bg-neutral-100 px-3 py-1.5 text-xs font-bold border-b border-neutral-200 flex shrink-0 flex-wrap lg:flex-nowrap items-center gap-2">
            <span>Logs</span>
            {headerTimeRange && (
              <span className="order-last w-full text-neutral-400 font-normal lg:order-none lg:ml-auto lg:w-auto">{headerTimeRange}</span>
            )}
            <div className="flex gap-1 ml-2">
              {(['all', 'backend', 'frontend'] as const).map((f) => (
                <button
                  key={f}
                  aria-pressed={logFilter === f}
                  className={`border border-neutral-300 px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                    logFilter === f ? 'bg-neutral-300 text-neutral-800' : 'bg-transparent text-neutral-500'
                  }`}
                  onClick={() => setLogFilter(f)}
                >
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
            <div ref={levelDropdownRef} className="relative ml-1">
              <button
                className="border border-neutral-300 px-2 py-0.5 rounded text-[11px] cursor-pointer bg-transparent text-neutral-500 flex items-center gap-1"
                aria-expanded={levelDropdownOpen}
                onClick={() => setLevelDropdownOpen(prev => !prev)}
              >
                Levels
                {levelFilter.size < 5 && (
                  <span className="text-brand-500 font-normal">({levelFilter.size})</span>
                )}
                <svg className={`w-2.5 h-2.5 transition-transform ${levelDropdownOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {levelDropdownOpen && (
                <div data-view-id="levels-menu" className="absolute top-full right-0 mt-1 bg-white border border-neutral-200 rounded shadow-lg z-20 py-1 min-w-[120px]">
                  <label className="flex items-center gap-2 border-b px-3 py-1 text-[11px]"><input type="checkbox" checked={levelFilter.size === 5} onChange={event => setLevelFilter(event.target.checked ? new Set(['DEBUG', 'INFO', 'WARN', 'ERROR', 'LOG']) : new Set())} />All levels</label>
                  {([
                    { value: 'ERROR', label: 'Error', color: 'text-red-600' },
                    { value: 'WARN', label: 'Warning', color: 'text-yellow-600' },
                    { value: 'INFO', label: 'Info', color: '' },
                    { value: 'DEBUG', label: 'Debug', color: 'text-neutral-400' },
                    { value: 'LOG', label: 'Log', color: 'text-blue-500' },
                  ] as const).map(({ value, label, color }) => (
                    <label
                      key={value}
                      className="flex items-center gap-2 px-3 py-1 hover:bg-neutral-50 cursor-pointer text-[11px]"
                    >
                      <input
                        type="checkbox"
                        checked={levelFilter.has(value)}
                        onChange={() => {
                          setLevelFilter(prev => {
                            const next = new Set(prev)
                            if (next.has(value)) next.delete(value)
                            else next.add(value)
                            return next
                          })
                        }}
                        className="accent-brand-500"
                      />
                      <span className={color}>{label}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div
            ref={logEntriesRef} data-view-id="logs-scroll"
            className="flex-1 min-h-0 overflow-auto text-xs leading-relaxed"
            onWheel={() => { autoFollowRef.current = false }}
            onTouchMove={() => { autoFollowRef.current = false }}
            onClick={() => { autoFollowRef.current = false }}
          >
            {filteredLogs.map((log, i) => {
              const timeStr = log.timestamp
                ? new Date(log.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
                : ''
              return (
                <div
                  key={i}
                  data-idx={i}
                  className={`flex gap-2 px-3 py-0.5 cursor-pointer whitespace-nowrap hover:bg-neutral-100 ${
                    i === highlightedLogIndex ? 'bg-blue-100' : ''
                  }`}
                  onClick={() => {
                    if (log.timestamp) {
                      const logTime = new Date(log.timestamp).getTime()
                      const video = videoRef.current
                      if (video) video.currentTime = Math.max(0, toVideoTime(logTime))
                    }
                  }}
                >
                  <span className="text-neutral-400 min-w-[72px]">{timeStr}</span>
                  <span className={`min-w-[60px] font-bold ${
                    log.source === 'backend' ? 'text-green-700' : 'text-blue-600'
                  }`}>
                    {log.source}
                  </span>
                  <span className={`min-w-[36px] ${
                    log.level === 'ERROR' ? 'text-red-600' :
                    log.level === 'WARN' ? 'text-yellow-600' : ''
                  }`}>
                    {log.level}
                  </span>
                  <span className="text-neutral-600 overflow-hidden text-ellipsis">{log.message}</span>
                </div>
              )
            })}
          </div>
        </div>
  )

  return (
    <div data-report-scenario data-view-id="scenario" className="h-full min-h-0 flex flex-col overflow-y-auto lg:grid lg:grid-cols-2 lg:overflow-hidden" style={{ gridTemplateRows: hasScenarioMetadata ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr)' }}>
      {scenarioConceptDetails}
      {hasScenarioMetadata && (
        <ScenarioMetadata
          key={`${runId}/${testSlug}`}
          indicators={[
            ...flagStates.map(({ term, label }) => ({ key: `flag-${term}`, label: `Feature flag: ${label}`, accent: 'filter-flags' })),
            ...startingModes.map(mode => ({ key: `mode-${mode}`, label: `Starts: ${bundleModeLabel(mode)}`, accent: 'filter-starts-with' })),
            ...matchingAppAreas.map(area => ({ key: `area-${area.id}`, label: `Area: ${area.name}`, accent: 'filter-areas' })),
            ...matchingSubAreaGroups.flatMap(({ area, subAreas }) => subAreas.map(doc => ({ key: `${area.id}-${doc.id}`, label: `${area.name}: ${doc.name}`, accent: 'filter-areas' }))),
            ...matchingUiSubAreaGroups.flatMap(({ area, uiSubAreas }) => uiSubAreas.map(doc => ({ key: `ui-${doc.id}`, label: `${area.name} UI: ${doc.name}`, accent: 'filter-areas' }))),
            ...matchingDocs.map(doc => ({ key: `concept-${doc.id}`, label: `Concept: ${doc.name}`, accent: doc.isContribution ? 'filter-contributed-tags' : 'filter-tags' })),
          ]}
        >
          {expanded => <>
          {flagStates.length > 0 && (
            <div role="group" aria-label="Feature flags" className={`scenario-metadata-group filter-flags flex items-center gap-1.5 ${expanded ? 'min-w-0 flex-wrap' : 'shrink-0'}`}>
              <span className="text-[11px] text-neutral-400">{isMobile ? 'Flags:' : 'Feature flags:'}</span>
              {flagStates.map(({ term, label }) => (
                <Link key={term} to={`/${runId}?flag=${encodeURIComponent(term)}`} data-selected="false"
                  title={manifest.featureFlagDefaults ? undefined : 'This run did not record defaults. Showing the current default when available.'}
                  className="scenario-metadata-chip max-w-full break-words rounded-full px-2 py-0.5 text-[11px] font-medium text-neutral-600 transition-colors">
                  {label}
                </Link>
              ))}
            </div>
          )}
          {startingModes.length > 0 && (
            <div role="group" aria-label="Starts with" className={`scenario-metadata-group filter-starts-with flex items-center gap-1.5 ${expanded ? 'min-w-0 flex-wrap' : 'shrink-0'}`}>
              <span className="text-[11px] text-neutral-400">{isMobile ? 'Starts:' : 'Starts with:'}</span>
              {startingModes.map(mode => (
              <DocumentPillFrame key={mode} document={concepts.find(doc => doc.id === startingSelectionDocumentIds[mode])}
                selected={false} onOpen={openConcept} className="text-[11px] font-medium text-neutral-600">
              <Link
                to={`/${runId}?mode=${encodeURIComponent(mode)}`}
                data-selected="false"
                className={`scenario-metadata-chip max-w-full break-words px-2 py-0.5 ${concepts.some(doc => doc.id === startingSelectionDocumentIds[mode]) ? 'rounded-l-full' : 'rounded-full'} text-[11px] font-medium text-neutral-600 transition-colors`}
              >
                {bundleModeLabel(mode)}
              </Link>
              </DocumentPillFrame>
              ))}
            </div>
          )}
          {matchingAppAreas.length > 0 && (
            <div role="group" aria-label="Areas" className={`scenario-metadata-group filter-areas flex items-center gap-1.5 ${expanded ? 'min-w-0 flex-wrap' : 'shrink-0'}`}>
              <span className="text-[11px] text-neutral-400">Areas:</span>
              {matchingAppAreas.map((area) => (
                <DocumentPillFrame key={area.id} document={area} selected={false} onOpen={openConcept} className="text-[11px] font-medium text-neutral-600">
                <Link
                  to={`/${runId}?area=${encodeURIComponent(area.id)}`}
                  title={area.description}
                  data-selected="false"
                  className="scenario-metadata-chip max-w-full break-words px-2 py-0.5 rounded-l-full transition-colors"
                >
                  {area.name}
                </Link>
                </DocumentPillFrame>
              ))}
            </div>
          )}
          {matchingSubAreaGroups.flatMap(({ area, rows }) => rows.map(({ parent, ancestors, subAreas }) => (
            <div key={parent?.id ?? area.id} role="group" aria-label={`${parent?.name ?? area.name} sub-areas`}
              style={expanded ? { marginLeft: `${(ancestors.length + 1) * 16}px` } : undefined}
              className={`scenario-metadata-group filter-areas flex items-center gap-1.5 ${expanded ? 'area-subareas min-w-0 flex-wrap rounded-r-md px-3 py-1.5' : 'shrink-0'}`}>
              <span className="text-[11px] text-neutral-500">{[area.name.replace(/^Bundle /, ''), ...ancestors.map(doc => doc.name)].join(' → ')} sub-areas:</span>
              {subAreas.map(doc => (
                <DocumentPillFrame key={doc.id} document={doc} selected={false} highlighted={hoveredDocId === doc.id} onOpen={openConcept} className="text-[11px] font-medium text-neutral-600">
                <Link to={`/${runId}?area=${encodeURIComponent(area.id)}&subarea=${encodeURIComponent(doc.id)}`}
                  title={doc.description} data-selected="false"
                  onMouseEnter={() => manifest.keyFrames?.some(frame => frame.docId === doc.id) ? setHoveredDocId(doc.id) : undefined}
                  onMouseLeave={() => setHoveredDocId(null)}
                  className="scenario-metadata-chip max-w-full break-words px-2 py-0.5 rounded-l-full transition-colors">
                  {doc.name}
                </Link>
                </DocumentPillFrame>
              ))}
            </div>
          )))}
          {matchingUiSubAreaGroups.map(({ area, uiSubAreas }) => <div key={`ui-${area.id}`} role="group" aria-label={`${area.name} UI sub-areas`}
            className={`scenario-metadata-group filter-areas flex items-center gap-1.5 ${expanded ? 'area-subareas min-w-0 flex-wrap rounded-r-md px-3 py-1.5' : 'shrink-0'}`}>
            <span className="text-[11px] text-neutral-500">{area.name.replace(/^Bundle /, '')} UI sub-areas:</span>
            {uiSubAreas.map(doc => <DocumentPillFrame key={doc.id} document={doc} selected={false} onOpen={openConcept} className="text-[11px] font-medium text-neutral-600"><Link to={`/${runId}?area=${encodeURIComponent(area.id)}&uisubarea=${encodeURIComponent(doc.id)}`}
              title={doc.description} data-selected="false" className="scenario-metadata-chip max-w-full break-words px-2 py-0.5 rounded-l-full transition-colors">{doc.name}</Link></DocumentPillFrame>)}
          </div>)}
          {!!manifest.designPressureIds?.length && <div role="group" aria-label="Design pressures" className="scenario-metadata-group filter-tags flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-neutral-400">Design pressures:</span>
            {pressures.filter(pressure => manifest.designPressureIds?.includes(pressure.id)).map(pressure => (
              <DocumentPillFrame key={pressure.id} document={pressure} selected={false} onOpen={openConcept} className="text-[11px] font-medium text-neutral-600">
                <Link to={`/${runId}?pressure=${encodeURIComponent(pressure.id)}`} title={pressure.description} data-selected="false"
                  className="scenario-metadata-chip max-w-full break-words px-2 py-0.5 rounded-l-full transition-colors">{pressure.name}</Link>
              </DocumentPillFrame>
            ))}
          </div>}
          {matchingDocs.length > 0 && (
            <div role="group" aria-label="Concepts" className={`flex items-center gap-1.5 ${expanded ? 'min-w-0 flex-wrap' : 'shrink-0'}`}>
              <span className="text-[11px] text-neutral-400">Concepts:</span>
              {matchingDocs.map((doc) => {
                const hasKeyFrame = manifest?.keyFrames?.some(kf => kf.docId === doc.id)
                return (
                  <DocumentPillFrame
                    key={doc.id}
                    document={doc}
                    selected={false}
                    highlighted={hoveredDocId === doc.id}
                    onOpen={document => { setHoveredDocId(null); openConcept(document) }}
                    className={`scenario-metadata-group ${doc.isContribution ? 'filter-contributed-tags' : 'filter-tags'} text-[11px] font-medium text-neutral-600`}
                  >
                  <Link
                    to={`/${runId}?doc=${encodeURIComponent(doc.id)}`}
                    title={doc.isContribution ? 'Contributed Meadow concept' : undefined}
                    data-selected="false"
                    className="scenario-metadata-chip max-w-full break-words px-2 py-0.5 rounded-l-full transition-colors"
                    onMouseEnter={() => hasKeyFrame ? setHoveredDocId(doc.id) : undefined}
                    onMouseLeave={() => setHoveredDocId(null)}
                  >
                    {doc.isContribution && <span className="mr-0.5" aria-hidden>☁</span>}
                    {doc.name}
                  </Link>
                  </DocumentPillFrame>
                )
              })}
            </div>
          )}
          </>}
        </ScenarioMetadata>
      )}
      {/* Playback and desktop logs; mobile inspection follows the video. */}
      <div className="contents lg:flex lg:min-h-0 lg:min-w-0 lg:flex-col lg:overflow-hidden lg:border-r lg:border-neutral-200">
        {/* Video */}
        <div className="flex-shrink-0 p-2 bg-neutral-50 border-b border-neutral-200">
          <video
            ref={videoRef}
            preload="auto"
            playsInline
            className="w-full max-h-[35dvh] bg-black rounded lg:max-h-[450px] fullscreen:max-h-none fullscreen:h-full fullscreen:rounded-none"
            onTimeUpdate={handleTimeUpdate}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onSeeked={() => {
              autoFollowRef.current = true
              syncToVideoTime()
            }}
            onLoadedMetadata={() => {
              const video = videoRef.current
              if (!video) return
              setMediaPlaybackSpeed(video, playSpeed)
              if (video.duration) {
                setTimelinePercent((video.currentTime / video.duration) * 100)
                setTimeDisplay(`${formatTime(video.currentTime)} / ${formatTime(video.duration)}`)
              }
              syncToVideoTime()
            }}
          >
            <source src={reportAssetUrl(`${API}/video.webm`)} type="video/webm" />
          </video>
          <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs lg:flex-nowrap lg:items-start">
            <button
              aria-label={playing ? 'Pause video' : 'Play video'}
              className="bg-neutral-100 border border-neutral-300 w-9 h-9 shrink-0 rounded cursor-pointer hover:bg-neutral-200 flex items-center justify-center lg:w-8 lg:h-7"
              onClick={() => {
                const video = videoRef.current
                if (video) {
                  if (video.paused) video.play()
                  else video.pause()
                }
              }}
            >
              {playing ? (
                <svg className="w-4 h-4 text-neutral-600" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
              ) : (
                <svg className="w-4 h-4 text-neutral-600" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              )}
            </button>
            <div className="flex items-center gap-1.5">
              <input
                type="range"
                min={MIN_PLAYBACK_SPEED_PERCENT}
                max={MAX_PLAYBACK_SPEED_PERCENT}
                step="1"
                value={playSpeed}
                aria-label="Playback speed"
                onChange={(e) => setPlaySpeed(normalizePlaybackSpeedPercent(e.target.value))}
                className="w-20 accent-neutral-400"
              />
              <span className="text-neutral-500 min-w-[36px]">{playSpeed}%</span>
            </div>
            <div className="order-last w-full min-w-0 lg:order-none lg:w-auto lg:flex-1">
              <div
                className="bg-neutral-200 rounded relative cursor-pointer" style={{ height: '24px', maskImage: setupTimelineMask }}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  const pct = (e.clientX - rect.left) / rect.width
                  const video = videoRef.current
                  if (video) video.currentTime = pct * video.duration
                }}
              >
                {/* Progress layers (z-10, behind dots) */}
                <div
                  className="absolute inset-y-0 left-0 z-10 bg-blue-400/10 rounded transition-[width] duration-100"
                  style={{ width: `${timelinePercent}%` }}
                />
                <div
                  className="absolute bottom-0 left-0 z-10 bg-blue-500/40 rounded-b transition-[width] duration-100"
                  style={{ width: `${timelinePercent}%`, height: '20%' }}
                />
                <div
                  className="absolute top-0 bottom-0 z-10 bg-blue-500/70 transition-[left] duration-100"
                  style={{ left: `${timelinePercent}%`, width: '2px' }}
                />
                {/* Dots and checkpoint markers (z-20, on top) */}
                <div className="absolute inset-0 z-20 pointer-events-none">
                  {timelineMarkers}
                </div>
              </div>
              {/* Keyframe thumbnails aligned to timeline */}
              {manifest?.keyFrames && manifest.keyFrames.length > 0 && (() => {
                const video = videoRef.current
                if (!video?.duration) return null
                // Group keyframes that are close together (within 2% of video duration)
                const withTime = manifest.keyFrames
                  .filter(kf => kf.timestamp)
                  .map(kf => ({ ...kf, ms: new Date(kf.timestamp!).getTime() }))
                  .sort((a, b) => a.ms - b.ms)
                if (withTime.length === 0) return null
                const groupThresholdMs = video.duration * 1000 * 0.02
                const groups: { ms: number; kfs: KeyFrame[] }[] = []
                for (const kf of withTime) {
                  const last = groups[groups.length - 1]
                  if (last && Math.abs(kf.ms - last.ms) < groupThresholdMs) {
                    last.kfs.push(kf)
                  } else {
                    groups.push({ ms: kf.ms, kfs: [kf] })
                  }
                }
                const maxStack = Math.max(...groups.map(g => g.kfs.length))
                const thumbH = 10
                const gap = 2
                const totalH = maxStack * thumbH + (maxStack - 1) * gap
                return (
                  <div className="relative mt-0.5" style={{ height: totalH, maskImage: setupTimelineMask }}>
                    {groups.map((group, gi) => {
                      const videoSec = toVideoTime(group.ms)
                      const pct = (videoSec / video.duration) * 100
                      if (pct < 0 || pct > 100) return null
                      const isHighlighted = hoveredDocId ? group.kfs.some(kf => kf.docId === hoveredDocId) : false
                      return (
                        <div
                          key={gi}
                          className="absolute bottom-0 flex flex-col-reverse items-center"
                          style={{ left: `${pct}%`, transform: 'translateX(-50%)', gap }}
                        >
                          {group.kfs.map((kf) => {
                            const highlighted = hoveredDocId === kf.docId
                            return (
                              <img
                                key={`${kf.filename}:${kf.docId}`}
                                src={reportAssetUrl(`${API}/keyframe-file/${kf.filename}`)}
                                alt={`Screenshot: ${concepts.find(concept => concept.id === kf.docId)?.name ?? kf.docId}`}
                                className={`block cursor-pointer transition-all border ${
                                  highlighted ? 'ring-2 ring-brand-500 opacity-100 border-brand-500' :
                                  isHighlighted ? 'opacity-40 border-neutral-300' : 'opacity-100 hover:ring-1 hover:ring-brand-300 border-neutral-400'
                                }`}
                                style={{ height: thumbH, width: thumbH * 1.6, objectFit: 'cover', borderRadius: 2 }}
                                onMouseEnter={(e) => {
                                  showKeyFramePreview(kf, e.currentTarget)
                                }}
                                onMouseLeave={() => setHoveredKeyFrame(null)}
                                onClick={() => {
                                  if (video) video.currentTime = Math.max(0, videoSec)
                                }}
                              />
                            )
                          })}
                        </div>
                      )
                    })}
                  </div>
                )
              })()}
            </div>
            <span className="ml-auto min-w-[80px] text-right text-neutral-500 lg:ml-0">{timeDisplay}</span>
            <button
              type="button"
              aria-label="Full screen video"
              title="Full screen video"
              className="bg-neutral-100 border border-neutral-300 w-9 h-9 shrink-0 rounded cursor-pointer hover:bg-neutral-200 flex items-center justify-center lg:w-8 lg:h-7"
              onClick={enterVideoFullscreen}
            >
              <svg className="w-4 h-4 text-neutral-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />
              </svg>
            </button>
          </div>
          {fullscreenError && <p role="alert" className="mt-1 text-xs text-red-700">{fullscreenError}</p>}
          {/* Keyframe hover popup — sized to match video player */}
          {hoveredKeyFrame && (() => {
            const doc = concepts.find(d => d.id === hoveredKeyFrame.docId)
            const evidence = manifest?.keyFrames?.find(frame => frame.filename === hoveredKeyFrame.filename)
            const videoEl = videoRef.current
            const videoRect = videoEl?.getBoundingClientRect()
            const popupWidth = Math.min(videoRect ? videoRect.width * 0.85 : 320, window.innerWidth - 16,
              (window.innerHeight - 100) * hoveredKeyFrame.aspectRatio)
            const popupHeight = popupWidth / hoveredKeyFrame.aspectRatio + 60
            return (
              <div
                role="tooltip" aria-label="Keyframe preview"
                className="fixed z-50 pointer-events-none"
                style={{
                  left: videoRect ? videoRect.left + videoRect.width / 2 : hoveredKeyFrame.x,
                  top: Math.max(8, Math.min(hoveredKeyFrame.y - popupHeight - 8, window.innerHeight - popupHeight - 8)),
                  transform: 'translateX(-50%)',
                }}
              >
                <div className="bg-white rounded-lg shadow-xl border border-neutral-200 overflow-hidden">
                  <img
                    src={reportAssetUrl(`${API}/keyframe-file/${hoveredKeyFrame.filename}`)}
                    className="block"
                    style={{ width: popupWidth, height: 'auto' }}
                  />
                  <div className="px-2 py-1 text-[11px] font-medium text-brand-700 bg-brand-50 border-t border-neutral-100">
                    {doc?.name || hoveredKeyFrame.docId}
                    <div className="font-normal text-neutral-500">Run {runId} · {evidence?.codeRevision?.slice(0, 8) ?? 'Revision unavailable'}{evidence?.uncommittedCode ? ' + uncommitted changes' : ''}</div>
                  </div>
                </div>
              </div>
            )
          })()}
        </div>

        {/* Checkpoint indicator with dropdown */}
        <div role="group" aria-label="Scenario checkpoint" className="relative flex shrink-0 min-w-0 items-center gap-2 px-3 py-1.5 bg-neutral-50 border-b border-neutral-200 text-xs">
          <button
            className="flex min-w-0 items-center gap-1.5 cursor-pointer hover:bg-neutral-100 rounded px-1.5 py-0.5 -mx-1.5 -my-0.5 transition-colors"
            onClick={() => setCheckpointDropdownOpen(prev => !prev)}
          >
            {hasTicks ? (currentTickIndex >= 0 ? (() => {
              const changes = tickStateChanges[currentTickIndex]
              const summaryItems: SummaryItem[] = []
              if (changes?.files) {
                const fileModeMarkers = getChangedFileModes(currentTickIndex)
                summaryItems.push({
                  key: 'top-files',
                  text: 'Files',
                  tone: 'git',
                  strong: true,
                  fileModeMarkers,
                  onClick: (e) => { e.stopPropagation(); setActiveTab('files') },
                })
              }
              if (changes?.state) {
                summaryItems.push({
                  key: 'top-state',
                  text: stateDisplayName,
                  tone: 'state',
                  strong: true,
                  onClick: (e) => { e.stopPropagation(); setActiveTab('state') },
                })
              }
              if (changes?.s3) {
                summaryItems.push({
                  key: 'top-s3',
                  text: 'S3',
                  tone: 's3',
                  strong: true,
                  onClick: (e) => { e.stopPropagation(); setActiveTab('s3') },
                })
              }
              return (
                <>
                  <TickSummaryLine
                    tickNumber={currentTickIndex + 1}
                    items={summaryItems}
                    isCheckpoint={Boolean(changes?.checkpoint)}
                    checkpointMessage={changes?.checkpoint ? changes.checkpointMessage : undefined}
                    emptyText="no changes"
                  />
                  <span className="shrink-0 whitespace-nowrap text-neutral-400">of {ticks.length}</span>
                </>
              )
            })() : (
              <span className="text-neutral-400">Tick: --</span>
            )) : (
              <>
                <span className="text-neutral-400">Checkpoint:</span>
                <span className="text-brand-500 font-bold">
                  {currentMessageIndex >= 0 && timelineCheckpointMessages[currentMessageIndex]
                    ? timelineCheckpointMessages[currentMessageIndex].message
                    : '--'}
                </span>
              </>
            )}
            <svg className={`w-3 h-3 shrink-0 text-neutral-400 transition-transform ${checkpointDropdownOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {checkpointDropdownOpen && hasTicks && (
            <div role="region" aria-label="Tick list" data-view-id="ticks-menu" className="absolute top-full left-0 right-0 z-20 bg-white border border-neutral-200 shadow-lg rounded-b overflow-hidden max-h-[300px] overflow-y-auto">
              {(() => {
                const items: React.ReactNode[] = []
                let i = 0
                while (i < ticks.length) {
                  const changes = tickStateChanges[i]
                  const hasChange = interestingTickIndices.includes(ticks[i].tickIndex)
                  if (hasChange) {
                    const idx = i
                    const tick = ticks[i]
                    items.push(
                      <button
                        key={`tick-${tick.tickIndex}`}
                        data-tick-index={idx}
                        className={`w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-brand-50 transition-colors cursor-pointer ${
                          idx === currentTickIndex ? 'bg-brand-50 text-brand-600' : 'text-neutral-700'
                        }`}
                        onClick={() => {
                          selectTickIndex(idx)
                          setCheckpointDropdownOpen(false)
                        }}
                      >
                        <span className="rounded-full border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[10px] font-bold text-purple-700 whitespace-nowrap">
                          tick {idx + 1}
                          {changes.checkpoint && (
                            <span className="ml-1 rounded-full border border-orange-200 bg-orange-100 px-1 text-[9px] leading-3 font-black text-orange-700 align-middle">
                              CP
                            </span>
                          )}
                          :
                        </span>
                        <span className="flex items-center gap-1">
                          {changes.files && (
                            <SummaryChip item={{
                              key: `dropdown-files-${idx}`,
                              text: 'Files',
                              tone: 'git',
                              strong: true,
                              fileModeMarkers: getChangedFileModes(idx),
                              onClick: (e) => { e.stopPropagation(); setActiveTab('files'); selectTickIndex(idx); setCheckpointDropdownOpen(false) },
                            }} />
                          )}
                          {changes.state && <span className="px-1 py-0.5 rounded bg-amber-100 text-amber-700 text-[10px] font-medium cursor-pointer hover:bg-amber-200 transition-colors" onClick={(e) => { e.stopPropagation(); setActiveTab('state'); selectTickIndex(idx); setCheckpointDropdownOpen(false) }}>{stateDisplayName}</span>}
                          {changes.s3 && <span className="px-1 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-medium cursor-pointer hover:bg-emerald-200 transition-colors" onClick={(e) => { e.stopPropagation(); setActiveTab('s3'); selectTickIndex(idx); setCheckpointDropdownOpen(false) }}>S3</span>}
                        </span>
                        {changes.checkpoint ? (
                          <span className="flex min-w-0 items-center gap-1">
                            {changes.checkpointMessage && (
                              <span className={`min-w-0 overflow-hidden text-ellipsis whitespace-nowrap rounded-full border border-orange-200 bg-orange-50 px-1.5 py-0.5 text-orange-700 ${idx === currentTickIndex ? 'font-bold' : 'font-medium'}`}>
                                {changes.checkpointMessage}
                              </span>
                            )}
                          </span>
                        ) : null}
                      </button>
                    )
                    i++
                  } else {
                    const groupStart = i
                    while (i < ticks.length) {
                      if (interestingTickIndices.includes(ticks[i].tickIndex)) break
                      i++
                    }
                    const count = i - groupStart
                    items.push(
                      <div
                        key={`group-${groupStart}`}
                        className="w-full text-left px-3 py-1 text-neutral-400 text-[11px] italic"
                      >
                        {count === 1
                          ? `tick ${groupStart + 1}, no changes`
                          : `ticks ${groupStart + 1}–${groupStart + count}, no changes`}
                      </div>
                    )
                  }
                }
                return items
              })()}
            </div>
          )}
          {checkpointDropdownOpen && !hasTicks && timelineCheckpointMessages.length > 0 && (
            <div className="absolute top-full left-0 right-0 z-20 bg-white border border-neutral-200 shadow-lg rounded-b overflow-hidden">
              {timelineCheckpointMessages.map((snap, i) => (
                <button
                  key={i}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2 hover:bg-brand-50 transition-colors cursor-pointer ${
                    i === currentMessageIndex ? 'bg-brand-50 text-brand-600' : 'text-neutral-700'
                  }`}
                  onClick={() => {
                    const snapTime = new Date(snap.timestamp).getTime()
                    const video = videoRef.current
                    if (video) video.currentTime = Math.max(0, toVideoTime(snapTime))
                    setCheckpointDropdownOpen(false)
                  }}
                >
                  <div className={`w-2 h-2 rounded-full flex-shrink-0 ${
                    i === currentMessageIndex
                      ? 'bg-brand-500'
                      : i < currentMessageIndex
                      ? 'bg-brand-300'
                      : 'bg-neutral-300'
                  }`} />
                  <span className={i === currentMessageIndex ? 'font-bold' : ''}>{snap.message}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {!isMobile && logsPanel}
      </div>

      {/* Scenario inspection tabs */}
      <div className="flex flex-1 min-h-[48rem] min-w-0 flex-col overflow-hidden lg:min-h-0">
        {/* Tab bar */}
        <div role="group" aria-label="Scenario views" className="flex shrink-0 overflow-x-auto bg-neutral-100 border-b border-neutral-200">
          {((isMobile ? ['test-code', 'files', 'state', 's3', 'otel', 'logs'] : ['test-code', 'files', 'state', 's3', 'otel']) as ActiveTab[]).map((tab) => (
            <button
              key={tab}
              aria-pressed={activeTab === tab}
              className={`shrink-0 whitespace-nowrap px-3 py-3 lg:px-4 lg:py-1.5 text-xs font-bold cursor-pointer border-b-2 inline-flex items-center gap-1.5 ${
                activeTab === tab
                  ? 'text-brand-500 border-brand-500'
                  : 'text-neutral-500 border-transparent hover:text-neutral-700'
              }`}
              onClick={() => setActiveTab(tab)}
            >
              {tab === 'logs' ? 'Logs' :
               tab === 'files' ? 'Files' :
               tab === 'test-code' ? 'Test Code' :
               tab === 'otel' ? 'OTEL' :
               tab === 'state' ? stateDisplayName : 'S3 Objects'}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
          {isMobile && activeTab === 'logs' && logsPanel}
          {/* Files tab */}
          {activeTab === 'files' && (
            <>
              <ChangeModePicker<FileChangeLens>
                view={fileChangeView}
                selected={fileChangeLenses}
                options={FILE_CHANGE_LENSES}
                onViewChange={setFileChangeView}
                onSelectedChange={setFileChangeLenses}
                showAllButton={false}
              />
              {activeFileModes.length > 1 && (
                <div
                  className="bg-neutral-100 px-3 py-1.5 text-xs border-b border-neutral-200 flex items-center gap-2 cursor-pointer hover:bg-neutral-200/50"
                  onClick={() => setCommitListOpen(!commitListOpen)}
                >
                  <span className="font-bold">MeadowHome Files</span>
                  {!commitListOpen && hasTicks && currentTickIndex >= 0 && (
                    <TickSummaryLine
                      tickNumber={currentTickIndex + 1}
                      items={getFileModeOverviewItems(currentTickIndex, activeFileModes)}
                      isCheckpoint={Boolean(ticks[currentTickIndex]?.isCheckpoint)}
                      checkpointMessage={ticks[currentTickIndex]?.isCheckpoint ? ticks[currentTickIndex].checkpointMessage : undefined}
                      emptyText="no changes"
                    />
                  )}
                  {!commitListOpen && (!hasTicks || currentTickIndex < 0) && (
                    <span className="text-neutral-400 italic text-[11px]">no tick data</span>
                  )}
                  <svg className={`w-3 h-3 ml-auto flex-shrink-0 text-neutral-400 transition-transform ${commitListOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              )}
              {activeFileModes.length > 1 && commitListOpen && (
                <div className="max-h-[240px] overflow-y-auto border-b border-neutral-200">
                  {(() => {
                    const overviewItems = ticks.flatMap((tick, tickArrayIndex) => {
                      const items = getFileModeOverviewItems(tickArrayIndex, activeFileModes)
                      if (items.length === 0 && !tick.isCheckpoint) return []
                      return [{ tick, tickArrayIndex, items }]
                    })
                    if (overviewItems.length === 0) {
                      return <div className="p-3 text-center text-neutral-400 text-xs">No selected-mode file changes.</div>
                    }
                    return overviewItems.map(({ tick, tickArrayIndex, items }) => {
                      const time = new Date(tick.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
                      return (
                        <button
                          key={`file-overview-${tick.tickIndex}`}
                          className={`w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-neutral-100 ${
                            tickArrayIndex === currentTickIndex ? 'bg-purple-50' : ''
                          }`}
                          onClick={() => {
                            selectTickIndex(tickArrayIndex)
                            setCommitListOpen(false)
                          }}
                        >
                          <TickSummaryLine
                            tickNumber={tickArrayIndex + 1}
                            items={items}
                            isCheckpoint={tick.isCheckpoint}
                            checkpointMessage={tick.isCheckpoint ? tick.checkpointMessage : undefined}
                          />
                          <span className="ml-auto text-neutral-400 text-[11px] whitespace-nowrap">{time}</span>
                        </button>
                      )
                    })
                  })()}
                </div>
              )}
              {/* Per-mode file browsers */}
              {(() => {
                const isTickMode = hasTicks && currentTickIndex >= 0
                const tick = isTickMode ? ticks[currentTickIndex] : null
                const ignoredSet = new Set(tick?.ignoredFiles || [])
                // A file deleted this tick is no longer on disk, so it
                // can't appear in the current tick's ignoredFiles list.
                // To keep the "ignored lifecycle" visually coherent
                // (light-red strikethrough instead of the normal
                // red-removed), carry the ignored flag forward from the
                // previous tick for anything in delta.removed that was
                // ignored last tick.
                if (isTickMode && currentTickIndex > 0) {
                  const prevIgnored = new Set(ticks[currentTickIndex - 1].ignoredFiles || [])
                  const removedThisTick = getTickFileDelta(currentTickIndex).removed
                  for (const removedPath of removedThisTick) {
                    if (prevIgnored.has(removedPath)) ignoredSet.add(removedPath)
                  }
                }

                const buildFileMode = (mode: FileChangeLens) => {
                  if (mode === 'git' && gitBranches.branch) {
                    const revision = gitBranches.revisionAt(currentTickIndex)
                    const changed = new Set(revision?.changedFiles ?? [])
                    const removed = new Set(revision?.removedFiles ?? [])
                    const files = sortedUnion(revision?.files ?? [], [...removed])
                    const statuses = new Map<string, FileStatus>(files.map(file => [file, removed.has(file) ? 'removed' : changed.has(file) ? 'just-committed' : 'committed']))
                    return { files, changedFiles: [...changed], addedFiles: [], removedFiles: [...removed], fileStatuses: statuses,
                      emptyText: gitBranches.loading ? 'Loading branch…' : 'No revision on this branch at this tick' }
                  }
                  const trackedFiles = isTickMode ? getTickFilesAtIndex(currentTickIndex) : fileList
                  const allFiles = isTickMode ? getTickWorkingFilesAtIndex(currentTickIndex) : fileList
                  const removedSet = new Set<string>()
                  const fileStatuses = new Map<string, FileStatus>()
                  const changedFiles = new Set<string>()

                  if (!isTickMode || !tick) {
                    const changedSet = new Set(currentSnap?.changedFiles || [])
                    for (const f of allFiles) {
                      fileStatuses.set(f, mode === 'git' && changedSet.has(f) ? 'just-committed' : 'committed')
                      if (changedSet.has(f)) changedFiles.add(f)
                    }
                    return {
                      files: allFiles,
                      changedFiles: [...changedFiles],
                      addedFiles: [],
                      removedFiles: [],
                      fileStatuses,
                      emptyText: mode === 'git' ? 'No commits captured yet' : 'No tick data captured',
                    }
                  }

                  const tickUncommittedPaths = new Map<string, string>()
                  for (const f of tick.uncommittedFiles || []) {
                    tickUncommittedPaths.set(f.path, f.status)
                  }

                  if (mode === 'tick') {
                    const delta = getTickFileDelta(currentTickIndex)
                    for (const f of allFiles) {
                      applyStatus(fileStatuses, f, 'committed')
                    }
                    for (const f of delta.removed) {
                      removedSet.add(f)
                      applyStatus(fileStatuses, f, 'removed')
                      changedFiles.add(f)
                    }
                    for (const f of delta.added) {
                      applyStatus(fileStatuses, f, 'uncommitted-new')
                      changedFiles.add(f)
                    }
                    for (const f of delta.modified) {
                      applyStatus(fileStatuses, f, 'uncommitted-modified')
                      changedFiles.add(f)
                    }
                  }

                  if (mode === 'git') {
                    const commitChangedThisTick = Boolean(
                      tick.changedGitHead &&
                      currentSnap &&
                      tick.gitHeadSha === currentSnap.commitHash
                    )
                    for (const f of trackedFiles) {
                      applyStatus(fileStatuses, f, 'committed')
                    }
                    if (commitChangedThisTick) {
                      for (const f of currentSnap?.changedFiles || []) {
                        applyStatus(fileStatuses, f, 'just-committed')
                        changedFiles.add(f)
                      }
                    }
                    for (const f of tick.uncommittedFiles || []) {
                      const normalized = normalizeGitStatus(f.status)
                      if (normalized === 'deleted') removedSet.add(f.path)
                      applyStatus(
                        fileStatuses,
                        f.path,
                        normalized === 'new' ? 'uncommitted-new' : normalized === 'deleted' ? 'removed' : 'uncommitted-modified',
                      )
                      changedFiles.add(f.path)
                    }
                  }

                  const displayFiles = sortedUnion(allFiles, [...removedSet])
                  return {
                    files: displayFiles,
                    changedFiles: [...changedFiles],
                    addedFiles: mode === 'tick' ? tick.addedFiles : [...displayFiles].filter((f) => fileStatuses.get(f) === 'uncommitted-new'),
                    removedFiles: [...removedSet],
                    fileStatuses,
                    emptyText: `No ${lensLabel(mode).toLowerCase()} file changes at this point`,
                  }
                }

                if (activeFileModes.length === 0) {
                  return <div className="p-10 text-center text-neutral-400 text-sm">Select a change mode.</div>
                }

                return (
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    {activeFileModes.map((mode) => {
                      const pane = buildFileMode(mode)
                      const tickDelta = currentTickIndex >= 0 ? getTickFileDelta(currentTickIndex) : { added: [], modified: [], removed: [] }
                      return (
                        <React.Fragment key={mode}>
                          {mode === 'git' && <div className="border-b border-neutral-200 px-3 py-2 text-xs">
                            <label className="flex items-center gap-2">Branch
                              <select aria-label="Git branch" className="min-w-0 flex-1 rounded border border-neutral-300 bg-white px-2 py-1" value={gitBranches.branch || gitBranches.defaultBranch} onChange={event => { gitBranches.select(event.target.value); setFileStatusFilter(new Set(['added', 'removed', 'changed', 'unchanged', 'just-committed', 'uncommitted-new', 'uncommitted-modified', 'committed'])) }}>
                                {gitBranches.loading && <option value={gitBranches.branch}>Loading branches…</option>}
                                {gitBranches.branches.map(branch => <option key={branch} value={branch}>{branch.replace('refs/heads/', '')}</option>)}
                              </select>
                            </label>
                            {gitBranches.error && <p role="alert" className="mt-1 text-red-700">{gitBranches.error}</p>}
                            {gitBranches.branch && gitBranches.inferredTiming && <p className="mt-1 text-neutral-500">This older recording uses commit times to place branch revisions on the timeline.</p>}
                          </div>}
                          <MeadowFileModePane
                            key={mode === 'git' ? gitBranches.branch : mode}
                            branchRevision={mode === 'git' && gitBranches.branch ? gitBranches.revisionAt(currentTickIndex) ?? null : undefined}
                            title={`${lensLabel(mode)} file view`}
                            mode={mode}
                            files={pane.files}
                            changedFiles={pane.changedFiles}
                            addedFiles={pane.addedFiles}
                            removedFiles={pane.removedFiles}
                            fileStatuses={pane.fileStatuses}
                            ignoredSet={isTickMode && !(mode === 'git' && gitBranches.branch) ? ignoredSet : undefined}
                            emptyText={pane.emptyText}
                            currentSummaryItems={currentTickIndex >= 0 ? getFileModeSummaryItems(mode, currentTickIndex, `${mode}-current`) : []}
                            timelineItems={getFileModeTimelineItems(mode)}
                            timelineEmptyText={`No ${lensLabel(mode).toLowerCase()} file changes.`}
                            onSelectTimelineTick={selectTickIndex}
                            statusFilter={fileStatusFilter}
                            onStatusFilterChange={setFileStatusFilter}
                            selectedFileRequest={filePaneSelection}
                            tickChangedFiles={mode === 'git' && !gitBranches.branch ? sortedUnion(tickDelta.added, tickDelta.modified, tickDelta.removed) : []}
                            onTickChangedFileClick={mode === 'git' && !gitBranches.branch ? showFileInTickView : undefined}
                            API={API}
                            currentTickIndex={currentTickIndex}
                            ticks={ticks}
                            currentHomeCommitIndex={currentFileHomeCommitIndex}
                            homeCommits={homeCommits}
                            fetchFileContent={fetchFileContent}
                          />
                        </React.Fragment>
                      )
                    })}
                  </div>
                )
              })()}
            </>
          )}

          {/* Test Code tab */}
          {activeTab === 'test-code' && (
            <>
            {reviewView?.simplifies && (
              <label className="flex items-center justify-end gap-1 border-b border-neutral-100 px-3 py-1 text-[10px] text-neutral-500">
                <input type="checkbox" checked={showCaptureCode} onChange={event => setShowCaptureCode(event.target.checked)} />
                show the real code
              </label>
            )}
            <pre
              ref={testCodeRef} data-view-id="source-scroll"
              role="region"
              aria-label="Test source"
              className="flex-1 min-h-0 overflow-auto m-0 text-xs leading-relaxed"
            >
              {displayedProse && <div role="region" aria-label="Scenario name and description"
                className="mb-4 bg-neutral-50 pl-[46px] pr-3 pt-2 pb-1 font-mono whitespace-pre-wrap">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 font-semibold"><ScenarioText text={manifest.testName} linkedText={manifest.nameText} runId={runId!} onOpenConcept={openConcept} /></div>
                  <CopyReferenceButton text={scenarioPromptContext(testSlug!, manifest)} label="Copy scenario name and description" />
                </div>
                {manifest.description && <div className="mt-2 text-neutral-600"><ScenarioText text={manifest.description} linkedText={manifest.descriptionText} runId={runId!} onOpenConcept={openConcept} /></div>}
              </div>}
              {testSource ? (
                highlightTypeScriptLines(!showCaptureCode && sourceDisplay ? sourceDisplay.source : testSource)
                  .map((lineHtml, i) => {
                    // The shared review projection decides what the simplified view shows.
                    const reviewLine = !showCaptureCode ? reviewView?.lines[i] : undefined
                    if (reviewLine?.kind === 'hidden') return null
                    const prose = displayedProse
                    if (reviewLine?.kind === 'section') return <div key={i}>
                      <div role="region" aria-label={`Scenario section: ${reviewLine.sectionId}`}
                        data-source-line={reviewLine.preserveCode ? undefined : i + 1} className={`my-3 ml-6 mr-3 rounded-md border border-[#dcebf4] bg-sky-50 p-2 font-mono whitespace-pre-wrap ${reviewLine.sectionType === 'setup' ? 'opacity-60' : ''}`}>
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-sky-700">{reviewLine.label}</div>
                        <ScenarioText text="" linkedText={reviewLine.text} runId={runId!} onOpenConcept={openConcept} />
                      </div>
                      {reviewLine.preserveCode && <div data-source-line={i + 1} className="code-line pl-[46px] pr-3 font-mono" dangerouslySetInnerHTML={{ __html: lineHtml }} />}
                    </div>
                    const checkpointBlock = reviewLine?.kind === 'checkpoint' ? { line: i + 1, endLine: reviewLine.endLine, indent: reviewLine.indent, message: reviewLine.message, text: reviewLine.text, checkpointId: reviewLine.checkpointId } : undefined
                    const fixtureReferences = testSourceFixturesByLine.get(i) ?? []
                    const lineEvents = sourceTimelineMarkers.get(i + 1)
                    const targetTick = lineEvents?.checkpoints[0] ?? lineEvents?.ticks[0]
                    const goToLine = () => {
                      if (targetTick !== undefined) selectTickIndex(targetTick - 1)
                    }
                    return (
                      <div key={i} className={setupPhase && i + 1 <= setupPhase.closingEnd ? 'opacity-60' : undefined}>
                        <div
                          data-source-line={i + 1}
                          data-source-highlighted={highlightedSourceLine === i + 1 ? true : undefined}
                          data-source-linked={linkedLine === i + 1 ? true : undefined}
                          title={highlightedSourceLine === i + 1 && selectedSourceCommand ? `Tick ${currentTickIndex + 1} · ${selectedSourceCommand.status}\n${selectedSourceCommand.text}` : targetTick === undefined ? undefined : `Go to ${lineEvents?.checkpoints.length ? 'checkpoint at ' : ''}tick ${targetTick}`}
                          role={targetTick === undefined ? undefined : 'button'}
                          tabIndex={targetTick === undefined ? undefined : 0}
                          onClick={targetTick === undefined ? undefined : goToLine}
                          onKeyDown={targetTick === undefined ? undefined : event => {
                            if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                              event.preventDefault()
                              goToLine()
                            }
                          }}
                          className={`code-line relative pl-[46px] pr-3 font-mono ${checkpointBlock ? 'mt-3 py-1' : ''} ${prose && i + 1 === sourceLocations.testLine ? 'mt-2' : ''} ${targetTick === undefined ? '' : 'cursor-pointer'} ${linkedLine === i + 1 && highlightedSourceLine !== i + 1 ? 'outline outline-1 -outline-offset-1 outline-emerald-400 ' : ''}${highlightedSourceLine === i + 1 ? sourceHighlightBackground : targetTick === undefined ? '' : lineEvents?.checkpoints.length ? 'hover:bg-orange-50/50 focus-visible:bg-orange-50/50' : 'hover:bg-purple-50/50 focus-visible:bg-purple-50/50'}`}
                        >
                          {highlightedSourceLine === i + 1 && currentTickIndex >= 0 && (
                            <span
                              data-testid="source-command-marker"
                              data-command-id={selectedSourceCommand?.id}
                              data-command-status={selectedSourceCommand?.status}
                              data-command-line={selectedSourceCommand?.line}
                              className={`absolute left-2 top-0 flex h-full w-11 items-center gap-0.5 font-sans text-[10px] ${sourceMarkerColors}`}
                            >
                              <span>T {currentTickIndex + 1}</span>
                            </span>
                          )}
                          {highlightedSourceLine !== i + 1 && <span className="absolute left-2 top-0 flex h-full items-center gap-0.5">
                            {(['ticks', 'checkpoints'] as const).map(kind => {
                              const numbers = sourceTimelineMarkers.get(i + 1)?.[kind] ?? []
                              if (!numbers.length) return null
                              const label = `${kind === 'ticks' ? 'Ticks' : 'Checkpoints at ticks'} ${numbers.join(', ')}`
                              return <span key={kind} title={label} aria-label={label}
                                data-testid={`source-${kind}-indicator`}
                                style={{ backgroundColor: kind === 'ticks'
                                  ? 'color-mix(in srgb, #f3e8ff 70%, #7e22ce 30%)'
                                  : 'color-mix(in srgb, #ffedd5 70%, #c2410c 30%)' }}
                                className="h-[7px] w-[7px] rounded-full" />
                            })}
                          </span>}
                          {checkpointBlock ? <div role="region" aria-label={`Checkpoint: ${checkpointBlock.message}`}
                            style={{ marginLeft: `calc(${checkpointBlock.indent}ch - 8px)`, marginRight: 8 }} className="rounded-md border border-[#f4e8d2] bg-orange-50 p-2 whitespace-pre-wrap">
                            <div className="mb-1 flex items-center gap-2 font-sans whitespace-normal"
                              onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-orange-600">Checkpoint</span>
                              {runId && testSlug && (() => {
                                const number = checkpointNumberForSourceBlock(checkpointBlock)
                                return number === null
                                  ? <button type="button" disabled title="This run never reached this checkpoint."
                                      className="rounded bg-neutral-300 px-2 py-0.5 text-[11px] font-semibold text-white">Open</button>
                                  : <CheckpointOpenControl runId={runId} scenario={testSlug} index={number} />
                              })()}
                              {testSlug && <CopyReferenceButton text={`SpecBench scenario "${testSlug}" at checkpoint "${checkpointBlock.message}"`}
                                label="Copy checkpoint reference" />}
                            </div>
                            <ScenarioText text={checkpointBlock.message} linkedText={checkpointBlock.text} runId={runId!} onOpenConcept={openConcept} />
                            {checkpointBlock.checkpointId !== undefined && manifest.keyFrames?.some(frame => frame.checkpointId === checkpointBlock.checkpointId) && <div aria-label="Checkpoint keyframes" className="mt-2 flex flex-wrap gap-2">
                              {manifest.keyFrames?.filter(frame => frame.checkpointId === checkpointBlock.checkpointId).map(frame => {
                                const concept = concepts.find(concept => concept.id === frame.docId)
                                return <DocumentPillFrame key={`${frame.filename}:${frame.docId}`} document={concept}
                                  onOpen={document => { setHoveredKeyFrame(null); openConcept(document) }}
                                  className="border border-neutral-200 bg-[#fbf2e6] text-[11px] text-brand-700 hover:border-brand-300">
                                <button type="button"
                                className={`inline-flex min-w-0 cursor-pointer items-center gap-2 ${concept ? 'rounded-l-full' : 'rounded-full'} py-1 pl-2 pr-2 focus-visible:ring-2 focus-visible:ring-brand-300`}
                                onMouseEnter={event => {
                                  showKeyFramePreview(frame, event.currentTarget)
                                }}
                                onMouseLeave={() => setHoveredKeyFrame(null)}
                                onFocus={event => {
                                  showKeyFramePreview(frame, event.currentTarget)
                                }}
                                onBlur={() => setHoveredKeyFrame(null)}
                                onClick={event => {
                                  event.stopPropagation()
                                  if (frame.timestamp && videoRef.current) videoRef.current.currentTime = Math.max(0, toVideoTime(new Date(frame.timestamp).getTime()))
                                }}>
                                <img src={reportAssetUrl(`${API}/keyframe-file/${frame.filename}`)} alt="" className="h-7 w-11 rounded-sm border border-neutral-200 object-cover" />
                                {concept?.name ?? frame.docId}
                                </button>
                                </DocumentPillFrame>
                              })}
                            </div>}
                          </div> : <span dangerouslySetInnerHTML={{ __html: lineHtml || '&nbsp;' }} />}
                          {(workflowStepChecksByLine.get(i + 1) ?? []).map(({ check, status }) => {
                            const label = workflowStepLabels.get(check.stepId)
                            const name = label ? `${label.workflowName} — step ${label.number} of ${label.total}: ${label.name}` : check.stepId
                            return <button key={`${check.stepId}:${check.line}`} type="button"
                              data-testid="workflow-step-indicator" data-step-id={check.stepId} data-step-status={status}
                              aria-label={`Workflow step ${label?.name ?? check.stepId}, ${stepCheckStatusLabels[status]}`}
                              title={`Demonstrates ${name}\nThis run: ${stepCheckStatusLabels[status]}`}
                              onClick={event => { event.stopPropagation(); openConcept({ id: check.stepId, name: label?.name ?? check.stepId }) }}
                              className={`ml-2 inline-flex h-4 cursor-pointer items-center gap-1 rounded-full border px-1.5 align-middle font-sans text-[10px] font-semibold hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 ${stepCheckStatusColors[status]}`}>
                              <span aria-hidden="true">{status === 'passed' ? '✓' : status === 'failed' ? '✗' : '○'}</span>
                              Step {label?.number ?? '?'}
                            </button>
                          })}
                          {(testSourceChangesByLine.get(i) ?? []).map((change, index) => (
                            <button key={`${change.id}:${index}`} type="button"
                              aria-label={`About source change ${change.id}`}
                              title={change.definition ? `${change.definition.label}\n\nAction: ${change.definition.action}\nCheck: ${change.definition.check}` : 'Source change definition unavailable'}
                              onClick={event => { event.stopPropagation(); setSourceChangeModal(change) }}
                              className="ml-2 inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full border border-sky-400 bg-sky-50 align-middle font-sans text-[11px] font-bold text-sky-700 hover:bg-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-600">?</button>
                          ))}
                        </div>
                        {fixtureReferences.map((fixture) => (
                          <button
                            key={fixture.name}
                            type="button"
                            className="ml-7 mb-1 inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 font-sans text-[11px] font-semibold text-sky-700 hover:border-sky-300 hover:bg-sky-100 cursor-pointer"
                            onClick={() => void openTestSourceFixture(fixture.name)}
                          >
                            <span aria-hidden="true">↳</span>
                            Open fixture {fixture.name}
                          </button>
                        ))}
                      </div>
                    )
                  })
              ) : (
                <div className="p-10 text-center text-neutral-400">No test source code captured.</div>
              )}
            </pre>
            </>
          )}

          {/* OTEL tab */}
          {activeTab === 'otel' && (
            <div className="flex-1 min-h-0 overflow-auto bg-white text-xs">
              {telemetryEvents.length === 0 ? (
                <div className="p-10 text-center text-neutral-400 text-sm">No backend telemetry captured.</div>
              ) : (
                <div className="w-full">
                  {telemetryMalformedLineCount > 0 && (
                    <div className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-700">
                      {telemetryMalformedLineCount} malformed telemetry {telemetryMalformedLineCount === 1 ? 'line was' : 'lines were'} skipped.
                    </div>
                  )}

                  <div className="flex border-b border-neutral-200 bg-neutral-50 px-2 pt-1.5">
                    {([
                      ['spans', 'Spans'],
                      ['slowest', 'Slowest spans'],
                      ['groups', 'Groups'],
                    ] as const).map(([tab, label]) => (
                      <button
                        key={tab}
                        className={`border-b-2 px-3 py-1.5 text-[11px] font-bold ${
                          activeTelemetryTab === tab
                            ? 'border-brand-500 text-brand-500'
                            : 'border-transparent text-neutral-500 hover:text-neutral-700'
                        }`}
                        onClick={() => setActiveTelemetryTab(tab)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {activeTelemetryTab === 'spans' && (
                    <section>
                      <div className="grid grid-cols-[52px_minmax(0,1fr)_76px_36px] gap-2 border-b border-neutral-200 bg-neutral-50 px-3 py-1.5 text-[10px] font-bold uppercase text-neutral-400 sm:grid-cols-[64px_minmax(0,1fr)_110px_54px]">
                        <span>Start</span>
                        <span>Span</span>
                        <span>Duration</span>
                        <span>Status</span>
                      </div>
                      <div ref={telemetryEntriesRef} data-view-id="otel-scroll" className="divide-y divide-neutral-100">
                        {chronologicalTelemetryEvents.map((event, index) => {
                          const durationMs = telemetryDurationMs(event)
                          const widthPercent = telemetrySummary.maxDurationMs > 0
                            ? Math.max(durationMs === 0 ? 0 : 2, (durationMs / telemetrySummary.maxDurationMs) * 100)
                            : 0
                          const labels = formatTelemetryLabels(event.labels, new Set(['stage']))
                          const eventStartMs = telemetryEventStartMs(event)
                          const isHighlighted = index === highlightedTelemetryIndex
                          return (
                            <button
                              key={`otel-${index}`}
                              data-otel-idx={index}
                              className={`grid w-full grid-cols-[52px_minmax(0,1fr)_76px_36px] gap-2 px-3 py-1.5 text-left sm:grid-cols-[64px_minmax(0,1fr)_110px_54px] ${
                                isHighlighted
                                  ? 'bg-brand-50 ring-1 ring-inset ring-brand-200 hover:bg-brand-50'
                                  : 'hover:bg-neutral-50'
                              }`}
                              onClick={() => {
                                const video = videoRef.current
                                if (video && eventStartMs != null) {
                                  video.currentTime = Math.max(0, toVideoTime(eventStartMs))
                                }
                              }}
                            >
                              <span className="font-mono text-neutral-400">{formatTelemetryOffset(event, startTime)}</span>
                              <span className="min-w-0">
                                <span className="block truncate font-medium text-neutral-700" title={telemetryDisplayName(event)}>{telemetryDisplayName(event)}</span>
                                {labels && <span className="block truncate text-[11px] text-neutral-400" title={labels}>{labels}</span>}
                              </span>
                              <span className="flex items-center justify-end gap-2">
                                <span className="hidden h-1.5 flex-1 rounded-full bg-neutral-100 sm:block">
                                  <span
                                    className="block h-1.5 rounded-full bg-brand-400"
                                    style={{ width: `${widthPercent}%` }}
                                  />
                                </span>
                                <span className="text-right font-mono text-neutral-700">{formatDurationMs(durationMs)}</span>
                              </span>
                              <span className={`font-mono ${
                                event.status === 'ok' ? 'text-green-700' :
                                event.status === 'error' ? 'text-red-600' :
                                'text-neutral-400'
                              }`}>
                                {event.status || '-'}
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </section>
                  )}

                  {activeTelemetryTab === 'slowest' && (
                    <section className="min-w-0">
                      <div className="divide-y divide-neutral-100">
                        {slowestTelemetryEvents.map((event, index) => {
                          const durationMs = telemetryDurationMs(event)
                          const labels = formatTelemetryLabels(event.labels, new Set(['stage']))
                          const isHighlighted = event === highlightedTelemetryEvent
                          return (
                            <div
                              key={`slow-${index}`}
                              className={`grid grid-cols-[34px_minmax(0,1fr)_62px] gap-2 px-3 py-1.5 ${
                                isHighlighted ? 'bg-brand-50 ring-1 ring-inset ring-brand-200' : ''
                              }`}
                            >
                              <span className="font-mono text-neutral-400">#{index + 1}</span>
                              <span className="min-w-0 truncate text-neutral-700" title={telemetryDisplayName(event)}>
                                {telemetryDisplayName(event)}
                                {labels && <span className="ml-1 text-neutral-400">{labels}</span>}
                              </span>
                              <span className="text-right font-mono font-bold text-neutral-800">{formatDurationMs(durationMs)}</span>
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  )}

                  {activeTelemetryTab === 'groups' && (
                    <section className="min-w-0">
                      <div className="divide-y divide-neutral-100">
                        {telemetrySummary.groups.slice(0, 12).map((group) => (
                          <div key={group.key} className="px-3 py-1.5">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="min-w-0 flex-1 truncate text-neutral-700" title={group.name}>{group.name}</span>
                              <span className="font-mono font-bold text-neutral-800">{formatDurationMs(group.totalMs)}</span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-3 text-[11px] text-neutral-400">
                              <span className="font-mono">{group.count}x</span>
                              <span className="font-mono">{formatDurationMs(group.avgMs)} avg</span>
                              <span className="font-mono">{formatDurationMs(group.maxMs)} max</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Structured-state tab */}
          {activeTab === 'state' && (
            <>
              <div
                className="bg-neutral-100 px-3 py-1.5 text-xs border-b border-neutral-200 flex items-center gap-2 cursor-pointer hover:bg-neutral-200/50"
                onClick={() => setStateListOpen(!stateListOpen)}
              >
                <span className="font-bold">{stateDisplayName} Tables</span>
                {!stateListOpen && (() => {
                  const currentTick = hasTicks && currentTickIndex >= 0 ? ticks[currentTickIndex] : null
                  const changes = currentTickIndex >= 0 ? tickStateChanges[currentTickIndex] : null
                  const summaryItems: SummaryItem[] = []
                  if (currentTick) {
                    if (changes?.state) {
                      const diffItems = getStateSummaryItems(currentTickIndex, 'state-record')
                      summaryItems.push(...(
                        diffItems.length > 0
                          ? diffItems
                          : [{ key: 'state-changed', text: `${stateDisplayName} changed`, tone: 'state', strong: true } satisfies SummaryItem]
                      ))
                    }
                  }
                  return (
                    <span className="flex items-center gap-1.5 text-[11px] font-normal overflow-hidden">
                      {currentTick ? (
                        <TickSummaryLine
                          tickNumber={currentTickIndex + 1}
                          items={summaryItems}
                          isCheckpoint={currentTick.isCheckpoint}
                          checkpointMessage={currentTick.isCheckpoint ? currentTick.checkpointMessage : undefined}
                          emptyText="no changes"
                        />
                      ) : stateCommits.length > 0 ? (
                        <span className="text-amber-600 overflow-hidden text-ellipsis whitespace-nowrap">
                          commit {currentStateIndex + 1}/{stateCommits.length}
                        </span>
                      ) : (
                        <span className="text-neutral-400 italic">no home commits</span>
                      )}
                    </span>
                  )
                })()}
                <svg className={`w-3 h-3 ml-auto flex-shrink-0 text-neutral-400 transition-transform ${stateListOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </div>
              {stateListOpen && hasTicks && (
                <div className="max-h-[300px] overflow-y-auto border-b border-neutral-200">
                  {(() => {
                    const items: React.ReactNode[] = []
                    let i = 0
                    while (i < ticks.length) {
                      const changes = tickStateChanges[i]
                      const hasStateChange = changes?.state || ticks[i].isCheckpoint
                      if (hasStateChange) {
                        const idx = i
                        const tick = ticks[i]
                        const time = new Date(tick.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
                        items.push(
                          <div
                            key={`state-tick-${tick.tickIndex}`}
                            className={`flex gap-2 px-3 py-1 text-[11px] cursor-pointer hover:bg-neutral-100 ${
                              idx === currentTickIndex ? 'bg-amber-50' : ''
                            }`}
                            onClick={() => {
                              selectTickIndex(idx)
                              setStateListOpen(false)
                            }}
                          >
                            <span className="rounded-full border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[10px] font-bold text-purple-700 whitespace-nowrap">
                              tick {idx + 1}
                              {tick.isCheckpoint && (
                                <span className="ml-1 rounded-full border border-orange-200 bg-orange-100 px-1 text-[9px] leading-3 font-black text-orange-700 align-middle">
                                  S
                                </span>
                              )}
                              :
                            </span>
                            <span className="flex flex-1 min-w-0 items-center gap-1 overflow-hidden text-ellipsis whitespace-nowrap text-neutral-600">
                              {tick.isCheckpoint && tick.checkpointMessage && (
                                <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap rounded-full border border-orange-200 bg-orange-50 px-1.5 py-0.5 font-medium text-orange-700">
                                  {tick.checkpointMessage}
                                </span>
                              )}
                              {changes?.state && (() => {
                                const delta = hasTickStateData
                                  ? getTickStateRecordDelta(idx)
                                  : getStateCommitDeltaForTick(idx)
                                return (
                                  <span className="flex items-center gap-1">
                                    {delta.added.length > 0 && <span className="text-blue-500">+{delta.added.length} added</span>}
                                    {delta.modified.length > 0 && <span className="text-amber-500">~{delta.modified.length} modified</span>}
                                    {delta.removed.length > 0 && <span className="text-red-500">-{delta.removed.length} removed</span>}
                                    {delta.added.length === 0 && delta.modified.length === 0 && delta.removed.length === 0 && (
                                      <span className="text-amber-600 font-medium">{stateDisplayName} changed</span>
                                    )}
                                  </span>
                                )
                              })()}
                              {tick.isCheckpoint && !changes?.state && (
                                <span className="text-neutral-400 italic">no changes</span>
                              )}
                            </span>
                            <span className="text-neutral-400 whitespace-nowrap">{time}</span>
                          </div>
                        )
                        i++
                      } else {
                        const groupStart = i
                        while (i < ticks.length) {
                          const c = tickStateChanges[i]
                          if (c?.state || ticks[i].isCheckpoint) break
                          i++
                        }
                        const count = i - groupStart
                        items.push(
                          <div
                            key={`state-group-${groupStart}`}
                            className="w-full text-left px-3 py-1 text-neutral-400 text-[11px] italic"
                          >
                            {count === 1
                              ? `tick ${groupStart + 1}, no ${stateDisplayName} changes`
                              : `ticks ${groupStart + 1}\u2013${groupStart + count}, no ${stateDisplayName} changes`}
                          </div>
                        )
                      }
                    }
                    return items
                  })()}
                </div>
              )}
              {(() => {
                const tickStateContents = currentTickIndex >= 0
                  ? getTickStateRecordContentsAtIndex(currentTickIndex)
                  : null
                const previousTickStateContents = currentTickIndex > 0
                  ? getTickStateRecordContentsAtIndex(currentTickIndex - 1)
                  : null
                const tickStateDelta = currentTickIndex >= 0
                  ? getTickStateRecordDelta(currentTickIndex)
                  : { added: [], modified: [], removed: [] }
                const useTickState = hasTickStateData && tickStateContents !== null
                const paths = useTickState
                  ? Object.keys(tickStateContents).sort()
                  : stateParsed.paths
                const contents = useTickState
                  ? tickStateContents
                  : stateParsed.contents
                const prevContents = useTickState
                  ? (previousTickStateContents ?? {})
                  : prevStateParsed.contents
                const { added, removed, modified } = useTickState
                  ? tickStateDelta
                  : stateDiffs
                const stateFileStatuses = new Map<string, FileStatus>()
                const addedSet = new Set(added)
                const modifiedSet = new Set(modified)

                for (const p of paths) {
                  if (addedSet.has(p)) stateFileStatuses.set(p, 'uncommitted-new')
                  else if (modifiedSet.has(p)) stateFileStatuses.set(p, 'uncommitted-modified')
                  else stateFileStatuses.set(p, 'committed')
                }
                for (const p of removed) {
                  stateFileStatuses.set(p, 'removed')
                }

                const selectedStatus = currentStateRecordPath
                  ? stateFileStatuses.get(currentStateRecordPath)
                  : undefined
                const selectedContent = currentStateRecordPath ? contents[currentStateRecordPath] : undefined
                const selectedPrevContent = currentStateRecordPath ? prevContents[currentStateRecordPath] : undefined
                const contentView = buildResourceContentView({
                  selectedPath: currentStateRecordPath,
                  status: selectedStatus,
                  currentContent: selectedContent,
                  previousContent: selectedPrevContent,
                  noun: 'record',
                  selectMessage: 'Select a record to view its contents',
                  notFoundMessage: 'Record not found at this tick',
                  language: 'yaml',
                })

                return (
                  <ResourceChangePane
                    title={`Tick ${stateDisplayName} view`}
                    files={sortedUnion(paths, removed)}
                    changedFiles={sortedUnion(added, removed, modified)}
                    selectedFile={currentStateRecordPath}
                    onSelectFile={setCurrentStateRecordPath}
                    addedFiles={added}
                    removedFiles={removed}
                    fileStatuses={stateFileStatuses}
                    emptyText={`No ${stateDisplayName} records at this tick`}
                    filteredEmptyText="No records match the active filters"
                    statusFilter={fileStatusFilter}
                    onStatusFilterChange={setFileStatusFilter}
                    contentView={contentView}
                    diffMode={stateDiffMode}
                    onDiffModeChange={setStateDiffMode}
                  />
                )
              })()}
            </>
          )}

          {/* S3 tab */}
          {activeTab === 's3' && (
            <>
              <div
                className="bg-neutral-100 px-3 py-1.5 text-xs border-b border-neutral-200 flex items-center gap-2 cursor-pointer hover:bg-neutral-200/50"
                onClick={() => setS3ListOpen(!s3ListOpen)}
              >
                <span className="font-bold">S3 Objects</span>
                {!s3ListOpen && (() => {
                  const currentTick = hasTicks && currentTickIndex >= 0 ? ticks[currentTickIndex] : null
                  const summaryItems: SummaryItem[] = []
                  if (currentTick) {
                    if (currentTick.s3Changed) {
                      summaryItems.push(...deltaSummaryItems({
                        added: currentTick.s3AddedKeys || [],
                        modified: currentTick.s3ModifiedKeys || [],
                        removed: currentTick.s3RemovedKeys || [],
                      }, 's3-object', 'object'))
                    }
                  }
                  return (
                    <span className="flex items-center gap-1.5 text-[11px] font-normal overflow-hidden">
                      {currentTick ? (
                        <TickSummaryLine
                          tickNumber={currentTickIndex + 1}
                          items={summaryItems}
                          isCheckpoint={currentTick.isCheckpoint}
                          checkpointMessage={currentTick.isCheckpoint ? currentTick.checkpointMessage : undefined}
                          emptyText="no changes"
                        />
                      ) : (
                        <span className="text-neutral-400 italic">no tick data</span>
                      )}
                    </span>
                  )
                })()}
                <svg className={`w-3 h-3 ml-auto flex-shrink-0 text-neutral-400 transition-transform ${s3ListOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </div>
              {s3ListOpen && hasTicks && (
                <div className="max-h-[300px] overflow-y-auto border-b border-neutral-200">
                  {(() => {
                    const items: React.ReactNode[] = []
                    let i = 0
                    while (i < ticks.length) {
                      const tick = ticks[i]
                      const hasS3Change = tick.s3Changed || tick.isCheckpoint
                      if (hasS3Change) {
                        const idx = i
                        const time = new Date(tick.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
                        items.push(
                          <div
                            key={`s3-tick-${tick.tickIndex}`}
                            className={`flex gap-2 px-3 py-1 text-[11px] cursor-pointer hover:bg-neutral-100 ${
                              idx === currentTickIndex ? 'bg-emerald-50' : ''
                            }`}
                            onClick={() => {
                              selectTickIndex(idx)
                              setS3ListOpen(false)
                            }}
                          >
                            <span className="rounded-full border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[10px] font-bold text-purple-700 whitespace-nowrap">
                              tick {idx + 1}
                              {tick.isCheckpoint && (
                                <span className="ml-1 rounded-full border border-orange-200 bg-orange-100 px-1 text-[9px] leading-3 font-black text-orange-700 align-middle">
                                  S
                                </span>
                              )}
                              :
                            </span>
                            <span className="flex flex-1 min-w-0 items-center gap-1 overflow-hidden text-ellipsis whitespace-nowrap text-neutral-600">
                              {tick.isCheckpoint && tick.checkpointMessage && (
                                <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap rounded-full border border-orange-200 bg-orange-50 px-1.5 py-0.5 font-medium text-orange-700">
                                  {tick.checkpointMessage}
                                </span>
                              )}
                              {tick.s3Changed && (
                                <span className="flex items-center gap-1">
                                  {tick.s3AddedKeys?.length > 0 && <span className="text-blue-500">+{tick.s3AddedKeys.length} added</span>}
                                  {tick.s3ModifiedKeys?.length > 0 && <span className="text-amber-500">~{tick.s3ModifiedKeys.length} modified</span>}
                                  {tick.s3RemovedKeys?.length > 0 && <span className="text-red-500">-{tick.s3RemovedKeys.length} removed</span>}
                                </span>
                              )}
                              {tick.isCheckpoint && !tick.s3Changed && (
                                <span className="text-neutral-400 italic">no changes</span>
                              )}
                            </span>
                            <span className="text-neutral-400 whitespace-nowrap">{tick.s3KeyCount ?? 0} objects</span>
                            <span className="text-neutral-400 whitespace-nowrap">{time}</span>
                          </div>
                        )
                        i++
                      } else {
                        const groupStart = i
                        while (i < ticks.length && !(ticks[i].s3Changed || ticks[i].isCheckpoint)) {
                          i++
                        }
                        const count = i - groupStart
                        items.push(
                          <div
                            key={`s3-group-${groupStart}`}
                            className="w-full text-left px-3 py-1 text-neutral-400 text-[11px] italic"
                          >
                            {count === 1
                              ? `tick ${groupStart + 1}, no S3 changes`
                              : `ticks ${groupStart + 1}\u2013${groupStart + count}, no S3 changes`}
                          </div>
                        )
                      }
                    }
                    return items
                  })()}
                </div>
              )}
              {(() => {
                const isTickMode = hasTicks && currentTickIndex >= 0
                const tick = isTickMode ? ticks[currentTickIndex] : null

                if (isTickMode && tick) {
                  // Tick-based S3 display — same file tree approach as MeadowHome files
                  const allKeys = getS3KeysAtIndex(currentTickIndex)
                  const s3RemovedSet = new Set(tick.s3RemovedKeys || [])
                  const currentS3Objects = getS3ObjectContentsAtIndex(currentTickIndex) ?? s3Objects
                  const previousS3Objects = getS3ObjectContentsAtIndex(currentTickIndex - 1) ?? prevS3Objects

                  // Prefer tick-captured modified keys when present; fall back to
                  // commit content comparison for older artifacts.
                  const s3ModifiedSet = new Set<string>(tick.s3ModifiedKeys || [])
                  for (const key of allKeys) {
                    if (key in previousS3Objects && key in currentS3Objects && previousS3Objects[key] !== currentS3Objects[key]) {
                      s3ModifiedSet.add(key)
                    }
                  }

                  // Build file status map
                  const s3FileStatuses = new Map<string, FileStatus>()
                  const addedSet = new Set(tick.s3AddedKeys || [])
                  for (const key of allKeys) {
                    if (addedSet.has(key)) {
                      s3FileStatuses.set(key, 'uncommitted-new')
                    } else if (s3ModifiedSet.has(key)) {
                      s3FileStatuses.set(key, 'uncommitted-modified')
                    } else {
                      s3FileStatuses.set(key, 'committed')
                    }
                  }
                  for (const key of s3RemovedSet) {
                    s3FileStatuses.set(key, 'removed')
                  }

                  const selectedStatus = currentS3Key ? s3FileStatuses.get(currentS3Key) : undefined
                  const currentContent = currentS3Key ? currentS3Objects[currentS3Key] : undefined
                  const previousContent = currentS3Key ? previousS3Objects[currentS3Key] : undefined
                  const contentView = buildResourceContentView({
                    selectedPath: currentS3Key,
                    status: selectedStatus,
                    currentContent,
                    previousContent,
                    noun: 'object',
                    selectMessage: 'Select an object to view its contents',
                    notFoundMessage: 'Object not found at this tick',
                    binary: currentContent !== undefined && isBinary(currentContent),
                  })

                  return (
                    <ResourceChangePane
                      title="Tick S3 view"
                      files={sortedUnion(allKeys, [...s3RemovedSet])}
                      changedFiles={sortedUnion(tick.s3AddedKeys || [], tick.s3ModifiedKeys || [], tick.s3RemovedKeys || [])}
                      selectedFile={currentS3Key}
                      onSelectFile={setCurrentS3Key}
                      addedFiles={tick.s3AddedKeys}
                      removedFiles={tick.s3RemovedKeys}
                      fileStatuses={s3FileStatuses}
                      emptyText="No S3 objects at this tick"
                      filteredEmptyText="No objects match the active filters"
                      statusFilter={fileStatusFilter}
                      onStatusFilterChange={setFileStatusFilter}
                      contentView={contentView}
                      diffMode={s3DiffMode}
                      onDiffModeChange={setS3DiffMode}
                    />
                  )
                }

                // commit-based fallback (no tick data)
                return (
                  <div className="flex flex-col flex-1 min-h-0">
                    <div className="flex-[0_0_40%] overflow-y-auto border-b border-neutral-200 py-1 text-xs">
                      {Object.keys(s3Objects).length === 0 ? (
                        <div className="p-10 text-center text-neutral-400">No S3 commits</div>
                      ) : (
                        Object.keys(s3Objects).sort().map((key) => (
                          <div
                            key={key}
                            className={`px-3 py-0.5 cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis hover:bg-neutral-100 ${
                              currentS3Key === key ? 'bg-neutral-200 text-neutral-900' : ''
                            } ${isBinary(s3Objects[key]) ? 'text-neutral-400' : ''}`}
                            onClick={() => setCurrentS3Key(key)}
                          >
                            {key}
                          </div>
                        ))
                      )}
                    </div>
                    <div className="flex-1 min-h-0 overflow-auto">
                      {!currentS3Key || !(currentS3Key in s3Objects) ? (
                        <div className="p-10 text-center text-neutral-400 text-sm">Select an object to view its contents</div>
                      ) : isBinary(s3Objects[currentS3Key]) ? (
                        <div className="p-10 text-center text-neutral-400 text-sm">Sorry, this is a binary file.</div>
                      ) : !s3Objects[currentS3Key] ? (
                        <div className="p-10 text-center text-neutral-400 text-sm">(empty)</div>
                      ) : (
                        <pre className="p-3 text-xs leading-relaxed whitespace-pre-wrap break-words text-neutral-700">
                          {s3Objects[currentS3Key]}
                        </pre>
                      )}
                    </div>
                  </div>
                )
              })()}
            </>
          )}
        </div>
      </div>

      {/* Keyboard help */}
      <div className="hidden lg:block fixed bottom-2 right-2 text-[11px] text-neutral-400">
        <kbd className="bg-neutral-100 px-1 py-0.5 rounded border border-neutral-300 text-[10px]">Space</kbd> play/pause{' '}
        <kbd className="bg-neutral-100 px-1 py-0.5 rounded border border-neutral-300 text-[10px]">&larr;</kbd>
        <kbd className="bg-neutral-100 px-1 py-0.5 rounded border border-neutral-300 text-[10px]">&rarr;</kbd> prev/next {hasTicks ? 'tick' : 'home commit'}{' '}
        <kbd className="bg-neutral-100 px-1 py-0.5 rounded border border-neutral-300 text-[10px]">Shift</kbd>{' '}
        <kbd className="bg-neutral-100 px-1 py-0.5 rounded border border-neutral-300 text-[10px]">&larr;</kbd>
        <kbd className="bg-neutral-100 px-1 py-0.5 rounded border border-neutral-300 text-[10px]">&rarr;</kbd> frame
      </div>

      {testSourceFixtureModal && (
        <TestSourceFixtureModal
          state={testSourceFixtureModal}
          onClose={() => setTestSourceFixtureModal(null)}
        />
      )}
      {sourceChangeModal && <TestSourceChangeModal change={sourceChangeModal} onClose={() => setSourceChangeModal(null)} />}
    </div>
  )
}

function TestSourceFixtureModal({
  state,
  onClose,
}: {
  state: TestSourceFixtureModalState
  onClose: () => void
}) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  const formattedJson = state.content
    ? highlight(state.content, languages.json, 'json')
    : ''

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="test-source-fixture-title"
        className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-neutral-300 bg-white shadow-2xl"
      >
        <header className="flex flex-shrink-0 items-center justify-between gap-4 border-b border-neutral-200 bg-neutral-50 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wide text-neutral-400">Test fixture</p>
            <h2 id="test-source-fixture-title" className="truncate font-mono text-sm font-semibold text-neutral-800">
              {state.name}
            </h2>
          </div>
          <button
            type="button"
            autoFocus
            aria-label="Close fixture"
            className="rounded-md border border-neutral-300 bg-white px-3 py-1 text-sm font-semibold text-neutral-600 hover:bg-neutral-100 cursor-pointer"
            onClick={onClose}
          >
            Close
          </button>
        </header>
        {state.error ? (
          <div className="m-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {state.error}
          </div>
        ) : state.content === null ? (
          <div className="p-10 text-center text-sm text-neutral-500">Loading fixture…</div>
        ) : (
          <pre
            className="m-0 min-h-0 flex-1 overflow-auto bg-white p-4 text-xs leading-relaxed"
            dangerouslySetInnerHTML={{ __html: formattedJson }}
          />
        )}
      </section>
    </div>
  )
}

// --- File Tree sub-component ---

interface ChangeModePickerProps<T extends string> {
  view: ChangeView
  selected: Set<T>
  options: readonly { key: T; label: string }[]
  onViewChange: (view: ChangeView) => void
  onSelectedChange: (selected: Set<T>) => void
  showAllButton?: boolean
}

function ChangeModePicker<T extends string>({
  view,
  selected,
  options,
  onViewChange,
  onSelectedChange,
  showAllButton = true,
}: ChangeModePickerProps<T>) {
  const toggle = (key: T) => {
    onViewChange('custom')
    if (view === 'all') {
      onSelectedChange(new Set([key]))
      return
    }
    const next = new Set(selected)
    if (next.has(key) && next.size > 1) next.delete(key)
    else next.add(key)
    onSelectedChange(next)
  }

  return (
    <div className="flex items-center gap-1 px-3 py-1 border-b border-neutral-200 bg-white text-[10px]">
      {showAllButton && (
        <button
          className={`px-1.5 py-0.5 rounded font-medium border transition-colors ${
            view === 'all'
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-neutral-100 text-neutral-500 border-neutral-200'
          }`}
          onClick={() => {
            onViewChange('all')
            onSelectedChange(new Set(options.map((o) => o.key)))
          }}
        >
          All
        </button>
      )}
      {options.map((option) => {
        const active = view === 'all' || selected.has(option.key)
        const explicitlySelected = view === 'custom' && selected.has(option.key)
        return (
          <button
            key={option.key}
            className={`px-1.5 py-0.5 rounded font-medium border transition-colors ${
              explicitlySelected
                ? 'bg-brand-50 text-brand-700 border-brand-400'
                : active
                ? 'bg-white text-neutral-700 border-neutral-300'
                : 'bg-neutral-100 text-neutral-400 border-neutral-200 line-through'
            }`}
            onClick={() => toggle(option.key)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

interface ResourceContentNote {
  text: string
  className: string
}

interface ResourceContentView {
  message?: string
  fullHtml?: string
  diffHtml?: string | null
  note?: ResourceContentNote | null
}

function resourceMessage(message: string): ResourceContentView {
  return { message }
}

function resourcePreHtml(content: string, language?: 'yaml'): string {
  const html = language === 'yaml'
    ? highlight(content, languages.yaml, 'yaml')
    : escapeHtml(content)
  return `<pre class="p-3 text-xs leading-relaxed whitespace-pre-wrap break-words text-neutral-700">${html}</pre>`
}

function resourceDiffHtml(previousContent: string, currentContent: string): string {
  return `<pre class="p-3 text-xs leading-relaxed whitespace-pre-wrap break-words text-neutral-700">${diffHighlight(previousContent, currentContent)}</pre>`
}

function buildResourceContentView({
  selectedPath,
  status,
  currentContent,
  previousContent,
  noun,
  selectMessage,
  notFoundMessage,
  language,
  binary = false,
  emptyMessage = '(empty)',
}: {
  selectedPath: string | null
  status?: FileStatus
  currentContent?: string
  previousContent?: string
  noun: string
  selectMessage: string
  notFoundMessage: string
  language?: 'yaml'
  binary?: boolean
  emptyMessage?: string
}): ResourceContentView {
  if (!selectedPath) return resourceMessage(selectMessage)
  if (binary) return resourceMessage('Sorry, this is a binary file.')

  const isRemoved = status === 'removed'
  if (currentContent === undefined && !isRemoved) return resourceMessage(notFoundMessage)

  const fullContent = isRemoved ? (previousContent ?? '') : (currentContent ?? '')
  if (!isRemoved && fullContent === '') return resourceMessage(emptyMessage)

  const hasDiff = previousContent !== undefined && (
    status === 'uncommitted-modified' ||
    status === 'removed' ||
    status === 'just-committed'
  )
  const note = status === 'uncommitted-new'
    ? { text: `new ${noun}`, className: 'text-blue-500' }
    : status === 'removed'
      ? { text: `removed ${noun}`, className: 'text-red-500' }
      : null

  return {
    fullHtml: resourcePreHtml(fullContent, language),
    diffHtml: hasDiff ? resourceDiffHtml(previousContent ?? '', isRemoved ? '' : fullContent) : null,
    note,
  }
}

function ResourceContentViewer({
  view,
  diffMode,
  onDiffModeChange,
}: {
  view: ResourceContentView
  diffMode: boolean
  onDiffModeChange: (diffMode: boolean) => void
}) {
  if (view.message) {
    return <div className="p-10 text-center text-neutral-400 text-sm">{view.message}</div>
  }

  const hasDiff = view.diffHtml != null
  const hasToolbar = hasDiff || view.note != null
  const contentHtml = diffMode && view.diffHtml ? view.diffHtml : (view.fullHtml ?? '')

  return (
    <>
      {hasToolbar && (
        <div className="flex items-center gap-1 px-3 py-1 border-b border-neutral-200 bg-neutral-50 text-[10px]">
          <button
            className={`px-1.5 py-0.5 rounded font-medium cursor-pointer border transition-colors ${
              !hasDiff || !diffMode ? 'bg-white text-neutral-700 border-neutral-300' : 'bg-neutral-100 text-neutral-400 border-neutral-200'
            }`}
            onClick={() => onDiffModeChange(false)}
          >
            Full
          </button>
          {hasDiff && (
            <button
              className={`px-1.5 py-0.5 rounded font-medium cursor-pointer border transition-colors ${
                diffMode ? 'bg-white text-neutral-700 border-neutral-300' : 'bg-neutral-100 text-neutral-400 border-neutral-200'
              }`}
              onClick={() => onDiffModeChange(true)}
            >
              Diff
            </button>
          )}
          {view.note && <span className={`${view.note.className} ml-1`}>{view.note.text}</span>}
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-auto" dangerouslySetInnerHTML={{ __html: contentHtml }} />
    </>
  )
}

interface ResourceChangePaneProps {
  testId?: string
  title: string
  files: string[]
  changedFiles: string[]
  selectedFile: string | null
  onSelectFile: (file: string) => void
  addedFiles?: string[]
  removedFiles?: string[]
  fileStatuses: Map<string, FileStatus>
  ignoredSet?: Set<string>
  emptyText: string
  filteredEmptyText?: string
  statusFilter: Set<string>
  onStatusFilterChange: React.Dispatch<React.SetStateAction<Set<string>>>
  currentSummaryItems?: SummaryItem[]
  summaryEmptyText?: string
  timelineItems?: FileTimelineItem[]
  timelineEmptyText?: string
  onSelectTimelineTick?: (tickArrayIndex: number) => void
  currentTickIndex?: number
  ticks?: ProcessedTick[]
  tickChangedFiles?: string[]
  onTickChangedFileClick?: (filePath: string) => void
  contentView: ResourceContentView
  diffMode: boolean
  onDiffModeChange: (diffMode: boolean) => void
}

function ResourceChangePane({
  testId,
  title,
  files,
  changedFiles,
  selectedFile,
  onSelectFile,
  addedFiles,
  removedFiles,
  fileStatuses,
  ignoredSet,
  emptyText,
  filteredEmptyText = 'No items match the active filters',
  statusFilter,
  onStatusFilterChange,
  currentSummaryItems,
  summaryEmptyText = 'no changes',
  timelineItems,
  timelineEmptyText = 'No changes.',
  onSelectTimelineTick,
  currentTickIndex = -1,
  ticks = [],
  tickChangedFiles,
  onTickChangedFileClick,
  contentView,
  diffMode,
  onDiffModeChange,
}: ResourceChangePaneProps) {
  const scope = testId ?? title
  const [timelineOpen, setTimelineOpen] = useScenarioSetting(`history.${scope}`, false, booleanView)
  const hasTimeline = Boolean(timelineItems && onSelectTimelineTick)
  const statusCounts: Record<FileStatus, number> = {
    'uncommitted-new': 0,
    'uncommitted-modified': 0,
    removed: 0,
    'just-committed': 0,
    committed: 0,
  }
  for (const status of fileStatuses.values()) {
    statusCounts[status]++
  }

  const statusCategories = [
    { key: 'uncommitted-new' as const, label: `+ ${statusCounts['uncommitted-new']} added`, color: 'text-blue-500', borderColor: 'border-blue-500', bgActive: 'bg-blue-50', count: statusCounts['uncommitted-new'] },
    { key: 'uncommitted-modified' as const, label: `~ ${statusCounts['uncommitted-modified']} modified`, color: 'text-amber-500', borderColor: 'border-amber-500', bgActive: 'bg-amber-50', count: statusCounts['uncommitted-modified'] },
    { key: 'removed' as const, label: `- ${statusCounts.removed} removed`, color: 'text-red-500', borderColor: 'border-red-500', bgActive: 'bg-red-50', count: statusCounts.removed },
    { key: 'just-committed' as const, label: `${statusCounts['just-committed']} committed`, color: 'text-green-600', borderColor: 'border-green-500', bgActive: 'bg-green-50', count: statusCounts['just-committed'] },
    { key: 'committed' as const, label: `${statusCounts.committed} unchanged`, color: 'text-neutral-500', borderColor: 'border-neutral-400', bgActive: 'bg-neutral-50', count: statusCounts.committed },
  ]
  const visibleFiles = files.filter((filePath) => {
    const status = fileStatuses.get(filePath)
    return status ? statusFilter.has(status) : statusFilter.has('committed')
  })
  const showStatusFilter = statusCategories.some((category) => category.count > 0 && category.key !== 'committed')

  return (
    <div
      data-testid={testId} data-view-id={`pane.${scope}`}
      role="region"
      aria-label={title}
      className="min-h-[220px] flex-1 flex flex-col overflow-hidden border-b border-neutral-200 last:border-b-0"
    >
      <div
        className={`px-3 py-1 border-b border-neutral-200 bg-white text-[10px] font-bold text-neutral-600 flex items-center gap-2 ${
          hasTimeline ? 'cursor-pointer hover:bg-neutral-50' : ''
        }`}
        onClick={() => {
          if (hasTimeline) setTimelineOpen(!timelineOpen)
        }}
      >
        <span className="whitespace-nowrap">{title}</span>
        {currentSummaryItems && (
          currentTickIndex >= 0 ? (
            <TickSummaryLine
              tickNumber={currentTickIndex + 1}
              items={currentSummaryItems}
              isCheckpoint={Boolean(ticks[currentTickIndex]?.isCheckpoint)}
              checkpointMessage={ticks[currentTickIndex]?.isCheckpoint ? ticks[currentTickIndex].checkpointMessage : undefined}
              emptyText={summaryEmptyText}
            />
          ) : (
            <span className="text-neutral-400 italic text-[11px] font-normal">no tick data</span>
          )
        )}
        {hasTimeline && (
          <svg className={`w-3 h-3 ml-auto flex-shrink-0 text-neutral-400 transition-transform ${timelineOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </div>
      {hasTimeline && timelineOpen && (
        <div data-view-id={`history.${scope}`} className="max-h-[180px] overflow-y-auto border-b border-neutral-200 bg-white">
          {timelineItems?.length === 0 ? (
            <div className="p-3 text-center text-neutral-400 text-xs">{timelineEmptyText}</div>
          ) : timelineItems?.map((item) => (
            <button
              key={`${title}-timeline-${item.tickArrayIndex}`}
              className={`w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-neutral-100 ${
                item.tickArrayIndex === currentTickIndex ? 'bg-purple-50' : ''
              }`}
              onClick={() => {
                onSelectTimelineTick?.(item.tickArrayIndex)
                setTimelineOpen(false)
              }}
            >
              <TickSummaryLine
                tickNumber={item.tickArrayIndex + 1}
                items={item.items}
                isCheckpoint={Boolean(ticks[item.tickArrayIndex]?.isCheckpoint)}
                checkpointMessage={ticks[item.tickArrayIndex]?.isCheckpoint ? ticks[item.tickArrayIndex].checkpointMessage : undefined}
              />
              {item.meta && <span className="ml-auto text-neutral-400 text-[11px] whitespace-nowrap">{item.meta}</span>}
            </button>
          ))}
        </div>
      )}
      {showStatusFilter && (
        <div className="flex items-center gap-1 px-3 py-1 border-b border-neutral-200 bg-neutral-50">
          {statusCategories.filter((category) => category.count > 0).map((category) => (
            <button
              key={category.key}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer border transition-colors ${
                statusFilter.has(category.key)
                  ? `${category.bgActive} ${category.color} ${category.borderColor}`
                  : 'bg-neutral-100 text-neutral-400 border-neutral-200 line-through'
              }`}
              onClick={() => {
                onStatusFilterChange((prev) => {
                  const next = new Set(prev)
                  if (next.has(category.key)) next.delete(category.key)
                  else next.add(category.key)
                  return next
                })
              }}
            >
              {category.label}
            </button>
          ))}
        </div>
      )}
      <ResourceScope.Provider value={scope}><div className="flex flex-1 min-h-0 overflow-hidden">
        <div data-view-id={`tree.${scope}`} className="w-60 overflow-y-auto border-r border-neutral-200 py-1 text-xs flex-shrink-0">
          {files.length === 0 ? (
            <div className="p-10 text-center text-neutral-400">{emptyText}</div>
          ) : visibleFiles.length === 0 ? (
            <div className="p-10 text-center text-neutral-400">{filteredEmptyText}</div>
          ) : (
            <FileTree
              files={visibleFiles}
              changedFiles={changedFiles}
              currentFile={selectedFile}
              onSelectFile={onSelectFile}
              addedFiles={addedFiles}
              removedFiles={removedFiles}
              fileStatuses={fileStatuses}
              ignoredSet={ignoredSet}
              tickChangedFiles={tickChangedFiles}
              onTickChangedFileClick={onTickChangedFileClick}
            />
          )}
        </div>
        <div role="region" aria-label={`${title} contents`} className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col">
          <ResourceContentViewer
            view={contentView}
            diffMode={diffMode}
            onDiffModeChange={onDiffModeChange}
          />
        </div>
      </div></ResourceScope.Provider>
    </div>
  )
}

interface MeadowFileModePaneProps {
  branchRevision?: BranchRevision | null
  title: string
  mode: FileChangeLens
  files: string[]
  changedFiles: string[]
  addedFiles?: string[]
  removedFiles?: string[]
  fileStatuses: Map<string, FileStatus>
  ignoredSet?: Set<string>
  emptyText: string
  currentSummaryItems: SummaryItem[]
  timelineItems: FileTimelineItem[]
  timelineEmptyText: string
  onSelectTimelineTick: (tickArrayIndex: number) => void
  statusFilter: Set<string>
  onStatusFilterChange: React.Dispatch<React.SetStateAction<Set<string>>>
  selectedFileRequest?: { mode: FileChangeLens; filePath: string; nonce: number } | null
  tickChangedFiles?: string[]
  onTickChangedFileClick?: (filePath: string) => void
  API: string
  currentTickIndex: number
  ticks: ProcessedTick[]
  currentHomeCommitIndex: number
  homeCommits: StateCommit[]
  fetchFileContent: (hash: string, filePath: string) => Promise<string>
}

function MeadowFileModePane({
  branchRevision,
  title,
  mode,
  files,
  changedFiles,
  addedFiles,
  removedFiles,
  fileStatuses,
  ignoredSet,
  emptyText,
  currentSummaryItems,
  timelineItems,
  timelineEmptyText,
  onSelectTimelineTick,
  statusFilter,
  onStatusFilterChange,
  selectedFileRequest,
  tickChangedFiles,
  onTickChangedFileClick,
  API,
  currentTickIndex,
  ticks,
  currentHomeCommitIndex,
  homeCommits,
  fetchFileContent,
}: MeadowFileModePaneProps) {
  const [selectedFile, setSelectedFile] = useScenarioSetting<string | null>(`file.${mode}`, null, nullableTextView)
  const [contentView, setContentView] = useState<ResourceContentView>(() => resourceMessage('Select a file to view its contents'))
  const [diffMode, setDiffMode] = useScenarioSetting(`diff.${mode}`, true, booleanView)

  useEffect(() => {
    if (selectedFileRequest?.mode === mode) {
      setSelectedFile(selectedFileRequest.filePath)
    }
  }, [mode, selectedFileRequest, setSelectedFile])


  useEffect(() => {
    let current = true
    const publishContent = (view: ResourceContentView) => { if (current) setContentView(view) }
    const findCapturedTickFileContent = (tickIndex: number, filePath: string): string | null => {
      if (tickIndex < 0 || tickIndex >= ticks.length) return null
      for (let i = tickIndex; i >= 0; i--) {
        const tick = ticks[i]
        const tickContent = tick.uncommittedFileContents?.[filePath]
        if (tickContent !== undefined) {
          return tickContent
        }
        // Gitignored files never make it into git, so fetchFileContent
        // can't recover them. Tick capture records their working-tree
        // bytes at content-capture points, so walk back to the latest
        // captured copy.
        const ignoredContent = tick.ignoredFileContents?.[filePath]
        if (ignoredContent !== undefined) {
          return ignoredContent
        }
      }
      return null
    }

    const loadTickFileContent = async (tickIndex: number, filePath: string): Promise<string | null> => {
      const capturedContent = findCapturedTickFileContent(tickIndex, filePath)
      if (capturedContent !== null) return capturedContent
      if (tickIndex < 0 || tickIndex >= ticks.length) return null
      const tick = ticks[tickIndex]
      if (tick.gitHeadSha) {
        try {
          return await fetchFileContent(tick.gitHeadSha, filePath)
        } catch {
          return null
        }
      }
      return null
    }

    const loadTickContent = async (filePath: string): Promise<boolean> => {
      const status = fileStatuses.get(filePath)
      if (mode === 'tick' && status === 'removed') {
        const prevContent = await loadTickFileContent(currentTickIndex - 1, filePath)
        if (prevContent === null) return false
        publishContent(buildResourceContentView({
          selectedPath: filePath,
          status,
          previousContent: prevContent,
          noun: 'file',
          selectMessage: 'Select a file to view its contents',
          notFoundMessage: 'File not found at this tick',
        }))
        return true
      }

      const tickContent = await loadTickFileContent(currentTickIndex, filePath)
      if (tickContent === null) return false

      if (mode === 'tick' && status === 'uncommitted-modified') {
        const prevContent = await loadTickFileContent(currentTickIndex - 1, filePath)
        publishContent(buildResourceContentView({
          selectedPath: filePath,
          status,
          currentContent: tickContent,
          previousContent: prevContent ?? '',
          noun: 'file',
          selectMessage: 'Select a file to view its contents',
          notFoundMessage: 'File not found at this tick',
        }))
        return true
      }

      publishContent(buildResourceContentView({
        selectedPath: filePath,
        status,
        currentContent: tickContent,
        noun: 'file',
        selectMessage: 'Select a file to view its contents',
        notFoundMessage: 'File not found at this tick',
      }))
      return true
    }

    const loadGitUncommittedContent = async (filePath: string): Promise<boolean> => {
      const status = fileStatuses.get(filePath)
      if (mode !== 'git' || (status !== 'uncommitted-new' && status !== 'uncommitted-modified' && status !== 'removed')) return false

      let content = ''
      if (status !== 'removed') {
        const capturedContent = findCapturedTickFileContent(currentTickIndex, filePath)
        if (capturedContent !== null) {
          content = capturedContent
        } else {
          try {
            const res = await fetch(`${API}/uncommitted-file/${encodeURIComponent(filePath)}`)
            if (!res.ok) return false
            content = await res.text()
          } catch {
            return false
          }
        }
      }

      let committedContent = ''
      if (currentHomeCommitIndex >= 0 && homeCommits[currentHomeCommitIndex]) {
        try {
          committedContent = await fetchFileContent(homeCommits[currentHomeCommitIndex].commitHash, filePath)
        } catch {
          // New uncommitted files have no committed baseline.
        }
      }

      publishContent(buildResourceContentView({
        selectedPath: filePath,
        status,
        currentContent: status === 'removed' ? undefined : content,
        previousContent: committedContent,
        noun: 'file',
        selectMessage: 'Select a file to view its contents',
        notFoundMessage: 'File not found at this point',
      }))
      return true
    }

    const loadCapturedUncommittedContent = async (filePath: string): Promise<boolean> => {
      if (currentTickIndex < 0 || currentTickIndex >= ticks.length) return false
      const content = findCapturedTickFileContent(currentTickIndex, filePath)
      if (content === null) return false
      publishContent(buildResourceContentView({
        selectedPath: filePath,
        status: 'committed',
        currentContent: content,
        noun: 'file',
        selectMessage: 'Select a file to view its contents',
        notFoundMessage: 'File not found at this tick',
      }))
      return true
    }

    const loadFinalUncommittedContent = async (filePath: string): Promise<boolean> => {
      try {
        const res = await fetch(`${API}/uncommitted-file/${encodeURIComponent(filePath)}`)
        if (!res.ok) return false
        const content = await res.text()
        publishContent(buildResourceContentView({
          selectedPath: filePath,
          status: 'committed',
          currentContent: content,
          noun: 'file',
          selectMessage: 'Select a file to view its contents',
          notFoundMessage: 'File not found at this point',
        }))
        return true
      } catch {
        return false
      }
    }

    async function load() {
      if (!selectedFile) {
        publishContent(resourceMessage('Select a file to view its contents'))
        return
      }

      if (branchRevision !== undefined) {
        if (!branchRevision) { publishContent(resourceMessage('No revision on this branch at this tick')); return }
        try {
          const status = fileStatuses.get(selectedFile)
          const content = status === 'removed' ? undefined : await fetchFileContent(branchRevision.commitHash, selectedFile)
          let previousContent: string | undefined
          if (branchRevision.parentHash && (status === 'just-committed' || status === 'removed')) {
            try { previousContent = await fetchFileContent(branchRevision.parentHash, selectedFile) } catch { previousContent = '' }
          }
          publishContent(buildResourceContentView({ selectedPath: selectedFile, status, currentContent: content, previousContent,
            noun: 'file', selectMessage: 'Select a file to view its contents', notFoundMessage: 'File not found in this revision' }))
        } catch { publishContent(resourceMessage('File not found in this revision')) }
        return
      }
      if (mode === 'tick') {
        if (await loadTickContent(selectedFile)) return
        publishContent(resourceMessage('File not found at this tick'))
        return
      }

      if (await loadGitUncommittedContent(selectedFile)) return

      if (currentHomeCommitIndex >= 0 && homeCommits[currentHomeCommitIndex]) {
        try {
          const snap = homeCommits[currentHomeCommitIndex]
          const content = await fetchFileContent(snap.commitHash, selectedFile)
          const selectedStatus = fileStatuses.get(selectedFile)
          const shouldShowCommitDiff = mode === 'git' && selectedStatus === 'just-committed'
          if (shouldShowCommitDiff && currentHomeCommitIndex > 0) {
            const prevSnap = homeCommits[currentHomeCommitIndex - 1]
            let prevContent = ''
            try {
              prevContent = await fetchFileContent(prevSnap.commitHash, selectedFile)
            } catch {
              // New file in this commit.
            }
            publishContent(buildResourceContentView({
              selectedPath: selectedFile,
              status: 'just-committed',
              currentContent: content,
              previousContent: prevContent,
              noun: 'file',
              selectMessage: 'Select a file to view its contents',
              notFoundMessage: 'File not found at this point',
            }))
          } else {
            publishContent(buildResourceContentView({
              selectedPath: selectedFile,
              status: 'committed',
              currentContent: content,
              noun: 'file',
              selectMessage: 'Select a file to view its contents',
              notFoundMessage: 'File not found at this point',
            }))
          }
          return
        } catch {
          if (await loadCapturedUncommittedContent(selectedFile)) return
          if (await loadFinalUncommittedContent(selectedFile)) return
        }
      } else if (await loadCapturedUncommittedContent(selectedFile) || await loadFinalUncommittedContent(selectedFile)) {
        return
      }

      publishContent(resourceMessage('File not found at this point'))
    }

    load()
    return () => { current = false }
  }, [branchRevision, API, currentHomeCommitIndex, currentTickIndex, fetchFileContent, fileStatuses, mode, selectedFile, homeCommits, ticks])

  return (
    <ResourceChangePane
      testId={`meadow-files-${mode}`}
      title={title}
      files={files}
      changedFiles={changedFiles}
      selectedFile={selectedFile}
      onSelectFile={setSelectedFile}
      addedFiles={addedFiles}
      removedFiles={removedFiles}
      fileStatuses={fileStatuses}
      ignoredSet={ignoredSet}
      emptyText={emptyText}
      filteredEmptyText="No files match the active filters"
      statusFilter={statusFilter}
      onStatusFilterChange={onStatusFilterChange}
      currentSummaryItems={currentSummaryItems}
      timelineItems={timelineItems}
      timelineEmptyText={timelineEmptyText}
      onSelectTimelineTick={onSelectTimelineTick}
      currentTickIndex={currentTickIndex}
      ticks={ticks}
      tickChangedFiles={tickChangedFiles}
      onTickChangedFileClick={onTickChangedFileClick}
      contentView={contentView}
      diffMode={diffMode}
      onDiffModeChange={setDiffMode}
    />
  )
}

// File status for the tree: committed, uncommitted-new, uncommitted-modified, just-committed, removed
type FileStatus = 'committed' | 'uncommitted-new' | 'uncommitted-modified' | 'just-committed' | 'removed'

interface FileTreeProps {
  files: string[]
  changedFiles: string[]
  currentFile: string | null
  onSelectFile: (file: string) => void
  addedFiles?: string[]
  removedFiles?: string[]
  fileStatuses?: Map<string, FileStatus>
  ignoredSet?: Set<string>
  tickChangedFiles?: string[]
  onTickChangedFileClick?: (filePath: string) => void
}

const ResourceScope = createContext('resource')

interface TreeNode {
  [key: string]: TreeNode | null
}

function FileTree({ files, changedFiles, currentFile, onSelectFile, addedFiles, removedFiles, fileStatuses, ignoredSet, tickChangedFiles, onTickChangedFileClick }: FileTreeProps) {
  const tree: TreeNode = {}
  for (const filePath of files) {
    const parts = filePath.split('/')
    let node: TreeNode = tree
    for (let i = 0; i < parts.length - 1; i++) {
      if (!node[parts[i]]) node[parts[i]] = {}
      node = node[parts[i]] as TreeNode
    }
    node[parts[parts.length - 1]] = null
  }

  const changedSet = new Set(changedFiles)
  const addedSet = addedFiles ? new Set(addedFiles) : undefined
  const removedSet = removedFiles ? new Set(removedFiles) : undefined
  const tickChangedSet = tickChangedFiles ? new Set(tickChangedFiles) : undefined

  return <TreeNodeView node={tree} prefix="" depth={0} changedSet={changedSet} addedSet={addedSet} removedSet={removedSet} fileStatuses={fileStatuses} ignoredSet={ignoredSet} tickChangedSet={tickChangedSet} onTickChangedFileClick={onTickChangedFileClick} currentFile={currentFile} onSelectFile={onSelectFile} />
}

interface TreeNodeViewProps {
  node: TreeNode
  prefix: string
  depth: number
  changedSet: Set<string>
  addedSet?: Set<string>
  removedSet?: Set<string>
  fileStatuses?: Map<string, FileStatus>
  ignoredSet?: Set<string>
  tickChangedSet?: Set<string>
  onTickChangedFileClick?: (filePath: string) => void
  currentFile: string | null
  onSelectFile: (file: string) => void
}

function TreeNodeView({ node, prefix, depth, changedSet, addedSet, removedSet, fileStatuses, ignoredSet, tickChangedSet, onTickChangedFileClick, currentFile, onSelectFile }: TreeNodeViewProps) {
  const scope = useContext(ResourceScope)
  const [collapsed, setCollapsed] = useScenarioSetting<Record<string, boolean>>(`folders.${scope}.${prefix}`, {}, booleanRecordView)

  const entries = Object.keys(node).sort((a, b) => {
    const aIsDir = node[a] !== null
    const bIsDir = node[b] !== null
    if (aIsDir !== bIsDir) return aIsDir ? -1 : 1
    return a.localeCompare(b)
  })

  return (
    <>
      {entries.map((key) => {
        const fullPath = prefix ? `${prefix}/${key}` : key
        const isDir = node[key] !== null

        if (isDir) {
          const isCollapsed = collapsed[key] || false
          return (
            <div key={fullPath}>
              <div
                className="py-0.5 cursor-pointer text-neutral-500 font-bold whitespace-nowrap"
                style={{ paddingLeft: `${12 + depth * 12}px` }}
                onClick={() => setCollapsed({ ...collapsed, [key]: !isCollapsed })}
              >
                <span className="text-[10px] mr-1">{isCollapsed ? '\u25B6' : '\u25BC'}</span>
                {key}
              </div>
              {!isCollapsed && (
                <TreeNodeView
                  node={node[key] as TreeNode}
                  prefix={fullPath}
                  depth={depth + 1}
                  changedSet={changedSet}
                  addedSet={addedSet}
                  removedSet={removedSet}
                  fileStatuses={fileStatuses}
                  ignoredSet={ignoredSet}
                  tickChangedSet={tickChangedSet}
                  onTickChangedFileClick={onTickChangedFileClick}
                  currentFile={currentFile}
                  onSelectFile={onSelectFile}
                />
              )}
            </div>
          )
        } else {
          const status = fileStatuses?.get(fullPath)
          const isChanged = changedSet.has(fullPath)
          const isAdded = addedSet?.has(fullPath) ?? false
          const isRemoved = removedSet?.has(fullPath) ?? false
          const isSelected = currentFile === fullPath
          const isIgnored = ignoredSet?.has(fullPath) ?? false
          const changedInTick = tickChangedSet?.has(fullPath) ?? false
          const tickMarker = changedInTick && onTickChangedFileClick ? (
            <span
              className="ml-1 rounded-full border border-purple-200 bg-purple-50 px-1 text-[9px] leading-3 font-black text-purple-700 align-middle"
              title="Changed in this tick. Open in Tick view."
              onClick={(event) => {
                event.stopPropagation()
                onTickChangedFileClick(fullPath)
              }}
            >
              T
            </span>
          ) : null

          // When we have fileStatuses (tick mode), use rich status display
          if (status) {
            const statusConfig = {
              'just-committed': { icon: '\u2713', color: 'text-green-600', label: 'committed' },
              'uncommitted-new': { icon: '+', color: 'text-blue-500', label: 'new' },
              'uncommitted-modified': { icon: '~', color: 'text-amber-500', label: 'modified' },
              'removed': { icon: '\u2212', color: 'text-red-500', label: 'removed' },
              'committed': { icon: null, color: '', label: 'unchanged' },
            }[status]
            // Gitignored files (e.g. app/secret_app_config.yaml, app/resources.local.yaml)
            // exist on disk but are intentionally not tracked. The default
            // treatment is light grey italic + reduced opacity, but when
            // the file's working-tree bytes changed *this tick* we lift it
            // toward the normal new/modified palette (lighter shade,
            // italic kept) so the change is visible without losing the
            // "ignored" cue. data-file-ignored="true" is set either way so
            // e2e specs can assert the contract independent of CSS.
            const ignoredAddedClass = 'text-blue-300 italic'
            const ignoredModifiedClass = 'text-amber-300 italic'
            const ignoredRemovedClass = 'text-red-300 italic'
            const ignoredDefaultClass = 'text-neutral-400 opacity-60 italic'
            const ignoredClass = isIgnored
              ? status === 'uncommitted-new'
                ? ignoredAddedClass
                : status === 'uncommitted-modified'
                  ? ignoredModifiedClass
                  : status === 'removed'
                    ? ignoredRemovedClass
                    : ignoredDefaultClass
              : ''
            const iconColorClass = isIgnored
              ? status === 'uncommitted-new'
                ? 'text-blue-300'
                : status === 'uncommitted-modified'
                  ? 'text-amber-300'
                  : status === 'removed'
                    ? 'text-red-300'
                    : statusConfig.color
              : statusConfig.color
            const showIcon = Boolean(statusConfig.icon) && (!isIgnored || status === 'uncommitted-new' || status === 'uncommitted-modified' || status === 'removed')
            const title = isIgnored ? `${statusConfig.label} (gitignored)` : statusConfig.label
            return (
              <div
                key={fullPath}
                role="button"
                tabIndex={0}
                aria-label={fullPath}
                onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onSelectFile(fullPath) } }}
                data-file-path={fullPath}
                data-file-status={status}
                {...(isIgnored && { 'data-file-ignored': 'true' })}
                className={`py-0.5 cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis hover:bg-neutral-100 ${
                  isSelected ? 'bg-neutral-200 text-neutral-900' : ''
                } ${status === 'removed' ? 'line-through opacity-70' : ''} ${isIgnored ? ignoredClass : statusConfig.color}`}
                style={{ paddingLeft: `${12 + depth * 12}px` }}
                title={title}
                onClick={() => onSelectFile(fullPath)}
              >
                {showIcon && <span className={`${iconColorClass} mr-1`}>{statusConfig.icon}</span>}
                {key}
                {tickMarker}
              </div>
            )
          }

          // Fallback: commit mode or no statuses
          return (
            <div
              key={fullPath}
              role="button"
              tabIndex={0}
              aria-label={fullPath}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onSelectFile(fullPath) } }}
              className={`py-0.5 cursor-pointer whitespace-nowrap overflow-hidden text-ellipsis hover:bg-neutral-100 ${
                isSelected ? 'bg-neutral-200 text-neutral-900' : ''
              } ${isAdded ? 'text-green-600' : isRemoved ? 'text-red-500 line-through opacity-70' : isChanged ? 'text-yellow-600' : ''}`}
              style={{ paddingLeft: `${12 + depth * 12}px` }}
              onClick={() => onSelectFile(fullPath)}
            >
              {isAdded ? <span className="text-green-600 mr-1">+</span>
                : isRemoved ? <span className="text-red-500 mr-1">&minus;</span>
                : isChanged ? <span className="text-yellow-600 mr-1">&bull;</span>
                : null}
              {key}
              {tickMarker}
            </div>
          )
        }
      })}
    </>
  )
}
