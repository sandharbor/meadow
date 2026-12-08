/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import { renderLintRule } from './lint-rule.js';
import { conceptsRule } from './rules/project-rule-definitions.js';

try {
  const { readFileSync, readdirSync } = await import('node:fs');
  const path = await import('node:path');
  const { loadDocumentRegistry } = await import('../../../../concepts/loadRegistry.js');
  const { isContributedSource, scenarioOwnershipIssues } = await import('../../src/artifacts/documentOwnership.js');
  const { resolveScenarioDocuments } = await import('../../src/artifacts/scenarioDocuments.js');
  const registry = await loadDocumentRegistry();
  const tests = path.resolve(import.meta.dirname, '../../tests');
  const specs = readdirSync(tests, { recursive: true }).filter((file): file is string => typeof file === 'string' && file.endsWith('.spec.ts'));
  const issues: string[] = [];
  for (const relative of specs.sort()) {
    const file = path.join(tests, relative);
    const source = readFileSync(file, 'utf8');
    try {
      // Scenario associations resolve through the registry even when a scenario is skipped.
      if (isContributedSource(file)) resolveScenarioDocuments(source, registry);
      else issues.push(...scenarioOwnershipIssues(source, registry).map(issue => `tests/${relative} ${issue}`));
    } catch (error) {
      issues.push(`tests/${relative}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (issues.length) throw new Error(`Invalid scenario document references:\n- ${issues.join('\n- ')}`);
  console.log(`Document registry passed: ${registry.documents.length} documents, ${registry.appAreas.length} app areas, ${specs.length} scenarios.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(renderLintRule(conceptsRule));
  process.exitCode = 1;
}
