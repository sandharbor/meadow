import { ToolingProfile } from './components/ToolingProfile.tsx';
import { ReportViewNavigation } from './useScenarioViewState.ts';
import { ReportLink as Link } from './ReportLink.tsx';
import { useViewScroll } from './useViewScroll.ts';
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

import React, { useEffect, useRef, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { installExportDataSource, isStaticExport } from './staticExport.ts'
installExportDataSource()
const ReportRouter = isStaticExport() ? HashRouter : BrowserRouter
import { BrowserRouter, HashRouter, Routes, Route, useNavigate, useParams, useMatch } from 'react-router-dom'
import ConceptPage from './components/ConceptPage.tsx'
import RunsList, { type Run } from './components/RunsList.tsx'
import SharedReports from './components/SharedReports.tsx'
import ChangeSets from './components/ChangeSets.tsx'
import ChangeSetDetail from './components/ChangeSetDetail.tsx'
import RunDetail from './components/RunDetail.tsx'
import ReportCallouts, { ReportTourNavigation } from './components/ReportCallouts.tsx'
import ScenarioViewer from './components/ScenarioViewer.tsx'
import AgentRunsList from './components/AgentRunsList.tsx'
import AgentRunDetail from './components/AgentRunDetail.tsx'
import AgentTrialViewer from './components/AgentTrialViewer.tsx'
import { CopyReferenceButton } from './components/CopyReferenceButton.tsx'
import { ToolMenu, mountedBase } from './components/ToolMenu.tsx'
import { scenarioDisplayName } from './helpers.ts'
import './index.css'
import { useScenarioReviews, ReviewActions } from './components/ScenarioReview.tsx'
import { findReview } from '../scenarioReviews.js'

const FIXTURE_RUN_ID = '__fixture'
const FIXTURE_TEST_SLUG = 'canonical'

const ScenarioName: React.FC<{ slug: string }> = ({ slug }) => {
  const dialogRef = useRef<React.ComponentRef<'dialog'>>(null)
  const buttonRef = useRef<React.ComponentRef<'button'>>(null)
  const name = scenarioDisplayName(slug)

  return (
    <div className="col-span-2 row-start-2 flex min-w-0 items-center gap-2">
      <button
        ref={buttonRef}
        type="button"
        aria-label="Show full scenario name"
        aria-haspopup="dialog"
        className="min-w-0 flex-1 cursor-pointer truncate py-1 text-left font-medium text-neutral-600 hover:text-brand-700 lg:hidden"
        onClick={() => dialogRef.current?.showModal()}
      >
        {name}
      </button>
      <span className="hidden min-w-0 text-neutral-600 font-medium lg:inline">{name}</span>
      <CopyReferenceButton text={`SpecBench scenario ${slug}`} label="Copy scenario reference" />
      <dialog
        ref={dialogRef}
        aria-labelledby="scenario-name-title"
        onClose={() => buttonRef.current?.focus()}
        className="m-auto max-h-[80dvh] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-xl border border-neutral-200 bg-white p-0 text-neutral-800 shadow-xl backdrop:bg-black/50"
        onClick={event => { if (event.target === event.currentTarget) dialogRef.current?.close() }}
      >
        <div className="p-5">
          <div className="mb-4 flex items-center justify-between gap-4">
            <h2 id="scenario-name-title" className="text-sm font-semibold text-neutral-500">Scenario name</h2>
            <button
              type="button"
              autoFocus
              aria-label="Close scenario name"
              className="cursor-pointer rounded border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-100"
              onClick={() => dialogRef.current?.close()}
            >
              Close
            </button>
          </div>
          <p className="break-words text-base font-medium leading-relaxed">{name}</p>
        </div>
      </dialog>
    </div>
  )
}

const RunIdentifier: React.FC<{ runId: string }> = ({ runId }) => {
  const [run, setRun] = useState<Run>()

  useEffect(() => {
    let mounted = true
    fetch(isStaticExport() ? '/api/runs' : `/api/runs?selected=${encodeURIComponent(runId)}`)
      .then(response => response.ok ? response.json() : [])
      .catch(() => null)
      .then(value => { if (mounted && Array.isArray(value)) setRun(value.find((item: Run) => item.runId === runId)) })
    return () => { mounted = false }
  }, [runId])

  return <Link to={`/${runId}`} title={[run?.displayName && runId, run?.notes].filter(Boolean).join('\n') || undefined} className="text-[color:color-mix(in_srgb,theme(colors.brand.500),theme(colors.neutral.600))] hover:text-brand-700 font-medium">
    {run?.displayName || runId}
  </Link>
}

const Breadcrumbs: React.FC = () => {
  const { runId, testSlug } = useParams()

  return (
    <nav className={`${testSlug ? 'contents lg:flex' : 'flex'} min-w-0 items-center gap-1 text-sm`}>
      <span className={`flex min-w-0 items-center gap-1 ${testSlug ? 'whitespace-nowrap max-lg:[&>a:last-child]:truncate lg:whitespace-normal' : ''}`}>
        <Link to="/" className="text-brand-500 hover:text-brand-700 font-medium">
          Reports
        </Link>
        {runId && (
          <>
            <span className="text-neutral-400">/</span>
            <RunIdentifier key={runId} runId={runId} />
          </>
        )}
      </span>
      {testSlug && (
        <>
          <span className="hidden text-neutral-400 lg:inline">/</span>
          <ScenarioName key={testSlug} slug={testSlug} />
        </>
      )}
    </nav>
  )
}

const AgentBreadcrumbs: React.FC = () => {
  const { runId, trialId } = useParams()

  return (
    <nav className="flex min-w-0 items-center gap-1 text-sm">
      <Link to="/agents" className="font-medium text-brand-500 hover:text-brand-700">
        Agent Evaluations
      </Link>
      {runId && (
        <>
          <span className="text-neutral-400">/</span>
          <Link to={`/agents/${runId}`} className="truncate font-medium text-brand-500 hover:text-brand-700">
            {runId}
          </Link>
        </>
      )}
      {trialId && (
        <>
          <span className="text-neutral-400">/</span>
          <span className="truncate font-medium text-neutral-600">{trialId}</span>
        </>
      )}
    </nav>
  )
}

// AppActionsMenu — single top-right kebab that's always visible. Items are
// context-aware: "Copy path" shows only on a scenario page, but "Open test
// scenario artifact" is reachable from anywhere so the user can jump to the
// regenerable fixture from the runs list, a run detail, or another scenario.
const AppActionsMenu: React.FC = () => isStaticExport() ? null : <LiveAppActionsMenu />

const LiveAppActionsMenu: React.FC = () => {
  const match = useMatch('/:runId/:testSlug')
  const { runId, testSlug } = match && !['agents', 'concepts', 'change-sets'].includes(match.params.runId ?? '') ? match.params : {}
  const onScenario = Boolean(runId && testSlug)
  const reviews = useScenarioReviews()
  const [reviewScenario, setReviewScenario] = useState<{ testName: string; scenarioId?: string } | null>(null)
  useEffect(() => {
    setReviewScenario(null)
    if (!runId || !testSlug) return
    let mounted = true
    fetch(`/api/${runId}/${testSlug}/manifest`).then(response => response.ok ? response.json() : null)
      .then(manifest => { if (mounted && manifest) setReviewScenario(manifest) }).catch(() => {})
    return () => { mounted = false }
  }, [runId, testSlug])
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as HTMLElement)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const copyPath = async () => {
    setOpen(false)
    try {
      const res = await fetch(`/api/${runId}/${testSlug}/scenario-path`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const { path } = await res.json()
      await navigator.clipboard.writeText(path)
      setFeedback('Path copied')
    } catch {
      setFeedback('Copy failed')
    }
    window.setTimeout(() => setFeedback(null), 1500)
  }

  const openFixtureScenario = () => {
    setOpen(false)
    navigate(`/${FIXTURE_RUN_ID}/${FIXTURE_TEST_SLUG}`)
  }
  const reviewNote = reviewScenario ? findReview(reviews.data, reviewScenario)?.note : undefined

  return (
    <div ref={ref} className="relative flex items-center">
      {reviewNote && <button title={reviewNote} onClick={() => setOpen(true)} className="mr-2 hidden max-w-40 cursor-pointer truncate text-xs text-violet-800 sm:block lg:max-w-64">Review note: {reviewNote}</button>}
      {feedback && (
        <span className="text-[11px] text-neutral-500 mr-2">{feedback}</span>
      )}
      <button
        aria-label="More actions"
        className="text-neutral-500 hover:text-neutral-800 hover:bg-neutral-100 rounded px-2 py-0.5 text-base font-bold cursor-pointer leading-none"
        onClick={() => setOpen((prev) => !prev)}
      >
        …
      </button>
      {open && (
        <div className="absolute top-full right-0 mt-1 max-h-[calc(100vh-5rem)] overflow-auto rounded-xl border border-neutral-200 bg-white shadow-xl z-30 py-1 min-w-[200px] max-sm:fixed max-sm:inset-x-2 max-sm:top-14"
          onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false) } }}>
          {mountedBase() && <a href="/" className="block px-3 py-1 text-xs hover:bg-neutral-50">All reviews</a>}
          {onScenario && (
            <button
              className="w-full text-left px-3 py-1 text-xs hover:bg-neutral-50 cursor-pointer"
              onClick={copyPath}
            >
              Copy path
            </button>
          )}
          {onScenario && reviewScenario && <div className="my-1 border-y border-neutral-100">
            <ReviewActions runId={runId!} scenario={{ ...reviewScenario, slug: testSlug! }} reviews={reviews.data} update={reviews.update} remove={reviews.remove} onDone={() => setOpen(false)} />
          </div>}
          {reviews.error && <p role="alert" className="px-3 text-xs text-red-700">{reviews.error}</p>}
          <button
            className="w-full text-left px-3 py-1 text-xs hover:bg-neutral-50 cursor-pointer"
            onClick={openFixtureScenario}
          >
            Open test scenario artifact
          </button>
        </div>
      )}
    </div>
  )
}

const NavTab: React.FC<{ to: string; label: string; alsoFor?: string; alsoForMore?: string }> = ({ to, label, alsoFor, alsoForMore }) => {
  const primary = useMatch(to)
  const secondary = useMatch(alsoFor ?? to)
  const tertiary = useMatch(alsoForMore ?? to)
  const current = Boolean(primary || secondary || tertiary)
  return (
    <Link to={to} aria-current={current ? 'page' : undefined} className={`rounded px-2 py-1 font-semibold ${current ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600 hover:bg-white hover:text-neutral-900'}`}>
      {label}
    </Link>
  )
}

const ReportsNavigation: React.FC = () => {
  return (
    <>
      <h1 className="text-sm font-bold text-brand-500">SpecBench</h1>
      <div className="flex items-center gap-1 rounded bg-neutral-100 p-0.5 text-xs">
        <NavTab to="/" label="Runs" alsoFor="/shared" alsoForMore="/change-sets/*" />
        {!isStaticExport() && <NavTab to="/agents" label="Agent evaluations" />}
      </div>
    </>
  )
}

const AppHeader: React.FC = () => {
  const scenario = useMatch('/:runId/:testSlug')
  const onScenario = Boolean(scenario && !['agents', 'concepts', 'change-sets'].includes(scenario.params.runId ?? ''))
  return (
    <header className={`bg-white border-b border-neutral-200 px-4 py-2 items-center flex-shrink-0 ${onScenario ? 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 lg:flex lg:gap-4' : 'flex flex-wrap gap-2'}`}>
      <Routes>
        <Route path="/" element={<ReportsNavigation />} />
        <Route path="/agents" element={<ReportsNavigation />} />
        <Route path="/shared" element={<ReportsNavigation />} />
        <Route path="/change-sets" element={<ReportsNavigation />} />
        <Route path="/change-sets/:changeSetId" element={<ReportsNavigation />} />
        <Route path="/concepts/:conceptId" element={<Link to="/">Reports / Concepts</Link>} />
        <Route path="/agents/:runId" element={<AgentBreadcrumbs />} />
        <Route path="/agents/:runId/:trialId" element={<AgentBreadcrumbs />} />
        <Route path="/:runId" element={<Breadcrumbs />} />
        <Route path="/:runId/:testSlug" element={<Breadcrumbs />} />
      </Routes>
      <div className={`ml-auto flex shrink-0 items-center gap-2 lg:gap-4 ${onScenario ? 'col-start-2 row-start-1' : ''}`}>
        <ReportCallouts />
        <AppActionsMenu />
        {!isStaticExport() && <><ToolingProfile /><ToolMenu /></>}
      </div>
    </header>
  )
}

const ScenarioRoute = () => { const { runId, testSlug } = useParams(); return <ScenarioViewer key={`${runId}/${testSlug}`} /> }

const RunRoute = () => { const { runId } = useParams(); return <RunDetail key={runId} /> }
const ReportPages = () => {
  useViewScroll()
  return (
        <div data-report-view data-view-id="report-content" className="flex-1 min-h-0 overflow-auto">
          <Routes>
            <Route path="/" element={<RunsList />} />
            <Route path="/agents" element={<AgentRunsList />} />
            {!isStaticExport() && <Route path="/shared" element={<SharedReports />} />}
            <Route path="/change-sets" element={<ChangeSets />} />
            <Route path="/change-sets/:changeSetId" element={<ChangeSetDetail key="change-set" />} />
            <Route path="/concepts/:conceptId" element={<ConceptPage />} />
            <Route path="/agents/:runId" element={<AgentRunDetail />} />
            <Route path="/agents/:runId/:trialId" element={<AgentTrialViewer />} />
            <Route path="/:runId" element={<RunRoute />} />
            <Route path="/:runId/:testSlug" element={<ScenarioRoute />} />
          </Routes>
        </div>
  )
}

const App: React.FC = () => {
  return (
    <ReportRouter basename={isStaticExport() ? '/' : mountedBase() || '/'} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <div className="h-full flex flex-col">
        <ReportViewNavigation />
        <ReportTourNavigation />
        <AppHeader />
        <ReportPages />
      </div>
    </ReportRouter>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
