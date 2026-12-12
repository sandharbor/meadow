import { randomUUID } from 'node:crypto';
import { acquireToolingOperation } from '../../../shared_code/shared_dev/toolingOperation.ts';
import { currentArtifactsDirectory, loadToolingConfig, mountedToolingExtensions } from '../../../shared_code/shared_dev/toolingConfig.ts';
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

import { spawn } from "child_process";
import { captureRunSource } from "./artifacts/sourceSnapshot.ts";
import { existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync, mkdirSync, rmSync } from "fs";
import os from "os";
import path from "path";
import { performance } from "perf_hooks";

const E2E_DIR = path.join(import.meta.dirname, '..');
const extensionMounted = existsSync(path.join(import.meta.dirname, '../../../concepts/meadow-extension/index.ts'));
// Recursively count *.spec.ts files under a directory. Playwright's testDir
// recurses into subdirectories (e.g. tests/meadow-extension/), so the
// guardrail needs to match. Symlinks to directories are followed because
// an extension layer may be mounted in via symlinks.
function countSpecFiles(dir: string): number {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && statSync(full).isDirectory());
    if (isDir) {
      count += countSpecFiles(full);
    } else if (entry.isFile() && entry.name.endsWith(".spec.ts")) {
      count++;
    }
  }
  return count;
}
const ARTIFACTS_BASE = currentArtifactsDirectory();

function extractImportedConceptIds(
  testSource: string,
  acceptedIds: ReadonlySet<string>,
  exportNameToConceptId: ReadonlyMap<string, string>
): string[] {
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

function listSpecFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && statSync(full).isDirectory());
    if (isDir) {
      files.push(...listSpecFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".spec.ts")) {
      files.push(full);
    }
  }
  return files;
}

function normalizeSpecRelPath(filePath: string, testsDir: string): string | null {
  const normalized = filePath.replace(/\\/g, "/");
  const rel = path.relative(testsDir, filePath).replace(/\\/g, "/");
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
    return rel;
  }
  const marker = "/tests/";
  const idx = normalized.lastIndexOf(marker);
  return idx !== -1 ? normalized.slice(idx + marker.length) : null;
}

/**
 * Each spec's most recent recorded duration. Newer runs win; older runs fill
 * in specs a newer, partial run (a `--spec` run, say) did not include.
 */
function loadHistoricalSpecDurations(testsDir: string, wanted: ReadonlySet<string>): Map<string, number> {
  const covered = (durations: Map<string, number>) => [...wanted].filter(rel => durations.has(rel)).length >= wanted.size * 0.95;
  const durations = new Map<string, number>();
  if (!existsSync(ARTIFACTS_BASE)) return durations;

  let runDirs: string[];
  try {
    // Only timestamped run directories; other entries (report-viewer
    // fixtures, for example) sort after them and are not runs of this suite.
    runDirs = readdirSync(ARTIFACTS_BASE)
      .filter((d) => /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(d))
      .sort()
      .reverse();
  } catch {
    return durations;
  }

  let completedRunsChecked = 0;
  for (const runName of runDirs) {
    if (completedRunsChecked >= 20) break;
    const runPath = path.join(ARTIFACTS_BASE, runName);
    try {
      if (!statSync(runPath).isDirectory()) continue;
    } catch {
      continue;
    }

    // Fast path: single run-level spec duration map written by assembleRun().
    const summaryPath = path.join(runPath, "__spec-durations.json");
    if (existsSync(summaryPath)) {
      try {
        const parsed = JSON.parse(readFileSync(summaryPath, "utf8")) as { specs?: Record<string, number> };
        if (parsed.specs && typeof parsed.specs === "object") {
          completedRunsChecked++;
          for (const [rel, dur] of Object.entries(parsed.specs)) {
            if (!durations.has(rel) && typeof dur === "number" && dur > 0) {
              durations.set(rel, dur);
            }
          }
          if (covered(durations)) break;
          continue;
        }
      } catch {
        // Fall through to scanning scenario directories.
      }
    }

    if (!existsSync(path.join(runPath, "run-report-meta.json"))) continue;
    completedRunsChecked++;

    let scenarioDirs: string[];
    try {
      scenarioDirs = readdirSync(runPath).filter((d) => !d.startsWith("__"));
    } catch {
      continue;
    }

    for (const dir of scenarioDirs) {
      const scenarioPath = path.join(runPath, dir);
      const testFilePath = path.join(scenarioPath, "test-file.txt");
      if (!existsSync(testFilePath)) continue;
      let rel: string | null = null;
      try {
        rel = normalizeSpecRelPath(readFileSync(testFilePath, "utf8").trim(), testsDir);
      } catch {
        continue;
      }
      if (!rel || durations.has(rel)) continue;

      let duration: number | null = null;
      const reportMetaPath = path.join(scenarioPath, "report-meta.json");
      if (existsSync(reportMetaPath)) {
        try {
          const meta = JSON.parse(readFileSync(reportMetaPath, "utf8")) as {
            scenarioInfo?: { duration?: number | null };
          };
          if (typeof meta.scenarioInfo?.duration === "number" && meta.scenarioInfo.duration > 0) {
            duration = meta.scenarioInfo.duration;
          }
        } catch {
          // Fallback to start/end files below.
        }
      }
      if (duration === null) {
        const startPath = path.join(scenarioPath, "start-time.txt");
        const endPath = path.join(scenarioPath, "end-time.txt");
        if (existsSync(startPath) && existsSync(endPath)) {
          try {
            const startMs = new Date(readFileSync(startPath, "utf8").trim()).getTime();
            const endMs = new Date(readFileSync(endPath, "utf8").trim()).getTime();
            if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
              duration = (endMs - startMs) / 1000;
            }
          } catch {
            // skip
          }
        }
      }
      if (duration !== null && duration > 0) {
        durations.set(rel, duration);
      }
    }

    if (covered(durations)) break;
  }

  return durations;
}

/** One Playwright project in the run's schedule; see playwright.config.ts. */
interface ScheduleTier {
  name: string;
  specs: string[];
  workers?: number;
}

/**
 * Orders the run longest-first by splitting spec files into Playwright
 * projects, which Playwright dispatches in order:
 *
 *   1. one project per serial group, limited to one worker, so the group's
 *      specs run one after another from the start without idle workers
 *      waiting on the group's lock;
 *   2. the longest specs, limited to half the workers so these heavy specs
 *      share the machine with lighter ones instead of all slowing down
 *      together;
 *   3. the next longest specs, and specs with no recorded duration;
 *   4. everything else (the config's remainder project).
 *
 * The run then ends on short specs instead of a lone long straggler. Each
 * worker restarts when it moves to another project, so there are few tiers.
 */
function buildSpecSchedule(testsDir: string, candidateSpecFiles: string[]): ScheduleTier[] {
  if (candidateSpecFiles.length < 24) return [];

  const rels = candidateSpecFiles.map(specFile => path.relative(testsDir, specFile).replace(/\\/g, "/"));
  const durations = loadHistoricalSpecDurations(testsDir, new Set(rels));
  const serialGroups = new Map<string, string[]>();
  const timed: { rel: string; duration: number }[] = [];
  const untimed: string[] = [];
  for (const specFile of candidateSpecFiles) {
    const rel = path.relative(testsDir, specFile).replace(/\\/g, "/");
    let serialGroup: string | undefined;
    try {
      serialGroup = /\bserialGroup\s*:\s*["'`]([^"'`]+)["'`]/.exec(readFileSync(specFile, "utf8"))?.[1];
    } catch {
      // Unreadable specs are scheduled like any other.
    }
    if (serialGroup) {
      serialGroups.set(serialGroup, [...(serialGroups.get(serialGroup) ?? []), rel]);
      continue;
    }
    const duration = durations.get(rel);
    if (duration === undefined) untimed.push(rel);
    else timed.push({ rel, duration });
  }
  timed.sort((a, b) => b.duration - a.duration || a.rel.localeCompare(b.rel));

  const tiers: ScheduleTier[] = [...serialGroups].map(([group, specs]) => ({
    name: `serial-${group}`,
    // Longest first within the group, so its chain finishes as early as it can.
    specs: specs.sort((a, b) => (durations.get(b) ?? Infinity) - (durations.get(a) ?? Infinity) || a.localeCompare(b)),
    workers: 1,
  }));
  if (timed.length > 0) {
    const workers = parseInt(process.env.E2E_WORKERS || "", 10) || Math.min(os.cpus().length, 12);
    const longestCount = Math.ceil(timed.length * 0.12);
    const longCount = Math.ceil(timed.length * 0.2);
    tiers.push({
      name: "longest",
      specs: timed.slice(0, longestCount).map(entry => entry.rel),
      workers: Math.max(1, Math.ceil(workers / 2)),
    });
    // A spec with no recorded duration may be long, so it starts early too.
    tiers.push({ name: "long", specs: [...timed.slice(longestCount, longestCount + longCount).map(entry => entry.rel), ...untimed] });
  }
  return tiers.filter(tier => tier.specs.length > 0);
}

function cleanupRunTempDirAsync(safeRunId: string): void {
  const runTempDir = path.join(os.tmpdir(), "meadow_parallel", safeRunId);
  if (!existsSync(runTempDir)) return;

  const cleanupDir = `${runTempDir}.cleanup-${process.pid}`;
  let targetDir = runTempDir;
  try {
    renameSync(runTempDir, cleanupDir);
    targetDir = cleanupDir;
  } catch {
    // Fall back to removing in place if rename fails.
  }

  if (process.platform !== "win32") {
    try {
      const child = spawn("rm", ["-rf", targetDir], {
        detached: true,
        stdio: "ignore",
      });
      child.unref();
      return;
    } catch {
      // Fall back to synchronous removal below.
    }
  }

  try {
    rmSync(targetDir, { recursive: true, force: true });
  } catch { /* ignore */ }
}

function resolveSpecFilesForScenarios(
  scenarioIds: string[],
  acceptedIds: ReadonlySet<string>,
  exportNameToConceptId: ReadonlyMap<string, string>
): string[] {
  const testsDir = path.join(E2E_DIR, "tests");
  const matchingFiles: Set<string> = new Set();

  for (const specFile of listSpecFiles(testsDir)) {
    const source = readFileSync(specFile, "utf8");
    const conceptIds = extractImportedConceptIds(source, acceptedIds, exportNameToConceptId);
    if (scenarioIds.some((id) => conceptIds.includes(id))) {
      matchingFiles.add(specFile);
    }
  }

  return [...matchingFiles];
}

async function resolveSpecFilesForAppAreas(
  appAreaIds: string[],
  exportNameToConceptId: ReadonlyMap<string, string>
): Promise<string[]> {
  const { declaredScenarioAreaIds } = await import("./artifacts/declaredScenarioAreas.ts");
  const testsDir = path.join(E2E_DIR, "tests");
  const matchingFiles: Set<string> = new Set();

  for (const specFile of listSpecFiles(testsDir)) {
    const declaredAreaIds = declaredScenarioAreaIds(readFileSync(specFile, "utf8"), exportNameToConceptId).appAreaIds;
    if (appAreaIds.some((id) => declaredAreaIds.includes(id))) {
      matchingFiles.add(specFile);
    }
  }

  return [...matchingFiles];
}

// ---------------------------------------------------------------------------
// Subcommand: --status <runId>
// Reads the assembled artifacts for a run and prints a deterministic pass/fail.
// Exit code 0 = all tests passed with no issues. Non-zero = failure.
// ---------------------------------------------------------------------------
function runStatus(statusRunId: string): never {
  const runDir = path.join(ARTIFACTS_BASE, statusRunId);
  if (!existsSync(runDir)) {
    console.error(`ERROR: No artifacts found for run "${statusRunId}"`);
    console.error(`  Expected directory: ${runDir}`);
    process.exit(1);
  }

  // Read run-report-meta.json for the authoritative summary
  const metaPath = path.join(runDir, "run-report-meta.json");
  if (!existsSync(metaPath)) {
    console.error(`ERROR: run-report-meta.json not found for run "${statusRunId}"`);
    console.error("  The run may not have finished or artifacts were not assembled.");
    process.exit(1);
  }

  const meta = JSON.parse(readFileSync(metaPath, "utf8")) as {
    version: number;
    totalDurationSeconds: number | null;
    scenarios: Record<string, { totalErrorCount: number; totalWarnCount: number; hasIssues: boolean }>;
  };

  // Also check individual status.txt files to catch tests that failed outright
  const dirs = readdirSync(runDir).filter((d) => !d.startsWith("__") && statSync(path.join(runDir, d)).isDirectory());
  const failedTests: string[] = [];
  const issueTests: string[] = [];

  for (const dir of dirs) {
    const statusFile = path.join(runDir, dir, "status.txt");
    const status = existsSync(statusFile) ? readFileSync(statusFile, "utf8").trim() : "unknown";
    if (status !== "passed") {
      failedTests.push(`${dir} (status: ${status})`);
    }
    const scenarioMeta = meta.scenarios[dir];
    if (scenarioMeta?.hasIssues) {
      issueTests.push(`${dir} (errors: ${scenarioMeta.totalErrorCount}, warns: ${scenarioMeta.totalWarnCount})`);
    }
  }

  // Verify expected test count
  const testsDir = path.join(E2E_DIR, "tests");
  const specCount = countSpecFiles(testsDir);

  console.log(`Run: ${statusRunId}`);
  console.log(`Tests found: ${dirs.length}/${specCount}`);
  console.log(`Duration: ${meta.totalDurationSeconds != null ? `${meta.totalDurationSeconds}s` : "unknown"}`);

  let hasProblems = false;

  if (dirs.length !== specCount) {
    console.error(`\nERROR: Expected ${specCount} test artifacts but found ${dirs.length}`);
    hasProblems = true;
  }

  if (failedTests.length > 0) {
    console.error(`\nFailed tests (${failedTests.length}):`);
    for (const t of failedTests) console.error(`  - ${t}`);
    hasProblems = true;
  }

  if (issueTests.length > 0) {
    console.error(`\nTests with issues (${issueTests.length}):`);
    for (const t of issueTests) console.error(`  - ${t}`);
    hasProblems = true;
  }

  if (!hasProblems) {
    console.log(`\nResult: ALL PASSED (${dirs.length} tests, 0 errors, 0 warnings)`);
    process.exit(0);
  } else {
    console.error(`\nResult: FAILED`);
    process.exit(1);
  }
}

// Parse CLI args
function resolveSpecFilesForSpecSelectors(specSelectors: string[]): string[] {
  const testsDir = path.join(E2E_DIR, "tests");
  const specFiles = listSpecFiles(testsDir);
  const selected = new Set<string>();

  for (const selector of specSelectors) {
    const normalizedSelector = selector.replace(/\\/g, "/").replace(/\.spec\.ts$/, "");
    const candidates: string[] = [];

    const explicitPath = path.isAbsolute(selector)
      ? selector
      : path.resolve(E2E_DIR, selector);
    if (existsSync(explicitPath) && explicitPath.endsWith(".spec.ts")) {
      candidates.push(explicitPath);
    }

    for (const specFile of specFiles) {
      const rel = path.relative(testsDir, specFile).replace(/\\/g, "/");
      const relWithoutExt = rel.replace(/\.spec\.ts$/, "");
      const basename = path.basename(specFile).replace(/\.spec\.ts$/, "");
      if (
        rel === selector ||
        relWithoutExt === normalizedSelector ||
        basename === normalizedSelector
      ) {
        candidates.push(specFile);
      }
    }

    const uniqueCandidates = [...new Set(candidates)];
    if (uniqueCandidates.length === 0) {
      console.error(`ERROR: No spec file matched --spec ${selector}`);
      console.error(`\nSpecs available (${specFiles.length}):`);
      for (const specFile of specFiles.map((f) => path.relative(testsDir, f)).sort()) {
        console.error(`  ${specFile}`);
      }
      process.exit(1);
    }
    if (uniqueCandidates.length > 1) {
      console.error(`ERROR: --spec ${selector} matched multiple files:`);
      for (const specFile of uniqueCandidates) {
        console.error(`  ${path.relative(testsDir, specFile)}`);
      }
      console.error("Use a relative path under tests/ to disambiguate.");
      process.exit(1);
    }
    selected.add(uniqueCandidates[0]);
  }

  return [...selected];
}

function parseArgs(argv: string[]): { runId: string; runNotes?: string; grep?: string; scenarios?: string[]; appAreas?: string[]; specs?: string[]; highlighted?: string[]; statusRunId?: string } {
  let runId = "";
  let runNotes: string | undefined;
  let grep: string | undefined;
  let scenarios: string[] | undefined;
  let appAreas: string[] | undefined;
  let specs: string[] | undefined;
  let highlighted: string[] | undefined;
  let statusRunId: string | undefined;

  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--status" && i + 1 < argv.length) {
      statusRunId = argv[++i];
    } else if (argv[i] === "--run-id" && i + 1 < argv.length) {
      runId = argv[++i];
    } else if (argv[i] === "--run-notes" && i + 1 < argv.length) {
      runNotes = argv[++i];
    } else if (argv[i] === "--grep" && i + 1 < argv.length) {
      grep = argv[++i];
    } else if (argv[i] === "--spec") {
      specs = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        specs.push(argv[++i]);
      }
      if (specs.length === 0) {
        console.error("ERROR: --spec requires at least one spec basename or relative path.");
        process.exit(1);
      }
    } else if (argv[i] === "--scenarios") {
      scenarios = [];
      // Consume all following arguments until the next flag or end
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        scenarios.push(argv[++i]);
      }
      if (scenarios.length === 0) {
        console.error("ERROR: --scenarios requires at least one acceptance concept ID.");
        process.exit(1);
      }
    } else if (argv[i] === "--areas") {
      appAreas = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        appAreas.push(argv[++i]);
      }
      if (appAreas.length === 0) {
        console.error("ERROR: --areas requires at least one app area ID.");
        process.exit(1);
      }
    } else if (argv[i] === "--highlighted") {
      highlighted = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        highlighted.push(argv[++i]);
      }
      if (highlighted.length === 0) {
        console.error("ERROR: --highlighted requires at least one spec basename (e.g. delete-then-republish).");
        process.exit(1);
      }
    }
  }

  if (!runId) {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    runId = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}_${randomUUID().slice(0, 8)}`;
  }

  return { runId, runNotes, grep, scenarios, appAreas, specs, highlighted, statusRunId };
}

const { runId, runNotes, grep, scenarios, appAreas, specs, highlighted, statusRunId } = parseArgs(process.argv);

// Handle --status subcommand before anything else
if (statusRunId) {
  runStatus(statusRunId);
}

// Validate mutual exclusivity of grep and metadata-driven filters
if (grep && (scenarios || appAreas || specs)) {
  console.error("ERROR: --grep cannot be combined with --spec, --scenarios, or --areas. Use one filter mode.");
  process.exit(1);
}

// Validate mutual exclusivity of filter modes
if ([specs, scenarios, appAreas].filter(Boolean).length > 1) {
  console.error("ERROR: --spec, --scenarios, and --areas are mutually exclusive. Use one filter mode.");
  process.exit(1);
}

// Validate mutual exclusivity of filters and --highlighted
if ((specs || scenarios || appAreas) && highlighted) {
  console.error("ERROR: --highlighted cannot be combined with --spec, --scenarios, or --areas.");
  console.error("  --spec filters the run to exact spec files.");
  console.error("  --scenarios filters the run to specific acceptance concepts.");
  console.error("  --areas filters the run to specific app areas.");
  console.error("  --highlighted marks specific specs for reviewer focus — it does not filter.");
  console.error("  Pick one.");
  process.exit(1);
}

let selectedSpecFiles: string[] | undefined;
if (specs) {
  selectedSpecFiles = resolveSpecFilesForSpecSelectors(specs);
  const testsDir = path.join(E2E_DIR, "tests");
  console.log(`Filtering to ${selectedSpecFiles.length} exact spec file(s):`);
  for (const specFile of selectedSpecFiles) {
    console.log(`  ${path.relative(testsDir, specFile)}`);
  }
}

// Validate and resolve --highlighted
let highlightedBasenames: string[] | undefined;
if (highlighted) {
  const testsDir = path.join(E2E_DIR, "tests");
  const specBasenames = listSpecFiles(testsDir)
    .map((f) => path.basename(f).replace(/\.spec\.ts$/, ""));
  // Allow users to pass either "foo" or "foo.spec.ts"
  const normalized = highlighted.map((name) => name.replace(/\.spec\.ts$/, ""));
  const invalid = normalized.filter((n) => !specBasenames.includes(n));
  if (invalid.length > 0) {
    console.error(`ERROR: Unknown spec(s) for --highlighted: ${invalid.join(", ")}`);
    console.error(`\nSpecs available to highlight (${specBasenames.length}):`);
    for (const b of [...specBasenames].sort()) console.error(`  ${b}`);
    process.exit(1);
  }
  highlightedBasenames = normalized;
  console.log(`Highlighting ${highlightedBasenames.length} spec(s): ${highlightedBasenames.join(", ")}`);
}

// Validate and resolve --scenarios
let scenarioSpecFiles: string[] | undefined;
if (scenarios) {
  const { loadDocumentRegistry } = await import("../../../concepts/loadRegistry.js");
  const registry = await loadDocumentRegistry();
  const allAcceptanceConcepts = registry.acceptanceConcepts;
  const acceptanceIds = new Set(allAcceptanceConcepts.map((concept) => concept.id));
  const validIds = allAcceptanceConcepts.map((concept) => concept.id);
  const invalidIds = scenarios.filter((s) => !validIds.includes(s));
  if (invalidIds.length > 0) {
    console.error(`ERROR: Unknown acceptance concept ID(s): ${invalidIds.join(", ")}`);
    console.error(`\nAvailable acceptance concept IDs:\n  ${validIds.join("\n  ")}`);
    process.exit(1);
  }
  scenarioSpecFiles = resolveSpecFilesForScenarios(scenarios, acceptanceIds, registry.exportNameToId);
  if (scenarioSpecFiles.length === 0) {
    console.error(`ERROR: No spec files found that import concept(s): ${scenarios.join(", ")}`);
    process.exit(1);
  }
  console.log(`Filtering to ${scenarioSpecFiles.length} spec file(s) for scenario(s): ${scenarios.join(", ")}`);
}

// Validate and resolve --areas
let appAreaSpecFiles: string[] | undefined;
if (appAreas) {
  const { loadDocumentRegistry } = await import("../../../concepts/loadRegistry.js");
  const registry = await loadDocumentRegistry();
  const validIds: string[] = registry.appAreas.map((concept) => concept.id);
  const invalidIds = appAreas.filter((s) => !validIds.includes(s));
  if (invalidIds.length > 0) {
    console.error(`ERROR: Unknown app area ID(s): ${invalidIds.join(", ")}`);
    console.error(`\nAvailable app area IDs:\n  ${validIds.join("\n  ")}`);
    process.exit(1);
  }
  appAreaSpecFiles = await resolveSpecFilesForAppAreas(appAreas, registry.exportNameToId);
  if (appAreaSpecFiles.length === 0) {
    console.error(`ERROR: No spec files found for app area(s): ${appAreas.join(", ")}`);
    process.exit(1);
  }
  console.log(`Filtering to ${appAreaSpecFiles.length} spec file(s) for app area(s): ${appAreas.join(", ")}`);
}

// Step 1: Run Playwright (with LPT scheduling from latest historical run)
const totalStart = performance.now();
const captureConfig = loadToolingConfig();
const operation = acquireToolingOperation('SpecBench run', captureConfig.lockDirectory);
process.once('exit', () => operation.release());
const capturedExtensions = mountedToolingExtensions();
if (!captureConfig.allowExtensions && capturedExtensions.length) throw new Error('The selected configuration requires an application without mounted extensions.');
if (!/^[A-Za-z0-9_-]+$/.test(runId)) throw new Error('Invalid run ID.');
const captureDirectory = path.join(ARTIFACTS_BASE, runId);
const originFile = path.join(captureDirectory, 'run-origin.json');
let previousCommit: string | undefined;
if (existsSync(captureDirectory)) {
  if (!existsSync(originFile)) throw new Error('Cannot append results to a run whose origin is unknown.');
  const previous = JSON.parse(readFileSync(originFile, 'utf8'));
  if (previous.sourceId !== captureConfig.id || JSON.stringify(previous.extensions) !== JSON.stringify(capturedExtensions)) throw new Error('Cannot mix application configurations in one run.');
  if (!previous.sourceCommit) throw new Error('This run predates source capture. Start a new SpecBench run.');
  previousCommit = previous.sourceCommit;
}
const origin = { version: 1, sourceId: captureConfig.id, label: captureConfig.label, extensions: capturedExtensions,
  ...captureRunSource(previousCommit),
  state: 'running', startedAt: new Date().toISOString() };
mkdirSync(captureDirectory, { recursive: true });
writeFileSync(originFile, JSON.stringify(origin));

console.log(`\nSpecBench run: ${runId}\n`);
const testsDir = path.join(E2E_DIR, "tests");
const safeRunId = runId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "default";

const candidateSpecFiles =
  scenarioSpecFiles ?? appAreaSpecFiles ?? selectedSpecFiles ?? listSpecFiles(testsDir);
const scheduleTiers = buildSpecSchedule(testsDir, candidateSpecFiles);

let scheduleFile: string | undefined;
if (scheduleTiers.length > 0) {
  scheduleFile = path.join(os.tmpdir(), `meadow-e2e-schedule-${safeRunId}-${process.pid}.json`);
  writeFileSync(scheduleFile, JSON.stringify(scheduleTiers), "utf8");
  console.log(`Schedule: ${scheduleTiers.map(tier => `${tier.name} ${tier.specs.length}`).join(", ")}, then the rest`);
}

const localPlaywright = path.join(
  E2E_DIR,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "playwright.cmd" : "playwright"
);
const useLocalPlaywright = existsSync(localPlaywright);
const playwrightCommand = useLocalPlaywright
  ? localPlaywright
  : process.platform === "win32"
    ? "npx.cmd"
    : "npx";
const playwrightArgs = useLocalPlaywright ? ["test"] : ["playwright", "test"];
if (grep) {
  playwrightArgs.push("--grep", grep);
}
if (scenarioSpecFiles || appAreaSpecFiles || selectedSpecFiles) {
  playwrightArgs.push(...candidateSpecFiles);
}

// Git flushes each pack it writes to stable storage, and on macOS every flush
// is a full device-cache flush that stalls file operations machine-wide,
// including the browsers recording scenarios. Scenario homes are discarded
// and a run's artifacts can be produced again, so git in this run, in the
// scenarios and in artifact assembly writes without flushing.
const gitConfigCount = Number(process.env.GIT_CONFIG_COUNT ?? 0);
process.env.GIT_CONFIG_COUNT = String(gitConfigCount + 1);
process.env[`GIT_CONFIG_KEY_${gitConfigCount}`] = "core.fsync";
process.env[`GIT_CONFIG_VALUE_${gitConfigCount}`] = "none";

let playwrightExitCode = 1;
try {
  // Pack the scenarios' shared git objects while they run, so the end of the
  // run only packs what the last scenarios wrote.
  const { stageSharedObjectPack, SHARED_OBJECTS_DIRECTORY } = await import("./run/stateRepoCompaction.ts");
  const sharedObjectsDirectory = path.join(ARTIFACTS_BASE, runId, SHARED_OBJECTS_DIRECTORY);
  let stagingPass: Promise<unknown> = Promise.resolve();
  const stagingTimer = setInterval(() => {
    stagingPass = stagingPass
      .then(() => stageSharedObjectPack(sharedObjectsDirectory, 4000))
      .catch(error => console.log(`  Staged object packing failed (${error}); the final pack covers it.`));
  }, 30_000);
  const playwright = spawn(playwrightCommand, playwrightArgs, {
    cwd: E2E_DIR,
    env: {
      ...process.env,
      // A mounted extension layer makes this the composed distribution, whose
      // default publishing provider some scenarios rely on.
      ...(extensionMounted && !process.env.MEADOW_BUILD_PERSPECTIVE && { MEADOW_BUILD_PERSPECTIVE: "composed" }),
      E2E_RUN_ID: runId,
      ...(scheduleFile && { E2E_SCHEDULE_FILE: scheduleFile }),
      // Scenario homes are discarded, so durable writes skip the flush to
      // stable storage. Each flush is a full device-cache flush on macOS
      // that stalls file operations in every parallel scenario.
      MEADOW_SKIP_STORAGE_FLUSH: "1",
    },
    stdio: "inherit",
  });
  const result = await new Promise<{ status: number | null }>((resolve) => {
    playwright.on("error", () => resolve({ status: 1 }));
    playwright.on("close", (status) => resolve({ status }));
  });
  clearInterval(stagingTimer);
  await stagingPass;
  playwrightExitCode = result.status ?? 1;
} finally {
  if (scheduleFile) {
    try {
      rmSync(scheduleFile, { force: true });
    } catch { /* ignore */ }
  }
}
const playwrightMs = performance.now() - totalStart;

// Kick off non-blocking temp directory cleanup immediately after Playwright exits
// so any leftover scenario temp dirs are reclaimed in parallel with assembly
// without blocking CLI exit.
cleanupRunTempDirAsync(safeRunId);

// Step 2: Assemble artifacts (even if tests failed, to capture what we can)
const assembleStart = performance.now();
const { assembleRun } = await import("./artifacts/assemble.ts");
await assembleRun(runId);
const assembleMs = performance.now() - assembleStart;
writeFileSync(originFile, JSON.stringify({ ...origin, state: 'complete', completedAt: new Date().toISOString() }));

const artifactsDir = path.join(ARTIFACTS_BASE, runId);

// Step 3: Guardrail — verify every spec produced an artifact directory
const specCount = countSpecFiles(testsDir);
const artifactCount = existsSync(artifactsDir)
  ? readdirSync(artifactsDir).filter((d) => !d.startsWith("__") && statSync(path.join(artifactsDir, d)).isDirectory()).length
  : 0;

if (!grep && !specs && !scenarios && !appAreas && specCount !== artifactCount) {
  console.error("");
  console.error("ERROR: Artifact count mismatch!");
  console.error(`  Spec files found:        ${specCount}`);
  console.error(`  Artifact dirs produced:   ${artifactCount}`);
  console.error("");
  console.error("  Some scenarios may not have run. Investigate before trusting results.");
  process.exit(1);
}

// Step 3b: App Place coverage — a full run fails when a surface has no click path.
const { reportPlaceCoverage } = await import("./artifacts/placeCoverage.ts");
const placeCoverageHeld = reportPlaceCoverage(artifactsDir, !grep && !specs && !scenarios && !appAreas);

// Step 4: Write run-level notes and filter/highlight metadata
if (runNotes && existsSync(artifactsDir)) {
  writeFileSync(path.join(artifactsDir, "notes.md"), runNotes, "utf8");
}
if (scenarios && existsSync(artifactsDir)) {
  writeFileSync(path.join(artifactsDir, "targeted-concepts.json"), JSON.stringify(scenarios), "utf8");
}
if (appAreas && existsSync(artifactsDir)) {
  writeFileSync(path.join(artifactsDir, "targeted-app-areas.json"), JSON.stringify(appAreas), "utf8");
}
if (specs && existsSync(artifactsDir)) {
  writeFileSync(path.join(artifactsDir, "targeted-specs.json"), JSON.stringify(specs), "utf8");
}
if (highlightedBasenames && existsSync(artifactsDir)) {
  writeFileSync(path.join(artifactsDir, "highlighted-tests.json"), JSON.stringify(highlightedBasenames), "utf8");
}

// Step 5: Print SpecBench viewer URL and timing summary
if (existsSync(artifactsDir)) {
  const subDirs = readdirSync(artifactsDir).filter((d) =>
    !d.startsWith("__") && statSync(path.join(artifactsDir, d)).isDirectory()
  );
  if (subDirs.length > 0) {
    console.log(`\nLaunch SpecBench viewer: npm start --prefix ../viewer`);
    console.log(`Then open: http://localhost:5175/${runId}/${subDirs[0]}`);
  }
}

const totalMs = performance.now() - totalStart;
console.log(`\n--- E2E Timing ---`);
console.log(`  Playwright tests:   ${(playwrightMs / 1000).toFixed(1)}s`);
console.log(`  Artifact assembly:  ${(assembleMs / 1000).toFixed(1)}s`);
console.log(`  Total wall-clock:   ${(totalMs / 1000).toFixed(1)}s`);

// Propagate Playwright exit code
if (playwrightExitCode !== 0) {
  process.exit(playwrightExitCode);
}
if (!placeCoverageHeld) {
  console.error("\nERROR: Some App Place surfaces are not reached by clicking in any scenario (see above).");
  process.exit(1);
}
