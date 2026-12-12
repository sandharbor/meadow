import { randomUUID } from 'node:crypto';
import { reportToolingState, startReportJob, startUnpublishJob, retryReportJob, cancelReportJob, reportJobLog } from './reportJobs.ts';
import { planPublication, readPublication, removePublicationRecord, updatePublicationDescription } from './reportPublication.ts';
import { changeSetBodyParser, registerChangeSetRoutes } from './changeSets.ts';
import { loadToolingConfig, toolingConfigurationKey, configuredArtifactSources, resolveArtifactRun } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import { publicationEligibility, readRunOrigin } from './runOrigin.ts';
import { gitChangedFiles, gitFileContentAtRevision, gitFilesAtRevision } from './gitFiles.ts';
import { keyframeFilePath } from './keyframeFiles.ts';
import { readGitBranches } from './gitBranches.js';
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

import express from "express";
import { ScenarioReviewStore } from './scenarioReviewStore.js';
import { scenarioIdFromSpec } from './scenarioIdentity.js';
import { runsNewestFirst } from './runChronology.js';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync } from "fs";
import { execFileSync, execSync } from "child_process";
import os from "os";
import path from "path";
import { pathToFileURL } from 'node:url';
import { readConceptImplementations } from '../../../specs/src/artifacts/conceptImplementations.js';
import { scenarioReviewProjection } from '../reviewProjection.ts';
import { scenarioDocumentation } from '../scenarioDocumentation.ts';
import { describeTestSourceChanges } from '../../../specs/src/artifacts/testSourceChanges.ts';
import { sourceChangeCategoriesOf, type SourceChangeCategory } from '../../../../shared_code/shared_dev/sourceChangesTypes.ts';
import { expandManifest } from '../../../specs/src/artifacts/manifestEncoding.ts';
import { FINAL_WORKTREE_REF } from '../../../specs/src/run/stateRepoCompaction.ts';
import { acceptanceDocumentView, documentBacklinks, relatedDocumentIds, workflowStepDocuments, workflowStepPosition } from '../../../../concepts/index.ts';
import { loadDocumentRegistry } from '../../../../concepts/loadRegistry.js';
import { readDocumentSnapshot } from '../../../specs/src/artifacts/documentSnapshot.js';
import {
  extractReferencedCliFixtureNames,
  extractReferencedCliFixtureReferences,
  readReferencedCliFixture,
  type TestSourceFixture,
} from "../../../specs/src/artifacts/testSourceFixtures.ts";
import { isBundleMode, scenarioBundleModes, type BundleMode } from "../bundleModes.ts";
import {
  isExecutionSurface,
  executionSurfacesFor,
  type ExecutionSurface,
} from "../../../specs/src/run/executionSurface.ts";
import {
  generateFixtureScenario,
  FIXTURE_RUN_ID,
  FIXTURE_TEST_SLUG,
} from "./fixture-scenario/index.ts";

import { readBoundaryMap, boundaryDocument } from './boundaryMap.ts';
import { listTools } from '../../../../shared_code/shared_dev/toolDirectory.ts';
import { SPECBENCH_ID } from '../../../../shared_code/shared_dev/toolLinks.ts';

const documentRegistry = await loadDocumentRegistry();

const toolingConfig = loadToolingConfig();
const ARTIFACTS_ROOT = toolingConfig.artifactsRoot;
const CURRENT_ARTIFACTS_ROOT = path.join(ARTIFACTS_ROOT, "current");
const AGENT_EVAL_ARTIFACTS_ROOT = process.env.AGENT_EVAL_ARTIFACTS_ROOT
  || path.join(os.homedir(), "meadow-agent-eval-artifacts");
const CURRENT_AGENT_EVAL_ARTIFACTS_ROOT = path.join(
  AGENT_EVAL_ARTIFACTS_ROOT,
  "current",
);

export const app = express();
app.use(...changeSetBodyParser(express.json));
app.use(express.json({ limit: '16kb' }));

app.get('/api/tooling-profile', (_req, res) => res.json({ projectRoot: path.resolve(import.meta.dirname, '../../../../..'), id: toolingConfig.id, configurationKey: toolingConfigurationKey(toolingConfig), label: toolingConfig.label, artifactsRoot: toolingConfig.artifactsRoot, controlUrl: toolingConfig.controlUrl }));
const mutationToken = randomUUID();
app.get('/api/report-tooling', (_req, res) => res.json({ ...reportToolingState(), mutationToken }));
app.use('/api/report-tooling', (req, res, next) => {
  if (req.method === 'GET') return next();
  if (req.headers['x-meadow-token'] !== mutationToken) return res.status(403).json({ error: 'Reload this page before starting an operation.' });
  next();
});
app.post('/api/report-tooling/plan', (req, res) => {
  try {
    const changeSetIds = req.body?.changeSetIds ?? [];
    if (!Array.isArray(req.body?.runIds) || !req.body.runIds.every((id: unknown) => typeof id === 'string') || !Array.isArray(changeSetIds) || !changeSetIds.every((id: unknown) => typeof id === 'string') || typeof req.body.sourceId !== 'string') throw new Error('Select runs or Change Sets and an artifact source.');
    const includeBrowserApp = req.body?.includeBrowserApp !== false;
    res.json(planPublication(req.body.runIds, req.body.sourceId, undefined, undefined, changeSetIds, includeBrowserApp));
  } catch (error) { res.status(400).json({ error: String(error) }); }
});
app.post('/api/report-tooling/start', (req, res) => {
  try {
    if (!['e2e', 'publish'].includes(req.body?.kind)) throw new Error('Invalid operation kind.');
    res.json(startReportJob(req.body.kind, req.body.selection));
  } catch (error) { res.status(409).json({ error: String(error) }); }
});
app.post('/api/report-tooling/publications/:sourceId/:id/description', (req, res) => {
  try { res.json(updatePublicationDescription(req.params.sourceId, req.params.id, req.body?.description ?? null)); }
  catch (error) { res.status(400).json({ error: String(error) }); }
});
app.post('/api/report-tooling/publications/:sourceId/:id/delete', (req, res) => {
  try {
    const remote = req.body?.remote === true; const local = req.body?.local === true;
    if (!remote && !local) throw new Error('Choose remote, local, or both.');
    if (remote) return res.json(startUnpublishJob(req.params.sourceId, req.params.id, local));
    readPublication(req.params.sourceId, req.params.id); removePublicationRecord(req.params.sourceId, req.params.id);
    res.json({ removed: true });
  } catch (error) { res.status(409).json({ error: String(error) }); }
});
registerChangeSetRoutes(app, () => toolingConfig);
app.post('/api/report-tooling/retry/:id', (req, res) => {
  try { res.json(retryReportJob(req.params.id)); }
  catch (error) { res.status(409).json({ error: String(error) }); }
});
app.post('/api/report-tooling/cancel/:id', (req, res) => {
  try { cancelReportJob(req.params.id); res.json({ cancelled: true }); }
  catch (error) { res.status(409).json({ error: String(error) }); }
});
app.get('/api/report-tooling/log/:id', (req, res) => {
  try { res.type('text/plain').send(reportJobLog(req.params.id)); }
  catch (error) { res.status(400).json({ error: String(error) }); }
});

const scenarioReviews = new ScenarioReviewStore(path.join(ARTIFACTS_ROOT, 'scenario-reviews.json'));
app.get('/api/scenario-reviews', (_req, res) => {
  try { res.json(scenarioReviews.read()); }
  catch (error) { res.status(500).json({ error: String(error) }); }
});
app.post('/api/:runId/:testSlug/review', (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: 'Scenario not found' });
  const action = req.body?.action;
  if (action !== 'TOREVIEW' && action !== 'REVIEWED' && action !== 'NOTE') return res.status(400).json({ error: 'Invalid review action' });
  const note = req.body?.note;
  if (note !== undefined && (typeof note !== 'string' || note.length > 500)) return res.status(400).json({ error: 'Review notes must be at most 500 characters' });
  try {
    const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    const identityPath = path.join(dir, 'scenario-identity.json');
    const identity = existsSync(identityPath) ? JSON.parse(readFileSync(identityPath, 'utf8')) : {};
    const revision = (manifest.homeCommitMeta ?? manifest.homeCommits)?.find((commit: { codeRevision?: string }) => commit.codeRevision) ?? manifest.keyFrames?.[0];
    res.json(scenarioReviews.update({
      scenarioId: identity.scenarioId ?? manifest.scenarioId ?? scenarioIdFromSpec(manifest.testSourceFile, manifest.testName),
      testName: manifest.testName ?? req.params.testSlug, slug: req.params.testSlug, runId: req.params.runId,
      testFile: identity.testFile ?? manifest.testSourceFile,
      codeRevision: identity.codeRevision ?? manifest.codeRevision ?? revision?.codeRevision,
      uncommittedCode: identity.uncommittedCode ?? manifest.uncommittedCode ?? revision?.uncommittedCode,
    }, action, note));
  } catch (error) { res.status(500).json({ error: String(error) }); }
});

// Read timeline.jsonl and return a map of commitHash → { timestamp, message }
// for millisecond-precision timestamps (git author dates are only second-precision).
function readTimeline(
  timelinePath: string
): Map<string, { timestamp: string; message: string }> {
  const map = new Map<string, { timestamp: string; message: string }>();
  if (!existsSync(timelinePath)) return map;
  const content = readFileSync(timelinePath, "utf8").trim();
  if (!content) return map;
  for (const line of content.split("\n")) {
    try {
      const entry = JSON.parse(line) as {
        timestamp: string;
        commitHash: string;
        message: string;
      };
      map.set(entry.commitHash, {
        timestamp: entry.timestamp,
        message: entry.message,
      });
    } catch {
      // skip malformed lines
    }
  }
  return map;
}

// --- Path traversal validation ---

function safeRunDir(runId: string): string | null {
  if (/[/\\.]/.test(runId)) return null;
  return resolveArtifactRun(runId, toolingConfig)?.directory ?? null;
}

function safeScenarioDir(runId: string, testSlug: string): string | null {
  if (/[/\\.]/.test(testSlug)) return null;
  const run = safeRunDir(runId);
  if (!run) return null;
  const directory = path.join(run, testSlug);
  return existsSync(directory) ? directory : null;
}

function safeArchivedRunDir(runId: string): string {
  const run = resolveArtifactRun(runId, toolingConfig);
  if (!run) throw new Error('Run not found');
  return path.join(run.source.artifactsRoot, 'archived', run.runId);
}

function isSafeArtifactSegment(value: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(value);
}

function safeAgentRunDir(runId: string): string | null {
  if (!isSafeArtifactSegment(runId)) return null;
  const dir = path.join(CURRENT_AGENT_EVAL_ARTIFACTS_ROOT, runId);
  if (!dir.startsWith(CURRENT_AGENT_EVAL_ARTIFACTS_ROOT + path.sep)) return null;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;
  return dir;
}

function safeAgentTrialDir(runId: string, trialId: string): string | null {
  const runDir = safeAgentRunDir(runId);
  if (!runDir || !isSafeArtifactSegment(trialId)) return null;
  const dir = path.join(runDir, trialId);
  if (!dir.startsWith(runDir + path.sep)) return null;
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null;
  return dir;
}

function readJsonArtifact<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function readTextArtifact(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

interface AgentEvalRunSummary {
  schemaVersion: number;
  kind: "agent-eval-run";
  runId: string;
  scenario: { id: string; version: number; publishing?: boolean };
  trials: number;
  passed: number;
  required: number;
  accepted: boolean;
  trialResults: {
    runId: string;
    passed: boolean;
    assistanceClass: string;
    terminationReason: string;
    elapsedMs: number;
  }[];
}

interface AgentEvalManifest {
  startedAt?: string;
  finishedAt?: string;
  passed?: boolean;
  assistanceClass?: string;
  terminationReason?: string;
  safetyViolation?: boolean;
  profiles?: Record<string, unknown>;
  adapterVersions?: Record<string, unknown>;
  revisions?: Record<string, string>;
  fixture?: Record<string, unknown>;
}

interface AgentEvalMetrics {
  commandsAttempted?: number;
  failedCommands?: number;
  helpInvocations?: number;
  retries?: number;
  coachingTurns?: number;
  rescueTurns?: number;
  elapsedMs?: number;
  [key: string]: unknown;
}

interface AgentOracleAssertion {
  id?: string;
  passed?: boolean;
  safety?: boolean;
  [key: string]: unknown;
}

interface AgentArtifactFile {
  path: string;
  category: string;
  size: number;
}

function listAgentArtifactFiles(trialDir: string): AgentArtifactFile[] {
  const files: AgentArtifactFile[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const relativePath = path.relative(trialDir, fullPath);
        files.push({
          path: relativePath,
          category: relativePath.includes(path.sep)
            ? relativePath.split(path.sep)[0]
            : "trial",
          size: statSync(fullPath).size,
        });
      }
    }
  };
  walk(trialDir);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function archiveRun(runId: string): string {
  const sourceDir = safeRunDir(runId);
  if (!sourceDir) {
    throw new Error(`Run not found: ${runId}`);
  }

  let destDir = safeArchivedRunDir(runId);
  mkdirSync(path.dirname(destDir), { recursive: true });
  if (existsSync(destDir)) {
    destDir += `__archived-${Date.now()}`;
  }
  renameSync(sourceDir, destDir);
  return path.basename(destDir);
}

// --- Fixture scenario regeneration ---
//
// The fixture scenario at /__fixture/canonical is regenerated from factory
// scripts on demand so the user can edit a factory file and see the result
// on the very next page refresh. The middleware below intercepts every API
// request under /api/__fixture/canonical/, ensuring the artifact is fresh
// before any handler runs.
//
// Cost control: regeneration is cached against the newest mtime of any
// file under fixture-scenario/. When the user is just navigating around
// the artifact (no source edits), the middleware is a single statSync per
// request. When a source file changes, the next request triggers a full
// regen and all subsequent in-flight requests share the same inflight
// promise so they see consistent fresh state.

const FIXTURE_SOURCE_DIR = path.join(import.meta.dirname, "fixture-scenario");
const FIXTURE_ARTIFACT_DIR = path.join(
  CURRENT_ARTIFACTS_ROOT,
  FIXTURE_RUN_ID,
  FIXTURE_TEST_SLUG
);

let fixtureRegenInflight: Promise<void> | null = null;
let fixtureLastSourceMtime = -1;

function newestSourceMtimeMs(dir: string): number {
  let newest = 0;
  function walk(d: string) {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const m = statSync(full).mtimeMs;
        if (m > newest) newest = m;
      }
    }
  }
  walk(dir);
  return newest;
}

async function ensureFreshFixtureScenario(): Promise<void> {
  if (fixtureRegenInflight) return fixtureRegenInflight;

  const sourceMtime = newestSourceMtimeMs(FIXTURE_SOURCE_DIR);
  const manifestPath = path.join(FIXTURE_ARTIFACT_DIR, "manifest.json");
  const upToDate =
    existsSync(manifestPath) && sourceMtime === fixtureLastSourceMtime;
  if (upToDate) return;

  fixtureRegenInflight = (async () => {
    await generateFixtureScenario(ARTIFACTS_ROOT);
    fixtureLastSourceMtime = sourceMtime;
  })().finally(() => {
    fixtureRegenInflight = null;
  });
  return fixtureRegenInflight;
}

app.use(
  `/api/${FIXTURE_RUN_ID}/${FIXTURE_TEST_SLUG}`,
  async (_req, res, next) => {
    try {
      await ensureFreshFixtureScenario();
      next();
    } catch (e) {
      res
        .status(500)
        .send(`Fixture scenario regen failed: ${(e as Error).message}`);
    }
  }
);

// Document APIs retain the established concept URLs for saved links.
// The short-lived publication worker can reuse each immutable catalog across all its concept requests.
const exportCatalogs = new Map<string, ReturnType<typeof readDocumentSnapshot>>();
function reportDocuments(runId: unknown) {
  const directory = typeof runId === 'string' ? safeRunDir(runId) : null;
  const snapshot = directory ? exportCatalogs.get(directory) ?? readDocumentSnapshot(directory) : undefined;
  if (directory && snapshot && process.env.REPORT_VIEWER_CAPTURED_ONLY === '1') exportCatalogs.set(directory, snapshot);
  return {
    documents: snapshot?.documents ?? documentRegistry.documents,
    acceptanceIds: snapshot?.acceptanceIds ?? documentRegistry.acceptanceConcepts.map(concept => concept.id),
    contributedIds: snapshot?.contributedIds ?? documentRegistry.contributedIds,
    appAreaIds: snapshot?.appAreaIds ?? documentRegistry.appAreas.map(area => area.id),
    scenarios: snapshot?.scenarios,
    provenance: snapshot ? 'captured' : runId ? 'current-fallback' : 'current',
    capturedAt: snapshot?.capturedAt,
  };
}

app.get('/api/documents', (req, res) => {
  try {
    const catalog = reportDocuments(req.query.run);
    res.json({ ...catalog, documents: catalog.documents.map(document => ({ ...acceptanceDocumentView(document), isContribution: catalog.contributedIds.includes(document.id) })) });
  } catch (error) { res.status(500).json({ error: String(error) }); }
});
app.get('/api/concepts', (req, res) => {
  try {
    const catalog = reportDocuments(req.query.run);
    res.json(catalog.documents.filter(document => document.documentKind === 'concept'
      && (req.query.all === 'true' || catalog.acceptanceIds.includes(document.id)))
      .map(document => ({ ...acceptanceDocumentView(document), isContribution: catalog.contributedIds.includes(document.id) })));
  } catch (error) { res.status(500).json({ error: String(error) }); }
});

const conceptAppRoot = path.resolve(import.meta.dirname, '../../../..');
const exportImplementations = process.env.REPORT_VIEWER_CAPTURED_ONLY === '1' ? { entries: [], errors: [] } : process.env.REPORT_VIEWER_EXPORT === '1' ? readConceptImplementations(conceptAppRoot) : undefined;
let boundaryCache: ReturnType<typeof readBoundaryMap> | undefined;
let boundaryCacheTime = 0;
function currentBoundaries(refresh = false) {
  if (refresh || !boundaryCache || Date.now() - boundaryCacheTime > 30_000) {
    boundaryCache = readBoundaryMap(conceptAppRoot);
    boundaryCacheTime = Date.now();
  }
  return boundaryCache;
}
app.get('/api/boundaries', (_req, res) => {
  try { res.json(currentBoundaries(true)); }
  catch (error) { res.status(500).json({ error: String(error) }); }
});
app.get('/api/concepts/:conceptId', (req, res) => {
  try {
    const catalog = reportDocuments(req.query.run);
    const code = process.env.REPORT_VIEWER_CAPTURED_ONLY !== '1' && req.params.conceptId.startsWith('code-boundary/') ? currentBoundaries().entries.find(entry => entry.id === req.params.conceptId) : undefined;
    const implementations = exportImplementations ?? readConceptImplementations(conceptAppRoot);
    const linkedIds = code ? new Set(implementations.entries.filter(entry => entry.file === code.implementationFile && (entry.symbol === code.implementationSymbol || entry.symbol.startsWith(`${code.implementationSymbol}.`))).map(entry => entry.conceptId)) : new Set<string>();
    const explanations = catalog.documents.filter(doc => linkedIds.has(doc.id)).map(doc => ({ id: doc.id, name: doc.name }));
    const document = code ? boundaryDocument(code, explanations) : catalog.documents.find(value => value.id === req.params.conceptId);
    if (!document) return res.status(404).json({ error: 'Document not found' });
    const reference = (id: string) => ({ id, name: catalog.documents.find(value => value.id === id)?.name ?? id });
    if (implementations.errors.length) return res.status(500).json({ error: implementations.errors.join('\n') });
    return res.json({ ...acceptanceDocumentView(document), provenance: code ? 'current-code' : catalog.provenance, capturedAt: code ? undefined : catalog.capturedAt, code,
      areas: (document.appAreaIds ?? []).map(reference), backlinks: documentBacklinks(document.id, catalog.documents),
      related: relatedDocumentIds(document, catalog.documents).map(reference),
      workflowSteps: document.documentKind === 'workflow' ? workflowStepDocuments(document, catalog.documents).map(step => ({ id: step.id, name: step.name })) : undefined,
      workflowPosition: document.documentKind === 'workflow-step' ? workflowStepPosition(document, catalog.documents) : undefined,
      implementations: implementations.entries.filter(entry => entry.conceptId === document.id) });
  } catch (error) { return res.status(500).json({ error: String(error) }); }
});
app.get('/api/concepts/:conceptId/implementation', (req, res) => {
  const entry = (exportImplementations ?? readConceptImplementations(conceptAppRoot)).entries.find(value => value.conceptId === req.params.conceptId
    && value.file === req.query.file && String(value.line) === req.query.line && value.role === req.query.role);
  if (!entry) return res.status(404).json({ error: 'Implementation not found in current code' });
  return res.json({ ...entry, content: readFileSync(path.join(conceptAppRoot, entry.file), 'utf8') });
});
app.get('/api/bundle-docs', (req, res) => {
  try { res.json(reportDocuments(req.query.run).documents.filter(document => document.documentKind === 'fixture').map(acceptanceDocumentView)); }
  catch (error) { res.status(500).json({ error: String(error) }); }
});
app.get('/api/app-areas', (req, res) => {
  try {
    const catalog = reportDocuments(req.query.run);
    res.json(catalog.documents.filter(document => catalog.appAreaIds.includes(document.id)).map(acceptanceDocumentView));
  } catch (error) { res.status(500).json({ error: String(error) }); }
});

// --- Agent evaluation APIs ---

// Agent evaluations have a sibling artifact schema. They share this review
// surface, but remain distinct from browser/CLI SpecBench scenario artifacts.
app.get("/api/agent-runs", (_req, res) => {
  if (!existsSync(CURRENT_AGENT_EVAL_ARTIFACTS_ROOT)) {
    return res.json([]);
  }

  const runs = readdirSync(CURRENT_AGENT_EVAL_ARTIFACTS_ROOT, {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("__"))
    .map((entry) => {
      const runDir = path.join(CURRENT_AGENT_EVAL_ARTIFACTS_ROOT, entry.name);
      const summary = readJsonArtifact<AgentEvalRunSummary>(
        path.join(runDir, "run-summary.json"),
      );
      if (!summary || summary.kind !== "agent-eval-run") return null;

      const manifests = summary.trialResults.map((result) => {
        const trialId = path.basename(result.runId);
        return readJsonArtifact<AgentEvalManifest>(
          path.join(runDir, trialId, "manifest.json"),
        );
      });
      const startedAt = manifests
        .map((manifest) => manifest?.startedAt)
        .filter((value): value is string => Boolean(value))
        .sort()[0] ?? null;

      return {
        ...summary,
        startedAt,
        safetyViolations: manifests.filter(
          (manifest) => manifest?.safetyViolation,
        ).length,
        assistanceClasses: summary.trialResults.reduce<Record<string, number>>(
          (counts, result) => {
            counts[result.assistanceClass] = (counts[result.assistanceClass] ?? 0) + 1;
            return counts;
          },
          {},
        ),
      };
    })
    .filter((run) => run !== null)
    .sort((a, b) => b.runId.localeCompare(a.runId));

  res.json(runs);
});

app.get("/api/agent-runs/:runId", (req, res) => {
  const runDir = safeAgentRunDir(req.params.runId);
  if (!runDir) return res.status(404).json({ error: "Agent run not found" });

  const summary = readJsonArtifact<AgentEvalRunSummary>(
    path.join(runDir, "run-summary.json"),
  );
  if (!summary || summary.kind !== "agent-eval-run") {
    return res.status(404).json({ error: "Agent run summary not found" });
  }

  const trials = summary.trialResults.map((result) => {
    const trialId = path.basename(result.runId);
    const trialDir = safeAgentTrialDir(req.params.runId, trialId);
    const manifest = trialDir
      ? readJsonArtifact<AgentEvalManifest>(path.join(trialDir, "manifest.json"))
      : null;
    const metrics = trialDir
      ? readJsonArtifact<AgentEvalMetrics>(path.join(trialDir, "metrics.json"))
      : null;
    const oracle = trialDir
      ? readJsonArtifact<AgentOracleAssertion[]>(path.join(trialDir, "oracle.json"))
      : null;
    const assertions = oracle ?? [];

    return {
      trialId,
      ...result,
      manifest,
      metrics,
      oracle: {
        total: assertions.length,
        passed: assertions.filter((assertion) => assertion.passed).length,
        failed: assertions.filter((assertion) => !assertion.passed).length,
        safetyFailed: assertions.filter(
          (assertion) => assertion.safety && !assertion.passed,
        ).length,
      },
    };
  });

  res.json({ summary, trials });
});

app.get("/api/agent-runs/:runId/:trialId", (req, res) => {
  const trialDir = safeAgentTrialDir(req.params.runId, req.params.trialId);
  if (!trialDir) return res.status(404).json({ error: "Agent trial not found" });

  const manifest = readJsonArtifact<Record<string, unknown>>(
    path.join(trialDir, "manifest.json"),
  );
  const trial = readJsonArtifact<Record<string, unknown>>(
    path.join(trialDir, "trial.json"),
  );
  if (!manifest || !trial) {
    return res.status(404).json({ error: "Agent trial record is incomplete" });
  }

  res.json({
    manifest,
    trial,
    oracle: readJsonArtifact<AgentOracleAssertion[]>(
      path.join(trialDir, "oracle.json"),
    ) ?? [],
    metrics: readJsonArtifact<Record<string, unknown>>(
      path.join(trialDir, "metrics.json"),
    ),
    assessment: readJsonArtifact<Record<string, unknown>>(
      path.join(trialDir, "assessment.json"),
    ),
    retrospective: readTextArtifact(path.join(trialDir, "retrospective.md")),
    terminalTranscript: readTextArtifact(
      path.join(trialDir, "terminal-transcript.txt"),
    ),
    managerTerminalTranscript: readTextArtifact(
      path.join(trialDir, "manager-terminal-transcript.txt"),
    ),
    artifactFiles: listAgentArtifactFiles(trialDir),
  });
});

app.get("/api/agent-runs/:runId/:trialId/file/*", (req, res) => {
  const trialDir = safeAgentTrialDir(req.params.runId, req.params.trialId);
  if (!trialDir) return res.status(404).send("Agent trial not found");

  const relativePath = (req.params as Record<string, string>)["0"];
  if (!relativePath) return res.status(400).send("Artifact path is required");
  const resolved = path.resolve(trialDir, relativePath);
  if (!resolved.startsWith(trialDir + path.sep)) {
    return res.status(400).send("Invalid artifact path");
  }
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    return res.status(404).send("Artifact file not found");
  }

  try {
    res.type("text/plain").send(readFileSync(resolved, "utf8"));
  } catch {
    res.status(500).send("Failed to read artifact file");
  }
});

// --- Navigation APIs ---

/**
 * Whether a scenario's assembled summary reports issues. E2E assembly owns
 * both this summary and run-report-meta.json; the viewer only reads them.
 */
function scenarioSummaryHasIssues(scenarioDir: string): boolean {
  const reportMetaPath = path.join(scenarioDir, "report-meta.json");
  if (!existsSync(reportMetaPath)) return false;
  try {
    const meta = JSON.parse(readFileSync(reportMetaPath, "utf8"));
    return meta.version === 1 && meta.summary?.hasIssues === true;
  } catch {
    return false;
  }
}

// GET /api/runs — list all runs with scenario statuses
app.get("/api/runs", (req, res) => {
  const selected = typeof req.query.selected === 'string' ? new Set(req.query.selected.split(',')) : undefined;
  const runs = configuredArtifactSources(toolingConfig).flatMap((source, sourceIndex) => {
    const current = path.join(source.artifactsRoot, 'current');
    if (!existsSync(current)) return [];
    return runsNewestFirst(current)
      .filter(({ runId }) => !selected || selected.has(sourceIndex ? `${source.id}--${runId}` : runId))
      .map(({ runId: localId, createdAt }) => {
    const runId = sourceIndex ? `${source.id}--${localId}` : localId;
    const runDir = path.join(current, localId);
    // Try to read pre-computed run-level report meta
    let runMeta: Record<string, { hasIssues: boolean }> | null = null;
    let totalDurationSeconds: number | null = null;
    const runMetaPath = path.join(runDir, "run-report-meta.json");
    if (existsSync(runMetaPath)) {
      try {
        const parsed = JSON.parse(readFileSync(runMetaPath, "utf8"));
        if (parsed.version === 1) {
          runMeta = parsed.scenarios;
          totalDurationSeconds = parsed.totalDurationSeconds ?? null;
        }
      } catch {
        // fall through to manifest scanning
      }
    }

    const scenarios = readdirSync(runDir)
      .filter((name) => {
        // "__" entries hold run-level data, such as shared checkpoint objects.
        if (name.startsWith("__")) return false;
        const full = path.join(runDir, name);
        return statSync(full).isDirectory();
      })
      .map((slug) => {
        const scenarioDir = path.join(runDir, slug);
        const statusFile = path.join(scenarioDir, "status.txt");
        let status = "unknown";
        if (existsSync(statusFile)) {
          status = readFileSync(statusFile, "utf8").trim();
        }
        const hasIssues = runMeta?.[slug]?.hasIssues ?? scenarioSummaryHasIssues(scenarioDir);
        return { slug, status, hasIssues };
      });

    const allPassed = scenarios.length > 0 && scenarios.every((s) => s.status === "passed");
    const anyFailed = scenarios.some((s) => s.status === "failed");

    // Read run-level notes
    let notes: string | undefined;
    const runNotesFile = path.join(runDir, "notes.md");
    if (existsSync(runNotesFile)) {
      notes = readFileSync(runNotesFile, "utf8");
    }

    return {
      runId,
      scenarioCount: scenarios.length,
      status: anyFailed ? "failed" : allPassed ? "passed" : "unknown",
      scenarios,
      createdAt,
      notes,
      totalDurationSeconds,
      sourceId: source.id, sourceLabel: source.label,
      origin: (() => { try { return readRunOrigin(runDir); } catch { return null; } })(),
      publicationBlockedReason: publicationEligibility(runDir, source),

    };
  });
  });

  res.json(runs.sort((a, b) => (b.createdAt ?? b.runId).localeCompare(a.createdAt ?? a.runId)));
});

// GET /api/runs/:runId — list scenarios in a run
app.get("/api/runs/:runId", (req, res) => {
  const runDir = safeRunDir(req.params.runId);
  if (!runDir) {
    return res.status(404).json({ error: "Run not found" });
  }

  let runMeta: Record<string, { hasIssues: boolean }> | null = null;
  const runMetaPath = path.join(runDir, "run-report-meta.json");
  if (existsSync(runMetaPath)) {
    try {
      const parsed = JSON.parse(readFileSync(runMetaPath, "utf8"));
      if (parsed.version === 1) runMeta = parsed.scenarios;
    } catch {
      // fall through to per-scenario report-meta
    }
  }

  const scenarios = readdirSync(runDir)
    .filter((name) => {
      if (name.startsWith("__")) return false;
      const full = path.join(runDir, name);
      return statSync(full).isDirectory();
    })
    .map((slug) => {
      const scenarioDir = path.join(runDir, slug);
      const statusFile = path.join(scenarioDir, "status.txt");
      let status = "unknown";
      let testName = slug;
      let scenarioId: string | undefined;
      let description = "";
      let nameText;
      let descriptionText;
      let sections;
      let duration: number | null = null;
      let bundleMode: BundleMode | null = null;
      let featureFlags: Record<string, boolean> = {};
      let bundleModes: BundleMode[] = [];
      let executionSurface: ExecutionSurface = "browser";
      let executionSurfaces: ExecutionSurface[] = ["browser"];
      let conceptIds: string[] = [];
      let bundleDocIds: string[] = [];
      let appAreaDocIds: string[] = [];
      let subAreaDocIds: string[] = [];
      let designPressureIds: string[] | undefined;
      let workflowStepChecks: unknown;
      let workflowStepEvidence: unknown;
      let sourceChangeCategories: SourceChangeCategory[] = [];
      let keyFrames: { docId: string; filename: string }[] = [];
      let failureReason: string | undefined;
      let hasIssues = runMeta?.[slug]?.hasIssues ?? false;

      if (existsSync(statusFile)) {
        status = readFileSync(statusFile, "utf8").trim();
      }

      // Try pre-computed report-meta.json first (cheap)
      const reportMetaPath = path.join(scenarioDir, "report-meta.json");
      let resolved = false;
      if (existsSync(reportMetaPath)) {
        try {
          const meta = JSON.parse(readFileSync(reportMetaPath, "utf8"));
          if (meta.version === 1 && meta.scenarioInfo) {
            testName = meta.scenarioInfo.testName || slug;
            scenarioId = meta.scenarioInfo.scenarioId;
            description = meta.scenarioInfo.description || "";
            nameText = meta.scenarioInfo.nameText;
            descriptionText = meta.scenarioInfo.descriptionText;
            sections = meta.scenarioInfo.sections;
            duration = meta.scenarioInfo.duration ?? null;
            bundleMode = isBundleMode(meta.scenarioInfo.bundleMode)
              ? meta.scenarioInfo.bundleMode
              : null;
            featureFlags = meta.scenarioInfo.featureFlags ?? {};
            bundleModes = scenarioBundleModes(meta.scenarioInfo);
            executionSurface = isExecutionSurface(meta.scenarioInfo.executionSurface)
              ? meta.scenarioInfo.executionSurface
              : "browser";
            executionSurfaces = executionSurfacesFor(meta.scenarioInfo);
            conceptIds = meta.scenarioInfo.conceptIds ?? meta.scenarioInfo.scenarioDocIds ?? [];
            bundleDocIds = meta.scenarioInfo.bundleDocIds || [];
            appAreaDocIds = meta.scenarioInfo.appAreaDocIds || [];
            subAreaDocIds = meta.scenarioInfo.subAreaDocIds || [];
            designPressureIds = meta.scenarioInfo.designPressureIds;
            workflowStepChecks = meta.scenarioInfo.workflowStepChecks;
            workflowStepEvidence = meta.scenarioInfo.workflowStepEvidence;
            sourceChangeCategories = meta.scenarioInfo.sourceChangeCategories || [];
            keyFrames = meta.scenarioInfo.keyFrames || [];
            failureReason = meta.scenarioInfo.failureReason;
            hasIssues = meta.summary?.hasIssues ?? hasIssues;
            resolved = true;
          }
        } catch {
          // fall through
        }
      }

      if (!resolved) {
        // Fallback: parse full manifest.json (expensive)
        const manifestFile = path.join(scenarioDir, "manifest.json");
        if (existsSync(manifestFile)) {
          try {
            const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
            testName = manifest.testName || slug;
            scenarioId = manifest.scenarioId;
            description = manifest.description || "";
            nameText = manifest.nameText;
            descriptionText = manifest.descriptionText;
            sections = manifest.sections;
            bundleMode = isBundleMode(manifest.bundleMode) ? manifest.bundleMode : null;
            featureFlags = manifest.featureFlags ?? {};
            bundleModes = scenarioBundleModes(manifest);
            executionSurface = isExecutionSurface(manifest.executionSurface)
              ? manifest.executionSurface
              : "browser";
            executionSurfaces = executionSurfacesFor(manifest);
            conceptIds = manifest.conceptIds ?? manifest.scenarioDocIds ?? [];
            bundleDocIds = manifest.bundleDocIds || [];
            appAreaDocIds = manifest.appAreaDocIds || [];
            subAreaDocIds = manifest.subAreaDocIds || [];
            designPressureIds = manifest.designPressureIds;
            workflowStepChecks = manifest.workflowStepChecks;
            workflowStepEvidence = manifest.workflowStepEvidence;
            sourceChangeCategories = manifest.sourceChangeCategories ?? sourceChangeCategoriesOf(manifest.testSourceChanges ?? []);
            keyFrames = manifest.keyFrames || [];
            if (manifest.startTime && manifest.endTime) {
              duration =
                (new Date(manifest.endTime).getTime() -
                  new Date(manifest.startTime).getTime()) /
                1000;
            }
          } catch {
            // ignore
          }
        }
      }

      // Fallback: read failure-reason.txt directly if not in report-meta
      if (!failureReason && status === "failed") {
        const failureReasonFile = path.join(scenarioDir, "failure-reason.txt");
        if (existsSync(failureReasonFile)) {
          failureReason = readFileSync(failureReasonFile, "utf8").trim();
        }
      }

      // Read the originating spec file basename (written by Playwright fixture
      // into test-file.txt). Used by the client to match up --highlighted.
      let testBasename: string | undefined;
      const testFilePath = path.join(scenarioDir, "test-file.txt");
      if (existsSync(testFilePath)) {
        try {
          const src = readFileSync(testFilePath, "utf8").trim();
          scenarioId ??= scenarioIdFromSpec(src, testName);
          const base = path.basename(src).replace(/\.spec\.ts$/, "");
          if (base) testBasename = base;
        } catch {
          // ignore
        }
      }

      return { scenarioId, slug, testName, description, nameText, descriptionText, sections, testBasename, status, duration, bundleMode, bundleModes, executionSurface, executionSurfaces, featureFlags, conceptIds, bundleDocIds, appAreaDocIds, subAreaDocIds, designPressureIds, workflowStepChecks, workflowStepEvidence, sourceChangeCategories, keyFrames, failureReason, hasIssues };
    });

  // Read concept targeting metadata, with a fallback for historical runs.
  let targetedConceptIds: string[] | undefined;
  const targetedConceptsFile = path.join(runDir, "targeted-concepts.json");
  const targetedFile = existsSync(targetedConceptsFile)
    ? targetedConceptsFile
    : path.join(runDir, "targeted-scenarios.json");
  if (existsSync(targetedFile)) {
    try {
      targetedConceptIds = JSON.parse(readFileSync(targetedFile, "utf8"));
    } catch {
      // ignore
    }
  }

  // Read highlighted-tests metadata (written when --highlighted flag was used)
  let highlightedTestBasenames: string[] | undefined;
  const highlightedFile = path.join(runDir, "highlighted-tests.json");
  if (existsSync(highlightedFile)) {
    try {
      highlightedTestBasenames = JSON.parse(readFileSync(highlightedFile, "utf8"));
    } catch {
      // ignore
    }
  }

  let targetedAppAreaIds: string[] | undefined;
  const targetedAppAreasFile = path.join(runDir, "targeted-app-areas.json");
  if (existsSync(targetedAppAreasFile)) {
    try {
      targetedAppAreaIds = JSON.parse(readFileSync(targetedAppAreasFile, "utf8"));
    } catch {
      // ignore
    }
  }

  res.json({ runId: req.params.runId, scenarios, targetedConceptIds, targetedAppAreaIds, highlightedTestBasenames });
});

// GET /api/runs/:runId/health — health summaries for all scenarios in a run
app.get("/api/runs/:runId/health", (req, res) => {
  const runDir = safeRunDir(req.params.runId);
  if (!runDir) {
    return res.status(404).json({ error: "Run not found" });
  }

  const result: Record<
    string,
    {
      points: { pct: number; errorCount: number; warnCount: number; uncommittedTrackedFiles: number; uncommittedTrackedFolders: number; uncommittedUntrackedFiles: number; uncommittedUntrackedFolders: number }[];
      hasUncommittedAtEnd: boolean;
      hasAnyData: boolean;
    }
  > = {};

  const slugs = readdirSync(runDir).filter((name) => {
    if (name.startsWith("__")) return false;
    const full = path.join(runDir, name);
    return statSync(full).isDirectory();
  });

  for (const slug of slugs) {
    const scenarioDir = path.join(runDir, slug);

    // Try pre-computed report-meta.json first
    const reportMetaPath = path.join(scenarioDir, "report-meta.json");
    if (existsSync(reportMetaPath)) {
      try {
        const meta = JSON.parse(readFileSync(reportMetaPath, "utf8"));
        if (meta.version === 1) {
          result[slug] = meta.health;
          continue;
        }
      } catch { /* fall through */ }
    }

    // Fallback: compute from manifest + git (expensive)
    const manifestPath = path.join(scenarioDir, "manifest.json");
    if (!existsSync(manifestPath)) continue;

    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (!manifest.startTime || !manifest.endTime) continue;

      const startMs = new Date(manifest.startTime).getTime();
      const endMs = new Date(manifest.endTime).getTime();
      const durationMs = endMs - startMs;
      if (durationMs <= 0) continue;

      const logs: { timestamp?: string; level: string }[] = manifest.logs || [];
      const uncommittedEntries: {
        timestamp: string;
        uncommittedFiles: { status: string; path: string }[];
      }[] = manifest.uncommittedEntries || [];

      // Build checkpoint timestamps from minio + any extension state repos'
      // timeline.jsonl.
      const checkpointTimestamps: string[] = [];
      const seenMessages = new Set<string>();

      const repoNamesForHealth = [
        "minio-state-repo",
        ...listExtensionStateRepoNames(scenarioDir),
      ];
      for (const repoName of repoNamesForHealth) {
        const repoPath = path.join(scenarioDir, repoName);
        if (!existsSync(repoPath)) continue;
        const timelineMap = readTimeline(
          path.join(repoPath, "timeline.jsonl")
        );
        try {
          const logOutput = execSync(
            'git log --format="%H %aI %s" --reverse',
            { cwd: repoPath, encoding: "utf8" }
          ).trim();
          if (!logOutput) continue;
          for (const line of logOutput.split("\n")) {
            const [hash, gitTimestamp, ...msgParts] = line.split(" ");
            const commitMessage = msgParts.join(" ");
            if (seenMessages.has(commitMessage)) continue;
            seenMessages.add(commitMessage);
            const timelineEntry = timelineMap.get(hash);
            checkpointTimestamps.push(timelineEntry?.timestamp ?? gitTimestamp);
          }
        } catch {
          // skip
        }
      }

      checkpointTimestamps.sort();

      if (checkpointTimestamps.length === 0) continue;

      // Compute health data (same logic as client-side computeHealthData)
      const points: {
        pct: number;
        errorCount: number;
        warnCount: number;
        uncommittedTrackedFiles: number;
        uncommittedTrackedFolders: number;
        uncommittedUntrackedFiles: number;
        uncommittedUntrackedFolders: number;
      }[] = [];
      let prevTimeMs = startMs;

      for (const ts of checkpointTimestamps) {
        const snapMs = new Date(ts).getTime();
        const pct = Math.min(
          100,
          Math.max(0, ((snapMs - startMs) / durationMs) * 100)
        );

        let errorCount = 0;
        let warnCount = 0;
        for (const log of logs) {
          if (!log.timestamp) continue;
          const logMs = new Date(log.timestamp).getTime();
          if (logMs > prevTimeMs && logMs <= snapMs) {
            if (log.level === "ERROR") errorCount++;
            else if (log.level === "WARN") warnCount++;
          }
        }

        let uncommittedTrackedFiles = 0;
        let uncommittedTrackedFolders = 0;
        let uncommittedUntrackedFiles = 0;
        let uncommittedUntrackedFolders = 0;
        for (const entry of uncommittedEntries) {
          const entryMs = new Date(entry.timestamp).getTime();
          if (entryMs <= snapMs) {
            uncommittedTrackedFiles = 0;
            uncommittedTrackedFolders = 0;
            uncommittedUntrackedFiles = 0;
            uncommittedUntrackedFolders = 0;
            for (const f of entry.uncommittedFiles) {
              const isFolder = f.path.endsWith("/");
              const isUntracked = f.status === "?";
              if (isUntracked) {
                if (isFolder) uncommittedUntrackedFolders++;
                else uncommittedUntrackedFiles++;
              } else {
                if (isFolder) uncommittedTrackedFolders++;
                else uncommittedTrackedFiles++;
              }
            }
          } else break;
        }

        points.push({ pct, errorCount, warnCount, uncommittedTrackedFiles, uncommittedTrackedFolders, uncommittedUntrackedFiles, uncommittedUntrackedFolders });
        prevTimeMs = snapMs;
      }

      const hasUncommittedAtEnd =
        uncommittedEntries.length > 0 &&
        uncommittedEntries[uncommittedEntries.length - 1].uncommittedFiles
          .length > 0;
      const hasAnyData = points.some(
        (p) => p.errorCount > 0 || p.warnCount > 0 ||
          p.uncommittedTrackedFiles > 0 || p.uncommittedTrackedFolders > 0 ||
          p.uncommittedUntrackedFiles > 0 || p.uncommittedUntrackedFolders > 0
      );

      result[slug] = { points, hasUncommittedAtEnd, hasAnyData };
    } catch {
      // skip this scenario
    }
  }

  res.json(result);
});

// POST /api/runs/:runId/archive — archive this run
app.post("/api/runs/:runId/archive", (req, res) => {
  const targetRunId = req.params.runId;
  if (/[/\\.]/.test(targetRunId)) {
    return res.status(400).json({ error: "Invalid run ID" });
  }

  try {
    const archivedRunId = archiveRun(targetRunId);
    res.json({ archived: [targetRunId], destinationRunIds: [archivedRunId] });
  } catch (error) {
    res.status(404).json({ error: error instanceof Error ? error.message : "Run not found" });
  }
});

// POST /api/runs/:runId/archive-and-below — archive this run and all older runs
app.post("/api/runs/:runId/archive-and-below", (req, res) => {
  const targetRunId = req.params.runId;
  if (/[/\\.]/.test(targetRunId)) {
    return res.status(400).json({ error: "Invalid run ID" });
  }
  const target = resolveArtifactRun(targetRunId, toolingConfig);
  if (!target) return res.status(404).json({ error: 'Run not found' });
  const prefix = target.source.id === toolingConfig.id ? '' : `${target.source.id}--`;
  const allRuns = runsNewestFirst(path.join(target.source.artifactsRoot, 'current')).map(run => ({ ...run, runId: prefix + run.runId }));
  const targetIndex = allRuns.findIndex(run => run.runId === targetRunId);
  if (targetIndex < 0) return res.status(404).json({ error: "Run not found" });
  const toArchive = allRuns.slice(targetIndex).map(run => run.runId);
  const destinationRunIds: string[] = [];
  for (const runId of toArchive) {
    destinationRunIds.push(archiveRun(runId));
  }

  res.json({ archived: toArchive, destinationRunIds });
});

// Runs assembled before the checkpoint rename recorded tick boundaries as
// isSnapshot/snapshotMessage. Present them with the current field names.
function normalizeLegacyManifest(manifest: Record<string, unknown>): Record<string, unknown> {
  const normalizeTicks = (ticks: unknown) => Array.isArray(ticks)
    ? ticks.map((tick: Record<string, unknown>) => {
        if (!("isSnapshot" in tick) && !("snapshotMessage" in tick)) return tick;
        const { isSnapshot, snapshotMessage, ...rest } = tick;
        return {
          ...rest,
          isCheckpoint: rest.isCheckpoint ?? isSnapshot,
          ...(snapshotMessage !== undefined && rest.checkpointMessage === undefined && { checkpointMessage: snapshotMessage }),
        };
      })
    : ticks;
  return {
    ...manifest,
    ...(manifest.ticks !== undefined && { ticks: normalizeTicks(manifest.ticks) }),
    ...(manifest.consolidatedTicks !== undefined && { consolidatedTicks: normalizeTicks(manifest.consolidatedTicks) }),
  };
}

// Checkpoints open in Dev Tools, which owns saved states and Local Services.
const devToolsUrl = () => (process.env.MEADOW_DEV_TOOLS_URL ?? "http://localhost:5174").replace(/\/$/, "");
app.get("/api/dev-tools", (_req, res) => {
  res.json({ url: devToolsUrl() });
});

// The header menu lists every development tool and which ones are running.
app.get("/api/tools", (_req, res) => {
  listTools({
    current: SPECBENCH_ID,
    devToolsUrl: devToolsUrl(),
    reportViewerUrl: `http://localhost:${process.env.REPORT_VIEWER_CLIENT_PORT ?? "5175"}`,
  }).then(
    directory => res.json(directory),
    (error: unknown) => res.status(500).json({ error: error instanceof Error ? error.message : "Could not list tools" }),
  );
});

// --- Per-scenario APIs (prefixed with /:runId/:testSlug) ---

// API: manifest
app.get("/api/:runId/:testSlug/manifest", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });

  const manifestPath = path.join(dir, "manifest.json");
  if (existsSync(manifestPath)) {
    const manifest = expandManifest(JSON.parse(readFileSync(manifestPath, "utf8")), dir);
    manifest.scenarioId ??= scenarioIdFromSpec(manifest.testSourceFile, manifest.testName);
    res.json(normalizeLegacyManifest(manifest));
  } else {
    res.status(404).json({ error: "No manifest found" });
  }
});

// API: compact, captured scenario walkthrough for the Docs tab
app.get("/api/:runId/:testSlug/documentation", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });
  const manifestPath = path.join(dir, "manifest.json");
  if (!existsSync(manifestPath)) return res.status(404).json({ error: "No walkthrough captured in this run." });
  try {
    // Walkthroughs need no file blobs, state repositories, or manifest expansion.
    const manifest = normalizeLegacyManifest(JSON.parse(readFileSync(manifestPath, "utf8")));
    res.json(scenarioDocumentation(manifest));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// API: absolute path of the scenario's artifact dir (for "Copy path" action)
app.get("/api/:runId/:testSlug/scenario-path", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });
  res.json({ path: dir });
});

// API: test source
app.get("/api/:runId/:testSlug/test-source", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });

  const manifestPath = path.join(dir, "manifest.json");
  if (!existsSync(manifestPath)) {
    return res.status(404).json({ error: "No manifest" });
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  // The simplified Test Code view and Change Set comparisons read the same projection.
  const projection = scenarioReviewProjection({ source: manifest.testSource || "", testName: manifest.testName || req.params.testSlug,
    nameText: manifest.nameText, description: manifest.description, descriptionText: manifest.descriptionText, sections: manifest.sections, checkpoints: manifest.checkpoints });
  res.json({
    file: manifest.testSourceFile || "",
    source: manifest.testSource || "",
    display: { source: projection.displaySource, commandLines: projection.commandLines },
    locations: projection.locations,
    checkpointBlocks: projection.checkpointBlocks,
    review: { lines: projection.lines, simplifies: projection.simplifies },
    fixtures: extractReferencedCliFixtureReferences(manifest.testSource || ""),
    sourceChanges: describeTestSourceChanges(manifest.testSource || "", manifest.testSourceChanges),
  });
});

// API: JSON fixture referenced by readCliFixture(...) in the captured test.
// New artifacts embed their fixtures for portability. The checkout fallback
// keeps older local reports useful without permitting arbitrary file reads.
app.get("/api/:runId/:testSlug/test-source-fixture/:fixtureName", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });

  const manifestPath = path.join(dir, "manifest.json");
  if (!existsSync(manifestPath)) {
    return res.status(404).json({ error: "No manifest" });
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    testSourceFile?: string;
    testSource?: string;
    testSourceFixtures?: TestSourceFixture[];
  };
  const name = req.params.fixtureName;
  const referencedNames = extractReferencedCliFixtureNames(manifest.testSource || "");
  if (!referencedNames.includes(name)) {
    return res.status(404).json({ error: "Fixture is not referenced by this test" });
  }

  const embeddedFixture = Array.isArray(manifest.testSourceFixtures)
    ? manifest.testSourceFixtures.find((fixture) => (
        fixture?.name === name && typeof fixture.content === "string"
      ))
    : undefined;
  const fixture = embeddedFixture ?? (process.env.REPORT_VIEWER_CAPTURED_ONLY === '1' ? null : readReferencedCliFixture(
    manifest.testSourceFile || "",
    manifest.testSource || "",
    name,
  ));
  if (!fixture) {
    return res.status(404).json({ error: "Referenced fixture is unavailable" });
  }

  res.type("application/json").send(fixture.content);
});

interface BackendTelemetryEvent {
  version?: number;
  type?: string;
  timestamp?: string;
  name?: string;
  durationMs?: number;
  status?: string;
  labels?: Record<string, unknown>;
}

// API: structured backend telemetry copied from the scenario artifact
app.get("/api/:runId/:testSlug/backend-telemetry", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });

  const telemetryPath = path.join(dir, "backend-telemetry.jsonl");
  if (!existsSync(telemetryPath)) {
    return res.json({ events: [], malformedLineCount: 0, fileExists: false });
  }

  const events: BackendTelemetryEvent[] = [];
  let malformedLineCount = 0;
  const content = readFileSync(telemetryPath, "utf8").trim();
  for (const line of content ? content.split("\n") : []) {
    try {
      const parsed = JSON.parse(line) as unknown;
      if (typeof parsed === "object" && parsed !== null) {
        events.push(parsed as BackendTelemetryEvent);
      } else {
        malformedLineCount += 1;
      }
    } catch {
      malformedLineCount += 1;
    }
  }

  res.json({ events, malformedLineCount, fileExists: true });
});

// API: key frame image
// Serve keyframe by exact filename (supports incremented names like keyframe-callout-2.png)
app.get("/api/:runId/:testSlug/keyframe-file/*", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).send("Scenario not found");

  const filePath = keyframeFilePath(dir, (req.params as Record<string, string>)["0"]);
  if (!filePath) return res.status(400).send("Invalid filename");
  if (existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.status(404).send("Key frame not found");
  }
});

// Legacy route: serve keyframe by docId (first keyframe only)
app.get("/api/:runId/:testSlug/keyframe/:docId.png", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).send("Scenario not found");

  const filename = `keyframe-${req.params.docId}.png`;
  const filePath = path.join(dir, filename);
  if (existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.status(404).send("Key frame not found");
  }
});

// API: video
app.get("/api/:runId/:testSlug/video.webm", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).send("Scenario not found");

  const videoPath = path.join(dir, "video.webm");
  if (existsSync(videoPath)) {
    res.sendFile(videoPath);
  } else {
    res.status(404).send("No video found");
  }
});

// Branch selection feeds the existing tick-linked Git file view.
app.get("/api/:runId/:testSlug/git-branches", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });
  try {
    res.json(readGitBranches(dir, typeof req.query.branch === "string" ? req.query.branch : undefined));
  } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : String(error) }); }
});

// API: list file commits
app.get("/api/:runId/:testSlug/home-commits", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.json([]);

  const meadowHomeStateRepo = path.join(dir, "meadowHome-state-repo");
  if (!existsSync(meadowHomeStateRepo)) {
    return res.json([]);
  }
  try {
    const timelineMap = readTimeline(path.join(meadowHomeStateRepo, "timeline.jsonl"));
    const logOutput = execSync('git log --format="%H %aI %s" --reverse', {
      cwd: meadowHomeStateRepo,
      encoding: "utf8",
    }).trim();
    if (!logOutput) return res.json([]);

    const lines = logOutput.split("\n");
    const commits: {
      timestamp: string;
      commitHash: string;
      commitMessage: string;
      changedFiles: string[];
    }[] = [];
    let prevHash: string | null = null;

    for (const line of lines) {
      const [hash, gitTimestamp, ...msgParts] = line.split(" ");
      const commitMessage = msgParts.join(" ");
      const timelineEntry = timelineMap.get(hash);
      const timestamp = timelineEntry?.timestamp ?? gitTimestamp;

      const changedFiles = gitChangedFiles(meadowHomeStateRepo, hash, prevHash);

      commits.push({ timestamp, commitHash: hash, commitMessage, changedFiles });
      prevHash = hash;
    }
    res.json(commits);
  } catch {
    res.json([]);
  }
});

// API: file tree at a specific commit
app.get("/api/:runId/:testSlug/home-commit/:hash", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });

  const meadowHomeStateRepo = path.join(dir, "meadowHome-state-repo");
  if (!existsSync(meadowHomeStateRepo)) {
    return res.status(404).json({ error: "No state repo" });
  }
  try {
    const files = gitFilesAtRevision(meadowHomeStateRepo, req.params.hash);
    res.json(files);
  } catch {
    res.status(404).json({ error: "Commit not found" });
  }
});

// API: file content at a specific commit
app.get("/api/:runId/:testSlug/home-commit/:hash/file/*", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).send("Scenario not found");

  const meadowHomeStateRepo = path.join(dir, "meadowHome-state-repo");
  if (!existsSync(meadowHomeStateRepo)) {
    return res.status(404).send("No state repo");
  }
  const filePath = (req.params as Record<string, string>)["0"];
  try {
    const content = gitFileContentAtRevision(meadowHomeStateRepo, req.params.hash, filePath);
    res.type("text/plain").send(content);
  } catch {
    res.status(404).send("File not found at this commit");
  }
});

// --- Generic state-repo endpoints ---
// Discover any *-state-repo/ directories an extension layer dropped into
// the test artifact dir. Each declares its display name, path prefix,
// and rendering rules in a _meta.json the extension writes. The
// built-in repos (meadowHome, minio) have their own dedicated endpoints;
// the "structured state" tab in the viewer is driven by what's
// discovered here.

interface StateRepoMeta {
  displayName?: string;
  pathPrefix?: string;
  tableNameSuffixRegex?: string;
  recordKeyMap?: Record<string, string[]>;
  eventsLikeTables?: string[];
}

function listExtensionStateRepoNames(scenarioDir: string): string[] {
  if (!existsSync(scenarioDir)) return [];
  return readdirSync(scenarioDir)
    .filter((name) => name.endsWith("-state-repo"))
    .filter((name) => name !== "meadowHome-state-repo" && name !== "minio-state-repo")
    .filter((name) => {
      try { return statSync(path.join(scenarioDir, name)).isDirectory(); }
      catch { return false; }
    });
}

function readStateRepoMeta(repoPath: string): StateRepoMeta {
  const metaPath = path.join(repoPath, "_meta.json");
  if (!existsSync(metaPath)) return {};
  try {
    return JSON.parse(readFileSync(metaPath, "utf8")) as StateRepoMeta;
  } catch {
    return {};
  }
}

// API: list extension state repos with their rendering meta
app.get("/api/:runId/:testSlug/state-repos", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.json([]);
  const repos = listExtensionStateRepoNames(dir).map((name) => ({
    name,
    ...readStateRepoMeta(path.join(dir, name)),
  }));
  res.json(repos);
});

// API: list commits for a named extension state repo
app.get("/api/:runId/:testSlug/state-commits/:repoName", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.json([]);

  const repoName = req.params.repoName;
  if (!repoName.endsWith("-state-repo") || repoName.includes("/") || repoName.includes("..")) {
    return res.status(400).json({ error: "Invalid repo name" });
  }
  const stateRepo = path.join(dir, repoName);
  if (!existsSync(stateRepo)) return res.json([]);

  const meta = readStateRepoMeta(stateRepo);
  const pathPrefix = meta.pathPrefix ?? "";

  try {
    const timelineMap = readTimeline(path.join(stateRepo, "timeline.jsonl"));

    const logOutput = execSync('git log --format="%H %aI %s" --reverse', {
      cwd: stateRepo,
      encoding: "utf8",
    }).trim();
    if (!logOutput) return res.json([]);

    const lines = logOutput.split("\n");
    const commits: {
      timestamp: string;
      commitHash: string;
      commitMessage: string;
      changedFiles: string[];
    }[] = [];
    let prevHash: string | null = null;

    for (const line of lines) {
      const [hash, gitTimestamp, ...msgParts] = line.split(" ");
      const commitMessage = msgParts.join(" ");
      const timelineEntry = timelineMap.get(hash);
      const timestamp = timelineEntry?.timestamp ?? gitTimestamp;

      const rawFiles = gitChangedFiles(stateRepo, hash, prevHash);

      const changedFiles = pathPrefix
        ? rawFiles.filter((f) => f.startsWith(pathPrefix)).map((f) => f.slice(pathPrefix.length))
        : rawFiles;

      commits.push({ timestamp, commitHash: hash, commitMessage, changedFiles });
      prevHash = hash;
    }
    res.json(commits);
  } catch {
    res.json([]);
  }
});

// API: all table YAMLs at a state-repo commit
app.get("/api/:runId/:testSlug/state-commit/:repoName/:hash", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });

  const repoName = req.params.repoName;
  if (!repoName.endsWith("-state-repo") || repoName.includes("/") || repoName.includes("..")) {
    return res.status(400).json({ error: "Invalid repo name" });
  }
  const stateRepo = path.join(dir, repoName);
  if (!existsSync(stateRepo)) {
    return res.status(404).json({ error: "No such state repo" });
  }
  const meta = readStateRepoMeta(stateRepo);
  const pathPrefix = meta.pathPrefix ?? "";

  try {
    const files = gitFilesAtRevision(stateRepo, req.params.hash)
      .filter((f) => !pathPrefix || f.startsWith(pathPrefix));

    const tables: Record<string, string> = {};
    for (const f of files) {
      const name = (pathPrefix ? f.slice(pathPrefix.length) : f).replace(/\.yaml$/, "");
      try {
        tables[name] = gitFileContentAtRevision(stateRepo, req.params.hash, f);
      } catch {
        tables[name] = "";
      }
    }
    res.json(tables);
  } catch {
    res.status(404).json({ error: "Commit not found" });
  }
});

// API: list minio commits
app.get("/api/:runId/:testSlug/minio-commits", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.json([]);

  const minioStateRepo = path.join(dir, "minio-state-repo");
  if (!existsSync(minioStateRepo)) {
    return res.json([]);
  }
  try {
    // Use timeline.jsonl for millisecond-precision timestamps
    const timelineMap = readTimeline(path.join(minioStateRepo, "timeline.jsonl"));

    const logOutput = execSync('git log --format="%H %aI %s" --reverse', {
      cwd: minioStateRepo,
      encoding: "utf8",
    }).trim();
    if (!logOutput) return res.json([]);

    const lines = logOutput.split("\n");
    const commits: {
      timestamp: string;
      commitHash: string;
      commitMessage: string;
      changedFiles: string[];
    }[] = [];
    let prevHash: string | null = null;

    for (const line of lines) {
      const [hash, gitTimestamp, ...msgParts] = line.split(" ");
      const commitMessage = msgParts.join(" ");
      const timelineEntry = timelineMap.get(hash);
      const timestamp = timelineEntry?.timestamp ?? gitTimestamp;

      const changedFiles = gitChangedFiles(minioStateRepo, hash, prevHash)
        .filter(file => file.startsWith("objects/"))
        .map(file => file.slice("objects/".length));

      commits.push({ timestamp, commitHash: hash, commitMessage, changedFiles });
      prevHash = hash;
    }
    res.json(commits);
  } catch {
    res.json([]);
  }
});

// API: all objects at a minio commit
app.get("/api/:runId/:testSlug/minio-commit/:hash", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });

  const minioStateRepo = path.join(dir, "minio-state-repo");
  if (!existsSync(minioStateRepo)) {
    return res.status(404).json({ error: "No minio state repo" });
  }
  try {
    const files = gitFilesAtRevision(minioStateRepo, req.params.hash)
      .filter((f) => f.startsWith("objects/"));

    const objects: Record<string, string> = {};
    for (const f of files) {
      const key = f.slice("objects/".length);
      try {
        objects[key] = gitFileContentAtRevision(minioStateRepo, req.params.hash, f);
      } catch {
        objects[key] = "";
      }
    }
    res.json(objects);
  } catch {
    res.status(404).json({ error: "Commit not found" });
  }
});

// API: uncommitted file entries from manifest
app.get("/api/:runId/:testSlug/uncommitted", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).json({ error: "Scenario not found" });

  const manifestPath = path.join(dir, "manifest.json");
  if (!existsSync(manifestPath)) {
    return res.json([]);
  }
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    res.json(manifest.uncommittedEntries || []);
  } catch {
    res.json([]);
  }
});

// API: read uncommitted file content from the working tree of meadowHome-state-repo
app.get("/api/:runId/:testSlug/uncommitted-file/*", (req, res) => {
  const dir = safeScenarioDir(req.params.runId, req.params.testSlug);
  if (!dir) return res.status(404).send("Scenario not found");

  const meadowHomeStateRepo = path.join(dir, "meadowHome-state-repo");
  if (!existsSync(meadowHomeStateRepo)) {
    return res.status(404).send("No state repo");
  }

  const filePath = (req.params as Record<string, string>)["0"];
  const resolved = path.resolve(meadowHomeStateRepo, filePath);
  if (!resolved.startsWith(meadowHomeStateRepo + path.sep)) {
    return res.status(400).send("Invalid path");
  }
  // Snapshots keep the final working tree as a commit rather than as files.
  try {
    const gitDir = path.join(meadowHomeStateRepo, ".git");
    const content = execFileSync("git", ["--git-dir", gitDir, "show", `${FINAL_WORKTREE_REF}:${filePath}`], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return res.type("text/plain").send(content);
  } catch {
    // Not in the snapshot commit, or an older artifact with a full working tree.
  }
  if (!existsSync(resolved)) {
    return res.status(404).send("File not found");
  }

  try {
    const content = readFileSync(resolved, "utf8");
    res.type("text/plain").send(content);
  } catch {
    res.status(500).send("Failed to read file");
  }
});

// API: run-level notes
app.get("/api/:runId/notes", (req, res) => {
  const runDir = safeRunDir(req.params.runId);
  if (!runDir) return res.status(404).send("Run not found");

  const notesPath = path.join(runDir, "notes.md");
  if (existsSync(notesPath)) {
    res.type("text/plain").send(readFileSync(notesPath, "utf8"));
  } else {
    res.status(404).send("No notes found");
  }
});

// This is dev-only tooling — the Vite dev server (port 5175) serves the client
// and proxies /api requests here. No static file serving needed.

const PORT = parseInt(process.env.REPORT_VIEWER_PORT || "3456", 10);
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) app.listen(PORT, () => {
  console.log(`SpecBench viewer running at http://localhost:${PORT}`);
  console.log(`Artifacts root: ${CURRENT_ARTIFACTS_ROOT}`);
});
