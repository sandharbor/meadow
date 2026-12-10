/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { existsSync } from 'node:fs';
import path from 'node:path';
import * as coreExports from './index.js';
import * as fixtureExports from '../specbench/specs/src/bundle-docs/index.js';
import { documentContributionIssues, type DocumentContribution } from './contributions.js';
import type { MeadowDocument } from './documents.js';
const { allBundleDocs } = fixtureExports;

/** The generic extension mount: a module exporting `documentContribution`. */
export const DOCUMENT_CONTRIBUTION_MODULE = 'meadow-extension/index.ts';

async function loadContribution(directory: string) {
  const file = path.join(directory, DOCUMENT_CONTRIBUTION_MODULE);
  if (!existsSync(file)) return { exports: {} as Record<string, unknown>, documents: {} as DocumentContribution };
  const exports = await import(`./${DOCUMENT_CONTRIBUTION_MODULE}`) as Record<string, unknown>;
  const issues = documentContributionIssues(exports.documentContribution);
  if (issues.length) throw new Error(`Invalid document contribution:\n- ${issues.join('\n- ')}`);
  const documents = exports.documentContribution as DocumentContribution;
  const misfiled = [
    ...(documents.designPressures ?? []).filter(document => document.documentKind !== 'design-pressure'),
    ...(documents.workflows ?? []).filter(document => document.documentKind !== 'workflow'),
    ...(documents.workflowSteps ?? []).filter(document => document.documentKind !== 'workflow-step'),
  ];
  if (misfiled.length) throw new Error(`Invalid document contribution: ${misfiled.map(document => document.id).join(', ')} listed under the wrong document kind.`);
  return { exports, documents };
}

/** Tooling only: one composition and validation path for reports and acceptance. */
export async function loadDocumentRegistry() {
  const contribution = await loadContribution(import.meta.dirname);
  const contributed = contribution.documents;
  const contributedConcepts = contributed.concepts ?? [];
  const concepts = [...coreExports.allCoreConcepts, ...contributedConcepts];
  const designPressures = [...coreExports.designPressures, ...(contributed.designPressures ?? [])];
  const workflows = [...coreExports.coreWorkflows, ...(contributed.workflows ?? [])];
  const workflowSteps = [...coreExports.coreWorkflowSteps, ...(contributed.workflowSteps ?? [])];
  coreExports.assertConceptRegistry(concepts, [...designPressures, ...workflows, ...workflowSteps]);
  const contributedDocuments: MeadowDocument[] = [
    ...contributedConcepts.map(coreExports.conceptDocument), ...(contributed.designPressures ?? []),
    ...(contributed.workflows ?? []), ...(contributed.workflowSteps ?? []),
  ];
  const contributedIds = contributedDocuments.map(document => document.id);
  const documents: MeadowDocument[] = [
    ...concepts.map(coreExports.conceptDocument), ...designPressures, ...workflows, ...workflowSteps,
    ...allBundleDocs.map(coreExports.fixtureDocument),
  ];
  coreExports.assertDocumentRegistry(documents, contributedIds);
  const exportNameToId = new Map<string, string>();
  for (const exports of [coreExports, contribution.exports, fixtureExports]) for (const [name, value] of Object.entries(exports)) {
    if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') exportNameToId.set(name, value.id);
  }
  return {
    concepts, documents, exportNameToId,
    acceptanceConcepts: [...coreExports.acceptanceConcepts, ...contributedConcepts],
    appAreas: coreExports.acceptanceAppAreaConcepts,
    contributedIds,
    pressureIds: designPressures.map(pressure => pressure.id) as readonly string[],
    workflowIds: workflows.map(workflow => workflow.id) as readonly string[],
    workflowStepIds: workflowSteps.map(step => step.id) as readonly string[],
    fixtureIds: allBundleDocs.map(fixture => fixture.id),
  };
}

export type DocumentRegistry = Awaited<ReturnType<typeof loadDocumentRegistry>>;
