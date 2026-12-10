/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import type { WorkflowStepCheck, WorkflowStepEvidence } from '../../../specs/src/artifacts/workflowStepChecks.js';

/**
 * What one run says about one declared check. Only `passed` means the check
 * succeeded; a declaration is never evidence by itself.
 */
export type StepCheckStatus = 'passed' | 'failed' | 'not-reached' | 'scenario-skipped' | 'no-evidence' | 'not-run';

export const stepCheckStatusLabels: Record<StepCheckStatus, string> = {
  passed: 'Passed',
  failed: 'Failed',
  'not-reached': 'Not reached',
  'scenario-skipped': 'Scenario skipped',
  'no-evidence': 'No execution evidence captured',
  'not-run': 'Not run in this run',
};

export const stepCheckStatusColors: Record<StepCheckStatus, string> = {
  passed: 'border-emerald-500 bg-emerald-50 text-emerald-800',
  failed: 'border-red-500 bg-red-50 text-red-800',
  'not-reached': 'border-neutral-400 bg-white text-neutral-600',
  'scenario-skipped': 'border-neutral-300 bg-neutral-50 text-neutral-500',
  'no-evidence': 'border-amber-400 bg-amber-50 text-amber-800',
  'not-run': 'border-neutral-300 bg-neutral-50 text-neutral-500',
};

export interface StepScenarioResult {
  status: string;
  workflowStepEvidence?: readonly WorkflowStepEvidence[];
}

export function stepCheckStatus(check: Pick<WorkflowStepCheck, 'stepId' | 'line'>, scenario: StepScenarioResult): StepCheckStatus {
  if (scenario.status === 'skipped') return 'scenario-skipped';
  if (!Array.isArray(scenario.workflowStepEvidence)) return 'no-evidence';
  const runs = scenario.workflowStepEvidence.filter(entry => entry.stepId === check.stepId && entry.line === check.line);
  if (runs.some(entry => entry.status === 'failed')) return 'failed';
  return runs.length ? 'passed' : 'not-reached';
}

/** Count statuses, leaving every status that did not occur out. */
export function stepCheckStatusCounts(statuses: readonly StepCheckStatus[]): [StepCheckStatus, number][] {
  const order = Object.keys(stepCheckStatusLabels) as StepCheckStatus[];
  return order.map(status => [status, statuses.filter(value => value === status).length] as [StepCheckStatus, number]).filter(([, count]) => count > 0);
}
