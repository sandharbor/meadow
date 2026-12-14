import { useRunChangeSets } from './RunChangeSets.tsx'
import { featureFlagStates, featureFlagTerms, flagId, flagLabel, selectFlagState } from '../featureFlagFilters.ts'
import { ReportLink as Link } from '../ReportLink.tsx';
import { useScenarioSetting } from '../useScenarioViewState.ts';
import { booleanView, numberView, textView } from '../scenarioViewState.ts';
import { useViewSearchParams } from '../useScenarioViewState.ts';
import { reportAssetUrl } from '../staticExport.ts'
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

import { Fragment, useState, useEffect, useRef, useCallback, useId, type CSSProperties, type ReactNode } from 'react'
import { useParams, useNavigate, createSearchParams } from 'react-router-dom'
import {
  DEFAULT_PLAYBACK_SPEED_PERCENT,
  HealthSummary,
  MAX_PLAYBACK_SPEED_PERCENT,
  MIN_PLAYBACK_SPEED_PERCENT,
  normalizePlaybackSpeedPercent,
  setMediaPlaybackSpeed,
  scenarioDisplayName,
} from '../helpers.ts'
import HealthGraph from './HealthGraph.tsx'
import { scenarioDocumentMembership } from '../../../../../concepts/scenarioMembership.ts';
import { useScenarioConceptDetails } from './ScenarioConceptDetails.tsx';
import type { DeclaredScenarioDocuments } from '../../../../specs/src/artifacts/documentSnapshot.ts';
import BoundaryMap from './BoundaryMap.tsx'
import DocumentBrowser, { type BrowseDocument } from './DocumentBrowser.tsx'
import ConceptExplorer from './ConceptExplorer.tsx'
import { ScenarioText } from './ScenarioText.tsx'
import { DocumentationControls, ScenarioDocumentation, useDocumentationOptions } from './ScenarioDocumentation.tsx'
import type { ConceptText } from '../../../../../concepts/types.js'
import { useScenarioReviews, ScenarioReviewMenu, ReviewLog } from './ScenarioReview.tsx'
import { findReview } from '../../scenarioReviews.js'
import { CopyReferenceButton } from './CopyReferenceButton.tsx'
import { ScenarioFilterPill, type ScenarioFilterAction } from './ScenarioFilterPill.tsx'
import { categorizeScenarios, SectionHeader, StatusBadge } from './scenarioCategories.tsx'
import { isBundleMode, scenarioBundleModes, BUNDLE_MODE_OPTIONS, type BundleMode } from '../../bundleModes.ts'
import { sourceChangeSubtypes, isSourceChangeSubtypeId, type SourceChangeSubtypeId } from '../../../../../shared_code/utils/sourceChangeSubtypes.ts'
import { SOURCE_CHANGE_CATEGORIES, type SourceChangeCategory } from '../../../../../shared_code/shared_dev/sourceChangesTypes.ts'
import {
  EXECUTION_SURFACE_OPTIONS,
  isExecutionSurface,
  executionSurfacesFor,
  type ExecutionSurface,
} from '../../../../specs/src/run/executionSurface.ts'
import type { FilterExpression } from '../../../../../contracts/types/shared/curation/filterExpression.ts'
import { FilterMixPanel } from './FilterMixPanel.tsx'
import { DocumentFilterPill } from './DocumentFilterPill.tsx'
import { surfaceDocumentIds, sourceChangeDocumentIds, startingSelectionDocumentIds, startingSelectionConceptIds } from '../filterDocuments.ts'
import { groupSubAreas, groupUiSubAreas, subAreaAncestors, subAreaContains, uiSubAreaAncestors, uiSubAreaContains } from '../subAreaGroups.ts'
import {
  SCENARIO_FILTER_SECTION_LABELS,
  addScenarioFilterTerm,
  defaultScenarioFilterExpression,
  formatScenarioFilterExpression,
  isDefaultScenarioFilterExpression,
  parseScenarioFilterExpression,
  migrateUiSubAreaFilters,
  removeScenarioFilterTerms,
  replaceScenarioFilterTerm,
  scenarioFilterSelectionsOf,
  scenarioMatchesFilterExpression,
  type ScenarioFilterSection,
  type ScenarioFilterSelections,
} from '../scenarioFilterExpression.ts'

const VIEW_TABS = ['thumbs', 'list', 'videos', 'details', 'docs', 'timing'] as const
type ViewTab = typeof VIEW_TABS[number]

/** Source-change categories narrow scenarios only while Sourcing is selected. */
const SOURCING_AREA_ID = 'bundle/sourcing'
const isSourceChangeCategory = (value: string): value is SourceChangeCategory => (SOURCE_CHANGE_CATEGORIES as readonly string[]).includes(value)

interface FilterValues {
  changeTerms: string[]
  areaIds: string[]
  subAreaIds: string[]
  uiSubAreaIds: string[]
  sourceChangeCategories: SourceChangeCategory[]
  sourceChangeSubtypeIds: SourceChangeSubtypeId[]
  pressureIds: string[]
  docIds: string[]
  bundleIds: string[]
  bundleModes: BundleMode[]
  flagTerms: string[]
  executionSurfaces: ExecutionSurface[]
}

const EMPTY_FILTERS: FilterValues = { changeTerms: [], areaIds: [], subAreaIds: [], uiSubAreaIds: [], sourceChangeCategories: [], sourceChangeSubtypeIds: [], pressureIds: [], docIds: [], bundleIds: [], bundleModes: [], flagTerms: [], executionSurfaces: [] }

/** Each filter row's values and URL parameter, in URL order. */
const FILTER_VALUE_SECTIONS: [keyof FilterValues, ScenarioFilterSection][] = [
  ['changeTerms', 'changeset'], ['executionSurfaces', 'surface'], ['flagTerms', 'flag'], ['bundleModes', 'mode'], ['areaIds', 'area'], ['subAreaIds', 'subarea'], ['uiSubAreaIds', 'uisubarea'],
  ['sourceChangeCategories', 'sourcechange'], ['sourceChangeSubtypeIds', 'sourcechangesubtype'], ['docIds', 'doc'], ['pressureIds', 'pressure'], ['bundleIds', 'bundle'],
]
const FILTER_VALUE_KEYS = Object.fromEntries(FILTER_VALUE_SECTIONS.map(([key, section]) => [section, key])) as Record<ScenarioFilterSection, keyof FilterValues>

/** A customized filter mix replaces the per-row parameters in the URL. */
const FILTER_MIX_PARAM = 'mix'
const FILTER_MIX_ALLOWED_VALUES: Partial<Record<ScenarioFilterSection, readonly string[]>> = {
  surface: EXECUTION_SURFACE_OPTIONS.map(option => option.id),
  mode: BUNDLE_MODE_OPTIONS.map(option => option.id),
  sourcechange: SOURCE_CHANGE_CATEGORIES,
  sourcechangesubtype: sourceChangeSubtypes.map(subtype => subtype.id),
}

/** Rows whose own selection is ignored when listing a row's alternatives. */
const AVAILABILITY_IGNORES: Record<ScenarioFilterSection, ScenarioFilterSection[]> = {
  changeset: ['changeset'], surface: ['surface'], flag: ['flag'], mode: ['mode'], area: ['area', 'subarea', 'uisubarea', 'sourcechange', 'sourcechangesubtype'], subarea: ['subarea'], uisubarea: ['uisubarea', 'sourcechange', 'sourcechangesubtype'],
  sourcechange: ['sourcechange', 'sourcechangesubtype'], sourcechangesubtype: ['sourcechangesubtype'], doc: [], pressure: ['pressure'], bundle: ['bundle'],
}

// Keep documents represented by dedicated filters out of the general concept lists.
const dedicatedFilterIds = new Set<string>([
  ...Object.values(surfaceDocumentIds), ...startingSelectionConceptIds,
  ...Object.values(sourceChangeDocumentIds), ...sourceChangeSubtypes.map(subtype => subtype.id),
])

interface ConceptView {
  documentKind?: string
  appAreaIds?: string[]
  subAreas?: { areaId: string; order: number }[]
  parentId?: string
  kind?: string
  id: string
  name: string
  description: string
  isContribution?: boolean
}

interface BundleDoc {
  id: string
  name: string
  description: string
}

interface AppAreaView {
  id: string
  name: string
  description: string
  parentId?: string
}

interface KeyFrame {
  docId: string
  filename: string
}

interface Scenario {
  scenarioId?: string
  slug: string
  testName: string
  nameText?: ConceptText
  sections?: import('../../../../../concepts/acceptance.js').ScenarioSection[]
  descriptionText?: ConceptText
  description?: string
  testBasename?: string
  status: string
  duration: number | null
  bundleMode: BundleMode | null
  bundleModes?: BundleMode[]
  executionSurface: ExecutionSurface
  featureFlags?: Record<string, boolean>
  executionSurfaces?: ExecutionSurface[]
  conceptIds: string[]
  bundleDocIds: string[]
  appAreaDocIds: string[]
  subAreaDocIds?: string[]
  designPressureIds?: string[]
  sourceChangeCategories?: SourceChangeCategory[]
  failureReason?: string
  keyFrames: KeyFrame[]
  hasIssues: boolean
}

interface RunData {
  sourceLabel?: string
  runId: string
  scenarios: Scenario[]
  targetedConceptIds?: string[]
  targetedAppAreaIds?: string[]
  highlightedTestBasenames?: string[]
}

function FilterOptions<T extends { id: string }>({ preferenceId, options, availableIds, selectedIds, allOption, section, previewLimit, children }: {
  preferenceId: string
  options: readonly T[]
  availableIds: ReadonlySet<string>
  selectedIds: readonly string[]
  allOption: ReactNode
  section?: (option: T) => string | undefined
  previewLimit?: number
  children: (option: T, available: boolean) => ReactNode
}) {
  const [expanded, setExpanded] = useScenarioSetting(`expanded.${preferenceId}${previewLimit === undefined ? '' : `.${previewLimit}`}`, false, booleanView)
  const toggleExpanded = () => setExpanded(value => !value)
  const optionsId = useId()
  // Keep selected options reachable even when another filter rules them out.
  const visible = options.filter(option => availableIds.has(option.id) || selectedIds.includes(option.id))
  const unavailable = options.filter(option => !availableIds.has(option.id) && !selectedIds.includes(option.id))
  const preview = visible.filter((option, index) => previewLimit === undefined || index < previewLimit || selectedIds.includes(option.id))
  if (previewLimit !== undefined) preview.sort((a, b) => Number(selectedIds.includes(b.id)) - Number(selectedIds.includes(a.id)))
  const previewIds = new Set(preview.map(option => option.id))
  const overflow = visible.filter(option => !previewIds.has(option.id))
  const hidden = [...overflow, ...unavailable]
  const limited = previewLimit !== undefined && options.length > previewLimit
  const hiddenLabel = limited
    ? [overflow.length && `Show ${overflow.length} more`, unavailable.length && `${unavailable.length} unavailable`].filter(Boolean).join(' · ')
    : `${visible.length > 0 ? 'and ' : ''}${hidden.length} hidden`
  const renderOptions = (choices: readonly T[]) => choices.map((option, index) => {
    const heading = section?.(option)
    const startsSection = heading && (index === 0 || heading !== section?.(choices[index - 1]))
    return <Fragment key={option.id}>
      {startsSection && <span className="text-xs text-neutral-400 font-medium mr-1">{heading}:</span>}
      {children(option, availableIds.has(option.id))}
    </Fragment>
  })

  return <>
    <div className="filter-all" data-constrained={visible.length <= 1}>
      {allOption}
    </div>
    <div className="filter-choices">
      {renderOptions(preview)}
      {hidden.length > 0 && (
        <button
          type="button"
          className="inline-grid grid-cols-[1fr_auto] items-center gap-1 px-2 py-1 text-left text-xs font-medium text-neutral-500 hover:text-neutral-800 hover:underline cursor-pointer"
          aria-expanded={expanded}
          aria-controls={optionsId}
          onClick={toggleExpanded}
        >
          {/* Reserve the collapsed label's width so the link stays in place when rows wrap. */}
          <span className="invisible col-start-1 row-start-1" aria-hidden="true">{hiddenLabel}</span>
          <span className="col-start-1 row-start-1">{expanded ? limited ? 'Show less' : 'hide' : hiddenLabel}</span>
          {previewLimit !== undefined && <span className="col-start-2 row-start-1" aria-hidden="true">{expanded ? '▾' : '▸'}</span>}
        </button>
      )}
      <span id={optionsId} className="contents">
        {expanded && renderOptions(hidden)}
      </span>
    </div>
  </>
}

const conceptTypes: Record<string, string> = {
  artifact: 'Artifacts', 'behavioral-rule': 'Behavioral rules', 'bundle-node-kind': 'Bundle node kinds', capability: 'Capabilities', entity: 'Entities',
  interface: 'Interfaces', mechanism: 'Mechanisms', process: 'Processes', role: 'Roles', service: 'Services', state: 'States',
}
const conceptType = (doc: ConceptView) => doc.kind && Object.hasOwn(conceptTypes, doc.kind) ? doc.kind : 'other'

function ConceptFilterRow({ label, contributed = false, options, selectedIds, availableIds, clear, children }: {
  label: string
  contributed?: boolean
  options: ConceptView[]
  selectedIds: readonly string[]
  availableIds: ReadonlySet<string>
  clear: () => void
  children: (doc: ConceptView, available: boolean) => ReactNode
}) {
  const preference = contributed ? 'contributed-tags' : 'tags'
  const [requested, choose] = useScenarioSetting(`type.${preference}`, 'all', textView)
  const panelId = useId()
  const types = [...new Set(options.map(conceptType))].sort()
  const tabs = ['all', ...types]
  const active = tabs.includes(requested) ? requested : 'all'
  const choices = active === 'all' ? options : options.filter(doc => conceptType(doc) === active)
  const hasSelection = options.some(doc => selectedIds.includes(doc.id))
  const names: Record<string, string> = { all: 'All', ...conceptTypes, other: 'Other' }
  return <div className={`filter-section filter-row max-sm:block ${contributed ? 'filter-contributed-tags' : 'filter-tags'} mb-1 w-full rounded-md px-3 py-1.5`}
    role="group" aria-label={contributed ? 'Contributed concept filters' : 'Concept filters'}>
    <span className="filter-label row-span-2 block max-w-24 text-xs font-medium text-neutral-500">{label}:</span>
    <div role="tablist" aria-label={`${label} types`} className="col-start-2 col-end-[-1] max-sm:mb-1 flex flex-wrap items-center gap-x-1 gap-y-0.5">
      {tabs.map((type, index) => {
        return <button key={type} type="button" role="tab" id={`${panelId}-${type}`} aria-controls={panelId}
          aria-selected={active === type} tabIndex={active === type ? 0 : -1}
          className="concept-type-tab rounded px-1.5 py-1 text-xs font-medium text-neutral-600 hover:bg-white/60 aria-selected:bg-white aria-selected:text-neutral-900"
          onClick={() => choose(type)} onKeyDown={event => {
            const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
              : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : undefined
            if (next === undefined) return
            event.preventDefault()
            choose(tabs[next])
            document.getElementById(`${panelId}-${tabs[next]}`)?.focus()
          }}>
          {names[type]}
        </button>
      })}
    </div>
    <div id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${active}`} className="filter-row sm:contents">
      <FilterOptions preferenceId={active === 'all' ? preference : `${preference}.${active}`} options={choices}
        availableIds={availableIds} selectedIds={selectedIds} previewLimit={10}
        allOption={<button className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
          title={`Clear selections in ${label}`} aria-pressed={!hasSelection} onClick={clear}>All</button>}>
        {children}
      </FilterOptions>
    </div>
  </div>
}

function ScenarioPreviewVideo({ src, poster, name, onRef }: {
  src: string
  poster?: string
  name: string
  onRef: (video: HTMLVideoElement | null) => void
}) {
  const [unavailable, setUnavailable] = useState(false)
  return unavailable ? (
    <div className="aspect-video flex items-center justify-center rounded bg-neutral-100 text-xs text-neutral-400">
      No video available.
    </div>
  ) : (
    <video
      ref={onRef}
      src={src}
      poster={poster}
      aria-label={`Video for ${name}`}
      controls
      playsInline
      preload="metadata"
      muted
      onError={() => setUnavailable(true)}
      className="w-full aspect-video rounded bg-neutral-900"
    />
  )
}

function ScenarioMetadataGroup({ label, accent, options, availableIds, selectedIds, onChoose, documents, onOpen }: {
  label: string
  accent: string
  documents: readonly { id: string; name: string }[]
  onOpen: (document: { id: string; name: string }) => void
  options: { id: string; name: string; documentId?: string }[]
  availableIds: ReadonlySet<string>
  selectedIds: readonly string[]
  onChoose: (id: string, action: ScenarioFilterAction) => void
}) {
  if (options.length === 0) return null
  return (
    <div className={`scenario-metadata-group ${accent} flex min-w-0 flex-wrap items-center gap-1`}>
      <dt className="text-neutral-400">{label}:</dt>
      <dd className="contents">
        {options.map(option => {
          const selected = selectedIds.includes(option.id)
          const hidden = !availableIds.has(option.id) && !selected
          return (
            <ScenarioFilterPill
              key={option.id}
              name={option.name}
              document={documents.find(doc => doc.id === (option.documentId ?? option.id))} onOpen={onOpen}
              selected={selected}
              hidden={hidden}
              onChoose={action => onChoose(option.id, action)}
            />
          )
        })}
      </dd>
    </div>
  )
}

export default function RunDetail() {
  const { runId } = useParams<{ runId: string }>()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useViewSearchParams()
  const [data, setData] = useState<RunData | null>(null)
  const reviews = useScenarioReviews()
  const reviewSort = searchParams.get('reviewSort') ?? 'added-desc'
  const setReviewMode = (mode: string) => {
    const next = createSearchParams(searchParams)
    if (mode) next.set('review', mode); else next.delete('review')
    setSearchParams(next)
  }
  const [healthMap, setHealthMap] = useState<Record<string, HealthSummary>>({})
  const { openConcept, details: documentDetails } = useScenarioConceptDetails(runId, true)
  const [documentCatalog, setDocumentCatalog] = useState<BrowseDocument[]>([])
  const [pressures, setPressures] = useState<ConceptView[]>([])
  const [declaredScenarios, setDeclaredScenarios] = useState<DeclaredScenarioDocuments[] | undefined>()
  const [documentProvenance, setDocumentProvenance] = useState('')
  const [documentError, setDocumentError] = useState('')
  const [docs, setDocs] = useState<ConceptView[]>([])
  const [conceptCatalog, setConceptCatalog] = useState<ConceptView[]>([])
  const [conceptSidebarWidth, setConceptSidebarWidth] = useState(0)
  const [bundleDocs, setBundleDocs] = useState<BundleDoc[]>([])
  const [appAreas, setAppAreas] = useState<AppAreaView[]>([])
  const [loading, setLoading] = useState(true)
  const viewParam = searchParams.get('view')
  const activeTab = VIEW_TABS.find(tab => tab === viewParam) ?? 'thumbs'
  const setActiveTab = (tab: ViewTab) => {
    const next = createSearchParams(searchParams)
    next.set('view', tab)
    setSearchParams(next)
  }
  const documentation = useDocumentationOptions()
  const [showSections, setShowSections] = useScenarioSetting('sections', false, booleanView)
  const [mediaSize, setMediaSize] = useScenarioSetting<0 | 1 | 2 | 3>('mediaSize', 0, { parse: value => ['0', '1', '2', '3'].includes(value) ? Number(value) as 0 | 1 | 2 | 3 : undefined, format: String })
  const [playSpeed, setPlaySpeed] = useScenarioSetting('speed', DEFAULT_PLAYBACK_SPEED_PERCENT, { parse: value => numberView.parse(value) === undefined ? undefined : normalizePlaybackSpeedPercent(value), format: String })
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map())

  const allDocs = [...docs, ...conceptCatalog.filter(concept => !docs.some(doc => doc.id === concept.id))]
  const uiSubAreaIds = new Set(allDocs.filter(doc => doc.kind === 'ui-sub-area').map(doc => doc.id))

  // A customized mix carries its own pills; otherwise each row has its own parameter.
  const mixText = searchParams.get(FILTER_MIX_PARAM)
  const parsedMix = mixText === null ? null : parseScenarioFilterExpression(mixText, FILTER_MIX_ALLOWED_VALUES)
  const customMix = migrateUiSubAreaFilters(parsedMix?.expression ?? null, uiSubAreaIds)
  const mixSelections = scenarioFilterSelectionsOf(customMix)
  const selectedValues = (section: ScenarioFilterSection) => {
    if (mixText !== null) return mixSelections[section]
    if (section === 'subarea') return searchParams.getAll(section).filter(id => !uiSubAreaIds.has(id))
    if (section === 'uisubarea') return [...new Set([...searchParams.getAll(section), ...searchParams.getAll('subarea').filter(id => uiSubAreaIds.has(id))])]
    return searchParams.getAll(section)
  }

  const changeTerms = selectedValues('changeset')
  const changes = useRunChangeSets(runId ?? '', changeTerms)
  const selectedAreaIds = selectedValues('area')
  const selectedAreas = appAreas.filter((d) => selectedAreaIds.includes(d.id))
  const selectedPressureIds = selectedValues('pressure')
  const selectedDocIds = selectedValues('doc')
  const selectedDocs = allDocs.filter((d) => selectedDocIds.includes(d.id))
  const subAreaGroups = groupSubAreas(appAreas.filter(area => selectedAreaIds.includes(area.id)
    || allDocs.some(doc => mixSelections.subarea.includes(doc.id) && doc.subAreas?.some(entry => entry.areaId === area.id))), allDocs)
  const subAreaDocs = [...new Map(subAreaGroups.flatMap(group => group.subAreas).map(doc => [doc.id, doc])).values()]
  const selectedSubAreaIds = customMix ? mixSelections.subarea : selectedValues('subarea').filter(id => subAreaDocs.some(doc => doc.id === id))
  const leafSubAreaIds = selectedSubAreaIds.filter(id => !selectedSubAreaIds.some(other => other !== id && subAreaContains(id, other, allDocs)))
  const uiSubAreaGroups = groupUiSubAreas(appAreas.filter(area => selectedAreaIds.includes(area.id)
    || allDocs.some(doc => selectedValues('uisubarea').includes(doc.id) && doc.appAreaIds?.includes(area.id))), allDocs)
  const selectedUiSubAreaIds = selectedValues('uisubarea').filter(id => uiSubAreaGroups.some(group => group.uiSubAreas.some(doc => doc.id === id)))
  const sourcingSelected = selectedAreaIds.includes(SOURCING_AREA_ID)
  const selectedSourceChangeCategories = customMix || sourcingSelected ? selectedValues('sourcechange').filter(isSourceChangeCategory) : []
  const selectedSourceChangeSubtypeIds = selectedValues('sourcechangesubtype').filter(isSourceChangeSubtypeId)
    .filter(id => customMix || sourceChangeSubtypes.some(subtype => subtype.id === id && selectedSourceChangeCategories.includes(subtype.parent)))
  const hasPageChangesFilters = uiSubAreaIds.has('page-changes-filters')
  const pageChangesFiltersSelected = selectedUiSubAreaIds.includes('page-changes-filters')
  const showSourceChanges = (!hasPageChangesFilters && sourcingSelected) || pageChangesFiltersSelected || selectedSourceChangeCategories.length > 0 || selectedSourceChangeSubtypeIds.length > 0
  const leafUiSubAreaIds = selectedUiSubAreaIds.filter(id => !selectedUiSubAreaIds.some(other => other !== id && uiSubAreaContains(id, other, allDocs)))
  const detailAreas = appAreas.filter(area => subAreaGroups.some(group => group.area.id === area.id)
    || uiSubAreaGroups.some(group => group.area.id === area.id) || area.id === SOURCING_AREA_ID && showSourceChanges)
  const detailContextCount = new Set([...selectedAreas.map(area => area.id), ...detailAreas.map(area => area.id)]).size
  // Inferred owners in child-only bookmarks and mixes still need an explicit name.
  const showDetailAreaHeadings = selectedAreas.length !== 1 || detailContextCount > 1
  const selectedBundleIds = selectedValues('bundle')
  const selectedBundles = bundleDocs.filter((d) => selectedBundleIds.includes(d.id))
  const selectedBundleModes = selectedValues('mode').filter(isBundleMode)
  const runFlags = new Set((data?.scenarios ?? []).flatMap(s => Object.keys(s.featureFlags ?? {})))
  const selectedFlagTerms = selectedValues('flag').filter(term => runFlags.has(flagId(term)))
  const selectedFlagIds = [...new Set(selectedFlagTerms.map(flagId))]
  const selectedExecutionSurfaces = selectedValues('surface').filter(isExecutionSurface)
  const currentFilters: FilterValues = {
    changeTerms,
    areaIds: selectedAreaIds, subAreaIds: selectedSubAreaIds, uiSubAreaIds: selectedUiSubAreaIds, sourceChangeCategories: selectedSourceChangeCategories, sourceChangeSubtypeIds: selectedSourceChangeSubtypeIds, docIds: selectedDocIds, pressureIds: selectedPressureIds,
    bundleIds: selectedBundleIds, bundleModes: selectedBundleModes, flagTerms: selectedFlagTerms, executionSurfaces: selectedExecutionSurfaces,
  }

  const scenarioConceptIds = (scenario: Scenario) => new Set(scenarioDocumentMembership(scenario, appAreas))

  // Track which acceptance concept IDs appear in this run's data.
  const presentDocIds = new Set(
    (data?.scenarios ?? []).flatMap((s) => [...scenarioConceptIds(s)])
  )
  const presentAreaIds = new Set(
    (data?.scenarios ?? []).flatMap((s) => s.appAreaDocIds)
  )
  const filterDocs = docs.filter(doc => !doc.subAreas?.length && doc.kind !== 'ui-sub-area' && doc.kind !== 'app-area'
    && !dedicatedFilterIds.has(doc.id) && !appAreas.some(area => area.id === doc.id) && !bundleDocs.some(bundle => bundle.id === doc.id))
  const contributionLabel = data?.sourceLabel || 'Contributed concepts'
  const isPartialRun = declaredScenarios && declaredScenarios.length > (data?.scenarios.length ?? 0)
  const isPartialAreaRun = appAreas.length > 0 && presentAreaIds.size < appAreas.length
  const targetedDocIds = new Set(data?.targetedConceptIds ?? [])
  const targetedAreaIds = new Set(data?.targetedAppAreaIds ?? [])
  const highlightedBasenames = new Set(data?.highlightedTestBasenames ?? [])
  const highlightedDocIds = new Set(
    (data?.scenarios ?? [])
      .filter((s) => s.testBasename && highlightedBasenames.has(s.testBasename))
      .flatMap((s) => s.conceptIds)
  )

  const subAreaFitsAreas = (id: string, areaIds: readonly string[]) => allDocs.some(doc => doc.id === id && doc.subAreas?.some(subArea => areaIds.includes(subArea.areaId)))

  const uiSubAreaFitsAreas = (id: string, areaIds: readonly string[]) => allDocs.some(doc => doc.id === id && doc.kind === 'ui-sub-area' && doc.appAreaIds?.some(area => areaIds.includes(area)))

  /** Plain rows keep only sub-areas of the selected areas, and source changes only under Sourcing. */
  const plainFilters = (next: Partial<FilterValues>): FilterValues => {
    const areaIds = next.areaIds ?? selectedAreaIds
    const keepSourceChanges = areaIds.includes(SOURCING_AREA_ID) && (!hasPageChangesFilters || next.uiSubAreaIds === undefined || next.uiSubAreaIds.includes('page-changes-filters'))
    const categories = keepSourceChanges ? next.sourceChangeCategories ?? selectedSourceChangeCategories : []
    return {
      changeTerms: next.changeTerms ?? changeTerms,
      areaIds,
      subAreaIds: (next.subAreaIds ?? selectedSubAreaIds).filter(id => subAreaFitsAreas(id, areaIds)),
      uiSubAreaIds: (next.uiSubAreaIds ?? selectedUiSubAreaIds).filter(id => uiSubAreaFitsAreas(id, areaIds)),
      sourceChangeCategories: categories,
      sourceChangeSubtypeIds: (next.sourceChangeSubtypeIds ?? selectedSourceChangeSubtypeIds).filter(id => sourceChangeSubtypes.some(subtype => subtype.id === id && categories.includes(subtype.parent))),
      docIds: next.docIds ?? selectedDocIds,
      pressureIds: next.pressureIds ?? selectedPressureIds,
      bundleIds: next.bundleIds ?? selectedBundleIds,
      bundleModes: next.bundleModes ?? selectedBundleModes,
      flagTerms: next.flagTerms ?? selectedFlagTerms,
      executionSurfaces: next.executionSurfaces ?? selectedExecutionSurfaces,
    }
  }

  const writeFilterParams = (params: [string, string][], _preserveOtherParams: boolean) => {
    const next = createSearchParams(searchParams)
    ;[...FILTER_VALUE_SECTIONS.map(([, section]) => section), FILTER_MIX_PARAM].forEach(key => next.delete(key))
    params.forEach(([key, value]) => next.append(key, value))
    setSearchParams(next)
  }
  const plainFilterParams = (filters: FilterValues) =>
    FILTER_VALUE_SECTIONS.flatMap(([key, section]) => filters[key].map((value): [string, string] => [section, value]))

  /** Writes a mix as plain row parameters when it means exactly what they mean. */
  const setFilterMix = (expression: FilterExpression | null, preserveOtherParams = false) => {
    const selections = scenarioFilterSelectionsOf(expression)
    const filters: FilterValues = {
      changeTerms: selections.changeset, areaIds: selections.area, subAreaIds: selections.subarea, uiSubAreaIds: selections.uisubarea, sourceChangeCategories: selections.sourcechange.filter(isSourceChangeCategory), sourceChangeSubtypeIds: selections.sourcechangesubtype.filter(isSourceChangeSubtypeId),
      docIds: selections.doc, pressureIds: selections.pressure, bundleIds: selections.bundle, bundleModes: selections.mode.filter(isBundleMode),
      flagTerms: selections.flag,
      executionSurfaces: selections.surface.filter(isExecutionSurface),
    }
    const plain = plainFilters(filters)
    const plainKeepsEverything = FILTER_VALUE_SECTIONS.every(([key, section]) => plain[key].length === selections[section].length)
    if (!expression || isDefaultScenarioFilterExpression(expression) && plainKeepsEverything) writeFilterParams(plainFilterParams(plain), preserveOtherParams)
    else writeFilterParams([[FILTER_MIX_PARAM, formatScenarioFilterExpression(expression)]], preserveOtherParams)
  }

  const setFilters = (next: Partial<FilterValues>, preserveOtherParams = false) => {
    if (!customMix) {
      writeFilterParams(plainFilterParams(plainFilters(next)), preserveOtherParams)
      return
    }
    // Within a customized mix, pills leave their place in the mix and new pills join it.
    const nextFilters = { ...currentFilters, ...next }
    const removed = (section: ScenarioFilterSection, value: string) => {
      const key = FILTER_VALUE_KEYS[section]
      return (currentFilters[key] as string[]).includes(value) && !(nextFilters[key] as string[]).includes(value)
    }
    if (removed('uisubarea', 'page-changes-filters')) {
      nextFilters.sourceChangeCategories = []
      nextFilters.sourceChangeSubtypeIds = []
    }
    let expression = removeScenarioFilterTerms(customMix, removed)
    if (currentFilters.areaIds.some(id => removed('area', id))) {
      const areaIds = scenarioFilterSelectionsOf(expression).area
      expression = removeScenarioFilterTerms(expression, (section, value) => section === 'subarea' && !subAreaFitsAreas(value, areaIds)
        || section === 'uisubarea' && !uiSubAreaFitsAreas(value, areaIds)
        || (section === 'sourcechange' || section === 'sourcechangesubtype') && !areaIds.includes(SOURCING_AREA_ID))
    }
    expression = removeScenarioFilterTerms(expression, (section, value) => section === 'sourcechangesubtype'
      && sourceChangeSubtypes.some(subtype => subtype.id === value && removed('sourcechange', subtype.parent)))
    FILTER_VALUE_SECTIONS.forEach(([key, section]) => {
      (nextFilters[key] as string[]).filter(value => !(currentFilters[key] as string[]).includes(value))
        .forEach(value => { expression = addScenarioFilterTerm(expression, section, value) })
    })
    setFilterMix(expression, preserveOtherParams)
  }

  const chooseMetadataFilter = (next: Partial<FilterValues>, action: ScenarioFilterAction) => {
    if (action === 'restart') {
      writeFilterParams(plainFilterParams(plainFilters({ ...EMPTY_FILTERS, ...next })), false)
      return
    }
    const current = currentFilters
    setFilters({
      areaIds: [...new Set([...current.areaIds, ...next.areaIds ?? []])],
      subAreaIds: [...new Set([...current.subAreaIds, ...next.subAreaIds ?? []])],
      uiSubAreaIds: [...new Set([...current.uiSubAreaIds, ...next.uiSubAreaIds ?? []])],
      sourceChangeCategories: [...new Set([...current.sourceChangeCategories, ...next.sourceChangeCategories ?? []])],
      sourceChangeSubtypeIds: [...new Set([...current.sourceChangeSubtypeIds, ...next.sourceChangeSubtypeIds ?? []])],
      docIds: [...new Set([...current.docIds, ...next.docIds ?? []])],
      pressureIds: [...new Set([...current.pressureIds, ...next.pressureIds ?? []])],
      bundleIds: [...new Set([...current.bundleIds, ...next.bundleIds ?? []])],
      bundleModes: [...new Set([...current.bundleModes, ...next.bundleModes ?? []])],
      flagTerms: (next.flagTerms ?? []).reduce(selectFlagState, current.flagTerms),
      executionSurfaces: [...new Set([...current.executionSurfaces, ...next.executionSurfaces ?? []])],
    })
  }

  const setVideoRef = useCallback((slug: string, el: HTMLVideoElement | null) => {
    if (el) {
      setMediaPlaybackSpeed(el, playSpeed)
      videoRefs.current.set(slug, el)
    } else {
      videoRefs.current.delete(slug)
    }
  }, [playSpeed])

  const playAll = useCallback(() => {
    videoRefs.current.forEach((video) => {
      setMediaPlaybackSpeed(video, playSpeed)
      video.currentTime = 0
      void video.play().catch(() => {})
    })
  }, [playSpeed])

  // Sync playback rate to all mounted videos when speed changes
  useEffect(() => {
    videoRefs.current.forEach((video) => {
      setMediaPlaybackSpeed(video, playSpeed)
    })
  }, [playSpeed])

  useEffect(() => {
    fetch(`/api/concepts?run=${encodeURIComponent(runId ?? '')}`)
      .then((r) => r.ok ? r.json() : [])
      .then((d) => setDocs([...d].sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => {})
    fetch(`/api/concepts?all=true&run=${encodeURIComponent(runId ?? '')}`)
      .then((r) => r.ok ? r.json() : [])
      .then((d) => setConceptCatalog(d))
      .catch(() => {})
    fetch(`/api/bundle-docs?run=${encodeURIComponent(runId ?? '')}`)
      .then((r) => r.ok ? r.json() : [])
      .then((d) => setBundleDocs(d))
      .catch(() => {})
    fetch(`/api/app-areas?run=${encodeURIComponent(runId ?? '')}`)
      .then((r) => r.ok ? r.json() : [])
      .then((d) => setAppAreas(d))
      .catch(() => {})
    setDocumentError('')
    fetch(`/api/documents?run=${encodeURIComponent(runId ?? '')}`)
      .then(async response => { if (!response.ok) throw new Error('Could not read the document catalog for this run.'); return response.json() })
      .then(catalog => { setDocumentCatalog(catalog.documents); setPressures(catalog.documents.filter((document: ConceptView) => document.documentKind === 'design-pressure')); setDeclaredScenarios(catalog.scenarios); setDocumentProvenance(catalog.provenance) })
      .catch(error => setDocumentError(String(error)))
  }, [runId])

  useEffect(() => {
    let mounted = true

    const fetchData = async () => {
      try {
        const [runRes, healthRes] = await Promise.all([
          fetch(`/api/runs/${runId}`),
          fetch(`/api/runs/${runId}/health`),
        ])
        if (mounted) {
          if (runRes.ok) setData(await runRes.json())
          if (healthRes.ok) setHealthMap(await healthRes.json())
        }
      } catch {
        // ignore
      } finally {
        if (mounted) setLoading(false)
      }
    }

    fetchData()
    const interval = setInterval(fetchData, 5000)
    return () => {
      mounted = false
      clearInterval(interval)
    }
  }, [runId])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full text-neutral-500 text-sm">
        Loading scenarios...
      </div>
    )
  }

  if (!data || data.scenarios.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-neutral-500 text-sm">
        No scenarios found for run {runId}
      </div>
    )
  }

  const runReviews = data.scenarios.map(scenario => findReview(reviews.data, scenario)).filter(review => review !== undefined)
  const completedReviews = runReviews.filter(review => review.status === 'REVIEWED').length
  const reviewLabels = {
    '': 'All',
    incomplete: `Incomplete (${runReviews.length - completedReviews})`,
    completed: completedReviews ? `Completed (${completedReviews})` : 'Completed',
    logs: 'Logs',
  }
  const reviewMode = runReviews.length ? searchParams.get('review') : null

  // Sort scenarios by slug descending (higher t-numbers = newer scenarios first)
  const sortedScenarios = [...data.scenarios].sort((a, b) => {
    if (reviewMode === 'incomplete' || reviewMode === 'completed') {
      const field = reviewSort.startsWith('completed') ? 'completedAt' : 'addedAt'
      const difference = (findReview(reviews.data, a)?.[field] ?? '').localeCompare(findReview(reviews.data, b)?.[field] ?? '')
      if (difference) return reviewSort.endsWith('asc') ? difference : -difference
    }
    return b.slug.localeCompare(a.slug)
  })

  const scenarioValueSets = new Map<Scenario, Partial<Record<ScenarioFilterSection, ReadonlySet<string>>>>()
  const scenarioFilterValues = (scenario: Scenario, section: ScenarioFilterSection): ReadonlySet<string> => {
    const sets = scenarioValueSets.get(scenario) ?? {}
    scenarioValueSets.set(scenario, sets)
    return sets[section] ??= section === 'changeset' ? changes.values(scenario.slug)
      : section === 'surface' ? new Set(executionSurfacesFor(scenario))
      : section === 'flag' ? new Set(featureFlagTerms(scenario.featureFlags))
      : section === 'mode' ? new Set(scenarioBundleModes(scenario))
      : section === 'area' ? new Set(scenario.appAreaDocIds)
      : section === 'uisubarea' ? new Set([...scenarioConceptIds(scenario)].filter(id => uiSubAreaIds.has(id)).flatMap(id => [id, ...uiSubAreaAncestors(id, allDocs)]))
      : section === 'subarea' ? new Set(scenario.subAreaDocIds ?? [])
      : section === 'sourcechange' ? new Set([...(scenario.sourceChangeCategories ?? []), ...sourceChangeSubtypes.filter(subtype => scenarioConceptIds(scenario).has(subtype.id)).map(subtype => subtype.parent)])
      : section === 'sourcechangesubtype' ? new Set(sourceChangeSubtypes.filter(subtype => scenarioConceptIds(scenario).has(subtype.id)).map(subtype => subtype.id))
      : section === 'pressure' ? new Set(scenario.designPressureIds ?? [])
      : section === 'doc' ? scenarioConceptIds(scenario)
      : new Set(scenario.bundleDocIds)
  }
  const matchesExpression = (expression: FilterExpression | null, scenario: Scenario) =>
    scenarioMatchesFilterExpression(expression, (section, value) => scenarioFilterValues(scenario, section).has(value))

  const plainSelections: ScenarioFilterSelections = {
    changeset: changeTerms, surface: selectedExecutionSurfaces, flag: selectedFlagTerms, mode: selectedBundleModes, area: selectedAreas.map(area => area.id), subarea: leafSubAreaIds, uisubarea: leafUiSubAreaIds,
    sourcechange: selectedSourceChangeCategories, sourcechangesubtype: selectedSourceChangeSubtypeIds, doc: selectedDocIds, pressure: selectedPressureIds, bundle: selectedBundles.map(bundle => bundle.id),
  }
  const plainExpressionIgnoring = (sections: readonly ScenarioFilterSection[]) =>
    defaultScenarioFilterExpression({ ...plainSelections, ...Object.fromEntries(sections.map(section => [section, []])) })
  const filterExpression = customMix ?? plainExpressionIgnoring([])

  const matchesReview = (scenario: Scenario) => !reviewMode || reviewMode === 'logs'
    || findReview(reviews.data, scenario)?.status === (reviewMode === 'incomplete' ? 'TOREVIEW' : 'REVIEWED')
  const filteredScenarios = sortedScenarios.filter(scenario => matchesExpression(filterExpression, scenario) && matchesReview(scenario))

  /**
   * Plain rows keep alternatives to their own selection available. In a
   * customized mix, a pill is available when clicking it would show a
   * scenario that carries it.
   */
  const availableValues = (section: ScenarioFilterSection): Set<string> => {
    if (!customMix) {
      const expression = plainExpressionIgnoring(AVAILABILITY_IGNORES[section])
      return new Set(sortedScenarios.filter(scenario => matchesExpression(expression, scenario)).flatMap(scenario => [...scenarioFilterValues(scenario, section)]))
    }
    const available = new Set<string>()
    const withPill = new Map<string, FilterExpression>()
    sortedScenarios.forEach(scenario => scenarioFilterValues(scenario, section).forEach(value => {
      if (available.has(value)) return
      const expression = withPill.get(value) ?? addScenarioFilterTerm(customMix, section, value)
      withPill.set(value, expression)
      if (matchesExpression(expression, scenario)) available.add(value)
    }))
    return available
  }
  const availableSubAreaIds = availableValues('subarea')
  const availableUiSubAreaIds = availableValues('uisubarea')
  const availableSourceChangeCategories = availableValues('sourcechange')
  const availableSourceChangeSubtypeIds = availableValues('sourcechangesubtype')
  const flagOptions = [...runFlags]
    .sort().map(id => ({ id, name: flagLabel(id) }))
  const availableFlagTerms = availableValues('flag')
  const availableSurfaceIds = availableValues('surface')
  const availableBundleIds = availableValues('bundle')
  const availableModeIds = availableValues('mode')
  const availableAreaIds = availableValues('area')
  // Plain tags show what co-occurs in the displayed scenarios, including selected tags.
  const availableDocIds = customMix ? availableValues('doc') : new Set(filteredScenarios.flatMap(s => [...scenarioConceptIds(s)]))
  const filterTermLabel = (section: ScenarioFilterSection, value: string) => {
    const name = section === 'changeset' ? changes.label(value)
      : section === 'surface' ? EXECUTION_SURFACE_OPTIONS.find(option => option.id === value)?.label
      : section === 'flag' ? flagLabel(value)
      : section === 'mode' ? BUNDLE_MODE_OPTIONS.find(option => option.id === value)?.label
      : section === 'area' ? appAreas.find(area => area.id === value)?.name
      : section === 'bundle' ? bundleDocs.find(bundle => bundle.id === value)?.name
      : section === 'pressure' ? pressures.find(pressure => pressure.id === value)?.name
      : section === 'sourcechange' ? value
      : section === 'sourcechangesubtype' ? sourceChangeSubtypes.find(subtype => subtype.id === value)?.label
      : allDocs.find(doc => doc.id === value)?.name
    return `${SCENARIO_FILTER_SECTION_LABELS[section]}: ${name ?? value}`
  }
  const availableConceptIds = new Set(filterDocs.filter(doc => availableDocIds.has(doc.id)).map(doc => doc.id))
  const rootAreas = appAreas.filter(area => !area.parentId || area.id === 'bundles')
  const bundleAreas = appAreas.filter(area => area.parentId === 'bundle' && area.id !== 'bundles')
  const visibleAreaIds = new Set([...rootAreas, ...bundleAreas].filter(area => availableAreaIds.has(area.id)).map(area => area.id))

  const sections = categorizeScenarios(
    filteredScenarios,
    (s) => s.status === 'failed',
    (s) => s.hasIssues,
    (s) => !!(s.testBasename && highlightedBasenames.has(s.testBasename)),
    (s) => s.status === 'skipped',
  ).filter(section => section.items.length > 0 || section.key === 'passing')

  const mediaSizeClass = ['h-32', 'h-64', 'h-96', 'h-[512px]'][mediaSize]
  const detailVideoWidth = ['20rem', '28rem', '36rem', '44rem'][mediaSize]
  const hasBrowserScenarios = filteredScenarios.some(scenario => executionSurfacesFor(scenario).some(surface => surface !== 'cli'))
  // Card max-width matches video width (height × 16/9) so names don't stretch cards
  const cardMaxWidthClass = ['max-w-[228px]', 'max-w-[456px]', 'max-w-[684px]', 'max-w-[912px]'][mediaSize]
  const displayedTab: ViewTab = !hasBrowserScenarios && filteredScenarios.length > 0 && (activeTab === 'thumbs' || activeTab === 'videos')
    ? 'list'
    : activeTab
  const availableTabs: readonly ViewTab[] = !hasBrowserScenarios && filteredScenarios.length > 0
    ? ['list', 'details', 'docs', 'timing']
    : VIEW_TABS

  const isDocs = displayedTab === 'docs'
  const showDetailVideo = !isDocs || documentation.options.video
  const documentNames = Object.fromEntries([...documentCatalog, ...allDocs].map(doc => [doc.id, doc.name]))

  function getKeyFrameUrl(scenario: Scenario): string | null {
    if (!scenario.keyFrames || scenario.keyFrames.length === 0) return null
    if (selectedDocIds.length === 1) {
      const match = scenario.keyFrames.find((kf) => kf.docId === selectedDocIds[0])
      if (match) return reportAssetUrl(`/api/${runId}/${scenario.slug}/keyframe-file/${match.filename}`)
      return null
    }
    // All/multiple docs: show first key frame
    const first = scenario.keyFrames[0]
    return reportAssetUrl(`/api/${runId}/${scenario.slug}/keyframe-file/${first.filename}`)
  }

  function getKeyFrameUrls(scenario: Scenario): { docId: string; url: string }[] {
    if (!scenario.keyFrames || scenario.keyFrames.length === 0) return []
    if (selectedDocIds.length === 1) {
      const matches = scenario.keyFrames.filter((kf) => kf.docId === selectedDocIds[0])
      return matches.map((kf) => ({ docId: kf.docId, url: reportAssetUrl(`/api/${runId}/${scenario.slug}/keyframe-file/${kf.filename}`) }))
    }
    return scenario.keyFrames.map((kf) => ({
      docId: kf.docId,
      url: reportAssetUrl(`/api/${runId}/${scenario.slug}/keyframe-file/${kf.filename}`),
    }))
  }

  return (
    <div data-view-id="run-overview" className="mx-auto px-6 py-3 max-w-[90vw]" style={conceptSidebarWidth ? { marginRight: conceptSidebarWidth, maxWidth: 'none' } : undefined}>
      {documentDetails}
      {documentError && <p role="alert" className="mb-2 text-sm text-red-700">{documentError}</p>}
      <DocumentBrowser documents={documentCatalog} areas={appAreas} openDocument={openConcept} pressures={
        pressures.length > 0 && <section aria-label="Design pressures" className="mb-3 rounded-md border border-violet-200 bg-violet-50 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold text-violet-800">Design pressures:</span>
          {pressures.map(pressure => {
            const related = data.scenarios.filter(scenario => scenario.designPressureIds?.includes(pressure.id))
            const declared = declaredScenarios?.filter(scenario => scenario.designPressureIds?.includes(pressure.id))
            const missing = declared?.filter(scenario => !data.scenarios.some(actual => actual.scenarioId === scenario.scenarioId || actual.testBasename === scenario.testFile.split('/').at(-1)?.replace(/\.spec\.ts$/, ''))).length
            return <div key={pressure.id} className="flex flex-wrap items-center gap-2 text-xs">
              <button className="font-medium text-brand-600 underline" onClick={() => openConcept(pressure)}>{pressure.name}</button>
              <button aria-pressed={selectedPressureIds.includes(pressure.id)} className="rounded border border-violet-300 px-2 py-1 aria-pressed:bg-violet-200"
                onClick={() => setFilters({ pressureIds: selectedPressureIds.includes(pressure.id) ? selectedPressureIds.filter(id => id !== pressure.id) : [...selectedPressureIds, pressure.id] })}>Select scenarios ({related.length})</button>
              <span>{related.length ? [...new Set(related.map(scenario => scenario.status))].map(status => `${related.filter(scenario => scenario.status === status).length} ${status}`).join(' · ') : declared?.length === 0 ? 'No scenarios declared' : 'No results in this run'}</span>
              {!!missing && <span>{missing} declared, not run</span>}
            </div>
          })}
        </div>
        {documentProvenance === 'current-fallback' && <p className="mt-1 text-xs text-neutral-500">Current documentation · this older run did not capture a document catalog; classifications use current metadata.</p>}
      </section>
      } />
      <BoundaryMap documents={documentCatalog} openDocument={openConcept} />
      {runReviews.length > 0 && <section aria-label="To review" className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-violet-50 px-3 py-2 text-xs">
        <span className="font-semibold text-neutral-600">To review:</span>
        {Object.entries(reviewLabels).map(([mode, label]) => <button key={mode} aria-pressed={(reviewMode ?? '') === mode}
          className={`cursor-pointer rounded px-2 py-1 ${(reviewMode ?? '') === mode ? 'bg-violet-100 text-violet-800' : 'text-neutral-600 hover:bg-violet-100'}`}
          onClick={() => setReviewMode(mode)}>{label}</button>)}
        {(reviewMode === 'incomplete' || reviewMode === 'completed') && <label className="ml-auto">Sort <select aria-label="Review sort" value={reviewSort} onChange={event => {
          const next = createSearchParams(searchParams); next.set('reviewSort', event.target.value); setSearchParams(next)
        }} className="ml-1 rounded border bg-white px-1 py-1">
          <option value="added-desc">Added — newest first</option><option value="added-asc">Added — oldest first</option>
          <option value="completed-desc">Completed — newest first</option><option value="completed-asc">Completed — oldest first</option>
        </select></label>}
      </section>}
      {reviews.error && <p role="alert" className="text-xs text-red-700">{reviews.error}</p>}
      {changes.controls(term => {
        if (customMix && term && changeTerms.length === 1) {
          setFilterMix(replaceScenarioFilterTerm(customMix, 'changeset', changeTerms[0], term))
        } else setFilters({ changeTerms: term ? [term] : [] })
      })}
      {flagOptions.length > 0 && <>
        <div className="filter-section filter-flags mb-1 w-full rounded-md px-3 py-1.5">
          <div className="filter-row" role="group" aria-label="Feature flags">
            <span className="filter-label text-xs text-neutral-400 font-medium">Feature flags:</span>
            <FilterOptions preferenceId="flags" options={flagOptions} availableIds={availableFlagTerms} selectedIds={selectedFlagIds}
              allOption={<button className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                aria-pressed={!selectedFlagIds.length} onClick={() => setFilters({ flagTerms: [] })}>All</button>}>
              {({ id, name }, available) => {
                const selected = selectedFlagIds.includes(id)
                return <DocumentFilterPill key={id} selected={selected} available={available} onOpen={openConcept}
                  onFilter={() => setFilters({ flagTerms: selected ? selectedFlagTerms.filter(term => flagId(term) !== id) : [...selectedFlagTerms, id] })}>
                  {name}
                </DocumentFilterPill>
              }}
            </FilterOptions>
          </div>
        </div>
        {selectedFlagIds.map(id => {
          const choose = (term: string) => setFilters({ flagTerms: selectFlagState(selectedFlagTerms, term) })
          return <div key={id} className="filter-section filter-flags area-subareas mb-1 rounded-md px-3 py-1.5">
            <div className="filter-row" role="group" aria-label={`${flagLabel(id)} state`}>
              <span className="filter-label text-xs font-medium text-neutral-600">{selectedFlagIds.length > 1 ? flagLabel(id) : 'State'}</span>
              <div className="filter-all"><button className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                aria-pressed={selectedFlagTerms.includes(id)} onClick={() => choose(id)}>All</button></div>
              <div className="filter-choices">{['On', 'Off'].map(state => {
                const term = `${id}.${state.toLowerCase()}`
                return <DocumentFilterPill key={term} selected={selectedFlagTerms.includes(term)} available={availableFlagTerms.has(term)}
                  onOpen={openConcept} onFilter={() => choose(term)}>{state}</DocumentFilterPill>
              })}</div>
            </div>
          </div>
        })}
      </>}

      {/* Execution surface filter */}
      <div className="filter-section filter-interface mb-1 w-full rounded-md px-3 py-1.5">
        <div className="filter-row" role="group" aria-label="Interface">
          <span className="filter-label text-xs text-neutral-400 font-medium">Interface:</span>
          <FilterOptions preferenceId="interface" options={EXECUTION_SURFACE_OPTIONS} availableIds={availableSurfaceIds} selectedIds={selectedExecutionSurfaces}
            allOption={
              <button
                className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                aria-pressed={selectedExecutionSurfaces.length === 0}
                onClick={() => setFilters({ executionSurfaces: [] })}
              >
                All
              </button>
            }>
            {(surface, available) => {
              const isSelected = selectedExecutionSurfaces.includes(surface.id)
              return (
                <DocumentFilterPill key={surface.id} document={allDocs.find(doc => doc.id === surfaceDocumentIds[surface.id])}
                  selected={isSelected} available={available} tone="neutral" onOpen={openConcept}
                  onFilter={() => setFilters({ executionSurfaces: isSelected ? selectedExecutionSurfaces.filter(id => id !== surface.id) : [...selectedExecutionSurfaces, surface.id] })}>
                  {surface.label}
                </DocumentFilterPill>
              )
            }}
          </FilterOptions>
        </div>
      </div>

      {/* App area filter chips */}
      {appAreas.length > 0 && (() => {
        const renderAreaPill = (area: AppAreaView, available: boolean) => {
          const isSelected = selectedAreaIds.includes(area.id)
          const hasData = presentAreaIds.has(area.id)
          const isTargeted = targetedAreaIds.has(area.id)
          const highlight = isSelected || !available ? ''
            : isTargeted ? ' ring-2 ring-purple-400 bg-purple-50'
            : isPartialAreaRun && hasData ? ' ring-1 ring-blue-300 bg-blue-50'
            : ''
          return (
            <DocumentFilterPill key={area.id} document={area} selected={isSelected} available={available} highlight={highlight} onOpen={openConcept}
              onFilter={() => setFilters({ areaIds: isSelected ? selectedAreaIds.filter(id => id !== area.id) : [...selectedAreaIds, area.id] })}>
              {area.parentId === 'bundle' ? area.name.replace(/^Bundle /, '') : area.name}
            </DocumentFilterPill>
          )
        }

        return (
          <div className="filter-section filter-areas mb-1 w-full rounded-md px-3 py-1.5">
            <div className="filter-row" role="group" aria-label="Areas">
              <span className="filter-label text-xs text-neutral-400 font-medium">Areas:</span>
              <FilterOptions preferenceId="areas" options={[...rootAreas, ...bundleAreas]} availableIds={availableAreaIds} selectedIds={selectedAreaIds}
                section={area => area.parentId === 'bundle' && area.id !== 'bundles' ? 'Bundle' : undefined}
                allOption={
                  <button
                    className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                    aria-pressed={selectedAreaIds.length === 0}
                    onClick={() => setFilters({ areaIds: [] })}
                  >
                    All
                  </button>
                }>
                {renderAreaPill}
              </FilterOptions>
            </div>
          </div>
        )
      })()}

      {(subAreaGroups.length > 0 || uiSubAreaGroups.length > 0 || showSourceChanges) && <div role="group" aria-label="Area details">
        {detailAreas.map(area => {
          const rows = subAreaGroups.find(group => group.area.id === area.id)?.rows ?? []
          return <section key={area.id} aria-label={`${area.name} filters`} className="mb-1">
            {showDetailAreaHeadings && <h3 className="mb-0.5 ml-2 text-[11px] font-medium text-neutral-500">{area.name.replace(/^Bundle /, '')}</h3>}
            {rows.filter(row => !row.parent || selectedSubAreaIds.some(id => subAreaContains(row.parent!.id, id, allDocs)))
              .map(({ parent, ancestors, subAreas }) => {
                const inRow = (id: string) => subAreas.some(doc => subAreaContains(doc.id, id, allDocs))
                const clearRow = () => {
                  const remaining = selectedSubAreaIds.filter(id => !inRow(id))
                  setFilters({ subAreaIds: parent && !remaining.includes(parent.id) ? [...remaining, parent.id] : remaining })
                }
                return <div key={parent?.id ?? area.id} className="filter-section filter-areas area-subareas mb-1 rounded-md px-3 py-1.5"
                  style={{ marginLeft: `${(ancestors.length + 1) * 16}px` }}>
                  <div className="filter-row" role="group" aria-label={`${parent?.name ?? area.name} sub-areas`}>
                    <span className="filter-label text-xs font-medium text-neutral-600">{ancestors.length ? ancestors.map(doc => doc.name).join(' → ') : 'Sub-areas'}</span>
                    <div className="filter-all"><button className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                      aria-pressed={!selectedSubAreaIds.some(inRow)} onClick={clearRow}>All</button></div>
                    <div className="filter-choices">{subAreas.map(doc => {
                      const selected = selectedSubAreaIds.some(id => subAreaContains(doc.id, id, allDocs))
                      const available = availableSubAreaIds.has(doc.id)
                      const toggle = () => {
                        const remaining = selectedSubAreaIds.filter(id => selected ? !subAreaContains(doc.id, id, allDocs)
                          : !subAreaAncestors(doc.id, allDocs).includes(id))
                        if (selected && parent && !remaining.some(id => subAreaContains(parent.id, id, allDocs))) remaining.push(parent.id)
                        setFilters({ subAreaIds: selected ? remaining : [...remaining, doc.id] })
                      }
                      return <DocumentFilterPill key={doc.id} document={doc} selected={selected} available={available} onOpen={openConcept} onFilter={toggle}>{doc.name}</DocumentFilterPill>
                    })}</div>
                  </div>
                </div>
              })}
            {uiSubAreaGroups.filter(group => group.area.id === area.id).flatMap(({ rows }) => rows
              .filter(row => !row.parent || selectedUiSubAreaIds.some(id => uiSubAreaContains(row.parent!.id, id, allDocs)))
              .map(({ parent, ancestors, uiSubAreas }) => {
                const inRow = (id: string) => uiSubAreas.some(doc => uiSubAreaContains(doc.id, id, allDocs))
                const expandedParents = allDocs.filter(doc => doc.kind === 'ui-sub-area' && doc.appAreaIds?.includes(area.id)
                  && selectedUiSubAreaIds.some(id => uiSubAreaContains(doc.id, id, allDocs))
                  && (doc.id === 'page-changes-filters' || allDocs.some(child => child.kind === 'ui-sub-area' && child.parentId === doc.id)))
                const showParentHeading = !!parent && expandedParents.length > 1
                const clearRow = () => {
                  const remaining = selectedUiSubAreaIds.filter(id => !inRow(id))
                  setFilters({ uiSubAreaIds: parent && !remaining.includes(parent.id) ? [...remaining, parent.id] : remaining })
                }
                return <div key={`ui-${parent?.id ?? area.id}`} style={{ marginLeft: `${(ancestors.length + 1) * 16}px` }}>
                  {showParentHeading && <h4 className="mb-0.5 ml-2 text-[11px] font-medium text-neutral-500">{parent.name}</h4>}
                  <div className="filter-section filter-areas area-subareas mb-1 rounded-md px-3 py-1.5" style={{ marginLeft: 0 }}>
                    <div className="filter-row" role="group" aria-label={`${parent?.name ?? area.name} UI sub-areas`}>
                      <span className="filter-label text-xs font-medium text-neutral-600">UI sub-areas</span>
                      <div className="filter-all"><button className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                        aria-pressed={!selectedUiSubAreaIds.some(inRow)} onClick={clearRow}>All</button></div>
                      <div className="filter-choices">{uiSubAreas.map(doc => {
                        const selected = selectedUiSubAreaIds.some(id => uiSubAreaContains(doc.id, id, allDocs)), available = availableUiSubAreaIds.has(doc.id)
                        const toggle = () => {
                          const remaining = selectedUiSubAreaIds.filter(id => selected ? !uiSubAreaContains(doc.id, id, allDocs) : !uiSubAreaAncestors(doc.id, allDocs).includes(id))
                          if (selected && parent && !remaining.some(id => uiSubAreaContains(parent.id, id, allDocs))) remaining.push(parent.id)
                          setFilters({ uiSubAreaIds: selected ? remaining : [...remaining, doc.id] })
                        }
                        return <DocumentFilterPill key={doc.id} document={doc} selected={selected} available={available} title={available ? doc.description : undefined} onOpen={openConcept}
                          onFilter={toggle}>{doc.name}</DocumentFilterPill>
                      })}</div>
                    </div>
                  </div>
                </div>
              }))}
            {area.id === SOURCING_AREA_ID && showSourceChanges && <div style={hasPageChangesFilters ? { marginLeft: '32px' } : undefined}>
              {hasPageChangesFilters && selectedUiSubAreaIds.some(id => uiSubAreaContains('changes-tray', id, allDocs)) && <h4 className="mb-0.5 ml-2 text-[11px] font-medium text-neutral-500">Page Changes Filters</h4>}
              <div className="filter-section filter-areas area-subareas mb-1 rounded-md px-3 py-1.5" style={hasPageChangesFilters ? { marginLeft: 0 } : undefined}>
              <div className="filter-row" role="group" aria-label="Source changes">
                <span className="filter-label text-xs font-medium text-neutral-600">Source changes</span>
                <div className="filter-all"><button className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                  aria-pressed={selectedSourceChangeCategories.length === 0} onClick={() => setFilters({ sourceChangeCategories: [] })}>All</button></div>
                <div className="filter-choices">{SOURCE_CHANGE_CATEGORIES.map(category => {
                  const selected = selectedSourceChangeCategories.includes(category)
                  const available = availableSourceChangeCategories.has(category)
                  return <DocumentFilterPill key={category} document={allDocs.find(doc => doc.id === sourceChangeDocumentIds[category])} selected={selected} available={available} onOpen={openConcept}
                    onFilter={() => setFilters({ sourceChangeCategories: selected ? selectedSourceChangeCategories.filter(item => item !== category) : [...selectedSourceChangeCategories, category] })}><span className="capitalize">{category}</span></DocumentFilterPill>
                })}</div>
              </div>
            </div>
            {(['modify', 'remove'] as const).filter(category => selectedSourceChangeCategories.includes(category)
              || customMix && selectedSourceChangeSubtypeIds.some(id => sourceChangeSubtypes.some(subtype => subtype.id === id && subtype.parent === category))).map(category => {
              const options = sourceChangeSubtypes.filter(subtype => subtype.parent === category)
              const selected = selectedSourceChangeSubtypeIds.filter(id => options.some(option => option.id === id))
              const parentName = category === 'modify' ? 'Modify' : 'Remove'
              return <div key={category} className="filter-section filter-areas area-subareas source-change-subtypes mb-1 rounded-md px-3 py-1.5" style={hasPageChangesFilters ? { marginLeft: '16px' } : undefined}>
                <div className="filter-row" role="group" aria-label={`${parentName} source change subtypes`}>
                  <span className="filter-label text-xs font-medium text-neutral-600">Source changes → {parentName}</span>
                  <div className="filter-all"><button className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                    aria-pressed={selected.length === 0} onClick={() => setFilters({ sourceChangeSubtypeIds: selectedSourceChangeSubtypeIds.filter(id => !options.some(option => option.id === id)) })}>All</button></div>
                  <div className="filter-choices">{options.map(subtype => {
                    const pressed = selected.includes(subtype.id), available = availableSourceChangeSubtypeIds.has(subtype.id)
                    const doc = allDocs.find(document => document.id === subtype.id)
                    return <DocumentFilterPill key={subtype.id} document={doc} selected={pressed} available={available} title={available ? subtype.description : `${subtype.description} No matching scenarios with the current filters.`} onOpen={openConcept}
                      onFilter={() => setFilters({ sourceChangeSubtypeIds: pressed ? selectedSourceChangeSubtypeIds.filter(id => id !== subtype.id) : [...selectedSourceChangeSubtypeIds, subtype.id] })}>{subtype.label}</DocumentFilterPill>
                  })}</div>
                </div>
              </div>
            })}
            </div>}
          </section>
        })}
      </div>}

      {/* Bundle filter chips */}
      {bundleDocs.length > 0 && (
        <div className="filter-section filter-bundles mb-1 w-full rounded-md px-3 py-1.5">
          <div className="filter-row" role="group" aria-label="Bundles">
            <span className="filter-label text-xs text-neutral-400 font-medium">Bundles:</span>
            <FilterOptions preferenceId="bundles" options={bundleDocs} availableIds={availableBundleIds} selectedIds={selectedBundleIds}
              allOption={
                <button
                  className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                  aria-pressed={selectedBundleIds.length === 0}
                  onClick={() => setFilters({ bundleIds: [] })}
                >
                  All
                </button>
              }>
              {(bundle, available) => {
                const isSelected = selectedBundleIds.includes(bundle.id)
                return (
                  <DocumentFilterPill key={bundle.id} document={bundle} selected={isSelected} available={available} tone="emerald" title={available ? bundle.description : undefined} onOpen={openConcept}
                    onFilter={() => setFilters({ bundleIds: isSelected ? selectedBundleIds.filter(id => id !== bundle.id) : [...selectedBundleIds, bundle.id] })}>{bundle.name}</DocumentFilterPill>
                )
              }}
            </FilterOptions>
            {selectedBundles.length === 1 && (
              <p className="col-start-3 text-xs text-neutral-500">{selectedBundles[0].description}</p>
            )}
          </div>
        </div>
      )}

      {/* Bundle-origin mode filter */}
      <div className="filter-section filter-starts-with mb-1 w-full rounded-md px-3 py-1.5">
        <div className="filter-row" role="group" aria-label="Starts with">
          <span className="filter-label text-xs text-neutral-400 font-medium">Starts with:</span>
          <FilterOptions preferenceId="starts-with" options={BUNDLE_MODE_OPTIONS} availableIds={availableModeIds} selectedIds={selectedBundleModes}
            allOption={
              <button
                className="filter-default text-neutral-600 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors"
                aria-pressed={selectedBundleModes.length === 0}
                onClick={() => setFilters({ bundleModes: [] })}
              >
                All
              </button>
            }>
            {(mode, available) => {
              const isSelected = selectedBundleModes.includes(mode.id)
              return (
                <DocumentFilterPill key={mode.id} document={allDocs.find(doc => doc.id === startingSelectionDocumentIds[mode.id])}
                  selected={isSelected} available={available} tone="violet" onOpen={openConcept}
                  onFilter={() => setFilters({
                    bundleModes: isSelected
                      ? selectedBundleModes.filter((selected) => selected !== mode.id)
                      : [...selectedBundleModes, mode.id],
                  })}
                >
                  {mode.label}
                </DocumentFilterPill>
              )
            }}
          </FilterOptions>
        </div>
      </div>

      {docs.length > 0 && (() => {
        const baseDocs = filterDocs.filter(doc => !doc.isContribution)
        const extensionDocs = filterDocs.filter(doc => doc.isContribution)
        const clearRow = (row: ConceptView[]) => setFilters({ docIds: selectedDocIds.filter(id => !row.some(doc => doc.id === id)) })

        const renderDocPill = (doc: ConceptView, available: boolean) => {
          const isSelected = selectedDocIds.includes(doc.id)
          const hasData = presentDocIds.has(doc.id)
          const isTargeted = targetedDocIds.has(doc.id)
          const isHighlightedDoc = highlightedDocIds.has(doc.id)
          const highlight = isSelected || !available ? ''
            : isHighlightedDoc ? ' ring-2 ring-amber-500 bg-amber-100'
            : isTargeted ? ' ring-2 ring-purple-400 bg-purple-50'
            : isPartialRun && hasData ? ' ring-1 ring-blue-300 bg-blue-50'
            : ''
          return (
            <DocumentFilterPill key={doc.id} document={doc} selected={isSelected} available={available} tone="brand" highlight={highlight}
              title={!available ? 'No matching scenarios with the current filters.' : doc.isContribution ? contributionLabel : undefined} onOpen={openConcept}
              onFilter={() => setFilters({ docIds: isSelected ? selectedDocIds.filter(id => id !== doc.id) : [...selectedDocIds, doc.id] })}>{doc.name}</DocumentFilterPill>
          )
        }

        return (
          <div className="mb-3">
            {baseDocs.length > 0 && <ConceptFilterRow label="Concepts" options={baseDocs} availableIds={availableDocIds}
              selectedIds={selectedDocIds} clear={() => clearRow(baseDocs)}>{renderDocPill}</ConceptFilterRow>}
            {extensionDocs.some(doc => presentDocIds.has(doc.id) || selectedDocIds.includes(doc.id)) &&
              <ConceptFilterRow label={contributionLabel} contributed options={extensionDocs} availableIds={availableDocIds}
                selectedIds={selectedDocIds} clear={() => clearRow(extensionDocs)}>{renderDocPill}</ConceptFilterRow>}

            <ConceptExplorer linkedView concept={selectedDocs.length === 1 ? selectedDocs[0] : null} selectedConceptIds={selectedDocIds}
              onSelectConcept={(id, add, kind) => kind === 'design-pressure' ? setFilters({ pressureIds: add ? [...new Set([...selectedPressureIds, id])] : [id] }, true) : kind === 'fixture' ? setFilters({ bundleIds: add ? [...new Set([...selectedBundleIds, id])] : [id] }, true) : setFilters({ docIds: add ? [...new Set([...selectedDocIds, id])] : [id] }, true)}
              onSidebarWidth={setConceptSidebarWidth} />
          </div>
        )
      })()}

      <FilterMixPanel
        expression={filterExpression}
        customized={!!customMix}
        urlText={parsedMix?.error !== undefined ? mixText : null}
        urlError={parsedMix?.error ?? null}
        termLabel={filterTermLabel}
        allowedValues={FILTER_MIX_ALLOWED_VALUES}
        onChange={expression => setFilterMix(expression)}
        onReset={() => writeFilterParams(plainFilterParams(plainFilters(currentFilters)), false)}
      />

      {reviewMode === 'logs' ? <ReviewLog data={reviews.data} /> : <>
      {/* Tab bar */}
      <div className="flex flex-wrap items-center bg-neutral-100 border-b border-neutral-200 mb-4">
        <div className="flex flex-wrap">
          {availableTabs.map((tab) => (
            <button
              key={tab}
              aria-pressed={displayedTab === tab}
              className={`px-4 py-1.5 text-xs font-bold cursor-pointer border-b-2 ${
                displayedTab === tab
                  ? 'text-brand-500 border-brand-500'
                  : 'text-neutral-500 border-transparent hover:text-neutral-700'
              }`}
              onClick={() => setActiveTab(tab)}
            >
              {tab === 'thumbs' ? 'Thumbs' : tab === 'list' ? 'List' : tab === 'details' ? 'Details' : tab === 'videos' ? 'Videos' : tab === 'docs' ? 'Docs' : 'Timing'}
            </button>
          ))}
        </div>
        {(displayedTab === 'thumbs' || displayedTab === 'videos' || ((displayedTab === 'details' || (isDocs && showDetailVideo)) && hasBrowserScenarios)) && (
          <div className="ml-auto flex items-center gap-0.5 pr-2">
            {([0, 1, 2, 3] as const).map((size) => (
              <button
                key={size}
                onClick={() => setMediaSize(size)}
                className={`cursor-pointer rounded px-1 py-0.5 transition-colors ${
                  mediaSize === size
                    ? 'bg-brand-500 text-white'
                    : 'text-neutral-400 hover:text-neutral-600'
                }`}
                aria-label={`${['Small', 'Medium', 'Medium-Large', 'Large'][size]} media`} aria-pressed={mediaSize === size} title={['Small', 'Medium', 'Medium-Large', 'Large'][size]}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <rect
                    x={8 - (size + 1) * 2}
                    y={8 - (size + 1) * 1.5}
                    width={(size + 1) * 4}
                    height={(size + 1) * 3}
                    rx="1"
                    fill="currentColor"
                  />
                </svg>
              </button>
            ))}
          </div>
        )}
      </div>

      {(displayedTab === 'videos' || displayedTab === 'details' || (isDocs && showDetailVideo)) && hasBrowserScenarios && (
          <div className="mb-4 flex items-center gap-3">
            <button
              onClick={playAll}
              className="px-4 py-1.5 text-xs font-bold bg-brand-500 text-white rounded hover:bg-brand-600 transition-colors cursor-pointer"
            >
              Play All
            </button>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={MIN_PLAYBACK_SPEED_PERCENT}
                max={MAX_PLAYBACK_SPEED_PERCENT}
                step="1"
                value={playSpeed}
                aria-label="Playback speed"
                onChange={(e) => setPlaySpeed(normalizePlaybackSpeedPercent(e.target.value))}
                className="w-28 accent-brand-500"
              />
              <span className="text-xs text-neutral-500 min-w-[36px]">{playSpeed}%</span>
            </div>
          </div>
      )}

      {/* Thumbs tab */}
      {displayedTab === 'thumbs' && (
        <div className="space-y-6">
          {sections.map(({ key, label, color, items: scenarios }) => (
            <div key={key}>
              <SectionHeader label={label} count={scenarios.length} color={color} />
              {scenarios.length === 0 ? (
                <p className="text-xs text-neutral-400 italic ml-1">None</p>
              ) : (
                <div className="space-y-3">
                  {scenarios.map((scenario) => {
                    const keyFrameUrls = getKeyFrameUrls(scenario)
                    return (
                      <div key={scenario.slug} className="bg-white border border-neutral-200 rounded-lg overflow-hidden hover:border-brand-300 hover:bg-brand-50 transition-colors">
                        <Link to={`/${runId}/${scenario.slug}`} className="block p-3">
                          <div className="flex items-center gap-2 mb-2">
                            <StatusBadge status={scenario.status} hasIssues={scenario.hasIssues} />
                            <span className="text-sm font-medium text-neutral-800 truncate">
                              {scenarioDisplayName(scenario.testName)}
                            </span>
                          </div>
                          {scenario.failureReason && (
                            <p className="text-xs text-red-600 mb-2 truncate" title={scenario.failureReason}>
                              {scenario.failureReason}
                            </p>
                          )}
                          {keyFrameUrls.length > 0 ? (
                            <div className="flex flex-wrap gap-2">
                              {keyFrameUrls.map(({ docId, url }) => (
                                <img
                                  key={url}
                                  src={url}
                                  alt={`${scenarioDisplayName(scenario.testName)} - ${docId}`}
                                  className={`${mediaSizeClass} aspect-video object-cover bg-neutral-100 rounded`}
                                />
                              ))}
                            </div>
                          ) : (
                            <div className={`${mediaSizeClass} aspect-video bg-neutral-100 rounded flex items-center justify-center text-neutral-400 text-xs`}>
                              No thumbnail
                            </div>
                          )}
                        </Link>
                        {changes.annotation(scenario.slug)}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* List tab */}
      {displayedTab === 'list' && (
        <div className="space-y-6">
          {sections.map(({ key, label, color, items: scenarios }) => (
            <div key={key}>
              <SectionHeader label={label} count={scenarios.length} color={color} />
              {scenarios.length === 0 ? (
                <p className="text-xs text-neutral-400 italic ml-1">None</p>
              ) : (
                <div className="space-y-2">
                  {scenarios.map((scenario) => {
                    const health = healthMap[scenario.slug]
                    return (
                      <div key={scenario.slug} className="bg-white border border-neutral-200 rounded-lg hover:border-brand-300 hover:bg-brand-50 transition-colors">
                        <Link to={`/${runId}/${scenario.slug}`} className="block px-4 py-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <StatusBadge status={scenario.status} hasIssues={scenario.hasIssues} />
                              <div className="min-w-0">
                                <span className="text-sm font-medium text-neutral-800">
                                  {scenarioDisplayName(scenario.testName)}
                                </span>
                                {scenario.failureReason && (
                                  <p className="text-xs text-red-600 truncate" title={scenario.failureReason}>
                                    {scenario.failureReason}
                                  </p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-3">
                              {health && (health.hasAnyData || health.hasUncommittedAtEnd) && (
                                <div className="flex items-center gap-1.5">
                                  {health.hasAnyData && (
                                    <HealthGraph data={health} width={80} height={16} mini />
                                  )}
                                  {health.hasUncommittedAtEnd && (
                                    <span className="w-2 h-2 rounded-full bg-red-500 flex-shrink-0" title="Uncommitted files at end" />
                                  )}
                                </div>
                              )}
                              {scenario.duration != null && (
                                <span className="text-xs text-neutral-500">
                                  {scenario.duration.toFixed(1)}s
                                </span>
                              )}
                            </div>
                          </div>
                        </Link>
                        {changes.annotation(scenario.slug)}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Videos tab */}
      {displayedTab === 'videos' && (
        <div>
          <div className="space-y-6">
            {sections.map(({ key, label, color, items: scenarios }) => (
              <div key={key}>
                <SectionHeader label={label} count={scenarios.length} color={color} />
                {scenarios.length === 0 ? (
                  <p className="text-xs text-neutral-400 italic ml-1">None</p>
                ) : (
                  <div className="flex flex-wrap gap-4">
                    {scenarios.map((scenario) => {
                      const health = healthMap[scenario.slug]
                      const keyFrameUrl = getKeyFrameUrl(scenario)
                      return (
                        <div
                          key={scenario.slug}
                          onClick={() => navigate(`/${runId}/${scenario.slug}${playSpeed !== 100 ? `?speed=${playSpeed}` : ''}`)}
                          title={scenarioDisplayName(scenario.testName)}
                          className={`${cardMaxWidthClass} bg-white border border-neutral-200 rounded-lg overflow-hidden hover:border-brand-300 hover:bg-brand-50 transition-colors cursor-pointer`}
                        >
                          <video
                            ref={(el) => setVideoRef(scenario.slug, el)}
                            src={reportAssetUrl(`/api/${runId}/${scenario.slug}/video.webm`)}
                            poster={keyFrameUrl ?? undefined}
                            preload="metadata"
                            muted
                            className={`${mediaSizeClass} aspect-video bg-neutral-900`}
                          />
                          <div className="px-3 py-2 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <StatusBadge status={scenario.status} hasIssues={scenario.hasIssues} />
                              <span className="text-sm font-medium text-neutral-800 truncate">
                                {scenarioDisplayName(scenario.testName)}
                              </span>
                            </div>
                            {scenario.failureReason && (
                              <p className="text-xs text-red-600 truncate mt-0.5" title={scenario.failureReason}>
                                {scenario.failureReason}
                              </p>
                            )}
                            {health && health.hasAnyData && (
                              <div className="mt-1.5">
                                <HealthGraph data={health} width={200} height={16} mini />
                              </div>
                            )}
                          </div>
                          {changes.annotation(scenario.slug)}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {displayedTab === 'details' && <label className="mb-4 flex cursor-pointer items-center gap-2 text-sm text-neutral-600">
        <input type="checkbox" checked={showSections} onChange={event => setShowSections(event.target.checked)} />
        Show sections
      </label>}

      {isDocs && <DocumentationControls {...documentation} />}

      {/* Details and Docs share scenario summaries, links, filters, and video. */}
      {(displayedTab === 'details' || isDocs) && (
        <div className="space-y-6" style={{ '--detail-video-width': detailVideoWidth } as CSSProperties}>
          {sections.map(({ key, label, color, items: scenarios }) => (
            <div key={key}>
              <SectionHeader label={label} count={scenarios.length} color={color} />
              {scenarios.length === 0 ? (
                <p className="text-xs text-neutral-400 italic ml-1">None</p>
              ) : (
                <div className="space-y-3">
                  {scenarios.map(scenario => {
                    const name = scenarioDisplayName(scenario.testName)
                    return (
                      <article
                        key={scenario.slug}
                        aria-label={name}
                        className={`scenario-details-row grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg border border-neutral-200 bg-white p-4 ${showDetailVideo && executionSurfacesFor(scenario).some(surface => surface !== 'cli') ? 'has-video' : ''}`}
                      >
                        {showDetailVideo && executionSurfacesFor(scenario).some(surface => surface !== 'cli') && (
                          <div className="scenario-details-preview">
                            <ScenarioPreviewVideo
                              key={`${runId}/${scenario.slug}`}
                              src={reportAssetUrl(`/api/${runId}/${scenario.slug}/video.webm`)}
                              poster={getKeyFrameUrl(scenario) ?? undefined}
                              name={name}
                              onRef={video => setVideoRef(scenario.slug, video)}
                            />
                          </div>
                        )}
                        <div className="min-w-0 text-sm">
                          <div className={`mb-3 flex items-start justify-between gap-3 ${isDocs ? 'flex-wrap' : ''}`}>
                            <div className={isDocs ? 'contents' : 'flex min-w-0 flex-1 items-start gap-2'}>
                              <StatusBadge status={scenario.status} hasIssues={scenario.hasIssues} />
                              {executionSurfacesFor(scenario).every(surface => surface === 'cli') && <span className="text-xs text-neutral-500">CLI</span>}
                              <h2 className={`min-w-0 font-medium text-neutral-800 [overflow-wrap:anywhere] ${isDocs ? 'order-last basis-full sm:order-none sm:basis-0 sm:flex-1' : ''}`}><ScenarioText onOpenConcept={openConcept} text={name} linkedText={scenario.nameText}
                                runId={runId!} scenarioHref={`/${runId}/${scenario.slug}`} /></h2>
                              <CopyReferenceButton text={`SpecBench scenario ${scenario.slug}`} label="Copy scenario reference" />
                            </div>
                            <ScenarioReviewMenu runId={runId!} scenario={scenario} reviews={reviews.data} update={reviews.update} remove={reviews.remove} />
                            <span className="shrink-0 text-xs text-neutral-500 tabular-nums">
                              {scenario.duration == null ? '—' : `${scenario.duration.toFixed(1)}s`}
                            </span>
                          </div>
                          {changes.annotation(scenario.slug)}
                          {findReview(reviews.data, scenario)?.note && <p className="mb-2 whitespace-pre-wrap break-words text-xs text-violet-800">Review note: {findReview(reviews.data, scenario)?.note}</p>}
                          {scenario.failureReason && <p className="mb-2 break-words text-xs text-red-600">{scenario.failureReason}</p>}
                          {scenario.description ? (
                            <p className="whitespace-pre-line leading-relaxed text-neutral-700 [overflow-wrap:anywhere]"><ScenarioText onOpenConcept={openConcept} text={scenario.description} linkedText={scenario.descriptionText} runId={runId!} /></p>
                          ) : (
                            <p className="italic text-neutral-400">No description captured in this run.</p>
                          )}
                          {!isDocs && showSections && Boolean(scenario.sections?.some(section => section.type !== 'setup')) && (
                            <ol aria-label="Scenario sections" className="mt-3 list-decimal space-y-2 border-l-2 border-neutral-200 pl-6 text-neutral-700">
                              {scenario.sections!.filter(section => section.type !== 'setup').map(section => <li key={section.id} className="whitespace-pre-line pl-1 leading-relaxed [overflow-wrap:anywhere]">
                                <ScenarioText onOpenConcept={openConcept} text="" linkedText={section.text} runId={runId!} />
                              </li>)}
                            </ol>
                          )}
                          <dl aria-label="Scenario metadata" hidden={isDocs && !documentation.options.metadata} className={`${isDocs && !documentation.options.metadata ? 'hidden' : 'flex'} mt-3 flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px]`}>
                            <ScenarioMetadataGroup documents={[...documentCatalog, ...allDocs, ...appAreas, ...bundleDocs]} onOpen={openConcept} label="Interface" accent="filter-interface"
                              options={EXECUTION_SURFACE_OPTIONS.filter(surface => executionSurfacesFor(scenario).includes(surface.id)).map(surface => ({ id: surface.id, name: surface.label, documentId: surfaceDocumentIds[surface.id] }))}
                              availableIds={availableSurfaceIds} selectedIds={selectedExecutionSurfaces}
                              onChoose={(id, action) => { if (isExecutionSurface(id)) chooseMetadataFilter({ executionSurfaces: [id] }, action) }} />
                            <ScenarioMetadataGroup documents={[]} onOpen={openConcept} label="Feature flags" accent="filter-flags"
                              options={featureFlagStates(scenario.featureFlags).map(id => ({ id, name: flagLabel(id) }))}
                              availableIds={availableFlagTerms} selectedIds={selectedFlagTerms}
                              onChoose={(id, action) => chooseMetadataFilter({ flagTerms: [id] }, action)} />
                            <ScenarioMetadataGroup documents={[...documentCatalog, ...allDocs, ...appAreas, ...bundleDocs]} onOpen={openConcept} label="Areas" accent="filter-areas"
                              options={appAreas.filter(area => scenario.appAreaDocIds.includes(area.id)).map(area => ({ id: area.id, name: area.parentId === 'bundle' ? area.name.replace(/^Bundle /, '') : area.name }))}
                              availableIds={visibleAreaIds} selectedIds={selectedAreaIds}
                              onChoose={(id, action) => chooseMetadataFilter({ areaIds: [id] }, action)} />
                            <ScenarioMetadataGroup documents={[...documentCatalog, ...allDocs, ...appAreas, ...bundleDocs]} onOpen={openConcept} label="Bundles" accent="filter-bundles"
                              options={bundleDocs.filter(bundle => scenario.bundleDocIds.includes(bundle.id))}
                              availableIds={availableBundleIds} selectedIds={selectedBundleIds}
                              onChoose={(id, action) => chooseMetadataFilter({ bundleIds: [id] }, action)} />
                            <ScenarioMetadataGroup documents={[...documentCatalog, ...allDocs, ...appAreas, ...bundleDocs]} onOpen={openConcept} label="Starts with" accent="filter-starts-with"
                              options={scenarioBundleModes(scenario).map(id => BUNDLE_MODE_OPTIONS.find(mode => mode.id === id)!).map(mode => ({ id: mode.id, name: mode.label, documentId: startingSelectionDocumentIds[mode.id] }))}
                              availableIds={availableModeIds} selectedIds={selectedBundleModes}
                              onChoose={(id, action) => { if (isBundleMode(id)) chooseMetadataFilter({ bundleModes: [id] }, action) }} />
                            <ScenarioMetadataGroup documents={[...documentCatalog, ...allDocs, ...appAreas, ...bundleDocs]} onOpen={openConcept} label="Design pressures" accent="filter-tags"
                              options={pressures.filter(pressure => scenario.designPressureIds?.includes(pressure.id))}
                              availableIds={availableValues('pressure')} selectedIds={selectedPressureIds}
                              onChoose={(id, action) => chooseMetadataFilter({ pressureIds: [id] }, action)} />
                            <ScenarioMetadataGroup documents={[...documentCatalog, ...allDocs, ...appAreas, ...bundleDocs]} onOpen={openConcept} label="Concepts" accent="filter-tags"
                              options={docs.filter(doc => !doc.isContribution && !startingSelectionConceptIds.some(id => id === doc.id) && scenario.conceptIds.includes(doc.id))}
                              availableIds={availableConceptIds} selectedIds={selectedDocIds}
                              onChoose={(id, action) => chooseMetadataFilter({ docIds: [id] }, action)} />
                            <ScenarioMetadataGroup documents={[...documentCatalog, ...allDocs, ...appAreas, ...bundleDocs]} onOpen={openConcept} label={contributionLabel} accent="filter-contributed-tags"
                              options={docs.filter(doc => doc.isContribution && scenario.conceptIds.includes(doc.id))}
                              availableIds={availableConceptIds} selectedIds={selectedDocIds}
                              onChoose={(id, action) => chooseMetadataFilter({ docIds: [id] }, action)} />
                          </dl>
                          {isDocs && <ScenarioDocumentation onOpenConcept={openConcept} key={`${runId}/${scenario.slug}`} runId={runId!} scenario={scenario.slug}
                            sections={scenario.sections} options={documentation.options} documentNames={documentNames} />}
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Timing tab */}
      {displayedTab === 'timing' && (() => {
        const timed = filteredScenarios
          .filter((s) => s.duration != null)
          .sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0))
        return (
          <div className="space-y-2">
            {timed.map((scenario) => (
              <div key={scenario.slug} className="bg-white border border-neutral-200 rounded-lg hover:border-brand-300 hover:bg-brand-50 transition-colors">
                <Link to={`/${runId}/${scenario.slug}`} className="block px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <StatusBadge status={scenario.status} hasIssues={scenario.hasIssues} />
                      <div className="min-w-0">
                        <span className="text-sm font-medium text-neutral-800">
                          {scenarioDisplayName(scenario.testName)}
                        </span>
                        {scenario.failureReason && (
                          <p className="text-xs text-red-600 truncate" title={scenario.failureReason}>
                            {scenario.failureReason}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="text-sm font-mono text-neutral-400">
                      {scenario.duration?.toFixed(1)}s
                    </span>
                  </div>
                </Link>
                {changes.annotation(scenario.slug)}
              </div>
            ))}
            {timed.length === 0 && (
              <p className="text-xs text-neutral-400 italic">No timing data available</p>
            )}
          </div>
        )
      })()}
      </>}
    </div>
  )
}
