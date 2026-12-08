/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { conceptDocument, documentReferences, relatedDocumentIds, validateDocumentOwnership, validateDocuments, type MeadowDocument } from '../../../../concepts/documents.js';
import { allCoreConcepts, designPressures, createWorkflowLanguage, documentContributionIssues, sensitive, validateWorkflowStructure, workflowStepPosition } from '../../../../concepts/index.js';
import { loadDocumentRegistry } from '../../../../concepts/loadRegistry.js';
import { scenarioDocumentMembership } from '../../../../concepts/scenarioMembership.js';
import { resolveScenarioDocuments } from '../../src/artifacts/scenarioDocuments.js';
import { isContributedSource, scenarioOwnershipIssues } from '../../src/artifacts/documentOwnership.js';
import { demonstrateStepCalls, isWorkflowStepEvidence, WorkflowStepRecorder, type WorkflowStepEvidence } from '../../src/artifacts/workflowStepChecks.js';
import { importedNames } from '../../src/artifacts/scenarioDocuments.js';
import { createConceptLanguage, type ConceptText } from '../../../../concepts/types.js';

const registry = await loadDocumentRegistry();
const { defineWorkflow, defineWorkflowStep } = createWorkflowLanguage<string>();
const { conceptLink: link, conceptText } = createConceptLanguage<string>();
const text = (value: string): ConceptText => ({ segments: [{ kind: 'text', text: value }] });

function demoWorkflow(prefix = 'demo') {
  const first = defineWorkflowStep({ id: `${prefix}/first`, name: 'First', workflowId: prefix, description: text('Begin.'), actor: text('The author.'), behavior: text('Starts.') });
  const second = defineWorkflowStep({ id: `${prefix}/second`, name: 'Second', workflowId: prefix, description: text('Finish.'), actor: text('The service.'), behavior: [text('Ends.'), text('Records.')] });
  const workflow = defineWorkflow({ id: prefix, name: 'Demo workflow', description: text('A demo.'), purpose: text('Show steps.'), trigger: text('A request.'),
    participants: text('The author and the service.'), outcomes: text('Done.'), steps: [first, second] });
  return { workflow, first, second };
}

test('workflows order explicit step documents and each step names its one workflow', () => {
  const { workflow, first, second } = demoWorkflow();
  assert.deepEqual(workflow.stepIds, [first.id, second.id]);
  assert.equal(workflow.documentKind, 'workflow');
  assert.equal(second.documentKind, 'workflow-step');
  assert.deepEqual(workflow.sections.map(section => section.id), ['purpose', 'trigger', 'participants', 'outcomes']);
  assert.equal(second.sections.find(section => section.id === 'behavior')?.blocks[0]?.kind, 'list');
  assert.deepEqual(validateWorkflowStructure([workflow, first, second]), []);
  assert.deepEqual(workflowStepPosition(second, [workflow, first, second]), {
    workflow: { id: workflow.id, name: workflow.name }, number: 2, total: 2, previous: { id: first.id, name: first.name }, next: undefined });
  const references = documentReferences(workflow).filter(reference => reference.via === 'stepIds').map(reference => reference.id);
  assert.deepEqual(references, [first.id, second.id]);
  assert.ok(relatedDocumentIds(first, [workflow, first, second]).includes(workflow.id));
});

test('workflow structure errors name missing, duplicated, foreign, and unlisted steps', () => {
  const { workflow, first, second } = demoWorkflow();
  const other = demoWorkflow('other');
  const issues = (documents: MeadowDocument[]) => validateWorkflowStructure(documents).join('\n');
  assert.match(issues([{ ...workflow, stepIds: [] }, first, second]), /has no steps/);
  assert.match(issues([{ ...workflow, stepIds: [first.id, first.id, second.id] }, first, second]), /more than once/);
  assert.match(issues([{ ...workflow, stepIds: [first.id, 'demo/missing'] }, first, second]), /unknown/);
  assert.match(issues([{ ...workflow, stepIds: [first.id, second.id, other.first.id] }, first, second, ...Object.values(other)]), /which belongs to "other"/);
  assert.match(issues([workflow, first, second, { ...other.first, id: 'demo/orphan', workflowId: workflow.id }, other.workflow, other.second]), /is not listed by its workflow "demo"/);
  assert.match(issues([workflow, first, second, { ...conceptDocument(sensitive), stepIds: [first.id] }]), /lists steps but is not a workflow/);
  // Workflow documents also pass the general section and link validation.
  const documents = [...allCoreConcepts.map(conceptDocument), ...designPressures, workflow, first, second];
  assert.deepEqual(validateDocuments(documents), []);
});

test('ownership is one-way: base documents may not reference contributed documents by any relation', () => {
  const { workflow, first, second } = demoWorkflow();
  const base = conceptDocument(sensitive);
  const contributedStepIds = [workflow.id, first.id, second.id];
  // Contributed documents may reference base documents.
  const referencing = { ...first, description: conceptText`Uses ${link(base.id, 'sensitive')}.` } as MeadowDocument;
  assert.deepEqual(validateDocumentOwnership([base, workflow, referencing, second], contributedStepIds), []);
  // A base document referencing a contributed one fails, whether through prose or structure.
  const baseLinking = { ...base, description: conceptText`See ${link(workflow.id, 'the workflow')}.` } as MeadowDocument;
  assert.match(validateDocumentOwnership([baseLinking, workflow, first, second], contributedStepIds).join('\n'), /base documents may reference only base documents/);
  // The same base workflow would be fine when it and its steps are all base documents.
  assert.deepEqual(validateDocumentOwnership([base, workflow, first, second], []), []);
  assert.match(validateDocumentOwnership([base, workflow, first, second], [second.id]).join('\n'), /"demo" references contributed document "demo\/second" in stepIds/);
});

test('contributions accept every document kind and reject unknown shapes', () => {
  assert.deepEqual(documentContributionIssues({ concepts: [], designPressures: [], workflows: [], workflowSteps: [] }), []);
  assert.ok(documentContributionIssues({ fixtures: [] }).some(issue => issue.includes('fixtures')));
  assert.ok(documentContributionIssues({ workflows: {} }).length > 0);
  assert.ok(documentContributionIssues(undefined).length > 0);
});

test('step checks are captured statically from imported steps, including multi-line checks', () => {
  const source = [
    "import { demoStep } from '../../../concepts/index.js';",
    'await demonstrateStep(demoStep, () => tab.expectReady());',
    'await demonstrateStep(demoStep, async () => {',
    '  await tab.expectDone();',
    '});',
  ].join('\n');
  const file = ts.createSourceFile('scenario.ts', source, ts.ScriptTarget.Latest, true);
  assert.deepEqual(demonstrateStepCalls(file, importedNames(file)), [
    { importedName: 'demoStep', line: 2, endLine: 2 }, { importedName: 'demoStep', line: 3, endLine: 5 }]);
  for (const call of ['demonstrateStep(localStep, () => check())', 'demonstrateStep(demoStep, check)', 'demonstrateStep(demoStep)']) {
    const invalid = ts.createSourceFile('scenario.ts', `import { demoStep } from '../concepts/index.js';\n${call};`, ts.ScriptTarget.Latest, true);
    assert.throws(() => demonstrateStepCalls(invalid, importedNames(invalid)), /requires an imported workflow step and a check callback/);
  }
  const { workflow, first } = demoWorkflow();
  const withStep = { ...registry, documents: [...registry.documents, workflow, first],
    exportNameToId: new Map([...registry.exportNameToId, ['demoStep', first.id], ['demoWorkflow', workflow.id]]) };
  assert.deepEqual(resolveScenarioDocuments(source, withStep).workflowStepChecks, [
    { stepId: first.id, workflowId: workflow.id, line: 2, endLine: 2 }, { stepId: first.id, workflowId: workflow.id, line: 3, endLine: 5 }]);
  assert.throws(() => resolveScenarioDocuments(source.replaceAll('demoStep', 'demoWorkflow'), withStep), /demoWorkflow is not a workflow step/);
  assert.deepEqual(scenarioDocumentMembership({ workflowStepChecks: [{ stepId: first.id, workflowId: workflow.id }] }, []).sort(), [workflow.id, first.id].sort());
});

test('runtime evidence records pass and fail at the declared line, and only for direct calls', async t => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'workflow-step-recorder-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'scenario.ts');
  const source = [
    'export async function scenario(demonstrateStep: Function, step: unknown, helper: (run: Function) => Promise<unknown>) {',
    '  await demonstrateStep(step, () => "ok");',
    '  await demonstrateStep(step, () => { throw new Error("check failed"); }).catch(() => undefined);',
    '  await helper(demonstrateStep);',
    '}',
  ].join('\n');
  writeFileSync(file, source);
  const written: WorkflowStepEvidence[][] = [];
  const recorder = new WorkflowStepRecorder(file, source, evidence => written.push([...evidence]));
  const { scenario } = await import(pathToFileURL(file).href) as { scenario: (run: unknown, step: unknown, helper: unknown) => Promise<void> };
  const step = { id: 'demo/first', documentKind: 'workflow-step' };
  await assert.rejects(scenario(recorder.run, step, (run: (step: unknown, check: () => unknown) => Promise<unknown>) => run(step, () => 'indirect')),
    /Call demonstrateStep directly in the scenario file/);
  assert.deepEqual(recorder.evidence, [{ stepId: 'demo/first', line: 2, status: 'passed' }, { stepId: 'demo/first', line: 3, status: 'failed' }]);
  assert.equal(written.length, 2);
  assert.ok(isWorkflowStepEvidence(recorder.evidence));
  assert.equal(isWorkflowStepEvidence([{ stepId: 'x', line: 1, status: 'verified' }]), false);
  await assert.rejects(recorder.run({ id: 'concept' }, () => 1), /requires a workflow step document/);
});

test('scenario ownership follows source location and resolved identity, not visible paths alone', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'document-ownership-'));
  const outside = mkdtempSync(path.join(os.tmpdir(), 'document-ownership-outside-'));
  t.after(() => { rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); });
  const file = (relative: string) => { const target = path.join(root, relative); mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, ''); return target; };
  assert.equal(isContributedSource(file('tests/base.spec.ts'), root), false);
  assert.equal(isContributedSource(file('tests/meadow-extension/mounted.spec.ts'), root), true);
  writeFileSync(path.join(outside, 'linked.spec.ts'), '');
  symlinkSync(path.join(outside, 'linked.spec.ts'), path.join(root, 'tests/linked.spec.ts'));
  assert.equal(isContributedSource(path.join(root, 'tests/linked.spec.ts'), root), true);
  // A hardlinked copy has no outside realpath, so the mount location decides.
  linkSync(path.join(outside, 'linked.spec.ts'), path.join(root, 'tests/meadow-extension/hardlinked.spec.ts'));
  assert.equal(isContributedSource(path.join(root, 'tests/meadow-extension/hardlinked.spec.ts'), root), true);

  // Treat a base concept as contributed to exercise every reference path without a mounted extension.
  const asContributed = { ...registry, contributedIds: [sensitive.id] };
  const clean = "import { hooks } from '../../../concepts/index.js';\nconst x = hooks;";
  assert.deepEqual(scenarioOwnershipIssues(clean, asContributed), []);
  assert.match(scenarioOwnershipIssues("import { sensitive } from '../../../concepts/index.js';", asContributed).join('\n'), /references contributed document "sensitive"/);
  for (const argument of [`'${sensitive.id}'`, `'${sensitive.id}' as never`, `('${sensitive.id}' satisfies string)`, `\`${sensitive.id}\``]) {
    assert.match(scenarioOwnershipIssues(`const t = documentLink(${argument}, 'Sensitive');`, asContributed).join('\n'), /references contributed document/, argument);
  }
  assert.match(scenarioOwnershipIssues("import { anything } from '../../../concepts/meadow-extension/index.js';", registry).join('\n'), /mounted extension module/);
});
