/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import type { ConceptText } from '../../../../concepts/types.js';
import { renderConceptText } from '../../../../concepts/types.js';
import type { ScenarioSection } from '../../../../concepts/acceptance.js';
import { specFiles } from './documentSnapshot.js';

import { REVIEW_SNAPSHOT_FILE, REVIEW_SNAPSHOT_VERSION } from './reviewSnapshotFormat.js';
export { REVIEW_SNAPSHOT_FILE, REVIEW_SNAPSHOT_VERSION } from './reviewSnapshotFormat.js';

/**
 * The review snapshot records every declared scenario's complete authored
 * specification at run start, whether or not this run executes it. It sits
 * beside documents.json: that catalog captures documents and scenario
 * associations; this file captures the reader-facing scenario specification a
 * Change Set compares. Both are written once and never rewritten.
 */
export interface StaticCheckpoint { line: number; message: string; text?: ConceptText }
export interface DeclaredScenarioReview {
  /** Path relative to the declared tests directory. Navigation only, never identity. */
  testFile: string;
  scenarioId?: string;
  /** Playwright's plain-text title and the artifact directory slug derived from it. */
  testName: string;
  slug: string;
  nameText?: ConceptText;
  description: string;
  descriptionText?: ConceptText;
  sections?: ScenarioSection[];
  checkpoints: StaticCheckpoint[];
  /** The complete captured spec source. */
  source: string;
  /** Linked prose whose target could not be resolved statically. */
  unresolvedLinks?: string[];
}
export interface ReviewSnapshot {
  version: typeof REVIEW_SNAPSHOT_VERSION;
  capturedAt: string;
  /** Relationship: captured at the same run start as documents.json, from the same declared suite. */
  documentCatalog: 'documents.json';
  scenarios: DeclaredScenarioReview[];
}

/** The artifact directory slug for a scenario title; matches the reporter's directory naming. */
export function scenarioSlug(title: string): string {
  return title.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
}

function conceptImports(file: ts.SourceFile): Map<string, string> {
  const imports = new Map<string, string>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const entry of bindings.elements) {
      if (!entry.isTypeOnly) imports.set(entry.name.text, entry.propertyName?.text ?? entry.name.text);
    }
  }
  return imports;
}

/**
 * Evaluate `conceptText` literal prose without running the spec. The segment
 * encoding matches the runtime builder exactly, so captured and executed
 * prose compare equal.
 */
export function staticConceptText(node: ts.Node | undefined, imports: ReadonlyMap<string, string>, exportNameToId: ReadonlyMap<string, string>, unresolved: string[] = []): ConceptText | undefined {
  if (!node || !ts.isTaggedTemplateExpression(node) || !ts.isIdentifier(node.tag) || (imports.get(node.tag.text) ?? node.tag.text) !== 'conceptText') return undefined;
  const segments: ConceptText['segments'][number][] = [];
  const pushText = (text: string) => { if (text) segments.push({ kind: 'text', text }); };
  const template = node.template;
  if (ts.isNoSubstitutionTemplateLiteral(template)) { pushText(template.text); return { segments }; }
  pushText(template.head.text);
  for (const span of template.templateSpans) {
    const call = span.expression;
    if (ts.isCallExpression(call) && ts.isIdentifier(call.expression) && (imports.get(call.expression.text) ?? call.expression.text) === 'conceptLink') {
      const [target, label] = call.arguments;
      let conceptId: string | undefined;
      if (target && ts.isStringLiteralLike(target)) conceptId = target.text;
      else if (target && ts.isPropertyAccessExpression(target) && target.name.text === 'id' && ts.isIdentifier(target.expression)) {
        conceptId = exportNameToId.get(imports.get(target.expression.text) ?? target.expression.text);
      }
      const text = target?.getText() ?? '';
      if (!conceptId) unresolved.push(text);
      segments.push({ kind: 'concept-link', conceptId: conceptId ?? text, label: label && ts.isStringLiteralLike(label) ? label.text : label?.getText() ?? '' });
    } else {
      unresolved.push(call.getText());
      segments.push({ kind: 'text', text: `\${${call.getText()}}` });
    }
    pushText(span.literal.text);
  }
  return { segments };
}

/** Read one spec file's declared scenarios from its source alone. */
export function declaredScenarioReviews(source: string, testFile: string, exportNameToId: ReadonlyMap<string, string>): DeclaredScenarioReview[] {
  const file = ts.createSourceFile('scenario.ts', source, ts.ScriptTarget.Latest, true);
  const imports = conceptImports(file);
  const declarations = new Map<string, ts.Expression>();
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer) declarations.set(declaration.name.text, declaration.initializer);
    }
  }
  const helperArgument = (variable: string, helper: string) => {
    const call = declarations.get(variable);
    return call && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && (imports.get(call.expression.text) ?? call.expression.text) === helper ? call.arguments[0] : undefined;
  };
  const line = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const scenarios: DeclaredScenarioReview[] = [];
  const checkpoints: StaticCheckpoint[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['checkpoint', 'snapshot'].includes(node.expression.text) && node.arguments[0]) {
      const argument = node.arguments[0];
      const text = staticConceptText(argument, imports, exportNameToId);
      const message = text ? renderConceptText(text) : ts.isStringLiteralLike(argument) ? argument.text : undefined;
      if (message !== undefined) checkpoints.push({ line: line(node), message, ...(text ? { text } : {}) });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const testCalls: ts.CallExpression[] = [];
  const findTests = (node: ts.Node) => {
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'test') testCalls.push(node.expression);
    else ts.forEachChild(node, findTests);
  };
  findTests(file);
  for (const call of testCalls) {
    const unresolved: string[] = [];
    const [title, options] = call.arguments;
    let nameText: ConceptText | undefined;
    let testName = '';
    if (title && ts.isPropertyAccessExpression(title) && ts.isIdentifier(title.expression) && title.name.text === 'name') {
      nameText = staticConceptText(helperArgument(title.expression.text, 'linkedScenarioName'), imports, exportNameToId, unresolved);
      testName = nameText ? renderConceptText(nameText) : title.getText(file);
    } else if (title && ts.isStringLiteralLike(title)) testName = title.text;
    else testName = title?.getText(file) ?? '';
    let scenarioId: string | undefined;
    let descriptionText: ConceptText | undefined;
    const inspectOption = (node: ts.Node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const field = (name: string) => node.properties.find((property): property is ts.PropertyAssignment => ts.isPropertyAssignment(property) && property.name.getText(file) === name)?.initializer;
        const type = field('type'), description = field('description');
        if (type && ts.isStringLiteralLike(type) && type.text === 'scenario-id' && description && ts.isStringLiteralLike(description)) scenarioId = description.text;
      }
      if (ts.isPropertyAccessExpression(node) && node.name.text === 'annotation' && ts.isIdentifier(node.expression)) {
        descriptionText ??= staticConceptText(helperArgument(node.expression.text, 'linkedScenarioDescription'), imports, exportNameToId, unresolved);
      }
      ts.forEachChild(node, inspectOption);
    };
    if (options && call.arguments.length > 2) inspectOption(options);
    let description = descriptionText ? renderConceptText(descriptionText) : '';
    if (!descriptionText) {
      const comment = ts.getLeadingCommentRanges(source, call.parent.getFullStart())?.at(-1);
      if (comment?.kind === ts.SyntaxKind.MultiLineCommentTrivia && !source.slice(comment.end, call.parent.getStart(file)).trim()) {
        description = source.slice(comment.pos + 2, comment.end - 2).split(/\r?\n/).map(text => text.replace(/^\s*\* ?/, '').trimEnd()).join('\n').trim();
      }
    }
    let sections: ScenarioSection[] | undefined;
    const declared = helperArgument('sections', 'scenarioSections');
    if (declared && ts.isObjectLiteralExpression(declared)) {
      sections = declared.properties.flatMap(property => {
        if (!ts.isPropertyAssignment(property) || !ts.isObjectLiteralExpression(property.initializer)) return [];
        const field = (name: string) => (property.initializer as ts.ObjectLiteralExpression).properties.find((entry): entry is ts.PropertyAssignment => ts.isPropertyAssignment(entry) && entry.name.getText(file) === name)?.initializer;
        const type = field('type');
        const text = staticConceptText(field('text'), imports, exportNameToId, unresolved);
        if (!text || !type || !ts.isStringLiteralLike(type) || !['setup', 'test'].includes(type.text)) return [];
        return [{ id: property.name.getText(file).replace(/^['"]|['"]$/g, ''), type: type.text as ScenarioSection['type'], text }];
      });
    }
    scenarios.push({ testFile, ...(scenarioId ? { scenarioId } : {}), testName, slug: scenarioSlug(testName), ...(nameText ? { nameText } : {}), description,
      ...(descriptionText ? { descriptionText } : {}), ...(sections ? { sections } : {}), checkpoints, source,
      ...(unresolved.length ? { unresolvedLinks: [...new Set(unresolved)] } : {}) });
  }
  return scenarios;
}

/** Capture the entire declared suite at run start. Never rewrite an existing capture. */
export function captureReviewSnapshot(directory: string, exportNameToId: ReadonlyMap<string, string>, testsDirectory: string): ReviewSnapshot {
  const existing = readReviewSnapshot(directory);
  if (existing) return existing;
  const snapshot: ReviewSnapshot = {
    version: REVIEW_SNAPSHOT_VERSION, capturedAt: new Date().toISOString(), documentCatalog: 'documents.json',
    scenarios: specFiles(testsDirectory).sort().flatMap(file => declaredScenarioReviews(readFileSync(file, 'utf8'), path.relative(testsDirectory, file), exportNameToId)),
  };
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, REVIEW_SNAPSHOT_FILE), JSON.stringify(snapshot), { flag: 'wx' });
  return snapshot;
}

/** Undefined for runs captured before review snapshots; a corrupt capture throws. */
export function readReviewSnapshot(directory: string): ReviewSnapshot | undefined {
  const file = path.join(directory, REVIEW_SNAPSHOT_FILE);
  if (!existsSync(file)) return undefined;
  let snapshot: ReviewSnapshot;
  try { snapshot = JSON.parse(readFileSync(file, 'utf8')) as ReviewSnapshot; } catch { throw new Error('The captured review snapshot is not valid JSON.'); }
  if (snapshot.version !== REVIEW_SNAPSHOT_VERSION) throw new Error(`Unsupported review snapshot version ${String(snapshot.version)}.`);
  if (!Array.isArray(snapshot.scenarios) || snapshot.scenarios.some(scenario => !scenario || typeof scenario.source !== 'string'
    || typeof scenario.testName !== 'string' || typeof scenario.testFile !== 'string' || !Array.isArray(scenario.checkpoints))) {
    throw new Error('Invalid captured review snapshot.');
  }
  return snapshot;
}
