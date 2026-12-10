/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import { ReportLink as Link } from '../ReportLink.tsx';
import { useEffect, useState } from 'react';
import { renderConceptText, type DocumentText } from '../../../../../concepts/index.js';
import type { DeclaredScenarioDocuments } from '../../../../specs/src/artifacts/documentSnapshot.js';
import type { WorkflowStepCheck, WorkflowStepEvidence as Evidence } from '../../../../specs/src/artifacts/workflowStepChecks.js';
import { stepCheckStatus, stepCheckStatusColors, stepCheckStatusCounts, stepCheckStatusLabels, type StepCheckStatus } from '../workflowStepStatus.ts';

type RunScenario = {
  scenarioId?: string; slug: string; testName: string; nameText?: DocumentText; testBasename?: string; status: string;
  workflowStepChecks?: WorkflowStepCheck[]; workflowStepEvidence?: Evidence[];
};

export interface StepCheckRow {
  stepId: string;
  status: StepCheckStatus;
  line: number;
  endLine: number;
  scenario: { slug?: string; name: string; status?: string; testFile?: string };
}

export interface WorkflowStepEvidenceData {
  rows: StepCheckRow[];
  /** False when the run predates captured step associations. */
  captured: boolean;
  /** False when the run has no declared scenario index to show unrun declarations. */
  declaredIndex: boolean;
}

/** Declared step checks in this run, each with what this run's execution shows. */
export function useWorkflowStepEvidence(runId: string | undefined) {
  const [data, setData] = useState<WorkflowStepEvidenceData | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!runId) return;
    const controller = new window.AbortController();
    const get = (url: string) => fetch(url, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error('Could not load workflow step evidence.');
      return response.json();
    });
    setData(null); setError('');
    void Promise.all([get(`/api/runs/${encodeURIComponent(runId)}`), get(`/api/documents?run=${encodeURIComponent(runId)}`)]).then(([run, catalog]) => {
      const scenarios = run.scenarios as RunScenario[];
      const declared = catalog.scenarios as DeclaredScenarioDocuments[] | undefined;
      const rows: StepCheckRow[] = scenarios.flatMap(scenario => (scenario.workflowStepChecks ?? []).map(check => ({
        stepId: check.stepId, line: check.line, endLine: check.endLine, status: stepCheckStatus(check, scenario),
        scenario: { slug: scenario.slug, name: scenario.nameText ? renderConceptText(scenario.nameText) : scenario.testName, status: scenario.status },
      })));
      const ran = (example: DeclaredScenarioDocuments) => scenarios.some(scenario => example.scenarioId
        ? example.scenarioId === scenario.scenarioId
        : example.testFile.split('/').at(-1)?.replace(/\.spec\.ts$/, '') === scenario.testBasename);
      for (const example of declared ?? []) if (!ran(example)) for (const check of example.workflowStepChecks ?? []) rows.push({
        stepId: check.stepId, line: check.line, endLine: check.endLine, status: 'not-run',
        scenario: { name: example.testFile.split('/').at(-1) ?? example.testFile, testFile: example.testFile },
      });
      setData({ rows, captured: scenarios.some(scenario => scenario.workflowStepChecks !== undefined) || (declared ?? []).some(example => example.workflowStepChecks !== undefined), declaredIndex: declared !== undefined });
    }).catch(error => { if (!controller.signal.aborted) setError(String(error)); });
    return () => controller.abort();
  }, [runId]);
  return { data, error };
}

export function StepStatusBadge({ status, count }: { status: StepCheckStatus; count?: number }) {
  return <span data-step-status={status} className={`inline-flex items-center rounded-full border px-1.5 py-px text-[10px] font-medium ${stepCheckStatusColors[status]}`}>
    {count === undefined ? stepCheckStatusLabels[status] : `${count} ${stepCheckStatusLabels[status].toLowerCase()}`}
  </span>;
}

/** Compact per-step summary used in a workflow's ordered step list. */
export function StepEvidenceSummary({ rows }: { rows: readonly StepCheckRow[] }) {
  if (!rows.length) return <span className="text-[11px] text-neutral-500">No associated checks</span>;
  return <span className="inline-flex flex-wrap gap-1">{stepCheckStatusCounts(rows.map(row => row.status)).map(([status, count]) =>
    <StepStatusBadge key={status} status={status} count={count} />)}</span>;
}

/** The scenarios and exact checks associated with one step, with this run's result for each. */
export function StepEvidence({ runId, stepId, evidence }: { runId: string; stepId: string; evidence: ReturnType<typeof useWorkflowStepEvidence> }) {
  const { data, error } = evidence;
  const rows = data?.rows.filter(row => row.stepId === stepId) ?? [];
  return <section aria-label="Step evidence" className="my-4 border-t pt-3">
    <h2 className="font-semibold">Scenario checks ({rows.length})</h2>
    <p className="my-2 text-xs text-neutral-500">Each check below is declared to demonstrate this step. Only a passed check is evidence from this run; a declared check that was not reached proves nothing.</p>
    {error ? <p role="alert">{error}</p> : !data ? <p className="text-xs text-neutral-500">Loading step evidence…</p>
      : !data.captured ? <p className="text-xs text-neutral-500">This run captured no workflow step associations.</p>
      : rows.length === 0 ? <p className="text-xs">No scenario check demonstrates this step.</p>
      : <ul className="space-y-2">{rows.map(row => <li key={`${row.scenario.slug ?? row.scenario.testFile}:${row.line}`} className="flex flex-wrap items-baseline gap-2">
        <StepStatusBadge status={row.status} />
        {row.scenario.slug
          ? <Link className="text-brand-600 underline" to={`/${encodeURIComponent(runId)}/${encodeURIComponent(row.scenario.slug)}?tab=test-code&line=${row.line}`}>{row.scenario.name}</Link>
          : <span className="text-neutral-600">{row.scenario.name}</span>}
        <span className="text-xs text-neutral-500">{row.endLine > row.line ? `lines ${row.line}–${row.endLine}` : `line ${row.line}`}{row.scenario.status && row.scenario.status !== 'skipped' ? ` · scenario ${row.scenario.status}` : ''}</span>
      </li>)}</ul>}
    {data?.captured && !data.declaredIndex && <p className="mt-2 text-xs text-neutral-500">This run has no captured declaration index, so checks in scenarios it did not run are not listed.</p>}
  </section>;
}
