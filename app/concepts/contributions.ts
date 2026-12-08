/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import type { DesignPressure } from './documents.js';
import type { AnyMeadowConcept } from './types.js';
import type { Workflow, WorkflowStep } from './workflows.js';

/**
 * Documents supplied by a mounted extension catalog. Each kind keeps its own
 * authoring schema and validation; the loader composes them with the base
 * catalog. Contributed documents may reference base documents, never the reverse.
 */
export interface DocumentContribution {
  readonly concepts?: readonly AnyMeadowConcept[];
  readonly designPressures?: readonly DesignPressure[];
  readonly workflows?: readonly Workflow[];
  readonly workflowSteps?: readonly WorkflowStep[];
}

const contributionKinds = ['concepts', 'designPressures', 'workflows', 'workflowSteps'] as const;

/** Reject an unrecognized contribution shape instead of silently ignoring documents. */
export function documentContributionIssues(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['The document contribution must be an object.'];
  return Object.entries(value).flatMap(([key, documents]) => !contributionKinds.includes(key as typeof contributionKinds[number])
    ? [`The document contribution has unsupported kind "${key}".`]
    : !Array.isArray(documents) ? [`The document contribution's ${key} must be a list.`] : []);
}
