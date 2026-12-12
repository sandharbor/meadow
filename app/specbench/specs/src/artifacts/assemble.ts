import { currentArtifactsDirectory } from '../../../../shared_code/shared_dev/toolingConfig.ts';
import type { SourceCommand } from "./sourceCommand.js";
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

import { execFileSync, execSync, fork, type ChildProcess } from "child_process";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "fs";
import os from "os";
import path from "path";
import { performance } from "perf_hooks";
import { sourceChangeCategoriesOf, type SourceChangeCategory, type SourceChangeDefinition } from "../../../../shared_code/shared_dev/sourceChangesTypes.js";
import { loadDocumentRegistry } from '../../../../concepts/loadRegistry.js';
import { readScenarioDocuments } from './documentSnapshot.js';
import { isWorkflowStepEvidence, WORKFLOW_STEP_EVIDENCE_FILE, type WorkflowStepCheck, type WorkflowStepEvidence } from './workflowStepChecks.js';
import * as bundleDocExports from "../bundle-docs/index.ts";
import { isBundleMode, type BundleMode } from "../run/bundleMode.ts";
import {
  isExecutionSurface,
  executionSurfacesFor,
  type ExecutionSurface,
} from "../run/executionSurface.ts";
import {
  MEADOW_HOME_FINAL_STATUS_FILE,
  SHARED_OBJECTS_DIRECTORY,
  objectsDirectoryOf,
  packSharedObjectStore,
} from "../run/stateRepoCompaction.ts";
import { compactManifest, contentBlobGitDir, expandManifest } from "./manifestEncoding.ts";
import { declaredScenarioOptions } from "./declaredScenarioOptions.js";
import { declaredScenarioAreaIds } from "./declaredScenarioAreas.js";
import { assembleScenarioVideo, findScenarioRecording, SCENARIO_RECORDING_FORMAT } from './scenarioVideo.js';
import {
  collectReferencedCliFixtures,
  type TestSourceFixture,
} from "./testSourceFixtures.ts";

const registry = await loadDocumentRegistry();
const exportNameToConceptId = registry.exportNameToId;
const acceptanceIds = new Set(registry.acceptanceConcepts.map(concept => concept.id));

// Build a parallel map for bundle doc exports
const bundleExportNameToDocId = new Map<string, string>();
for (const [key, value] of Object.entries(bundleDocExports)) {
  if (value && typeof value === "object" && "id" in value && typeof value.id === "string") {
    bundleExportNameToDocId.set(key, value.id);
  }
}

function extractImportedConceptIds(testSource: string, acceptedIds: ReadonlySet<string>): string[] {
  const re = /import\s+\{([^}]+)\}\s+from\s+["'][^"']*concepts[^"']*["']/g;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of testSource.matchAll(re)) {
    const names = match[1].split(",").map((s) => s.trim()).filter(Boolean);
    for (const name of names) {
      const conceptId = exportNameToConceptId.get(name.split(/\s+as\s+/)[0]);
      if (conceptId && acceptedIds.has(conceptId) && !seen.has(conceptId)) {
        seen.add(conceptId);
        ids.push(conceptId);
      }
    }
  }
  return ids;
}

const extractAcceptanceConceptIds = (source: string) => extractImportedConceptIds(source, acceptanceIds);

function extractBundleDocIds(testSource: string): string[] {
  const match = testSource.match(
    /import\s+\{([^}]+)\}\s+from\s+["'][^"']*bundle-docs[^"']*["']/
  );
  if (!match) return [];

  const names = match[1].split(",").map((s) => s.trim()).filter(Boolean);
  return names
    .map((name) => bundleExportNameToDocId.get(name.split(/\s+as\s+/)[0]))
    .filter((id): id is string => !!id);
}

interface StateCommit {
  timestamp: string;
  commitHash: string;
  commitMessage: string;
  changedFiles: string[];
}

interface StateCommitMeta {
  timestamp: string;
  commitHash: string;
  commitMessage: string;
  changedFiles: string[];
}

interface LogEntry {
  timestamp: string;
  source: string;
  level: string;
  message: string;
}

type KeyFrame = import('./scenarioCheckpoints.js').RecordedKeyFrame;

interface UncommittedEntry {
  timestamp: string;
  message: string;
  uncommittedFiles: { status: string; path: string }[];
}

interface FinalMeadowHomeStateCheck {
  mode: "asserted" | "skipped";
  accepted: boolean;
  timestamp: string;
  allowedUntracked?: string[];
  allowedModified?: string[];
  observedUntracked?: string[];
  observedModified?: { status: string; path: string }[];
}

interface RawTickEntry {
  timestamp: string;
  tickIndex: number;
  isCheckpoint: boolean;
  checkpointMessage?: string;
  sourceCommand?: SourceCommand;
  files: string[];
  uncommittedFiles: { path: string; status: string }[];
  uncommittedFileContents?: Record<string, string>;
  ignoredFiles?: string[];
  ignoredFileContents?: Record<string, string>;
  gitHeadSha?: string;
  gitBranchHeads?: Record<string, string>;
  s3Keys?: string[];
  s3ObjectContents?: Record<string, string>;
  stateRecordContents?: Record<string, string>;
}

interface ProcessedTick {
  timestamp: string;
  tickIndex: number;
  isCheckpoint: boolean;
  checkpointMessage?: string;
  sourceCommand?: SourceCommand;
  fileCount: number;
  uncommittedCount: number;
  uncommittedFiles: { path: string; status: string }[];
  uncommittedFileContents: Record<string, string>;
  ignoredFiles: string[];
  ignoredFileContents?: Record<string, string>;
  gitHeadSha?: string;
  gitBranchHeads?: Record<string, string>;
  addedFiles: string[];
  removedFiles: string[];
  changedUncommitted: boolean;
  changedGitHead: boolean;
  changedGitBranches: boolean;
  s3KeyCount: number;
  s3AddedKeys: string[];
  s3ModifiedKeys: string[];
  s3RemovedKeys: string[];
  s3Changed: boolean;
  s3ObjectContents?: Record<string, string>;
  stateRecordCount: number;
  stateAddedRecords: string[];
  stateModifiedRecords: string[];
  stateRemovedRecords: string[];
  stateChanged: boolean;
  stateRecordContents?: Record<string, string>;
}

interface ConsolidatedTickGroup {
  startIndex: number;
  endIndex: number;
  tickCount: number;
  startTimestamp: string;
  endTimestamp: string;
}

interface TickData {
  ticks: ProcessedTick[];
  consolidatedTicks: ConsolidatedTickGroup[];
  tickFileListing: Record<number, string[]>;
  s3KeyListing: Record<number, string[]>;
  tickConfig: { intervalMs: number; totalTicks: number; totalDurationMs: number };
}

interface Manifest {
  scenarioId?: string;
  codeRevision?: string;
  uncommittedCode?: boolean;
  testName: string;
  description: string;
  nameText?: import("../../../../concepts/types.js").ConceptText;
  descriptionText?: import("../../../../concepts/types.js").ConceptText;
  sections?: import("../../../../concepts/acceptance.js").ScenarioSection[];
  status: string;
  startTime: string;
  endTime: string;
  homeCommits: StateCommit[];
  homeCommitMeta: StateCommitMeta[];
  minioCommitMeta: StateCommitMeta[];
  /**
   * Commit metadata for any extension-contributed state repos found in
   * the test artifact dir, keyed by repo basename. Empty in the
   * standalone base suite.
   */
  extensionCommitMeta: Record<string, StateCommitMeta[]>;
  logs: LogEntry[];
  uncommittedEntries: UncommittedEntry[];
  testSourceFile: string;
  testSource: string;
  testSourceFixtures: TestSourceFixture[];
  testSourceChanges?: SourceChangeDefinition[];
  /** The first declared starting shape, kept for readers of earlier reports. */
  bundleMode: BundleMode | null;
  /** Every declared starting shape; absent from reports captured before scenarios could declare several. */
  bundleModes: BundleMode[];
  executionSurface: ExecutionSurface;
  featureFlags: Record<string, boolean>;
  featureFlagDefaults?: Record<string, boolean>;
  executionSurfaces: ExecutionSurface[];
  conceptIds: string[];
  bundleDocIds: string[];
  appAreaDocIds: string[];
  subAreaDocIds: string[];
  designPressureIds?: string[];
  workflowStepChecks?: WorkflowStepCheck[];
  workflowStepEvidence?: WorkflowStepEvidence[];
  sourceChangeCategories: SourceChangeCategory[];
  keyFrames: KeyFrame[];
  checkpoints?: import('./scenarioCheckpoints.js').RecordedCheckpoint[];
  ticks: ProcessedTick[];
  consolidatedTicks: ConsolidatedTickGroup[];
  tickFileListing: Record<number, string[]>;
  tickConfig: { intervalMs: number; totalTicks: number; totalDurationMs: number };
  /** Frame rate of the scenario's video, for stepping through it frame by frame. */
  videoFramesPerSecond: number;
}

interface AssemblyTimingStep {
  name: string;
  ms: number;
}

interface AssemblyTiming {
  version: number;
  testName: string;
  status: string;
  startTime: string;
  endTime: string;
  startedAt: string;
  endedAt: string;
  totalMs: number;
  steps: AssemblyTimingStep[];
  artifacts: Record<string, number | string | null>;
}

interface AssemblyTimingSummary {
  version: number;
  runId: string;
  concurrency: number;
  videoCollectMs: number;
  parallelAssemblyMs: number;
  scenarios: (AssemblyTiming & {
    parentForkMs?: number;
    videoCopyMs?: number;
    videoBytes?: number;
  })[];
  totalsByStep: AssemblyTimingStep[];
}

function measured<T>(steps: AssemblyTimingStep[], name: string, fn: () => T): T {
  const start = performance.now();
  try {
    return fn();
  } finally {
    steps.push({ name, ms: performance.now() - start });
  }
}

function fileSizeOrNull(filePath: string): number | null {
  try {
    return statSync(filePath).size;
  } catch {
    return null;
  }
}

function writeJsonFile(filePath: string, value: unknown): number {
  const json = JSON.stringify(value, null, 2);
  writeFileSync(filePath, json);
  return Buffer.byteLength(json);
}

interface ReportMetaHealthPoint {
  pct: number;
  timestamp: string;
  errorCount: number;
  warnCount: number;
  uncommittedTrackedFiles: number;
  uncommittedTrackedFolders: number;
  uncommittedUntrackedFiles: number;
  uncommittedUntrackedFolders: number;
}

interface ScenarioReportMeta {
  version: 1;
  scenarioInfo: {
    testName: string;
    description: string;
    nameText?: import("../../../../concepts/types.js").ConceptText;
    descriptionText?: import("../../../../concepts/types.js").ConceptText;
    sections?: import("../../../../concepts/acceptance.js").ScenarioSection[];
    duration: number | null;
    bundleMode: BundleMode | null;
    bundleModes: BundleMode[];
    executionSurface: ExecutionSurface;
    featureFlags: Record<string, boolean>;
    executionSurfaces: ExecutionSurface[];
    conceptIds: string[];
    bundleDocIds: string[];
    appAreaDocIds: string[];
    subAreaDocIds: string[];
  designPressureIds?: string[];
    workflowStepChecks?: WorkflowStepCheck[];
    workflowStepEvidence?: WorkflowStepEvidence[];
    sourceChangeCategories: SourceChangeCategory[];
    keyFrames: { docId: string; filename: string; timestamp?: string }[];
    failureReason?: string;
  };
  summary: {
    totalErrorCount: number;
    totalWarnCount: number;
    hasUncommittedAtEnd: boolean;
    uncommittedFileCountAtEnd: number;
    hasIssues: boolean;
  };
  health: {
    points: ReportMetaHealthPoint[];
    hasUncommittedAtEnd: boolean;
    hasAnyData: boolean;
  };
}

interface RunReportMeta {
  version: 1;
  totalDurationSeconds: number | null;
  scenarios: Record<
    string,
    {
      totalErrorCount: number;
      totalWarnCount: number;
      hasUncommittedAtEnd: boolean;
      hasIssues: boolean;
    }
  >;
}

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

const ARTIFACTS_BASE = currentArtifactsDirectory();

function extractGitCommits(
  stateRepo: string,
  pathPrefix: string,
  timingSteps?: AssemblyTimingStep[],
  stepPrefix?: string
): StateCommit[] {
  if (!existsSync(stateRepo)) return [];
  const time = <T>(name: string, fn: () => T): T =>
    timingSteps && stepPrefix ? measured(timingSteps, `${stepPrefix}:${name}`, fn) : fn();

  const timelineMap = readTimeline(path.join(stateRepo, "timeline.jsonl"));
  // One `git log --name-only` equals diffing each listed commit against the
  // one before it only for a linear history; otherwise compare pairwise.
  let hasMerges = false;
  try {
    hasMerges = execFileSync("git", ["rev-list", "--merges", "-n", "1", "HEAD"], {
      cwd: stateRepo, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
    }).trim().length > 0;
  } catch {
    return [];
  }
  if (hasMerges) return extractGitCommitsPairwise(stateRepo, pathPrefix, timelineMap, time);
  let logOutput: string;
  try {
    logOutput = time("git log", () =>
      execFileSync(
        "git",
        [
          "log",
          "--format=%x00%H %aI %s",
          "--name-only",
          "--root",
          "--reverse",
          "--no-renames",
          "-m",
          "--first-parent",
        ],
        {
          cwd: stateRepo,
          encoding: "utf8",
          maxBuffer: 256 * 1024 * 1024,
          stdio: ["pipe", "pipe", "pipe"],
        }
      )
    );
  } catch {
    return [];
  }

  if (!logOutput) return [];

  const commits: StateCommit[] = [];
  const chunks = logOutput.split("\0").slice(1);
  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    const header = lines[0];
    if (!header) continue;
    const sp1 = header.indexOf(" ");
    if (sp1 === -1) continue;
    const sp2 = header.indexOf(" ", sp1 + 1);
    const hash = header.slice(0, sp1);
    const gitTimestamp = sp2 === -1 ? header.slice(sp1 + 1) : header.slice(sp1 + 1, sp2);
    const commitMessage = sp2 === -1 ? "" : header.slice(sp2 + 1);
    const timelineEntry = timelineMap.get(hash);
    const timestamp = timelineEntry?.timestamp ?? gitTimestamp;

    const rawFiles: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      if (lines[i]) rawFiles.push(lines[i]);
    }
    const changedFiles = pathPrefix
      ? rawFiles.filter((f) => f.startsWith(pathPrefix)).map((f) => f.slice(pathPrefix.length))
      : rawFiles;

    commits.push({ timestamp, commitHash: hash, commitMessage, changedFiles });
  }

  return commits;
}

/** Every commit listed by `git log`, diffed against the commit listed before it. */
function extractGitCommitsPairwise(
  stateRepo: string,
  pathPrefix: string,
  timelineMap: ReturnType<typeof readTimeline>,
  time: <T>(name: string, fn: () => T) => T,
): StateCommit[] {
  let logOutput: string;
  try {
    logOutput = time("git log", () => execSync('git log --format="%H %aI %s" --reverse', {
      cwd: stateRepo,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim());
  } catch {
    return [];
  }
  if (!logOutput) return [];
  const commits: StateCommit[] = [];
  let prevHash: string | null = null;
  for (const line of logOutput.split("\n")) {
    const [hash, gitTimestamp, ...msgParts] = line.split(" ");
    const commitMessage = msgParts.join(" ");
    const timestamp = timelineMap.get(hash)?.timestamp ?? gitTimestamp;
    const listed = prevHash
      ? time("diff-tree", () => execSync(`git diff-tree --no-commit-id --name-only -r ${prevHash} ${hash}`, { cwd: stateRepo, encoding: "utf8" }))
      : time("ls-tree", () => execSync(`git ls-tree -r --name-only ${hash}`, { cwd: stateRepo, encoding: "utf8" }));
    const files = listed.trim().split("\n").filter(Boolean);
    const changedFiles = pathPrefix
      ? files.filter((f) => f.startsWith(pathPrefix)).map((f) => f.slice(pathPrefix.length))
      : files;
    commits.push({ timestamp, commitHash: hash, commitMessage, changedFiles });
    prevHash = hash;
  }
  return commits;
}

function extractHomeCommits(
  stateRepo: string,
  timingSteps?: AssemblyTimingStep[],
  stepPrefix = "home commits"
): StateCommit[] {
  return extractGitCommits(stateRepo, "", timingSteps, stepPrefix);
}

/**
 * Discover any extension-contributed state-repo directories in a test
 * artifact dir. The two built-in state repos (`meadowHome-state-repo`,
 * `minio-state-repo`) are excluded — extensions add others (e.g. for
 * structured backing stores) that this function picks up generically.
 */
function listExtensionStateRepos(testDir: string): string[] {
  if (!existsSync(testDir)) return [];
  return readdirSync(testDir)
    .filter((name) => name.endsWith("-state-repo"))
    .filter((name) => name !== "meadowHome-state-repo" && name !== "minio-state-repo")
    .filter((name) => {
      try { return statSync(path.join(testDir, name)).isDirectory(); }
      catch { return false; }
    });
}

/**
 * Optional metadata file an extension can drop at the root of its state
 * repo to declare how the repo should be interpreted. Currently used for
 * the path prefix under which tracked records live; the SpecBench viewer
 * may also read it for display purposes.
 */
interface StateRepoMeta {
  pathPrefix?: string;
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

function extractStateCommitMeta(stateRepo: string, pathPrefix = "home/"): StateCommitMeta[] {
  return extractGitCommits(stateRepo, pathPrefix);
}

// Normalize Playwright console message types to match backend log level convention.
// Playwright's msg.type() returns 'warning' (not 'warn'), and lowercase values.
function normalizeFrontendLevel(raw: string): string {
  switch (raw) {
    case "warning":
      return "WARN";
    default:
      return raw.toUpperCase();
  }
}

// Browser resource-loading 403/404 from preview iframe are expected in e2e
// (e.g. iframe reloads while a new preview is being generated).
// Must stay in sync with the same patterns in test-fixtures.ts.
const benignPatterns = [
  /Failed to load resource: the server responded with a status of 403/,
  /Failed to load resource: the server responded with a status of 404/,
];

interface ExpectedErrorWindow {
  pattern: string;
  startTime: string;
  endTime: string | null;
}

function isBenignLogEntry(log: LogEntry, expectedWindows?: ExpectedErrorWindow[]): boolean {
  if (benignPatterns.some((p) => p.test(log.message))) return true;
  if (expectedWindows) {
    return expectedWindows.some(w =>
      new RegExp(w.pattern).test(log.message) &&
      log.timestamp >= w.startTime &&
      (w.endTime === null || log.timestamp <= w.endTime)
    );
  }
  return false;
}

function readFinalMeadowHomeStateCheck(testDir: string): FinalMeadowHomeStateCheck | null {
  const checkPath = path.join(testDir, "final-meadowhome-state-check.json");
  if (!existsSync(checkPath)) return null;
  try {
    return JSON.parse(readFileSync(checkPath, "utf8")) as FinalMeadowHomeStateCheck;
  } catch {
    return null;
  }
}

function parseFrontendLog(logPath: string): LogEntry[] {
  if (!existsSync(logPath)) return [];
  const content = readFileSync(logPath, "utf8").trim();
  if (!content) return [];

  const entries: LogEntry[] = [];
  for (const line of content.split("\n")) {
    // Format: 2026-02-26T12:00:00.000Z [level] message
    const match = line.match(/^(\S+)\s+\[(\w+)]\s+(.*)$/);
    if (match) {
      entries.push({
        timestamp: match[1],
        source: "frontend",
        level: normalizeFrontendLevel(match[2]),
        message: match[3],
      });
    } else if (entries.length > 0) {
      entries[entries.length - 1].message += `\n${line}`;
    } else {
      entries.push({ timestamp: "", source: "frontend", level: "INFO", message: line });
    }
  }
  return entries;
}

function parseBackendLog(logPath: string): LogEntry[] {
  if (!existsSync(logPath)) return [];
  const content = readFileSync(logPath, "utf8").trim();
  if (!content) return [];

  return content.split("\n").map((line) => {
    // Format: 2026-02-26T12:00:00.000Z - [INFO ] message
    const match = line.match(/^(\S+)\s+-\s+\[(\w+)\s*]\s+(.*)$/);
    if (match) {
      return {
        timestamp: match[1],
        source: "backend",
        level: match[2].toUpperCase(),
        message: match[3],
      };
    }
    return { timestamp: "", source: "backend", level: "INFO", message: line };
  });
}

function readUncommittedLog(logPath: string): UncommittedEntry[] {
  if (!existsSync(logPath)) return [];
  const content = readFileSync(logPath, "utf8").trim();
  if (!content) return [];
  return content.split("\n").map((line) => JSON.parse(line) as UncommittedEntry);
}

const TICK_LOG = "ticks.jsonl";
const TICK_LISTING_FIELDS = ["files", "uncommittedFiles", "ignoredFiles", "gitBranchHeads", "s3Keys"] as const;
type TickListingField = typeof TICK_LISTING_FIELDS[number];

/**
 * Tick data from an earlier assembly. A run's tick logs are dropped once the
 * manifest carries their data, so re-assembly reuses the manifest.
 */
function previouslyAssembledTickData(testDir: string): TickData | null {
  const manifestPath = path.join(testDir, "manifest.json");
  if (!existsSync(manifestPath)) return null;
  try {
    const manifest = expandManifest(JSON.parse(readFileSync(manifestPath, "utf8")) as Partial<TickData>, testDir);
    if (!Array.isArray(manifest.ticks) || !manifest.tickConfig) return null;
    return {
      ticks: manifest.ticks,
      consolidatedTicks: manifest.consolidatedTicks ?? [],
      tickFileListing: manifest.tickFileListing ?? {},
      s3KeyListing: manifest.s3KeyListing ?? {},
      tickConfig: manifest.tickConfig,
    };
  } catch {
    return null;
  }
}

function processTickLog(testDir: string): TickData {
  const tickConfigPath = path.join(testDir, "tick-config.json");

  const defaultConfig = { intervalMs: 500, totalTicks: 0, totalDurationMs: 0 };
  const emptyResult: TickData = {
    ticks: [],
    consolidatedTicks: [],
    tickFileListing: {},
    s3KeyListing: {},
    tickConfig: defaultConfig,
  };

  const tickLogPath = path.join(testDir, TICK_LOG);
  if (!existsSync(tickLogPath)) return previouslyAssembledTickData(testDir) ?? emptyResult;

  const content = readFileSync(tickLogPath, "utf8").trim();
  if (!content) return emptyResult;

  const rawTicks: {
    raw: RawTickEntry;
    hadFiles: boolean;
    hadUncommittedDelta: boolean;
    hadS3Keys: boolean;
    hadGitBranches: boolean;
  }[] = [];
  const carried: Partial<Pick<RawTickEntry, TickListingField>> = {};
  for (const line of content.split("\n")) {
    let row: Partial<RawTickEntry>;
    try { row = JSON.parse(line) as Partial<RawTickEntry>; }
    catch { continue; }
    // A listing left out of a row is unchanged since the previous row.
    for (const field of TICK_LISTING_FIELDS) {
      if (row[field] !== undefined) Object.assign(carried, { [field]: row[field] });
    }
    rawTicks.push({
      raw: { ...row, files: [], uncommittedFiles: [], ...carried } as RawTickEntry,
      hadFiles: row.files !== undefined,
      hadUncommittedDelta:
        row.uncommittedFiles !== undefined ||
        row.uncommittedFileContents !== undefined ||
        row.ignoredFiles !== undefined ||
        row.ignoredFileContents !== undefined,
      hadS3Keys: row.s3Keys !== undefined,
      hadGitBranches: row.gitBranchHeads !== undefined,
    });
  }

  if (rawTicks.length === 0) return emptyResult;

  // Read tick config
  let intervalMs = 500;
  if (existsSync(tickConfigPath)) {
    try {
      const cfg = JSON.parse(readFileSync(tickConfigPath, "utf8"));
      intervalMs = cfg.intervalMs || 500;
    } catch { /* use default */ }
  }

  // Process ticks: compute diffs between consecutive entries
  const processedTicks: ProcessedTick[] = [];
  const tickFileListing: Record<number, string[]> = {};
  const s3KeyListing: Record<number, string[]> = {};
  let prevFiles: Set<string> | null = null;
  let prevS3Keys: Set<string> | null = null;
  let prevS3ObjectContents: Record<string, string> | null = null;
  let prevStateRecords: Set<string> | null = null;
  let prevStateRecordContents: Record<string, string> | null = null;
  let latestUncommittedFileContents: Record<string, string> = {};
  let latestIgnoredFileContents: Record<string, string> = {};
  let latestStateRecordContents: Record<string, string> | null = null;
  let prevUncommittedKey = "";
  let prevGitHead = "";
  let prevGitBranches = "{}";

  for (const { raw, hadFiles, hadUncommittedDelta, hadS3Keys, hadGitBranches } of rawTicks) {
    const isFirstTick: boolean = prevFiles === null;
    const currentFiles: Set<string> = isFirstTick || hadFiles ? new Set(raw.files) : prevFiles!;
    const rawS3 = raw.s3Keys || [];
    const currentS3Keys: Set<string> = isFirstTick || hadS3Keys ? new Set(rawS3) : prevS3Keys!;
    if (raw.stateRecordContents !== undefined) {
      latestStateRecordContents = raw.stateRecordContents;
    }
    const currentStateRecordContents = latestStateRecordContents;
    const rawStateRecords = currentStateRecordContents ? Object.keys(currentStateRecordContents).sort() : [];
    const currentStateRecords = rawStateRecords.length > 0 ? new Set(rawStateRecords) : new Set<string>();

    let currentUncommittedKey = prevUncommittedKey;
    if (isFirstTick || hadUncommittedDelta) {
      if (raw.uncommittedFileContents !== undefined) {
        latestUncommittedFileContents = {
          ...latestUncommittedFileContents,
          ...raw.uncommittedFileContents,
        };
      }
      const activeUncommittedPaths = new Set(
        raw.uncommittedFiles
          .filter((f) => !f.path.endsWith("/") && !f.status.includes("D") && f.status !== "deleted")
          .map((f) => f.path)
      );
      latestUncommittedFileContents = Object.fromEntries(
        Object.entries(latestUncommittedFileContents).filter(([filePath]) =>
          activeUncommittedPaths.has(filePath)
        )
      );
      if (raw.ignoredFileContents !== undefined) {
        latestIgnoredFileContents = {
          ...latestIgnoredFileContents,
          ...raw.ignoredFileContents,
        };
      }
      const activeIgnoredPaths = new Set(raw.ignoredFiles ?? []);
      latestIgnoredFileContents = Object.fromEntries(
        Object.entries(latestIgnoredFileContents).filter(([filePath]) =>
          activeIgnoredPaths.has(filePath)
        )
      );
      currentUncommittedKey = JSON.stringify(
        [
          ...raw.uncommittedFiles.map((f) => `${f.status}:${f.path}`),
          ...Object.entries(latestUncommittedFileContents).map(([filePath, content]) => `content:${filePath}:${content}`),
          ...Object.entries(latestIgnoredFileContents).map(([filePath, content]) => `ignored:${filePath}:${content}`),
        ].sort()
      );
    }
    const currentGitHead = raw.gitHeadSha || "";
    const currentGitBranches = isFirstTick || hadGitBranches ? JSON.stringify(raw.gitBranchHeads ?? {}) : prevGitBranches;

    let addedFiles: string[] = [];
    let removedFiles: string[] = [];
    let changedUncommitted = false;
    let changedGitHead = false;
    let s3AddedKeys: string[] = [];
    let s3ModifiedKeys: string[] = [];
    let s3RemovedKeys: string[] = [];
    let s3Changed = false;
    let stateAddedRecords: string[] = [];
    let stateModifiedRecords: string[] = [];
    let stateRemovedRecords: string[] = [];
    let stateChanged = false;

    if (isFirstTick) {
      // First tick: all files are "added"
      addedFiles = raw.files;
      changedUncommitted = raw.uncommittedFiles.length > 0;
      changedGitHead = currentGitHead !== "";
      tickFileListing[raw.tickIndex] = raw.files;

      s3AddedKeys = rawS3;
      s3Changed = s3AddedKeys.length > 0;
      if (s3Changed || s3AddedKeys.length > 0) {
        s3KeyListing[raw.tickIndex] = rawS3;
      }

      stateAddedRecords = rawStateRecords;
      stateChanged = stateAddedRecords.length > 0;
    } else {
      if (hadFiles) {
        addedFiles = raw.files.filter((f) => !prevFiles!.has(f));
        removedFiles = [...prevFiles!].filter((f) => !currentFiles.has(f));
      }
      changedUncommitted = currentUncommittedKey !== prevUncommittedKey;
      changedGitHead = currentGitHead !== prevGitHead;

      // Store file listing only at change points
      if (addedFiles.length > 0 || removedFiles.length > 0) {
        tickFileListing[raw.tickIndex] = raw.files;
      }

      // S3 diffs
      if (hadS3Keys) {
        s3AddedKeys = rawS3.filter((k) => !prevS3Keys!.has(k));
        s3RemovedKeys = [...prevS3Keys!].filter((k) => !currentS3Keys.has(k));
      }
      if (raw.s3ObjectContents && prevS3ObjectContents) {
        s3ModifiedKeys = rawS3.filter((k) =>
          prevS3Keys!.has(k) &&
          raw.s3ObjectContents?.[k] !== undefined &&
          prevS3ObjectContents?.[k] !== undefined &&
          raw.s3ObjectContents[k] !== prevS3ObjectContents[k]
        );
      }
      s3Changed = s3AddedKeys.length > 0 || s3ModifiedKeys.length > 0 || s3RemovedKeys.length > 0;

      if (s3Changed) {
        s3KeyListing[raw.tickIndex] = rawS3;
      }

      if (currentStateRecordContents) {
        if (prevStateRecordContents === null) {
          stateAddedRecords = rawStateRecords;
          stateChanged = stateAddedRecords.length > 0;
        } else if (currentStateRecordContents !== prevStateRecordContents) {
          const previousContents = prevStateRecordContents;
          stateAddedRecords = rawStateRecords.filter((record) => !prevStateRecords!.has(record));
          stateModifiedRecords = rawStateRecords.filter((record) =>
            prevStateRecords!.has(record) &&
            currentStateRecordContents[record] !== undefined &&
            previousContents[record] !== undefined &&
            currentStateRecordContents[record] !== previousContents[record]
          );
          stateRemovedRecords = [...prevStateRecords!].filter((record) => !currentStateRecords.has(record));
          stateChanged = stateAddedRecords.length > 0 || stateModifiedRecords.length > 0 || stateRemovedRecords.length > 0;
        }
      }
    }

    processedTicks.push({
      timestamp: raw.timestamp,
      tickIndex: raw.tickIndex,
      isCheckpoint: raw.isCheckpoint,
      ...(raw.sourceCommand && { sourceCommand: raw.sourceCommand }),
      ...(raw.checkpointMessage !== undefined && { checkpointMessage: raw.checkpointMessage }),
      fileCount: raw.files.length,
      uncommittedCount: raw.uncommittedFiles.length,
      uncommittedFiles: raw.uncommittedFiles,
      uncommittedFileContents: raw.uncommittedFileContents ?? {},
      ignoredFiles: raw.ignoredFiles ?? [],
      ...(raw.ignoredFileContents !== undefined && { ignoredFileContents: raw.ignoredFileContents }),
      ...(raw.gitHeadSha !== undefined && { gitHeadSha: raw.gitHeadSha }),
      ...(raw.gitBranchHeads !== undefined && { gitBranchHeads: raw.gitBranchHeads }),
      addedFiles,
      removedFiles,
      changedUncommitted,
      changedGitHead,
      changedGitBranches: currentGitBranches !== prevGitBranches,
      s3KeyCount: currentS3Keys.size,
      s3AddedKeys,
      s3ModifiedKeys,
      s3RemovedKeys,
      s3Changed,
      ...(raw.s3ObjectContents !== undefined && { s3ObjectContents: raw.s3ObjectContents }),
      stateRecordCount: currentStateRecords.size,
      stateAddedRecords,
      stateModifiedRecords,
      stateRemovedRecords,
      stateChanged,
      ...(raw.stateRecordContents !== undefined && { stateRecordContents: raw.stateRecordContents }),
    });

    prevFiles = currentFiles;
    prevS3Keys = currentS3Keys;
    prevS3ObjectContents = raw.s3ObjectContents ?? null;
    prevStateRecords = currentStateRecords;
    prevStateRecordContents = currentStateRecordContents;
    prevUncommittedKey = currentUncommittedKey;
    prevGitHead = currentGitHead;
    prevGitBranches = currentGitBranches;
  }

  // Build consolidated tick groups: merge consecutive no-change ticks
  const consolidatedTicks: ConsolidatedTickGroup[] = [];
  let groupStart: number | null = null;

  for (let i = 0; i < processedTicks.length; i++) {
    const t = processedTicks[i];
    const hasChange =
      t.addedFiles.length > 0 ||
      t.removedFiles.length > 0 ||
      t.changedUncommitted ||
      t.changedGitHead ||
      t.changedGitBranches ||
      t.s3Changed ||
      t.stateChanged ||
      t.isCheckpoint;

    if (!hasChange) {
      if (groupStart === null) groupStart = i;
    } else {
      if (groupStart !== null) {
        consolidatedTicks.push({
          startIndex: processedTicks[groupStart].tickIndex,
          endIndex: processedTicks[i - 1].tickIndex,
          tickCount: i - groupStart,
          startTimestamp: processedTicks[groupStart].timestamp,
          endTimestamp: processedTicks[i - 1].timestamp,
        });
        groupStart = null;
      }
    }
  }
  // Close trailing group
  if (groupStart !== null) {
    const last = processedTicks.length - 1;
    consolidatedTicks.push({
      startIndex: processedTicks[groupStart].tickIndex,
      endIndex: processedTicks[last].tickIndex,
      tickCount: last - groupStart + 1,
      startTimestamp: processedTicks[groupStart].timestamp,
      endTimestamp: processedTicks[last].timestamp,
    });
  }

  const totalDurationMs =
    rawTicks.length >= 2
      ? new Date(rawTicks[rawTicks.length - 1].raw.timestamp).getTime() -
        new Date(rawTicks[0].raw.timestamp).getTime()
      : 0;

  return {
    ticks: processedTicks,
    consolidatedTicks,
    tickFileListing,
    s3KeyListing,
    tickConfig: {
      intervalMs,
      totalTicks: rawTicks.length,
      totalDurationMs,
    },
  };
}

/** Run async tasks with bounded concurrency. */
async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  const queue = [...items];
  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(concurrency, queue.length); i++) {
    workers.push(
      (async () => {
        while (queue.length > 0) {
          const item = queue.shift()!;
          await fn(item);
        }
      })()
    );
  }
  await Promise.all(workers);
}

type PoolResponse =
  | { type: "result"; id: number; ok: boolean; error?: string }
  | { type: "pack-result"; id: number; ok: boolean; packedObjects?: number; error?: string };

class AssemblyWorkerPool {
  private readonly workers: ChildProcess[] = [];
  private readonly idle: ChildProcess[] = [];
  private readonly waiters: ((worker: ChildProcess) => void)[] = [];
  private readonly pending = new Map<
    number,
    { resolve: (msg: PoolResponse) => void; reject: (err: Error) => void; worker: ChildProcess }
  >();
  private nextId = 1;
  private closed = false;

  constructor(private readonly workerScript: string, size: number) {
    for (let i = 0; i < size; i++) {
      this.spawnWorker();
    }
  }

  private spawnWorker(): ChildProcess {
    const child = fork(this.workerScript, ["--pool"], {
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    this.workers.push(child);
    child.on("message", (msg: PoolResponse) => {
      if (!msg || typeof msg !== "object" || typeof msg.id !== "number") return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      this.releaseWorker(child);
      entry.resolve(msg);
    });
    child.on("exit", (code, signal) => {
      this.removeWorker(child);
      for (const [id, entry] of this.pending.entries()) {
        if (entry.worker === child) {
          this.pending.delete(id);
          entry.reject(new Error(`Assembly worker exited unexpectedly (code=${code}, signal=${signal})`));
        }
      }
      if (!this.closed && this.waiters.length > 0) {
        this.spawnWorker();
      }
    });
    child.on("error", (err) => {
      for (const [id, entry] of this.pending.entries()) {
        if (entry.worker === child) {
          this.pending.delete(id);
          entry.reject(err);
        }
      }
    });
    this.releaseWorker(child);
    return child;
  }

  private removeWorker(worker: ChildProcess): void {
    const wIdx = this.workers.indexOf(worker);
    if (wIdx !== -1) this.workers.splice(wIdx, 1);
    const iIdx = this.idle.indexOf(worker);
    if (iIdx !== -1) this.idle.splice(iIdx, 1);
  }

  private releaseWorker(worker: ChildProcess): void {
    if (this.closed || worker.killed || !worker.connected) return;
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter(worker);
    } else {
      this.idle.push(worker);
    }
  }

  private acquireWorker(): Promise<ChildProcess> {
    const worker = this.idle.pop();
    if (worker && !worker.killed && worker.connected) {
      return Promise.resolve(worker);
    }
    if (this.workers.length === 0 && !this.closed) {
      return Promise.resolve(this.spawnWorker());
    }
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private async sendRequest(
    payload:
      | { type: "assemble"; testDir: string }
      | { type: "pack"; sharedObjectsDirectory: string }
  ): Promise<PoolResponse> {
    const worker = await this.acquireWorker();
    const id = this.nextId++;
    return new Promise<PoolResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, worker });
      worker.send({ ...payload, id }, (err) => {
        if (err) {
          this.pending.delete(id);
          this.releaseWorker(worker);
          reject(err);
        }
      });
    });
  }

  async assemble(testDir: string): Promise<void> {
    const res = await this.sendRequest({ type: "assemble", testDir });
    if (!res.ok) {
      throw new Error(`Assembly failed for ${path.basename(testDir)} (${res.error ?? "unknown error"})`);
    }
  }

  async packSharedObjects(sharedObjectsDirectory: string): Promise<{ packedObjects: number }> {
    const res = await this.sendRequest({ type: "pack", sharedObjectsDirectory });
    if (!res.ok || res.type !== "pack-result") {
      throw new Error(res.error ?? "Shared object packing failed");
    }
    return { packedObjects: res.packedObjects ?? 0 };
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    const active = [...this.workers];
    await Promise.all(
      active.map(
        (worker) =>
          new Promise<void>((resolve) => {
            if (worker.exitCode !== null || worker.killed) {
              resolve();
              return;
            }
            const timer = setTimeout(() => {
              worker.kill();
              resolve();
            }, 3000);
            worker.once("exit", () => {
              clearTimeout(timer);
              resolve();
            });
            try {
              if (worker.connected) {
                worker.send({ type: "shutdown" });
              } else {
                worker.kill();
              }
            } catch {
              worker.kill();
            }
          })
      )
    );
  }
}

function computeScenarioReportMeta(
  testDir: string,
  manifest: Manifest
): ScenarioReportMeta {
  const { testName, description, nameText, descriptionText, sections, startTime, endTime, logs, uncommittedEntries, bundleMode, bundleModes, executionSurface, executionSurfaces, featureFlags, conceptIds, bundleDocIds, appAreaDocIds, subAreaDocIds, designPressureIds, workflowStepChecks, workflowStepEvidence, sourceChangeCategories, keyFrames } = manifest;

  // Compute duration
  const duration = (startTime && endTime)
    ? (new Date(endTime).getTime() - new Date(startTime).getTime()) / 1000
    : null;

  // Read failure reason if present
  const failureReasonPath = path.join(testDir, "failure-reason.txt");
  const failureReason = existsSync(failureReasonPath)
    ? readFileSync(failureReasonPath, "utf8").trim()
    : undefined;

  const scenarioInfo = { scenarioId: manifest.scenarioId, testName, description, nameText, descriptionText, sections, duration, bundleMode, bundleModes, executionSurface, executionSurfaces, featureFlags, conceptIds, bundleDocIds, appAreaDocIds, subAreaDocIds, designPressureIds, workflowStepChecks, workflowStepEvidence, sourceChangeCategories, keyFrames, ...(failureReason && { failureReason }) };

  // Load expected error windows (written by the expectLogErrors fixture)
  const expectedWindowsPath = path.join(testDir, "expected-error-windows.json");
  const expectedWindows: ExpectedErrorWindow[] = existsSync(expectedWindowsPath)
    ? JSON.parse(readFileSync(expectedWindowsPath, "utf8"))
    : [];

  // Compute summary totals (skip benign browser resource errors)
  let totalErrorCount = 0;
  let totalWarnCount = 0;
  for (const log of logs) {
    if (isBenignLogEntry(log, expectedWindows)) continue;
    if (log.level === "ERROR") totalErrorCount++;
    else if (log.level === "WARN") totalWarnCount++;
  }
  const hasUncommittedAtEnd =
    uncommittedEntries.length > 0 &&
    uncommittedEntries[uncommittedEntries.length - 1].uncommittedFiles.length > 0;
  const uncommittedFileCountAtEnd =
    uncommittedEntries.length > 0
      ? uncommittedEntries[uncommittedEntries.length - 1].uncommittedFiles.length
      : 0;
  const finalMeadowHomeStateCheck = readFinalMeadowHomeStateCheck(testDir);
  const hasUnacceptedUncommittedAtEnd =
    hasUncommittedAtEnd && finalMeadowHomeStateCheck?.accepted !== true;
  const hasIssues = totalErrorCount > 0 || totalWarnCount > 0 || hasUnacceptedUncommittedAtEnd;

  // Build checkpoint timestamps from minio + any extension state repos'
  // commit metadata already extracted in-memory (same as server health endpoint).
  const checkpointTimestamps: string[] = [];
  const seenMessages = new Set<string>();

  for (const commits of [manifest.minioCommitMeta, ...Object.values(manifest.extensionCommitMeta)]) {
    for (const commit of commits) {
      if (seenMessages.has(commit.commitMessage)) continue;
      seenMessages.add(commit.commitMessage);
      checkpointTimestamps.push(commit.timestamp);
    }
  }

  checkpointTimestamps.sort();

  const startMs = new Date(startTime).getTime();
  const endMs = new Date(endTime).getTime();
  const durationMs = endMs - startMs;

  if (checkpointTimestamps.length === 0 || durationMs <= 0) {
    return {
      version: 1,
      scenarioInfo,
      summary: { totalErrorCount, totalWarnCount, hasUncommittedAtEnd: hasUnacceptedUncommittedAtEnd, uncommittedFileCountAtEnd, hasIssues },
      health: { points: [], hasUncommittedAtEnd: hasUnacceptedUncommittedAtEnd, hasAnyData: false },
    };
  }

  // Compute health points (same algorithm as server's /health endpoint)
  const points: ReportMetaHealthPoint[] = [];
  let prevTimeMs = startMs;

  for (const ts of checkpointTimestamps) {
    const snapMs = new Date(ts).getTime();
    const pct = Math.min(100, Math.max(0, ((snapMs - startMs) / durationMs) * 100));

    let errorCount = 0;
    let warnCount = 0;
    for (const log of logs) {
      if (!log.timestamp) continue;
      if (isBenignLogEntry(log, expectedWindows)) continue;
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

    points.push({ pct, timestamp: ts, errorCount, warnCount, uncommittedTrackedFiles, uncommittedTrackedFolders, uncommittedUntrackedFiles, uncommittedUntrackedFolders });
    prevTimeMs = snapMs;
  }

  const healthHasAnyData = points.some(
    (p) =>
      p.errorCount > 0 || p.warnCount > 0 ||
      p.uncommittedTrackedFiles > 0 || p.uncommittedTrackedFolders > 0 ||
      p.uncommittedUntrackedFiles > 0 || p.uncommittedUntrackedFolders > 0
  );

  return {
    version: 1,
    scenarioInfo,
    summary: { totalErrorCount, totalWarnCount, hasUncommittedAtEnd: hasUnacceptedUncommittedAtEnd, uncommittedFileCountAtEnd, hasIssues },
    health: { points, hasUncommittedAtEnd: hasUnacceptedUncommittedAtEnd, hasAnyData: healthHasAnyData },
  };
}

/**
 * Assemble per-test artifacts (everything except video).
 * Called during each test's fixture teardown so it runs in parallel.
 */
export function assembleTestArtifacts(testDir: string, options: { dropTickLog?: boolean } = {}): void {
  const testName = path.basename(testDir);
  console.log(`Assembling artifacts for: ${testName}`);
  const assemblyStartedAt = new Date().toISOString();
  const assemblyStart = performance.now();
  const assemblySteps: AssemblyTimingStep[] = [];

  const { startTime, endTime, status } = measured(assemblySteps, "read lifecycle files", () => ({
    startTime: existsSync(path.join(testDir, "start-time.txt"))
      ? readFileSync(path.join(testDir, "start-time.txt"), "utf8").trim()
      : "",
    endTime: existsSync(path.join(testDir, "end-time.txt"))
      ? readFileSync(path.join(testDir, "end-time.txt"), "utf8").trim()
      : "",
    status: existsSync(path.join(testDir, "status.txt"))
      ? readFileSync(path.join(testDir, "status.txt"), "utf8").trim()
      : "unknown",
  }));

  // Extract homeCommits from git repo (homeCommitMeta is identical with empty prefix)
  const meadowHomeStateRepo = path.join(testDir, "meadowHome-state-repo");
  const homeCommits = extractHomeCommits(meadowHomeStateRepo, assemblySteps, "meadowHome home commits");
  const homeCommitMeta: StateCommitMeta[] = homeCommits;

  // Extract MinIO commit metadata
  const minioStateRepo = path.join(testDir, "minio-state-repo");
  const minioCommitMeta = measured(assemblySteps, "minio commit meta", () =>
    extractStateCommitMeta(minioStateRepo, "objects/")
  );

  // Extract commit metadata for any extension-contributed state repos.
  // Each repo's optional _meta.json declares the path prefix under which
  // its tracked records live; missing or unreadable meta defaults to "".
  const extensionCommitMeta: Record<string, StateCommitMeta[]> = {};
  for (const repoName of listExtensionStateRepos(testDir)) {
    const repoPath = path.join(testDir, repoName);
    const repoMeta = readStateRepoMeta(repoPath);
    extensionCommitMeta[repoName] = measured(
      assemblySteps,
      `extension commit meta:${repoName}`,
      () => extractStateCommitMeta(repoPath, repoMeta.pathPrefix ?? "")
    );
  }

  // Parse logs
  const frontendLogs = measured(assemblySteps, "parse frontend log", () =>
    parseFrontendLog(path.join(testDir, "frontend.log"))
  );
  const backendLogs = measured(assemblySteps, "parse backend log", () =>
    parseBackendLog(path.join(testDir, "backend.log"))
  );
  const logs = measured(assemblySteps, "merge logs", () => [...frontendLogs, ...backendLogs].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp)
  ));


  // Read test source code
  const { testSourceFile, testSource } = measured(assemblySteps, "read test source", () => {
    let sourceFile = "";
    let source = "";
    const testFilePath = path.join(testDir, "test-file.txt");
    if (existsSync(testFilePath)) {
      sourceFile = readFileSync(testFilePath, "utf8").trim();
      const snapshotPath = path.join(testDir, "test-source.ts");
      if (existsSync(snapshotPath)) {
        source = readFileSync(snapshotPath, "utf8");
      } else if (existsSync(sourceFile)) {
        source = readFileSync(sourceFile, "utf8");
      }
    }
    return { testSourceFile: sourceFile, testSource: source };
  });
  const nameTextPath = path.join(testDir, 'name-text.json');
  const nameText: Manifest['nameText'] = existsSync(nameTextPath) ? JSON.parse(readFileSync(nameTextPath, 'utf8')) : undefined;
  const sectionsPath = path.join(testDir, 'sections.json');
  const sections: Manifest['sections'] = existsSync(sectionsPath) ? JSON.parse(readFileSync(sectionsPath, 'utf8')) : undefined;
  const descriptionTextPath = path.join(testDir, 'description-text.json');
  const descriptionText: Manifest['descriptionText'] = existsSync(descriptionTextPath) ? JSON.parse(readFileSync(descriptionTextPath, 'utf8')) : undefined;
  const descriptionPath = path.join(testDir, "description.txt");
  const description = existsSync(descriptionPath) ? readFileSync(descriptionPath, "utf8").trim() : "";
  const sourceChangesPath = path.join(testDir, "source-changes.json");
  const testSourceChanges: SourceChangeDefinition[] | undefined = existsSync(sourceChangesPath)
    ? JSON.parse(readFileSync(sourceChangesPath, "utf8")) : undefined;
  const sourceChangeCategories = sourceChangeCategoriesOf(testSourceChanges ?? []);
  const testSourceFixtures = measured(assemblySteps, "read test source fixtures", () =>
    collectReferencedCliFixtures(testSourceFile, testSource)
  );

  // Read uncommitted file log and do a final check on the copied repo
  const uncommittedEntries = measured(assemblySteps, "read uncommitted log", () =>
    readUncommittedLog(path.join(testDir, "meadowHome-uncommitted.jsonl"))
  );
  measured(assemblySteps, "final git status", () => {
    // Snapshots record the live home's status at teardown; older artifacts
    // kept a full working tree to run status in.
    const finalStatusPath = path.join(testDir, MEADOW_HOME_FINAL_STATUS_FILE);
    if (existsSync(finalStatusPath) || existsSync(meadowHomeStateRepo)) {
      try {
        const finalStatus = (existsSync(finalStatusPath)
          ? readFileSync(finalStatusPath, "utf8")
          : execSync("git status --porcelain", {
            cwd: meadowHomeStateRepo,
            encoding: "utf8",
            stdio: ["pipe", "pipe", "pipe"],
          })).trim();
        const finalFiles = finalStatus
          ? finalStatus.split("\n").map((line) => ({
              status: line.slice(0, 2).trim(),
              path: line.slice(3),
            }))
          : [];
        uncommittedEntries.push({
          timestamp: endTime || new Date().toISOString(),
          message: "(final state at teardown)",
          uncommittedFiles: finalFiles,
        });
      } catch {
        // not a git repo or git not available
      }
    }
  });

  const declaredOptions = status === "skipped" ? declaredScenarioOptions(testSource) : {};
  const bundleModes = measured(assemblySteps, "read bundle mode", (): BundleMode[] => {
    const bundleModePath = path.join(testDir, "bundle-mode.txt");
    if (!existsSync(bundleModePath)) return declaredOptions.bundleModes ?? [];
    const values = readFileSync(bundleModePath, "utf8").split("\n").map(value => value.trim()).filter(Boolean);
    const invalid = values.find(value => !isBundleMode(value));
    if (invalid !== undefined || !values.length) {
      throw new Error(`Invalid bundle mode in ${bundleModePath}: ${JSON.stringify(invalid ?? "")}`);
    }
    return values as BundleMode[];
  });
  const bundleMode = bundleModes[0] ?? null;

  const executionSurface = measured(assemblySteps, "read execution surface", () => {
    const executionSurfacePath = path.join(testDir, "execution-surface.txt");
    if (!existsSync(executionSurfacePath)) return declaredOptions.executionSurface ?? "browser";
    const value = readFileSync(executionSurfacePath, "utf8").trim();
    if (!isExecutionSurface(value)) {
      throw new Error(
        `Invalid execution surface in ${executionSurfacePath}: ${JSON.stringify(value)}`
      );
    }
    return value;
  });

  function readFlags(file: string): Record<string, boolean> | undefined {
    const flagsPath = path.join(testDir, file);
    if (!existsSync(flagsPath)) return undefined;
    const flags = JSON.parse(readFileSync(flagsPath, "utf8"));
    if (!flags || typeof flags !== "object" || Array.isArray(flags)
        || !Object.values(flags).every(flag => typeof flag === "boolean")) {
      throw new Error(`Invalid feature flags in ${flagsPath}`);
    }
    return flags;
  }
  const featureFlags = readFlags("feature-flags.json") ?? declaredOptions.featureFlags ?? {};
  const featureFlagDefaults = Object.keys(featureFlags).length ? readFlags("feature-flag-defaults.json") : undefined;
  const executionSurfacesPath = path.join(testDir, "execution-surfaces.json");
  const executionSurfaces = executionSurfacesFor({ executionSurface,
    executionSurfaces: existsSync(executionSurfacesPath) ? JSON.parse(readFileSync(executionSurfacesPath, "utf8")) : declaredOptions.executionSurfaces });

  // Concepts and bundle docs come from test source imports; app areas and
  // sub-areas only from the scenario's own scenarioAreas declaration.
  const { conceptIds, bundleDocIds, appAreaDocIds, subAreaDocIds, designPressureIds, workflowStepChecks } = measured(assemblySteps, "extract doc ids", () => {
    const captured = readScenarioDocuments(testDir);
    if (captured) return captured;
    const { appAreaIds, subAreaIds } = declaredScenarioAreaIds(testSource, exportNameToConceptId);
    return {
      conceptIds: extractAcceptanceConceptIds(testSource),
      bundleDocIds: extractBundleDocIds(testSource),
      appAreaDocIds: appAreaIds,
      subAreaDocIds: subAreaIds,
      designPressureIds: undefined,
      workflowStepChecks: undefined,
    };
  });
  // Results of declared step checks; absent when the scenario never ran them.
  const evidencePath = path.join(testDir, WORKFLOW_STEP_EVIDENCE_FILE);
  const workflowStepEvidence = existsSync(evidencePath) ? JSON.parse(readFileSync(evidencePath, 'utf8')) as unknown : undefined;
  if (workflowStepEvidence !== undefined && !isWorkflowStepEvidence(workflowStepEvidence)) throw new Error(`Invalid ${WORKFLOW_STEP_EVIDENCE_FILE} in ${testDir}`);

  // Read key frames if they exist
  const keyFramesPath = path.join(testDir, "keyframes.json");
  const keyFrames: KeyFrame[] = measured(assemblySteps, "read keyframes", () =>
    existsSync(keyFramesPath)
      ? JSON.parse(readFileSync(keyFramesPath, "utf8"))
      : []
  );

  const checkpointsPath = path.join(testDir, 'checkpoints.json');
  const checkpoints = existsSync(checkpointsPath) ? JSON.parse(readFileSync(checkpointsPath, 'utf8')) : undefined;

  // Process tick log
  const tickData = measured(assemblySteps, "process tick log", () =>
    processTickLog(testDir)
  );

  // Write manifest
  const identityPath = path.join(testDir, 'scenario-identity.json');
  const identity = existsSync(identityPath) ? JSON.parse(readFileSync(identityPath, 'utf8')) : {};
  const manifest: Manifest = { ...identity, testName, description, nameText, descriptionText, sections, status, startTime, endTime, homeCommits, homeCommitMeta, minioCommitMeta, extensionCommitMeta, uncommittedEntries, logs, testSourceFile, testSource, testSourceFixtures, testSourceChanges, bundleMode, bundleModes, executionSurface, executionSurfaces, featureFlags, featureFlagDefaults, conceptIds, bundleDocIds, appAreaDocIds, subAreaDocIds, designPressureIds, workflowStepChecks, workflowStepEvidence, sourceChangeCategories, keyFrames, checkpoints, ...tickData, videoFramesPerSecond: SCENARIO_RECORDING_FORMAT.framesPerSecond };
  // On disk the manifest leaves out what the SpecBench viewer rebuilds, and
  // skips indentation; see manifestEncoding.ts.
  const blobGitDir = contentBlobGitDir(testDir);
  const diskManifest = measured(assemblySteps, "manifest compact", () =>
    compactManifest(manifest, existsSync(blobGitDir) ? objectsDirectoryOf(blobGitDir) : null)
  );
  const manifestJson = measured(assemblySteps, "manifest stringify", () =>
    JSON.stringify(diskManifest)
  );
  measured(assemblySteps, "manifest write", () => {
    writeFileSync(path.join(testDir, "manifest.json"), manifestJson);
  });
  const tickLogBytes = fileSizeOrNull(path.join(testDir, TICK_LOG));
  // The manifest now carries everything the tick log recorded.
  if (options.dropTickLog) rmSync(path.join(testDir, TICK_LOG), { force: true });
  console.log(`  Manifest: ${homeCommits.length} home commits, ${logs.length} log entries, ${tickData.ticks.length} ticks`);

  // Pre-compute report metadata for fast viewer loading
  let reportMetaBytes: number | null = null;
  let reportMetaHealthPoints: number | null = null;
  let reportMetaError: string | null = null;
  if (manifest.startTime && manifest.endTime) {
    try {
      const reportMeta = measured(assemblySteps, "report meta compute", () =>
        computeScenarioReportMeta(testDir, manifest)
      );
      const reportMetaJson = measured(assemblySteps, "report meta stringify", () =>
        JSON.stringify(reportMeta, null, 2)
      );
      reportMetaBytes = Buffer.byteLength(reportMetaJson);
      measured(assemblySteps, "report meta write", () => {
        writeFileSync(path.join(testDir, "report-meta.json"), reportMetaJson);
      });
      reportMetaHealthPoints = reportMeta.health.points.length;
      console.log(`  Report meta: ${reportMeta.health.points.length} health points`);
    } catch (err) {
      reportMetaError = String(err);
      console.log(`  Report meta: failed to compute (${err})`);
    }
  }

  const timing: AssemblyTiming = {
    version: 1,
    testName,
    status,
    startTime,
    endTime,
    startedAt: assemblyStartedAt,
    endedAt: new Date().toISOString(),
    totalMs: performance.now() - assemblyStart,
    steps: assemblySteps,
    artifacts: {
      manifestBytes: Buffer.byteLength(manifestJson),
      reportMetaBytes,
      reportMetaHealthPoints,
      reportMetaError,
      tickLogBytes,
      frontendLogBytes: fileSizeOrNull(path.join(testDir, "frontend.log")),
      backendLogBytes: fileSizeOrNull(path.join(testDir, "backend.log")),
      meadowHomeCommitCount: homeCommits.length,
      minioCommitMetaCount: minioCommitMeta.length,
      extensionStateRepoCount: Object.keys(extensionCommitMeta).length,
      tickCount: tickData.ticks.length,
      consolidatedTickGroupCount: tickData.consolidatedTicks.length,
      logEntryCount: logs.length,
    },
  };
  writeJsonFile(path.join(testDir, "assembly-timing.json"), timing);
}

/**
 * Post-run step: assemble per-test artifacts (manifest, report-meta), copy
 * videos, and build run-level report metadata.  Per-test assembly runs here
 * (not during fixture teardown) so that the browser context — and its video
 * recording — can close promptly after the test body finishes.
 *
 * Assembly is parallelized across CPU cores using child_process.fork().
 */
export async function assembleRun(runId: string): Promise<void> {
  const runDir = path.join(ARTIFACTS_BASE, runId);

  if (!existsSync(runDir)) {
    console.log(`No artifact directory found for run ${runId}.`);
    return;
  }

  // "__" entries hold run-level data, such as shared checkpoint objects.
  const dirs = readdirSync(runDir).filter((d) =>
    !d.startsWith("__") && statSync(path.join(runDir, d)).isDirectory()
  );

  if (dirs.length === 0) {
    console.log(`No scenario directories found in run ${runId}.`);
    return;
  }

  const CONCURRENCY =
    parseInt(process.env.E2E_ASSEMBLE_WORKERS || "", 10) || os.cpus().length;
  const workerScript = path.join(import.meta.dirname, "assemble-worker.ts");

  // Collect only recordings belonging to these scenarios in this run.
  const videoCollectStart = performance.now();
  const allVideos = new Map(dirs.map(dir => [dir, findScenarioRecording(path.join(runDir, dir))]));
  const videoCollectMs = performance.now() - videoCollectStart;

  // Assemble per-test artifacts in parallel via a persistent worker pool
  // (or in-process for single-scenario runs) and clone/copy videos.
  const assemblyStart = performance.now();
  const failures: string[] = [];
  const parentTimings = new Map<string, { parentForkMs: number; videoCopyMs: number; videoBytes?: number }>();
  const usePool = dirs.length > 1 && CONCURRENCY > 1;
  const pool = usePool ? new AssemblyWorkerPool(workerScript, Math.min(CONCURRENCY, dirs.length)) : null;

  try {
    await runWithConcurrency(dirs, CONCURRENCY, async (dir) => {
      const testDir = path.join(runDir, dir);
      const forkStart = performance.now();
      let parentForkMs = 0;
      let videoCopyMs = 0;
      let videoBytes: number | undefined;

      try {
        if (pool) {
          await pool.assemble(testDir);
        } else {
          assembleTestArtifacts(testDir, { dropTickLog: true });
        }
        parentForkMs = performance.now() - forkStart;
      } catch (err) {
        parentForkMs = performance.now() - forkStart;
        console.log(`  ${dir}: assembly failed (${err})`);
        failures.push(dir);
      }

      const videoStart = performance.now();
      try {
        const videoSrc = allVideos.get(dir) ?? null;
        videoBytes = assembleScenarioVideo(testDir, videoSrc);
      } finally {
        videoCopyMs = performance.now() - videoStart;
        parentTimings.set(dir, { parentForkMs, videoCopyMs, videoBytes });
      }
    });

    const assemblyMs = performance.now() - assemblyStart;
    console.log(`\nParallel assembly: ${dirs.length} tests, ${CONCURRENCY} workers, ${(assemblyMs / 1000).toFixed(1)}s (video scan: ${videoCollectMs.toFixed(0)}ms)`);
    if (failures.length > 0) {
      console.log(`  ${failures.length} assembly failure(s): ${failures.join(", ")}`);
    }

    // Scenario state repositories write loose objects into the run's shared
    // store; one delta-compressed pack replaces them. Run in a pool worker
    // overlapped with metadata aggregation when a pool is active.
    const sharedObjectsPath = path.join(runDir, SHARED_OBJECTS_DIRECTORY);
    const packStart = performance.now();
    const packPromise: Promise<void> = pool && existsSync(sharedObjectsPath)
      ? pool
          .packSharedObjects(sharedObjectsPath)
          .then(({ packedObjects }) => {
            if (packedObjects > 0) {
              console.log(`Packed ${packedObjects} shared git objects in ${((performance.now() - packStart) / 1000).toFixed(1)}s`);
            }
          })
          .catch((err) => {
            console.log(`  Shared object packing failed (${err}); loose objects remain readable.`);
          })
      : Promise.resolve().then(() => {
          try {
            const { packedObjects } = packSharedObjectStore(sharedObjectsPath);
            if (packedObjects > 0) {
              console.log(`Packed ${packedObjects} shared git objects in ${((performance.now() - packStart) / 1000).toFixed(1)}s`);
            }
          } catch (err) {
            console.log(`  Shared object packing failed (${err}); loose objects remain readable.`);
          }
        });

    const scenarioTimings: AssemblyTimingSummary["scenarios"] = [];
    const totalsByStep = new Map<string, number>();
    for (const dir of dirs) {
      const timingPath = path.join(runDir, dir, "assembly-timing.json");
      if (!existsSync(timingPath)) continue;
      try {
        const timing = JSON.parse(readFileSync(timingPath, "utf8")) as AssemblyTiming;
        for (const step of timing.steps) {
          totalsByStep.set(step.name, (totalsByStep.get(step.name) ?? 0) + step.ms);
        }
        scenarioTimings.push({
          ...timing,
          ...(parentTimings.get(dir) ?? {}),
        });
      } catch {
        // A failed or interrupted assembly may leave timing unavailable.
      }
    }
    if (scenarioTimings.length > 0) {
      const timingSummary: AssemblyTimingSummary = {
        version: 1,
        runId,
        concurrency: CONCURRENCY,
        videoCollectMs,
        parallelAssemblyMs: assemblyMs,
        scenarios: scenarioTimings.sort((a, b) => b.totalMs - a.totalMs),
        totalsByStep: [...totalsByStep.entries()]
          .map(([name, ms]) => ({ name, ms }))
          .sort((a, b) => b.ms - a.ms),
      };
      writeJsonFile(path.join(runDir, "assembly-timing-summary.json"), timingSummary);
      console.log(`Assembly timing summary written with ${scenarioTimings.length} scenario(s)`);
    }

    // Compute total wall-clock duration from earliest start to latest end
    let earliestStart = Infinity;
    let latestEnd = -Infinity;
    for (const dir of dirs) {
      const testDir = path.join(runDir, dir);
      const startFile = path.join(testDir, "start-time.txt");
      const endFile = path.join(testDir, "end-time.txt");
      if (existsSync(startFile)) {
        const t = new Date(readFileSync(startFile, "utf8").trim()).getTime();
        if (t < earliestStart) earliestStart = t;
      }
      if (existsSync(endFile)) {
        const t = new Date(readFileSync(endFile, "utf8").trim()).getTime();
        if (t > latestEnd) latestEnd = t;
      }
    }
    const totalDurationSeconds = (earliestStart < Infinity && latestEnd > -Infinity)
      ? Math.round((latestEnd - earliestStart) / 1000)
      : null;

    // Build run-level report meta from per-scenario report-meta.json files,
    // and record per-spec durations for future longest-first scheduling.
    const runReportMeta: RunReportMeta = { version: 1, totalDurationSeconds, scenarios: {} };
    const specDurations: Record<string, number> = {};
    for (const dir of dirs) {
      const testDir = path.join(runDir, dir);
      const scenarioMetaPath = path.join(testDir, "report-meta.json");
      if (existsSync(scenarioMetaPath)) {
        try {
          const meta = JSON.parse(readFileSync(scenarioMetaPath, "utf8")) as ScenarioReportMeta;
          if (meta.version === 1) {
            runReportMeta.scenarios[dir] = {
              totalErrorCount: meta.summary.totalErrorCount,
              totalWarnCount: meta.summary.totalWarnCount,
              hasUncommittedAtEnd: meta.summary.hasUncommittedAtEnd,
              hasIssues: meta.summary.hasIssues,
            };
            if (typeof meta.scenarioInfo.duration === "number" && meta.scenarioInfo.duration > 0) {
              const testFilePath = path.join(testDir, "test-file.txt");
              if (existsSync(testFilePath)) {
                const rawSpec = readFileSync(testFilePath, "utf8").trim().replace(/\\/g, "/");
                const marker = "/tests/";
                const idx = rawSpec.lastIndexOf(marker);
                if (idx !== -1) {
                  specDurations[rawSpec.slice(idx + marker.length)] = meta.scenarioInfo.duration;
                }
              }
            }
          }
        } catch {
          // skip
        }
      }
    }
    if (Object.keys(runReportMeta.scenarios).length > 0) {
      writeFileSync(
        path.join(runDir, "run-report-meta.json"),
        JSON.stringify(runReportMeta, null, 2)
      );
      console.log(`Run report meta written with ${Object.keys(runReportMeta.scenarios).length} scenarios`);
    }
    if (Object.keys(specDurations).length > 0) {
      writeFileSync(
        path.join(runDir, "__spec-durations.json"),
        JSON.stringify({ version: 1, specs: specDurations }, null, 2)
      );
    }

    await packPromise;
  } finally {
    if (pool) {
      await pool.shutdown();
    }
  }

  console.log(`\nArtifacts assembled in ${runDir}/`);
}

// Direct-run guard for standalone invocation
const isDirectRun = process.argv[1]?.endsWith("assemble.ts");
if (isDirectRun) {
  const runId = process.env.E2E_RUN_ID || "default";
  await assembleRun(runId);
}
