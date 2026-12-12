/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { isFeatureFlag, type FeatureFlagOverrides } from '../../../../contracts/types/shared/app-shell/featureFlags.js';
import ts from "typescript";
import { isBundleMode, type BundleMode } from "../run/bundleMode.js";
import { isExecutionSurface, type ExecutionSurface } from "../run/executionSurface.js";

/** Literal, file-level options remain reviewable when a skipped test runs no fixtures. */
export function declaredScenarioOptions(source: string): {
  featureFlags?: FeatureFlagOverrides;
  bundleMode?: BundleMode;
  /** Every declared starting shape, in declaration order; `bundleMode` is the first. */
  bundleModes?: BundleMode[];
  executionSurface?: ExecutionSurface;
  executionSurfaces?: ExecutionSurface[];
} {
  const options: ReturnType<typeof declaredScenarioOptions> = {};
  const file = ts.createSourceFile("scenario.ts", source, ts.ScriptTarget.Latest, true);
  for (const statement of file.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue;
    const call = statement.expression;
    const target = call.expression;
    if (!ts.isPropertyAccessExpression(target) || !ts.isIdentifier(target.expression)
      || target.expression.text !== "test" || target.name.text !== "use") continue;
    const argument = call.arguments[0];
    if (!argument || !ts.isObjectLiteralExpression(argument)) continue;
    for (const property of argument.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const name = property.name;
      if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) continue;
      const value = property.initializer;
      if (name.text === "bundleMode" && ts.isStringLiteral(value) && isBundleMode(value.text)) {
        options.bundleMode = value.text;
        options.bundleModes = [value.text];
      }
      const list = ts.isAsExpression(value) ? value.expression : value;
      if (name.text === "featureFlags" && ts.isObjectLiteralExpression(list)) {
        const flags: FeatureFlagOverrides = {};
        for (const entry of list.properties) {
          if (!ts.isPropertyAssignment(entry) || !(ts.isIdentifier(entry.name) || ts.isStringLiteral(entry.name))) continue;
          const key = entry.name.text;
          const kind = entry.initializer.kind;
          if (isFeatureFlag(key) && (kind === ts.SyntaxKind.TrueKeyword || kind === ts.SyntaxKind.FalseKeyword)) {
            flags[key] = kind === ts.SyntaxKind.TrueKeyword;
          }
        }
        if (Object.keys(flags).length) options.featureFlags = flags;
      }
      if (name.text === "bundleMode" && ts.isArrayLiteralExpression(list)) {
        const modes = list.elements.map(element => ts.isStringLiteral(element) ? element.text : null);
        if (modes.length && modes.every(isBundleMode)) { options.bundleMode = modes[0]; options.bundleModes = modes; }
      }
      if (name.text === "executionSurface" && ts.isStringLiteral(value) && isExecutionSurface(value.text)) {
        options.executionSurface = value.text;
      }
      if (name.text === "executionSurfaces" && ts.isArrayLiteralExpression(value)) {
        const surfaces = value.elements.map(element => ts.isStringLiteral(element) ? element.text : null);
        if (surfaces.length && surfaces.every(isExecutionSurface)) options.executionSurfaces = surfaces;
      }
    }
  }
  return options;
}
