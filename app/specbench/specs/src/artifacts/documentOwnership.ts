/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { realpathSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { DocumentRegistry } from '../../../../concepts/loadRegistry.js';
import { importedNames, resolveScenarioDocuments } from './scenarioDocuments.js';

/** Extension content is mounted beneath directories with this name. */
export const EXTENSION_MOUNT = 'meadow-extension';
const repositoryRoot = path.resolve(import.meta.dirname, '../../../../..');

/**
 * Whether a source file belongs to a mounted extension rather than to this
 * repository. Mounted files can appear inside the checkout as hardlinked
 * copies or symlinks, so containment of the visible path is not enough: a file
 * is contributed when it lies beneath an extension mount or resolves outside it.
 */
export function isContributedSource(file: string, root = repositoryRoot): boolean {
  const visible = path.relative(root, path.resolve(file));
  if (visible.split(path.sep).includes(EXTENSION_MOUNT)) return true;
  const real = path.relative(realpathSync(root), realpathSync(file));
  return real.startsWith('..') || path.isAbsolute(real) || real.split(path.sep).includes(EXTENSION_MOUNT);
}

type OwnershipRegistry = Pick<DocumentRegistry, 'contributedIds' | 'exportNameToId'> & Parameters<typeof resolveScenarioDocuments>[1];

/**
 * A scenario owned by this repository may reference only base documents:
 * through imports, linked prose, explicit associations, or step checks.
 * Contributed scenarios may reference either catalog.
 */
export function scenarioOwnershipIssues(source: string, registry: OwnershipRegistry): string[] {
  const contributed = new Set(registry.contributedIds);
  const file = ts.createSourceFile('scenario.ts', source, ts.ScriptTarget.Latest, true);
  const issues: string[] = [];
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)
      && statement.moduleSpecifier.text.split('/').includes(EXTENSION_MOUNT)) {
      issues.push(`imports ${statement.moduleSpecifier.text}, which is a mounted extension module.`);
    }
  }
  const referenced = new Set<string>();
  for (const name of importedNames(file).values()) {
    const id = registry.exportNameToId.get(name);
    if (id) referenced.add(id);
  }
  // Casts do not change the identity a literal names.
  const literal = (node: ts.Expression | undefined): string | undefined => {
    while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)
      || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
    return node && ts.isStringLiteralLike(node) ? node.text : undefined;
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['conceptLink', 'documentLink'].includes(node.expression.text)) {
      const id = literal(node.arguments[0]);
      if (id) referenced.add(id);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const resolved = resolveScenarioDocuments(source, registry);
  for (const id of [...resolved.conceptIds, ...resolved.appAreaDocIds, ...resolved.subAreaDocIds, ...(resolved.designPressureIds ?? []),
    ...(resolved.workflowStepChecks ?? []).flatMap(check => [check.stepId, check.workflowId])]) referenced.add(id);
  for (const id of referenced) if (contributed.has(id)) issues.push(`references contributed document "${id}".`);
  return issues;
}
