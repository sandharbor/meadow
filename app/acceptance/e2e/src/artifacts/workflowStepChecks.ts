/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import ts from 'typescript';

/** The scenario helper that associates a check with the workflow step it demonstrates. */
export const DEMONSTRATE_STEP = 'demonstrateStep';
export const WORKFLOW_STEP_EVIDENCE_FILE = 'workflow-step-evidence.json';

/** A declared association between one check location and one workflow step. */
export interface WorkflowStepCheck {
  stepId: string;
  workflowId: string;
  /** One-based lines of the demonstrateStep call in the captured scenario source. */
  line: number;
  endLine: number;
}

/**
 * Execution of a declared check. A declaration without evidence was not reached;
 * only `passed` means the associated check succeeded in this run.
 */
export interface WorkflowStepEvidence {
  stepId: string;
  line: number;
  status: 'passed' | 'failed';
}

export interface DemonstrateStepCall {
  /** The imported binding passed as the step, resolved by the caller. */
  importedName: string;
  line: number;
  endLine: number;
}

/** Locate every demonstrateStep call; the step argument must be an imported binding. */
export function demonstrateStepCalls(file: ts.SourceFile, imports: ReadonlyMap<string, string>): DemonstrateStepCall[] {
  const calls: DemonstrateStepCall[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === DEMONSTRATE_STEP) {
      const [step, check] = node.arguments;
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      if (node.arguments.length !== 2 || !step || !ts.isIdentifier(step) || !imports.has(step.text)
        || !check || !(ts.isArrowFunction(check) || ts.isFunctionExpression(check))) {
        throw new Error(`${DEMONSTRATE_STEP} at line ${line} requires an imported workflow step and a check callback.`);
      }
      calls.push({ importedName: imports.get(step.text)!, line, endLine: file.getLineAndCharacterOfPosition(node.getEnd()).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return calls;
}

/**
 * Runtime recorder. The call location comes from the scenario file's stack frame,
 * matching the statically captured declaration at the same line.
 */
export class WorkflowStepRecorder {
  readonly evidence: WorkflowStepEvidence[] = [];
  private readonly lines: ReadonlySet<number>;

  constructor(private readonly file: string, source: string, private readonly onRecord: (evidence: readonly WorkflowStepEvidence[]) => void) {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const lines = new Set<number>();
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === DEMONSTRATE_STEP) {
        lines.add(ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
    this.lines = lines;
  }

  run = async <T>(step: { readonly id: string; readonly documentKind?: string }, check: () => T | Promise<T>): Promise<T> => {
    if (step?.documentKind !== 'workflow-step') throw new Error(`${DEMONSTRATE_STEP} requires a workflow step document.`);
    const frame = new Error().stack?.split('\n').find(entry => entry.includes(`${this.file}:`));
    const position = frame?.slice(frame.indexOf(`${this.file}:`) + this.file.length + 1).match(/^(\d+):/);
    const line = position ? Number(position[1]) : NaN;
    if (!this.lines.has(line)) throw new Error(`Call ${DEMONSTRATE_STEP} directly in the scenario file so its check location can be captured.`);
    try {
      const result = await check();
      this.record({ stepId: step.id, line, status: 'passed' });
      return result;
    } catch (error) {
      this.record({ stepId: step.id, line, status: 'failed' });
      throw error;
    }
  };

  private record(entry: WorkflowStepEvidence) {
    this.evidence.push(entry);
    this.onRecord(this.evidence);
  }
}

/**
 * Run each check as a source command as well, so ticks captured while it runs
 * name the demonstrateStep location rather than the previous command.
 */
export function demonstrateStepAsCommand(recorder: WorkflowStepRecorder, sourceCommand: <T>(action: () => T | Promise<T>) => Promise<T>) {
  return <T>(step: { readonly id: string; readonly documentKind?: string }, check: () => T | Promise<T>) => recorder.run(step, () => sourceCommand(check));
}

export function isWorkflowStepEvidence(value: unknown): value is WorkflowStepEvidence[] {
  return Array.isArray(value) && value.every(entry => entry && typeof entry.stepId === 'string'
    && Number.isInteger(entry.line) && (entry.status === 'passed' || entry.status === 'failed'));
}
