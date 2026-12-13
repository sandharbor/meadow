/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import type { DocumentSection, DocumentText, MeadowDocument } from './documents.js';

/**
 * How participants and state changes connect a starting situation to an
 * outcome. The workflow orders its steps by ID; each step's prose is defined
 * once, in its own document.
 */
export type Workflow<Id extends string = string, KnownId extends string = string> =
  MeadowDocument<Id, KnownId> & {
    readonly documentKind: 'workflow';
    readonly stepIds: readonly KnownId[];
  };

/** One individually addressable step, explicitly owned by one workflow. */
export type WorkflowStep<Id extends string = string, KnownId extends string = string> =
  MeadowDocument<Id, KnownId> & {
    readonly documentKind: 'workflow-step';
    readonly workflowId: KnownId;
  };

/** Workflow section identities, in reading order. Required sections are marked. */
export const workflowSections = [
  { id: 'purpose', heading: 'Purpose and boundaries', required: true },
  { id: 'trigger', heading: 'Trigger and inputs', required: true },
  { id: 'participants', heading: 'Participants', required: true },
  { id: 'outcomes', heading: 'Outcomes', required: true },
  { id: 'alternate-paths', heading: 'Alternate paths and recovery', required: false },
] as const;

/** Step section identities, in reading order. Required sections are marked. */
export const workflowStepSections = [
  { id: 'actor', heading: 'Who acts', required: true },
  { id: 'behavior', heading: 'What happens', required: true },
  { id: 'inputs', heading: 'Inputs', required: false },
  { id: 'outputs', heading: 'Outputs and state changes', required: false },
  { id: 'interruptions', heading: 'Delays, cancellation, and recovery', required: false },
] as const;

type SectionText<KnownId extends string> = DocumentText<KnownId> | readonly DocumentText<KnownId>[];
type SectionInput<Spec extends readonly { id: string; required: boolean }[], KnownId extends string> =
  { readonly [S in Spec[number] as S['required'] extends true ? S['id'] : never]: SectionText<KnownId> }
  & { readonly [S in Spec[number] as S['required'] extends true ? never : S['id']]?: SectionText<KnownId> };

function sections<KnownId extends string>(
  spec: readonly { id: string; heading: string }[], input: Readonly<Record<string, SectionText<KnownId> | undefined>>,
): DocumentSection<KnownId>[] {
  return spec.flatMap(({ id, heading }) => {
    const value = input[id];
    if (value === undefined) return [];
    const block = 'segments' in value
      ? { kind: 'paragraph' as const, text: value as DocumentText<KnownId> }
      : { kind: 'list' as const, items: value as readonly DocumentText<KnownId>[] };
    return [{ id, heading, blocks: [block] }];
  });
}

/**
 * Authoring helpers for a document catalog's known IDs. A paragraph section is
 * one text value; a list section is an array of text values.
 */
export function createWorkflowLanguage<KnownId extends string>() {
  function defineWorkflow<const Id extends KnownId>(workflow: {
    readonly id: Id; readonly name: string; readonly description: DocumentText<KnownId>;
    readonly semanticTitle?: DocumentText<KnownId>; readonly aliases?: readonly string[];
    readonly appAreaIds?: readonly KnownId[];
    readonly steps: readonly { readonly id: KnownId }[];
  } & SectionInput<typeof workflowSections, KnownId>): Workflow<Id, KnownId> {
    const { id, name, description, semanticTitle, aliases, appAreaIds, steps } = workflow;
    return {
      id, name, documentKind: 'workflow', description,
      ...(semanticTitle && { semanticTitle }), ...(aliases && { aliases }), ...(appAreaIds && { appAreaIds }),
      stepIds: steps.map(step => step.id),
      sections: sections(workflowSections, workflow as unknown as Record<string, SectionText<KnownId>>),
    };
  }

  function defineWorkflowStep<const Id extends KnownId>(step: {
    readonly id: Id; readonly name: string; readonly workflowId: KnownId; readonly description: DocumentText<KnownId>;
    readonly semanticTitle?: DocumentText<KnownId>; readonly aliases?: readonly string[];
    readonly appAreaIds?: readonly KnownId[];
  } & SectionInput<typeof workflowStepSections, KnownId>): WorkflowStep<Id, KnownId> {
    const { id, name, workflowId, description, semanticTitle, aliases, appAreaIds } = step;
    return {
      id, name, documentKind: 'workflow-step', workflowId, description,
      ...(semanticTitle && { semanticTitle }), ...(aliases && { aliases }), ...(appAreaIds && { appAreaIds }),
      sections: sections(workflowStepSections, step as unknown as Record<string, SectionText<KnownId>>),
    };
  }

  return { defineWorkflow, defineWorkflowStep };
}

/** Structural workflow checks shared by every catalog, including captured ones. */
export function validateWorkflowStructure(documents: readonly MeadowDocument[]): string[] {
  const errors: string[] = [];
  const byId = new Map(documents.filter(Boolean).map(document => [document.id, document]));
  for (const document of documents) {
    if (!document?.id) continue;
    if (document.documentKind !== 'workflow' && document.stepIds !== undefined) {
      errors.push(`Document "${document.id}" lists steps but is not a workflow.`);
    }
    if (document.documentKind !== 'workflow-step' && document.workflowId !== undefined) {
      errors.push(`Document "${document.id}" names a workflow but is not a workflow step.`);
    }
    if (document.documentKind === 'workflow') {
      const stepIds = document.stepIds;
      if (!Array.isArray(stepIds) || !stepIds.length) { errors.push(`Workflow "${document.id}" has no steps.`); continue; }
      if (new Set(stepIds).size !== stepIds.length) errors.push(`Workflow "${document.id}" lists a step more than once.`);
      for (const stepId of stepIds) {
        const step = byId.get(stepId);
        if (!step) errors.push(`Workflow "${document.id}" lists unknown step "${stepId}".`);
        else if (step.documentKind !== 'workflow-step') errors.push(`Workflow "${document.id}" lists "${stepId}", which is not a workflow step.`);
        else if (step.workflowId !== document.id) errors.push(`Workflow "${document.id}" lists step "${stepId}", which belongs to "${step.workflowId}".`);
      }
    }
    if (document.documentKind === 'workflow-step') {
      const workflow = typeof document.workflowId === 'string' ? byId.get(document.workflowId) : undefined;
      if (!workflow || workflow.documentKind !== 'workflow') errors.push(`Workflow step "${document.id}" has unknown workflow "${document.workflowId}".`);
      else if (!workflow.stepIds?.includes(document.id)) errors.push(`Workflow step "${document.id}" is not listed by its workflow "${workflow.id}".`);
    }
  }
  return errors;
}

/** The ordered step documents of a workflow in the given catalog. */
export function workflowStepDocuments<Doc extends { id: string }>(
  workflow: Pick<MeadowDocument, 'stepIds'>, documents: readonly Doc[],
): Doc[] {
  return (workflow.stepIds ?? []).flatMap(id => documents.find(document => document.id === id) ?? []);
}

/** A step's position within its owning workflow, for navigation in both directions. */
export function workflowStepPosition(step: MeadowDocument, documents: readonly MeadowDocument[]) {
  const workflow = step.workflowId ? documents.find(document => document.id === step.workflowId) : undefined;
  if (!workflow) return undefined;
  const steps = workflowStepDocuments(workflow, documents);
  const index = steps.findIndex(candidate => candidate.id === step.id);
  if (index < 0) return undefined;
  const reference = (document: MeadowDocument | undefined) => document && { id: document.id, name: document.name };
  return { workflow: { id: workflow.id, name: workflow.name }, number: index + 1, total: steps.length,
    previous: reference(steps[index - 1]), next: reference(steps[index + 1]) };
}
