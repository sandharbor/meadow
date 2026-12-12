import type { FeatureFlagOverrides } from '../../../../contracts/types/shared/app-shell/featureFlags.js';
import { AppConfigPaths } from '../../../../shared_code/paths/appConfigPaths.js';
import { applySourceChange, fixtureSourceGraphs, loadSourceChanges } from '../../../../shared_code/shared_dev/sourceChanges.js';
import type { SourceChangeResult } from '../../../../shared_code/shared_dev/sourceChangesTypes.js';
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

import { test as base, expect } from "@playwright/test";
import { execFileSync, type ChildProcess } from "child_process";
import { createHash, randomBytes } from "crypto";
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  copyFileSync,
  cpSync,
  rmSync,
  unlinkSync,
  appendFileSync,
  readdirSync,
  statSync,
  openSync,
  closeSync,
} from "fs";
import net from "net";
import http from "http";
import os from "os";
import path from "path";
import YAML from "yaml";
import { EMPTY_HOME, openHomeFixture } from '../../../../shared_code/shared_dev/savedStates.js';
import { ContextRecorder } from './scenarioRecorder.js';
import { sourceCacheDirectoryForHome } from '../../../../shared_code/utils/sourceCacheDirectory.js';
import { findRandomPort } from "../../../../shared_code/utils/portUtils.js";
import {
  ensureResourcesConfigInitialized,
  saveResourcesLocalConfig,
} from "../../../../shared_code/utils/resourcesConfigUtils.js";
import { parseAppPlace, placeRegistry } from '../../../../contracts/places/index.js';
import { resolveFastGitOpsBinary } from "./utils/MeadowHomeGit.js";
import { MeadowCli } from "./utils/MeadowCli.js";
import { MinioS3 } from "./utils/MinioS3.js";
import { declaredBundleModes, type BundleModeDeclaration } from "./bundleMode.js";
import type { ExecutionSurface } from "./executionSurface.js";
import { getTestArtifactDirectory } from "./artifactReporter.js";
import { SCENARIO_RECORDING_FORMAT, scenarioRecordingDirectory } from '../artifacts/scenarioVideo.js';
import { SourceCommandTracker } from "./SourceCommandTracker.js";
import type { SourceCommand } from "../artifacts/sourceCommand.js";
import { renderConceptText, type ConceptText } from '../../../../concepts/types.js';
import type { CheckpointOptions, RecordedCheckpoint, RecordedKeyFrame } from '../artifacts/scenarioCheckpoints.js';
import { appendTickEntrySync } from "./writeTickEntry.js";
import {
  MEADOW_HOME_FINAL_STATUS_FILE,
  SHARED_OBJECTS_DIRECTORY,
  dropCommittedWorkTree,
  moveObjectsToSharedStore,
  snapshotHomeRepository,
} from "./stateRepoCompaction.js";
import { isPrivateMeadowHomePath } from "../../../../shared_code/utils/privateMeadowHomePaths.js";
import { RuntimeSupervisor } from "../../../../runtime/supervisor/src/runtimeSupervisor.js";
import { getRuntimePaths } from "../../../../runtime/supervisor/src/runtimePaths.js";
import { createBrowserLaunchUrl } from "../../../../runtime/supervisor/src/runtimeClient.js";
import {
  CHECKPOINT_REPO_DIRECTORY,
  captureCheckpoint,
  minioBucketName,
  readLocalServices,
  seedS3Provider,
  type LocalServiceContainer,
  type LocalServicePart,
} from "../../../../tooling/local_services/src/index.js";
import {
  startInProcessWebServer,
  type InProcessWebServer,
} from "../../../../tooling/local_services/src/webServer.js";
import type { CapturedPartSnapshot } from "../../../../tooling/local_services/src/checkpoints.js";
import { e2eWorkerPartition } from "./localServicePartitions.js";
import { runMetadataPath, type RunSetupMetadata } from "../../globalSetup.js";
import { resolvePrebuiltBackendPaths } from "./scripts/build_backend.js";
import { demonstrateStepAsCommand, WORKFLOW_STEP_EVIDENCE_FILE, WorkflowStepRecorder } from "../artifacts/workflowStepChecks.js";
// assembleTestArtifacts is called in assembleRun() post-run, not during fixture teardown

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../..");
const BACKEND_DIR = path.join(REPO_ROOT, "app", "runtime", "service");
const EXCALIDRAW_PACKAGE_DIR = path.join(BACKEND_DIR, "node_modules", "@excalidraw", "excalidraw");
const EXCALIDRAW_ASSETS_DIR = path.join(EXCALIDRAW_PACKAGE_DIR, "dist", "prod");
const EXCALIDRAW_ASSETS_KEY = "excalidraw-assets";

/** Serves the installed Excalidraw package's font files; resolves to its base URL. */
async function startExcalidrawAssetServer(): Promise<WorkerResource<string>> {
  const server = http.createServer((request, response) => {
    const relative = decodeURIComponent((request.url ?? "").split("?")[0]).replace(/^\/+/, "");
    const file = path.join(EXCALIDRAW_ASSETS_DIR, relative);
    const allowed = relative.startsWith("fonts/") && !relative.split("/").includes("..");
    if (request.method !== "GET" || !allowed || !existsSync(file)) {
      response.writeHead(404, { "access-control-allow-origin": "*" });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "font/woff2", "access-control-allow-origin": "*" });
    response.end(readFileSync(file));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as net.AddressInfo;
  return {
    value: `http://127.0.0.1:${port}/`,
    dispose: () => new Promise<void>(resolve => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
const E2E_DIR = path.join(import.meta.dirname, "../..");

let cachedRunMeta: RunSetupMetadata | null = null;

function getRunSetupMetadata(): RunSetupMetadata {
  if (cachedRunMeta) return cachedRunMeta;
  const metaPath = runMetadataPath();
  if (existsSync(metaPath)) {
    try {
      cachedRunMeta = JSON.parse(readFileSync(metaPath, "utf8")) as RunSetupMetadata;
      return cachedRunMeta;
    } catch {
      // Fall through to compute once in this worker.
    }
  }
  const codeRevision = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  }).trim();
  const uncommittedCode = Boolean(
    execFileSync("git", ["status", "--porcelain"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    }).trim(),
  );
  const frontendDistFile = path.join(E2E_DIR, ".frontend-dist-dir");
  const frontendDistDir = existsSync(frontendDistFile)
    ? readFileSync(frontendDistFile, "utf8").trim()
    : path.join(REPO_ROOT, "app", "clients", "web", "dist");
  const prebuilt = resolvePrebuiltBackendPaths();
  cachedRunMeta = {
    codeRevision,
    uncommittedCode,
    frontendDistDir,
    backendEntryPath: prebuilt.backendEntryPath,
    staticFrontendEntryPath: prebuilt.staticFrontendEntryPath,
    nativeBinaries: {
      FAST_GIT_OPS_PATH: resolveFastGitOpsBinary(),
      WORKING_GRAPH_PATH: "",
      SOURCE_PAGE_SEARCH_BY_TITLE_PATH: "",
    },
  };
  return cachedRunMeta;
}

async function createScenarioBaseDir(): Promise<string> {
  const uniqueId = randomBytes(8).toString("hex");
  const runId = process.env.E2E_RUN_ID || "default";
  const safeRunId = runId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "default";
  const baseDir = path.join(os.tmpdir(), "meadow_parallel", safeRunId, uniqueId);
  const logsDir = path.join(baseDir, "logs");

  mkdirSync(logsDir, { recursive: true });
  ensureResourcesConfigInitialized(baseDir);
  const [devToolsPort, devToolsServerPort] = await Promise.all([
    findRandomPort(),
    findRandomPort(),
  ]);
  saveResourcesLocalConfig(
    { devToolsPort, devToolsServerPort, logDirectory: logsDir },
    baseDir,
  );
  return baseDir;
}

export const E2E_S3_ACCESS_KEY_ID = "FAKE-E2E-MINIO-ACCESS-KEY";
export const E2E_S3_SECRET_ACCESS_KEY = "FAKE-E2E-MINIO-SECRET-KEY";
const MAX_TICK_UNCOMMITTED_CONTENT_BYTES = 256 * 1024;
const MAX_TICK_UNCOMMITTED_CONTENT_TOTAL_BYTES = 1024 * 1024;
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

/** Text files decode as UTF-8 and contain no NUL bytes. */
function isUtf8Text(bytes: Buffer): boolean {
  if (bytes.includes(0)) return false;
  try {
    strictUtf8.decode(bytes);
    return true;
  } catch {
    return false;
  }
}
const BIG_BUNDLE_EXCALIDRAW_PAGE_CONFIGS = [
  {
    fileType: "excalidraw",
    listType: "whitelist",
    sourceGraphSubdirectory: "t006 - second directory",
    bundleNodeKind: "file",
    bundleNodeName: "embedded in page in other t006 directory",
  },
  {
    fileType: "excalidraw",
    listType: "whitelist",
    sourceGraphSubdirectory: "t006",
    bundleNodeKind: "file",
    bundleNodeName: "t006 --- meadow-flower",
  },
];

// ---------------------------------------------------------------------------
// Helpers (also exported for use by extension fixture layers)
// ---------------------------------------------------------------------------

export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen({ port: 0, host: "127.0.0.1" }, () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error("Failed to get port")));
      }
    });
    srv.on("error", reject);
  });
}

export function waitForPort(port: number, timeoutMs: number, proc: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      reject(new Error(
        `Process already exited with code ${String(proc.exitCode)} signal ${String(proc.signalCode)} while waiting for port ${port}`,
      ));
      return;
    }
    const deadline = Date.now() + timeoutMs;
    let exited = false;

    proc.on("exit", (code) => {
      exited = true;
      reject(new Error(`Process exited with code ${code} while waiting for port ${port}`));
    });

    function attempt() {
      if (exited) return;
      if (Date.now() > deadline) {
        reject(new Error(`Timed out waiting for port ${port} after ${timeoutMs}ms`));
        return;
      }
      const socket = net.createConnection({ port, host: "localhost" });
      socket.on("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.on("error", () => {
        socket.destroy();
        setTimeout(attempt, 25);
      });
    }
    attempt();
  });
}

// TCP-accept (waitForPort) is not enough to know the backend is truly ready
// to serve HTTP requests: under heavy parallel load we have seen cases where
// the port is bound, "Server running" is logged, and yet a request made soon
// after times out or gets 502'd through the static-frontend proxy. This
// polls a real GET until it returns a 2xx response, so we don't hand off to
// the test body until the backend is actually responding to HTTP.
export function waitForHttpReady(
  port: number,
  path: string,
  timeoutMs: number,
  proc: ChildProcess | undefined,
  requireSuccess = false,
  headers: Record<string, string> = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (proc && (proc.exitCode !== null || proc.signalCode !== null)) {
      reject(new Error(
        `Process already exited with code ${String(proc.exitCode)} signal ${String(proc.signalCode)} while waiting for HTTP readiness on port ${port}`,
      ));
      return;
    }
    const deadline = Date.now() + timeoutMs;
    let exited = false;

    proc?.on("exit", (code) => {
      exited = true;
      reject(new Error(`Process exited with code ${code} while waiting for HTTP readiness on port ${port}`));
    });

    function attempt() {
      if (exited) return;
      if (Date.now() > deadline) {
        reject(new Error(`Timed out waiting for HTTP readiness on port ${port} path ${path} after ${timeoutMs}ms`));
        return;
      }
      const req = http.request(
        { host: "127.0.0.1", port, path, method: "GET", timeout: 2_000, headers },
        (res) => {
          res.resume();
          const maximumAcceptedStatus = requireSuccess ? 299 : 499;
          if (res.statusCode && res.statusCode >= 200 && res.statusCode <= maximumAcceptedStatus) {
            // Some probe endpoints intentionally reject an empty request, so
            // callers may accept any non-5xx response. Known-success endpoints
            // can require a 2xx payload to prove initialization has finished.
            resolve();
          } else {
            setTimeout(attempt, 25);
          }
        },
      );
      req.on("timeout", () => {
        req.destroy();
        setTimeout(attempt, 25);
      });
      req.on("error", () => {
        setTimeout(attempt, 25);
      });
      req.end();
    }
    attempt();
  });
}

async function acquireSerialGroupLock(group: string): Promise<() => void> {
  const runId = process.env.E2E_RUN_ID || "default";
  const lockRoot = path.join(os.tmpdir(), "meadow-e2e-serial-groups", runId);
  const lockPath = path.join(lockRoot, group.replace(/[^a-zA-Z0-9_-]+/g, "-"));
  mkdirSync(lockRoot, { recursive: true });

  while (true) {
    try {
      mkdirSync(lockPath);
      return () => rmSync(lockPath, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}

/**
 * Read the place the app published and the accessible names of open dialogs.
 * Scenarios without an app page (CLI-only) have neither.
 */
async function readPlaceAndDialogs(page: import("@playwright/test").Page): Promise<{
  place?: string;
  openDialogs?: { name: string; classification: "surface" | "transient" | "unaddressable" }[];
  editorView?: import('../../../../contracts/types/shared/curation/editorViewCheckpoint.js').EditorViewCheckpoint;
}> {
  const snapshot = await page.evaluate(() => {
    const place = document.documentElement.dataset.meadowPlace;
    const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
      .filter(dialog => dialog.offsetParent !== null || dialog.getClientRects().length > 0)
      .map(dialog => dialog.getAttribute("aria-label")
        ?? (dialog.getAttribute("aria-labelledby")
          ? dialog.getAttribute("aria-labelledby")!.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ").trim()
          : ""));
    const selectedStorage = (storage: Storage, prefix: string) => Object.fromEntries(Object.keys(storage).filter(key => key.startsWith(prefix)).map(key => [key, storage.getItem(key)!]));
    return { place, dialogs, editorView: { version: 1 as const, local: selectedStorage(localStorage, 'meadow.editor-view.v1:'), session: selectedStorage(sessionStorage, 'sourceProposalPendingEdit:') } };
  }).catch(() => ({ place: undefined, dialogs: [] as string[], editorView: undefined }));
  if (!snapshot.place) return {};
  const current = parseAppPlace(snapshot.place).place;
  return {
    place: snapshot.place,
    editorView: snapshot.editorView,
    openDialogs: snapshot.dialogs.map(name => ({ name, classification: placeRegistry.classifyDialog(name, current) })),
  };
}

/**
 * Open the scenario's saved state through the same shared opener Dev Tools
 * uses. The Empty Home lives beside its logs because the application must
 * create the home folder itself.
 */
function openScenarioHome(
  baseDir: string,
  fixtureName: string,
  includeOversizedImage: boolean,
): { configDir: string; logsDirectory: string; sourceGraphsDir: string } {
  const logsDirectory = path.join(baseDir, "logs");
  const configDir = fixtureName === EMPTY_HOME ? path.join(baseDir, "home") : baseDir;
  const opened = openHomeFixture({
    projectRoot: REPO_ROOT,
    fixtureName,
    homeDirectory: configDir,
    // The checked-in fixture stays complete; only scenarios that exercise
    // image size limits receive the oversized image.
    sourceGraphExclusions: includeOversizedImage
      ? {}
      : { "meadow-test-bundles-data": ["t006/t006 --- too-big.png"] },
  });
  return { configDir, logsDirectory, sourceGraphsDir: opened.sourceGraphsDirectory };
}

function trackBigBundleExcalidrawPages(configDir: string) {
  const bundleNodeConfigPath = path.join(
    configDir,
    "bundles",
    "meadow-test-bundle-big",
    "config",
    "bundle_node_config.yaml",
  );
  if (!existsSync(bundleNodeConfigPath)) return;

  const parsed = YAML.parse(readFileSync(bundleNodeConfigPath, "utf8")) as {
    nodes?: Array<Record<string, unknown>>;
  } | null;
  const nodes = Array.isArray(parsed?.nodes) ? parsed.nodes : [];
  const keyFor = (node: {
    sourceGraphSubdirectory?: unknown;
    bundleNodeName?: unknown;
    fileType?: unknown;
  }) => [
    typeof node.sourceGraphSubdirectory === "string" ? node.sourceGraphSubdirectory : "",
    typeof node.bundleNodeName === "string" ? node.bundleNodeName : "",
    typeof node.fileType === "string" ? node.fileType : "",
  ].join("\u0000");
  const existing = new Set(nodes.map(keyFor));
  for (const config of BIG_BUNDLE_EXCALIDRAW_PAGE_CONFIGS) {
    const existingNode = nodes.find((node) => keyFor(node) === keyFor(config));
    if (existingNode) {
      Object.assign(existingNode, config);
    } else if (!existing.has(keyFor(config))) {
      nodes.push({
        ...config,
        bundleNodeId: createHash("sha256").update(`e2e:${keyFor(config)}`).digest("hex").slice(0, 12),
      });
    }
  }
  writeFileSync(
    bundleNodeConfigPath,
    YAML.stringify({ ...(parsed ?? {}), nodes }),
    "utf8",
  );
}

// ---------------------------------------------------------------------------
// File listing helper for tick capture
// ---------------------------------------------------------------------------

function listFilesRecursive(dir: string, excludeDirs: string[]): string[] {
  const excludeSet = new Set(excludeDirs);
  const result: string[] = [];
  function walk(current: string, prefix: string) {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (prefix === "" && excludeSet.has(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(path.join(current, entry.name), rel);
      } else {
        result.push(rel);
      }
    }
  }
  walk(dir, "");
  return result.sort();
}

// ---------------------------------------------------------------------------
// Direct Git ref reader for tick capture (avoids 2 subprocesses per 500ms tick)
// ---------------------------------------------------------------------------

function readGitRefsDirect(configDir: string): {
  gitHeadSha: string | undefined;
  gitBranchHeads: Record<string, string>;
} {
  const gitDir = path.join(configDir, ".git");
  if (!existsSync(gitDir)) {
    return { gitHeadSha: undefined, gitBranchHeads: {} };
  }

  // Fallback to git CLI when packed-refs exists.
  if (existsSync(path.join(gitDir, "packed-refs"))) {
    let gitBranchHeads: Record<string, string> = {};
    let gitHeadSha: string | undefined;
    try {
      const refs = execFileSync("git", ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/"], {
        cwd: configDir,
        encoding: "utf8",
        timeout: 5000,
        stdio: ["pipe", "pipe", "pipe"],
      });
      gitBranchHeads = Object.fromEntries(
        refs.trim().split("\n").filter(Boolean).map(line => line.split(" ")),
      );
    } catch { /* ignore */ }
    try {
      gitHeadSha = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: configDir,
        encoding: "utf8",
        timeout: 5000,
        stdio: ["pipe", "pipe", "pipe"],
      }).trim() || undefined;
    } catch { /* unborn HEAD */ }
    return { gitHeadSha, gitBranchHeads };
  }

  const gitBranchHeads: Record<string, string> = {};
  const headsDir = path.join(gitDir, "refs", "heads");
  const walkRefs = (dir: string, prefix: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const refName = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walkRefs(full, refName);
      } else if (entry.isFile() && !entry.name.endsWith(".lock")) {
        try {
          const sha = readFileSync(full, "utf8").trim();
          if (/^[0-9a-f]{40}$/.test(sha)) {
            gitBranchHeads[refName] = sha;
          }
        } catch { /* transient write */ }
      }
    }
  };
  walkRefs(headsDir, "refs/heads");

  let gitHeadSha: string | undefined;
  try {
    const headRaw = readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (headRaw.startsWith("ref: ")) {
      const refName = headRaw.slice(5).trim();
      gitHeadSha = gitBranchHeads[refName];
      if (!gitHeadSha) {
        const refFile = path.join(gitDir, refName);
        if (existsSync(refFile)) {
          const sha = readFileSync(refFile, "utf8").trim();
          if (/^[0-9a-f]{40}$/.test(sha)) gitHeadSha = sha;
        }
      }
    } else if (/^[0-9a-f]{40}$/.test(headRaw)) {
      gitHeadSha = headRaw;
    }
  } catch { /* unborn or initializing */ }

  return { gitHeadSha, gitBranchHeads };
}

// ---------------------------------------------------------------------------
// Git helpers for the checkpoint fixture (exported for extension checkpoint layers)
// ---------------------------------------------------------------------------

export function initGitRepo(repoDir: string, name: string) {
  mkdirSync(repoDir, { recursive: true });
  // An empty template leaves out sample hooks, which every repository would copy.
  execFileSync("git", ["init", "--quiet", "--template="], { cwd: repoDir, stdio: "ignore" });
  appendFileSync(
    path.join(repoDir, ".git", "config"),
    `\n[user]\n\tname = ${name}\n\temail = ${name}@test\n`,
  );
}

export function gitCommitIfChanged(repoDir: string, message: string, timelinePath: string) {
  execFileSync("git", ["add", "-A"], { cwd: repoDir, stdio: "ignore" });
  const status = execFileSync("git", ["status", "--porcelain"], {
    cwd: repoDir,
    encoding: "utf8",
  }).trim();

  if (status.length > 0) {
    const timestamp = new Date().toISOString();
    execFileSync("git", ["commit", "-q", "-m", message], {
      cwd: repoDir,
      stdio: "ignore",
    });
    const hash = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoDir,
      encoding: "utf8",
    }).trim();
    appendFileSync(
      timelinePath,
      JSON.stringify({ timestamp, commitHash: hash, message }) + "\n"
    );
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TestServer {
  configDir: string;
  /** Backend and supervisor logs. Outside the home for the Empty Home. */
  logsDirectory: string;
  runtimeSessionPath: string;
  sourceGraphsDir: string;
  backendPort: number;
  frontendPort: number;
  browserLaunchUrl: string;
  /** Restart this scenario’s owned Runtime against the same durable home. */
  restartRuntime: () => Promise<void>;
  webServerPort: number;
  minioEndpoint: string;
  minioBucket: string;
  /** This worker's Local Services partition and the shared containers. */
  localServices: {
    partition: string;
    parts: LocalServicePart[];
    containers: Record<string, LocalServiceContainer>;
  };
  /**
   * Ports recorded with each checkpoint so a restored fork can reuse them.
   * Fixture layers add the ports of the processes they start.
   */
  checkpointPorts: Record<string, number>;
  /** Persistent per-scenario Git index paths shared across checkpoints and teardown snapshot. */
  homeIndexPath: string;
  homeGitIndexPath: string;
  /** Return the authenticated renderer connection without exposing it to logs. */
  getBackendConnectionForRendererTest: () => { baseUrl: string; capability: string };
  /**
   * Swap the active publishing provider to S3PublishingProvider and deactivate
   * every other publishing provider mounted in the source tree. Writes MinIO
   * connection details to the S3 provider's pp_resources.local.yaml. Must be
   * called before the frontend fetches /api/sharing/publishing-providers (i.e. before
   * the first page navigation).
   */
  activateS3Provider: () => Promise<void>;
  /** Read the backend's app config. */
  getAppConfig: (page: import("@playwright/test").Page) => Promise<Record<string, unknown>>;
  /** Poll app config until a key has a truthy value. Returns the config. */
  waitForAppConfig: (page: import("@playwright/test").Page, key: string, timeoutMs?: number) => Promise<Record<string, unknown>>;
  /**
   * Poll a publishing provider's `/account` endpoint until a key has a
   * truthy value. Returns the account payload.
   */
  waitForProviderAccount: (
    page: import("@playwright/test").Page,
    providerId: string,
    key: string,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
  /**
   * Poll a private provider document from the test process only. This bypasses
   * the renderer/API boundary and must never copy the returned value into an
   * artifact.
   */
  waitForProviderSecret: (
    providerId: string,
    key: string,
    timeoutMs?: number,
  ) => Promise<Record<string, unknown>>;
  /** Wait until a private provider document no longer holds `key`. Test process only. */
  waitForProviderSecretRemoval: (
    providerId: string,
    key: string,
    timeoutMs?: number,
  ) => Promise<void>;
}

export interface CheckpointHandlerContext {
  capturedParts?: Readonly<Record<string, CapturedPartSnapshot>>;
}

/**
 * Extension point used by fixture layers to attach additional checkpoint
 * capture logic (e.g. a structured backing-store capture). The base
 * `checkpoint` fixture calls every registered handler with already-captured
 * local-service part directories so handlers never query backing stores twice.
 */
export type CheckpointHandler = (
  message: string,
  context?: CheckpointHandlerContext,
) => Promise<void>;

/**
 * Extension point used by fixture layers to attach additional per-tick data
 * to ticks.jsonl. Handlers run on the tick cadence in a sidecar loop so slow
 * backing stores do not block the synchronous MeadowHome/git capture.
 */
export type TickCaptureHandler = () => Promise<Record<string, unknown>>;

export interface TickCaptureRegistry {
  sourceCommand?: SourceCommandTracker;
  handlers: TickCaptureHandler[];
  latestData: Record<string, unknown>;
  captureNow: () => Promise<void>;
  captureCheckpoint: (message: string) => void;
}

/**
 * Extension point invoked after MinIO and the web server have been set up
 * but before the backend is spawned. Lets a fixture layer seed
 * provider-specific config (e.g. writing endpoints into a provider's
 * pp_resources.local.yaml) without the base fixture having to know which
 * providers are mounted.
 */
export type PreSpawnSeed = (deps: {
  configDir: string;
  minioEndpoint: string;
  minioBucket: string;
  webServerPort: number;
}) => Promise<void>;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A worker-lifetime resource and how to dispose of it when the worker ends. */
export interface WorkerResource<T> {
  value: T;
  dispose(): Promise<void>;
}

export interface WorkerResources {
  parallelIndex: number;
  /** The resource registered under `key`, created on first request. */
  get<T>(key: string, create: () => Promise<WorkerResource<T>>): Promise<T>;
  /** Dispose of the resource registered under `key`, if any. */
  release(key: string): Promise<void>;
}

export const test = base.extend<{
  /** How the scenario's bundle was originally seeded. Required in every spec. */
  bundleMode: BundleModeDeclaration;
  /** Which user-facing interface drives the scenario. */
  executionSurface: ExecutionSurface;
  executionSurfaces: ExecutionSurface[];
  /** Explicit On or Off coverage. Omitted flags are unrelated to this scenario. */
  featureFlags: FeatureFlagOverrides;
  /** Keep resource-intensive specs in the same named group from running concurrently. */
  serialGroup: string | null;
  /** A home fixture folder name, or "empty" for a fresh install. */
  fixtureHome: string;
  /** Include the large PNG fixture only for scenarios that exercise image size limits. */
  includeOversizedImage: boolean;
  trackBigBundleExcalidrawPages: boolean;
  recordVideo: boolean;
  testServer: TestServer;
  sourceChanges: { apply: (changeId: string, sourceGraph?: string) => Promise<SourceChangeResult> };
  artifactDir: string;
  /** Opt-in source-position capture for commands in a scenario. */
  sourceCommand: <T>(action: () => T | Promise<T>) => Promise<T>;
  /**
   * Run a check and associate it with the workflow step it demonstrates. The
   * association is declared statically; the check's result is recorded as evidence.
   */
  demonstrateStep: <T>(step: { readonly id: string; readonly documentKind?: string }, check: () => T | Promise<T>) => Promise<T>;
  /** A Dev Tools fork supplies its actual home and service partition for portable capture. */
  checkpoint: (message: string | ConceptText, options?: CheckpointOptions) => Promise<void>;
  _keyFrameRecorder: { capture: (concepts: readonly { id: string }[], checkpointId?: number) => Promise<void> };
  /**
   * Assert that the MeadowHome configDir git repo is clean except for the
   * explicitly allowed paths. Untracked entries (`??`) and modified entries
   * (anything else: `M`/`A`/`D`/`R`/...) are checked separately. Each
   * allow-list is matched by exact relative path (no globs).
   *
   * Every spec must call this at least once, after its last `checkpoint()` call —
   * the `_module/scripts/lint-final-assertion` linter enforces that. To
   * deliberately not check the final state, use `skipMeadowHomeStateCheck()`
   * instead — both satisfy the linter, but only one of them actually asserts.
   */
  assertMeadowHomeState: (opts?: {
    allowedUntracked?: string[];
    allowedModified?: string[];
  }) => Promise<void>;
  /**
   * Explicitly opt out of the final MeadowHome state check. No-op at runtime;
   * exists so a spec author can signal "I deliberately considered this and
   * chose not to check" — and the linter accepts it in place of
   * `assertMeadowHomeState()`.
   */
  skipMeadowHomeStateCheck: () => Promise<void>;
  addKeyFrame: (...concepts: { id: string }[]) => Promise<void>;
  meadowCli: MeadowCli;
  minioS3: MinioS3;
  /**
   * Register an expected error pattern scoped to a block of code.
   * Returns a cleanup function — call it when the error-producing block is done.
   * Only log lines that appear during the active window are suppressed.
   */
  expectLogErrors: (pattern: RegExp) => () => void;
  /** Internal: shared expected error windows, used by artifactDir guardrail. */
  _expectedErrorWindows: { pattern: RegExp; startTime: string; endTime: string | null }[];
  /**
   * Internal extension point: additional checkpoint handlers contributed by a
   * fixture layer (e.g. a layer that captures backing-store state). Base
   * exports an empty array; overriding layers extend this fixture to
   * return handlers.
   */
  _additionalCheckpointHandlers: CheckpointHandler[];
  /** Internal: mutable registry of extension-contributed tick capture hooks. */
  _tickCaptureRegistry: TickCaptureRegistry;
  /**
   * Internal extension point: extra environment variables merged into the
   * spawned backend process. Fixture layers override to inject env vars
   * required by their provider (e.g. stub URLs, polling overrides) without
   * the base fixture having to name them.
   */
  _backendExtraEnv: Record<string, string>;
  /**
   * Internal extension point: callback run after MinIO + web server are
   * allocated but before the backend is spawned. Fixture layers override
   * to seed provider-specific config (e.g. pp_resources.local.yaml).
   */
  _preSpawnSeed: PreSpawnSeed;
  /** Internal: holds a named serial-group lock for the duration of the test server fixture. */
  _serialGroupLock: void;
  /**
   * Internal extension point: Local Service part IDs active for this scenario.
   * Defaults to `null`, every loaded part, so checkpoints stay complete and no
   * partition state leaks between scenarios; an extension layer may override
   * it with an explicit list.
   */
  _activeLocalServicePartIds: string[] | null;
}, {
  /**
   * Extension point: resources that live as long as the worker, such as
   * helper processes an extension layer starts once and reuses across its
   * scenarios. Extension layers use this registry instead of declaring their
   * own worker fixtures: Playwright gives a worker to specs with identical
   * worker fixtures only, so a worker fixture declared by one layer would
   * restart the worker whenever it alternates between that layer's specs and
   * the others.
   */
  _workerResources: WorkerResources;
  /** Ends the worker's browser at worker teardown without a graceful shutdown. */
  _browserShutdown: void;
  /** Worker-scoped Local Services discovery + in-process MinIO web proxy for this worker's partition. */
  _workerLocalServices: {
    partition: string;
    parts: LocalServicePart[];
    containers: Record<string, LocalServiceContainer>;
    minioEndpoint: string;
    minioBucket: string;
    webServer: InProcessWebServer;
  };
}>({
  _workerResources: [
    async ({}, use, workerInfo) => {
      const resources = new Map<string, Promise<WorkerResource<unknown>>>();
      await use({
        parallelIndex: workerInfo.parallelIndex,
        async get<T>(key: string, create: () => Promise<WorkerResource<T>>): Promise<T> {
          let entry = resources.get(key) as Promise<WorkerResource<T>> | undefined;
          if (!entry) {
            entry = create();
            resources.set(key, entry);
            // A failed creation is retried by the next caller.
            entry.catch(() => resources.delete(key));
          }
          return (await entry).value;
        },
        async release(key: string): Promise<void> {
          const entry = resources.get(key);
          if (!entry) return;
          resources.delete(key);
          await (await entry.catch(() => null))?.dispose();
        },
      });
      await Promise.all([...resources.values()].map(async entry => (await entry.catch(() => null))?.dispose()));
    },
    { scope: "worker" },
  ],
  _browserShutdown: [
    async ({ browser }, use) => {
      await use();
      // Every context, and with it every video, is closed by now, so the
      // worker's browser holds nothing a report needs. A graceful shutdown
      // still writes out its throwaway profile and, with many workers
      // finishing at once, takes from several seconds to half a minute.
      // Playwright waits for it before starting the next worker, so end the
      // browser process directly; Playwright then sees it exit.
      if (browser.contexts().length > 0) return;
      const processes = execFileSync("ps", ["-A", "-o", "pid=,ppid=,comm="], { encoding: "utf8" });
      for (const line of processes.split("\n")) {
        const [pid, ppid, ...command] = line.trim().split(/\s+/);
        if (Number(ppid) === process.pid && /chrom/i.test(command.join(" "))) {
          try { process.kill(Number(pid), "SIGKILL"); } catch { /* already exited */ }
        }
      }
    },
    { scope: "worker", auto: true },
  ],
  _workerLocalServices: [
    async ({}, use, workerInfo) => {
      const partition = e2eWorkerPartition(workerInfo.parallelIndex);
      const { parts, containers } = await readLocalServices();
      const minioEndpoint = containers.minio.endpoint;
      const minioBucket = minioBucketName(partition);
      const webServer = await startInProcessWebServer({
        minioEndpoint,
        minioBucket,
      });
      try {
        await use({
          partition,
          parts,
          containers,
          minioEndpoint,
          minioBucket,
          webServer,
        });
      } finally {
        await webServer.stop();
      }
    },
    { scope: "worker" },
  ],
  _activeLocalServicePartIds: async ({}, use) => {
    // Every scenario prepares and captures every loaded part so checkpoints
    // stay complete and no partition state leaks between scenarios.
    await use(null);
  },
  bundleMode: ["single-file", { option: true }],
  featureFlags: [{}, { option: true }],
  executionSurface: ["browser", { option: true }],
  executionSurfaces: [async ({ executionSurface }, use) => { await use([executionSurface]); }, { option: true }],
  serialGroup: [null, { option: true }],
  fixtureHome: ["home_fixture_big_and_small", { option: true }],
  includeOversizedImage: [false, { option: true }],
  sourceChanges: async ({ testServer, fixtureHome }, use, testInfo) => {
    const applied = new Set<string>();
    await use({ apply: async (changeId, sourceGraph = 'meadow-test-bundles-data') => {
      return await test.step(`Apply source change: ${changeId}`, async () => {
        const result = applySourceChange({ projectRoot: REPO_ROOT, sourceGraphsDir: testServer.sourceGraphsDir, sourceGraph, changeId });
        applied.add(`${sourceGraph}/${changeId}`);
        await testInfo.attach(`source-change-${changeId}`, { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
        return result;
      });
    } });
    if (testInfo.status === 'passed' && fixtureHome !== EMPTY_HOME) {
      const designated = fixtureSourceGraphs(REPO_ROOT, fixtureHome).flatMap(graph => loadSourceChanges(REPO_ROOT, graph))
        .find(change => change.e2e === path.basename(testInfo.file));
      if (designated && !applied.has(`${designated.sourceGraph}/${designated.id}`)) {
        throw new Error(`Designated source-change scenario did not successfully apply ${designated.id}`);
      }
    }
  },
  trackBigBundleExcalidrawPages: [false, { option: true }],
  recordVideo: [true, { option: true }],
  // _backendExtraEnv and _preSpawnSeed are declared as fixtures (rather than
  // options) because their values are objects/functions that Playwright's
  // option-form would shadow with TestFixture inference. Factory style
  // sidesteps that: each fixture yields its current value, and an extension
  // layer overrides by yielding a different one.
  _backendExtraEnv: async ({}, use) => {
    await use({});
  },
  _preSpawnSeed: async ({}, use) => {
    await use(async () => {});
  },
  _serialGroupLock: async ({ serialGroup }, use) => {
    const release = serialGroup ? await acquireSerialGroupLock(serialGroup) : null;
    try {
      await use();
    } finally {
      release?.();
    }
  },

  // Override built-in context so it depends on testServer.  This ensures
  // the browser context (and its video recording) only starts AFTER the
  // backend / frontend / web-server are ready, keeping video duration
  // close to the actual test-body duration.
  context: async ({ browser, testServer, recordVideo, _workerResources }, use, testInfo) => {
    const videoDir = scenarioRecordingDirectory(getTestArtifactDirectory(testInfo.title));
    // Clear only this executing scenario; later runs cannot erase the recordings
    // belonging to another run or scenario through temporary-output cleanup.
    rmSync(videoDir, { recursive: true, force: true });
    mkdirSync(videoDir, { recursive: true });
    const context = await browser.newContext({ viewport: { width: 1200, height: 675 } });
    // Record each page from Chrome's screencast at the scenario recording
    // format; Playwright's own recorder always encodes full size at 25 fps.
    const recorder = recordVideo ? new ContextRecorder(context, videoDir, SCENARIO_RECORDING_FORMAT) : null;
    // The vendored Excalidraw renderer inlines its fonts by downloading them
    // from a public CDN unless EXCALIDRAW_ASSET_PATH names another location.
    // Serve the installed package's own files instead, so drawings render
    // without depending on the internet.
    const excalidrawAssets = await _workerResources.get(EXCALIDRAW_ASSETS_KEY, startExcalidrawAssetServer);
    await context.addInitScript(`window.EXCALIDRAW_ASSET_PATH = ${JSON.stringify(excalidrawAssets)};`);
    const browserSessionResponse = await context.request.get(testServer.browserLaunchUrl);
    if (!browserSessionResponse.ok()) {
      throw new Error(`Browser launch-token exchange failed (${browserSessionResponse.status()})`);
    }
    await use(context);
    await recorder?.stop();
    await context.close();
  },

  testServer: [
    async ({ fixtureHome, featureFlags, includeOversizedImage, trackBigBundleExcalidrawPages: shouldTrackBigBundleExcalidrawPages, _backendExtraEnv, _preSpawnSeed, _serialGroupLock: _lock, _activeLocalServicePartIds, _workerLocalServices }, use, testInfo) => {
      const { partition, parts, containers, minioEndpoint, minioBucket, webServer } = _workerLocalServices;
      const activeParts = _activeLocalServicePartIds === null
        ? parts
        : parts.filter(part => _activeLocalServicePartIds.includes(part.id));

      // 1. Create a fresh per-scenario directory in-process and prepare active
      //    Local Services partitions in parallel.
      const [baseDir] = await Promise.all([
        createScenarioBaseDir(),
        Promise.all(activeParts.map(part => part.preparePartition(containers[part.id], partition))),
      ]);
      const homeIndexPath = `${baseDir}.home.index`;
      const homeGitIndexPath = `${baseDir}.home-git.index`;

      // 2. Open the saved state. Tooling only writes files; the application
      // establishes Git and the home's first commit at startup.
      const { configDir, logsDirectory, sourceGraphsDir } = openScenarioHome(baseDir, fixtureHome, includeOversizedImage);
      if (Object.keys(featureFlags).length) {
        mkdirSync(configDir, { recursive: true });
        writeFileSync(AppConfigPaths.getFeatureFlagsFile(configDir), YAML.stringify(featureFlags));
      }
      if (shouldTrackBigBundleExcalidrawPages) {
        trackBigBundleExcalidrawPages(configDir);
      }

      // 3. Declare the build identity required by every client in this run.
      // The Runtime Supervisor will allocate connection details atomically.
      const appVersion = "0.5.41-e2e";
      const perspective = process.env.MEADOW_BUILD_PERSPECTIVE === "composed"
        ? "composed"
        : "standalone";
      const payload = {
        identity: `source-${perspective}-${appVersion}`,
        appVersion,
        perspective,
      } as const;

      // 4. Reuse this worker's in-process MinIO HTTP proxy (its bucket was
      //    just prepared/emptied for this scenario).
      const webServerPort = webServer.port;
      let backendStderrFd: number | undefined;
      let frontendStderrFd: number | undefined;
      let runtimeSupervisor: RuntimeSupervisor | undefined;
      const leaseId = `e2e-${process.pid}-${testInfo.testId}`;
      let leaseAcquired = false;

      try {
        // 5. Pre-spawn provider seeding hook. Base does nothing; fixture layers
        //    override to write provider-specific pp_resources.local.yaml entries
        //    (e.g. an S3-backed provider wiring up MinIO endpoints).
        await _preSpawnSeed({ configDir, minioEndpoint, minioBucket, webServerPort });

      // Capture stderr from the backend and static-frontend processes to
      // files in configDir/logs so crashes and proxy errors are
      // diagnosable after a run. Without this, any stderr output
      // (backend crash traces, proxy `ECONNREFUSED`/`ECONNRESET` errors)
      // is silently discarded and flakes are nearly impossible to
      // root-cause.
      const backendStderrPath = path.join(logsDirectory, "backend-stderr.log");
      const frontendStderrPath = path.join(logsDirectory, "frontend-stderr.log");
      backendStderrFd = openSync(backendStderrPath, "a");
      frontendStderrFd = openSync(frontendStderrPath, "a");

      // 6. Launch pre-compiled service and static Web child with plain Node
      //    (zero per-test `tsx` cold transpilation) via the Runtime Supervisor.
      const runMeta = getRunSetupMetadata();
      const usePrebuiltBackend = existsSync(runMeta.backendEntryPath);
      const usePrebuiltStaticFrontend = existsSync(runMeta.staticFrontendEntryPath);
      const nativeBinaryEnv: Record<string, string> = {};
      for (const [key, value] of Object.entries(runMeta.nativeBinaries)) {
        if (value) nativeBinaryEnv[key] = value;
      }

      runtimeSupervisor = new RuntimeSupervisor({
        schemaVersion: 1,
        homeDirectory: configDir,
        payload,
        service: {
          executable: process.execPath,
          args: [
            // Opt-in diagnosis for native V8 background-GC crashes; assertions
            // and parallel scenario workers remain unchanged.
            ...(process.env.MEADOW_TEST_SINGLE_THREADED_GC === "1" ? ["--single-threaded-gc"] : []),
            ...(usePrebuiltBackend
              ? [runMeta.backendEntryPath]
              : ["--import", "tsx", "src/shared/app-shell/index.ts"]),
          ],
          cwd: BACKEND_DIR,
          environment: {
            MEADOW_IS_DEV: "true",
            MEADOW_LOG_DIRECTORY_OVERRIDE: logsDirectory,
            ...nativeBinaryEnv,
            ..._backendExtraEnv,
          },
        },
        web: {
          executable: process.execPath,
          args: usePrebuiltStaticFrontend
            ? [runMeta.staticFrontendEntryPath, runMeta.frontendDistDir]
            : ["--import", "tsx", path.join(E2E_DIR, "src/run/scripts/start_static_frontend.ts"), runMeta.frontendDistDir],
          cwd: E2E_DIR,
        },
        idleTimeoutMs: 60 * 60 * 1_000,
      }, {
        childStdio: kind => [
          "ignore",
          "ignore",
          kind === "service" ? backendStderrFd! : frontendStderrFd!,
        ],
        ownershipLogPath: path.join(logsDirectory, "meadow.log"),
      });
      runtimeSupervisor.leases.acquire("client", leaseId, process.pid);
      leaseAcquired = true;
      const runtimeSession = await runtimeSupervisor.start();
      const runtimeSessionPath = getRuntimePaths(configDir).sessionDescriptor;
      let { backendPort, frontendPort, capability: apiCapability } = runtimeSession;
      const browserLaunchUrl = await createBrowserLaunchUrl(runtimeSession);

      // RuntimeSupervisor.start() already confirmed both GET /api/health and
      // the static frontend respond 200 OK over HTTP.
      closeSync(backendStderrFd);
      backendStderrFd = undefined;
      closeSync(frontendStderrFd);
      frontendStderrFd = undefined;
      const server: TestServer = {
        configDir,
        logsDirectory,
        runtimeSessionPath,
        sourceGraphsDir,
        backendPort,
        frontendPort,
        browserLaunchUrl,
        webServerPort,
        minioEndpoint,
        minioBucket,
        localServices: { partition, parts: activeParts, containers },
        checkpointPorts: { webServer: webServerPort },
        homeIndexPath,
        homeGitIndexPath,
        restartRuntime: async () => {
          const previous = runtimeSupervisor!;
          await previous.shutdown("requested");
          // Child shutdown and home-release run asynchronously after a crash.
          await expect.poll(() => existsSync(runtimeSessionPath), { timeout: 10000 }).toBe(false);
          backendStderrFd = openSync(backendStderrPath, "a");
          frontendStderrFd = openSync(frontendStderrPath, "a");
          runtimeSupervisor = new RuntimeSupervisor(previous.launchSpec, {
            childStdio: kind => ["ignore", "ignore", kind === "service" ? backendStderrFd! : frontendStderrFd!],
            ownershipLogPath: path.join(logsDirectory, "meadow.log"),
          });
          runtimeSupervisor.leases.acquire("client", leaseId, process.pid);
          const restarted = await runtimeSupervisor.start();
          ({ backendPort, frontendPort, capability: apiCapability } = restarted);
          server.backendPort = backendPort;
          server.frontendPort = frontendPort;
          server.browserLaunchUrl = await createBrowserLaunchUrl(restarted);
          closeSync(backendStderrFd); backendStderrFd = undefined;
          closeSync(frontendStderrFd); frontendStderrFd = undefined;
        },
        getBackendConnectionForRendererTest: () => ({
          baseUrl: `http://127.0.0.1:${backendPort}/api`,
          capability: apiCapability,
        }),
        activateS3Provider: async () => {
          // Activate S3 and deactivate every other provider mounted in the
          // source tree, then wire S3 to this worker's MinIO partition. Any
          // extension layer that mounts another provider gets it turned off.
          seedS3Provider(configDir, {
            minioEndpoint,
            minioBucket,
            webBaseUrl: `http://localhost:${webServerPort}`,
          }, { activate: true });
        },
        getAppConfig: async (pg) => {
          const res = await pg.request.get(`http://localhost:${backendPort}/api/app-config`, {
            headers: { "x-meadow-capability": apiCapability },
          });
          return await res.json() as Record<string, unknown>;
        },
        waitForAppConfig: async (pg, key, timeoutMs = 10_000) => {
          const start = Date.now();
          while (Date.now() - start < timeoutMs) {
            const res = await pg.request.get(`http://localhost:${backendPort}/api/app-config`, {
              headers: { "x-meadow-capability": apiCapability },
            });
            const cfg = await res.json() as Record<string, unknown>;
            if (cfg[key]) return cfg;
            await new Promise(r => setTimeout(r, 25));
          }
          throw new Error(`Timed out waiting for app config key "${key}" after ${timeoutMs}ms`);
        },
        waitForProviderAccount: async (pg, providerId, key, timeoutMs = 10_000) => {
          const start = Date.now();
          const url = `http://localhost:${backendPort}/api/sharing/publishing-providers/${providerId}/account`;
          while (Date.now() - start < timeoutMs) {
            const res = await pg.request.get(url, {
              headers: { "x-meadow-capability": apiCapability },
            });
            if (res.ok()) {
              const cfg = await res.json() as Record<string, unknown>;
              if (cfg[key]) return cfg;
            }
            await new Promise(r => setTimeout(r, 25));
          }
          throw new Error(`Timed out waiting for ${providerId} account key "${key}" after ${timeoutMs}ms`);
        },
        waitForProviderSecret: async (providerId, key, timeoutMs = 10_000) => {
          const start = Date.now();
          const secretPath = path.join(
            configDir,
            "app",
            "publishing_providers",
            providerId,
            "pp_secrets.yaml",
          );
          while (Date.now() - start < timeoutMs) {
            if (existsSync(secretPath)) {
              const secrets = YAML.parse(readFileSync(secretPath, "utf8")) as Record<string, unknown>;
              if (secrets[key]) return secrets;
            }
            await new Promise(r => setTimeout(r, 25));
          }
          throw new Error(`Timed out waiting for private ${providerId} key "${key}" after ${timeoutMs}ms`);
        },
        waitForProviderSecretRemoval: async (providerId, key, timeoutMs = 10_000) => {
          const secretPath = path.join(configDir, "app", "publishing_providers", providerId, "pp_secrets.yaml");
          const start = Date.now();
          while (Date.now() - start < timeoutMs) {
            const secrets = existsSync(secretPath) ? YAML.parse(readFileSync(secretPath, "utf8")) as Record<string, unknown> | null : null;
            if (!secrets?.[key]) return;
            await new Promise(r => setTimeout(r, 25));
          }
          throw new Error(`Timed out waiting for private ${providerId} key "${key}" to be removed after ${timeoutMs}ms`);
        },
      };

      await use(server);
      } finally {
        // Setup failures must clean up just as completely as test-body
        // failures; otherwise a failed worker poisons later retries.
        for (const fd of [backendStderrFd, frontendStderrFd]) {
          if (fd === undefined) continue;
          try {
            closeSync(fd);
          } catch {
            // The descriptor may already have been closed during readiness.
          }
        }
        if (runtimeSupervisor) {
          if (leaseAcquired) {
            runtimeSupervisor.leases.release("client", leaseId);
          }
          await runtimeSupervisor.shutdown("requested");
        }
        // Promptly remove this scenario's temporary home and checkpoint index
        // files once artifactDir teardown has copied all logs and snapshots,
        // keeping peak disk usage small and avoiding a huge end-of-run rmSync.
        // The app also expands source trees into a cache keyed by the home's
        // path. Every scenario home is new, so its entries are never reused.
        const sourceCache = sourceCacheDirectoryForHome(configDir);
        for (const tempTarget of [baseDir, sourceCache, homeIndexPath, `${homeIndexPath}.lock`, homeGitIndexPath, `${homeGitIndexPath}.lock`]) {
          try {
            rmSync(tempTarget, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
          } catch {
            // Remaining files (if any) are removed at end of run by cli.ts.
          }
        }
      }
    },
    { auto: true },
  ],

  artifactDir: [
    async ({ page, testServer, minioS3, bundleMode, featureFlags, executionSurface, executionSurfaces, _tickCaptureRegistry, _expectedErrorWindows: expectedErrorWindows }, use, testInfo) => {
      const { configDir } = testServer;
      const runMeta = getRunSetupMetadata();

      // Create artifact directory
      const artifactDir = getTestArtifactDirectory(testInfo.title);
      mkdirSync(artifactDir, { recursive: true });
      writeFileSync(path.join(artifactDir, 'scenario-identity.json'), JSON.stringify({
        scenarioId: testInfo.annotations.find(annotation => annotation.type === 'scenario-id')?.description,
        codeRevision: runMeta.codeRevision,
        uncommittedCode: runMeta.uncommittedCode,
        testFile: testInfo.file,
      }));

      // Record start time
      writeFileSync(
        path.join(artifactDir, "start-time.txt"),
        new Date().toISOString()
      );

      // Record test source file path for artifact assembly
      writeFileSync(
        path.join(artifactDir, "test-file.txt"),
        testInfo.file
      );

      // Keep the bundle-origin classification beside the other scalar inputs
      // so assembly and the SpecBench viewer never have to infer it from names.
      writeFileSync(path.join(artifactDir, "bundle-mode.txt"), declaredBundleModes(bundleMode).join("\n"));

      // Interface classification is explicit artifact metadata. In particular,
      // do not infer CLI scenarios from test names or the absence of video.
      writeFileSync(path.join(artifactDir, "execution-surface.txt"), executionSurface);
      writeFileSync(path.join(artifactDir, "feature-flags.json"), JSON.stringify(featureFlags));
      writeFileSync(path.join(artifactDir, "execution-surfaces.json"), JSON.stringify(executionSurfaces));

      // --- Tick recording ---
      const tickLogPath = path.join(artifactDir, "ticks.jsonl");
      const checkpointMarkerPath = path.join(artifactDir, "checkpoint-marker.txt");
      const tickIntervalMs = parseInt(process.env.E2E_TICK_INTERVAL_MS || "500", 10);
      const additionalTickIntervalMs = parseInt(
        process.env.E2E_ADDITIONAL_TICK_INTERVAL_MS || "1000",
        10
      );
      writeFileSync(
        path.join(artifactDir, "tick-config.json"),
        JSON.stringify({ intervalMs: tickIntervalMs })
      );

      let fastGitBinary: string | null = null;
      try {
        fastGitBinary = runMeta.nativeBinaries.FAST_GIT_OPS_PATH || resolveFastGitOpsBinary();
        if (!existsSync(fastGitBinary)) fastGitBinary = null;
      } catch {
        // fast_git_ops not available — ticks will still capture file listings
      }

      let tickIndex = 0;
      let lastUncommittedContentSignatureByPath = new Map<string, string>();
      let lastIgnoredContentSignatureByPath = new Map<string, string>();
      const lastStatSignatureByPath = new Map<string, { statKey: string; signature: string }>();
      let lastAdditionalTickDataKey = "";
      const lastListingByField = new Map<string, string>();
      // Cache for gitignored files. The set is a pure function of
      // (.gitignore contents, files on disk), so we can safely reuse the
      // last result when neither has changed.
      let cachedIgnoredFiles: string[] = [];
      let cachedFilesKey = "";
      let cachedGitignoreKey = "";
      const observedBranchCommits = new Set<string>();
      // `dir-log --limit 1` reports the newest non-merge commit reachable from
      // HEAD. Its answer can only change when HEAD moves, so it is re-run only
      // then instead of on every tick.
      let dirLogHeadRef: string | undefined;
      let dirLogHeadSha: string | undefined;
      function captureTickSync(options: { finalTick?: boolean } = {}) {
        try {
          const files = listFilesRecursive(configDir, ["logs", ".git"]);

          let uncommittedFiles: { path: string; status: string }[] = [];
          const { gitHeadSha: headRefSha, gitBranchHeads } = readGitRefsDirect(configDir);
          for (const sha of Object.values(gitBranchHeads)) observedBranchCommits.add(sha);
          let gitHeadSha: string | undefined;
          if (fastGitBinary && headRefSha) {
            if (headRefSha !== dirLogHeadRef) {
              try {
                const logOut = execFileSync(
                  fastGitBinary,
                  ["dir-log", configDir, "--limit", "1"],
                  { encoding: "utf8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"] }
                ).trim();
                const parsed = JSON.parse(logOut) as { commits: { sha: string }[] };
                dirLogHeadSha = parsed.commits?.length > 0 ? parsed.commits[0].sha : undefined;
                dirLogHeadRef = headRefSha;
              } catch {
                // git may not be initialized yet; retry on the next tick
                dirLogHeadSha = undefined;
                dirLogHeadRef = undefined;
              }
            }
            gitHeadSha = dirLogHeadSha;
          }

          // Which files in the working tree does git consider gitignored?
          // `git ls-files --others --ignored --exclude-standard` returns
          // paths relative to the repo root. May fail on the very first
          // tick (git not initialized yet) — swallow and reuse whatever
          // was cached (initially []).
          const filesKey = files.length + "|" + files.join("\n");
          let gitignoreKey = "";
          try {
            const st = statSync(path.join(configDir, ".gitignore"));
            gitignoreKey = `${st.mtimeMs}:${st.size}`;
          } catch {
            // .gitignore doesn't exist yet — leave key empty
          }
          if (filesKey !== cachedFilesKey || gitignoreKey !== cachedGitignoreKey) {
            try {
              const ignoredOut = execFileSync(
                "git",
                [`--git-dir=${configDir}/.git`, `--work-tree=${configDir}`, "ls-files", "--others", "--ignored", "--exclude-standard"],
                { encoding: "utf8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"] }
              );
              cachedIgnoredFiles = ignoredOut.split("\n").map(s => s.trim()).filter(Boolean);
              cachedFilesKey = filesKey;
              cachedGitignoreKey = gitignoreKey;
            } catch {
              // git not initialized yet, or not installed — leave cache untouched
            }
          }
          const ignoredFiles = cachedIgnoredFiles;

          if (fastGitBinary && existsSync(path.join(configDir, ".git"))) {
            try {
              const statusOut = execFileSync(
                fastGitBinary,
                ["status", configDir],
                { encoding: "utf8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"] }
              ).trim();
              const rawFiles: { path: string; status: string }[] = statusOut ? JSON.parse(statusOut) : [];
              // Convert absolute paths to relative (fast_git_ops returns absolute paths)
              const prefix = configDir.endsWith("/") ? configDir : configDir + "/";
              uncommittedFiles = rawFiles
                .map(f => ({
                  path: f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path,
                  status: f.status,
                }))
                .filter(f => !f.path.startsWith("logs/") && !f.path.startsWith("logs"));
            } catch {
              // git may not be initialized yet
            }
          }

          // Check for checkpoint marker before deciding whether to capture
          // content bytes. File listings and statuses are cheap enough to
          // record every tick; generated preview contents can be several MB
          // and often stay identical across many adjacent ticks.
          let isCheckpoint = false;
          let checkpointMessage: string | undefined;
          if (existsSync(checkpointMarkerPath)) {
            checkpointMessage = readFileSync(checkpointMarkerPath, "utf8");
            isCheckpoint = true;
            unlinkSync(checkpointMarkerPath);
          }

          // The final tick lifts the per-tick byte budget so every file's
          // latest bytes are recorded somewhere in the log. Like any tick it
          // records only what changed: readers walk back to earlier ticks.
          const finalTick = options.finalTick === true;
          const uncommittedFileContents: Record<string, string> = {};
          const currentUncommittedContentSignatureByPath = new Map<string, string>();
          let capturedUncommittedContentBytes = 0;
          const captureFileContentIfChanged = (
            relPath: string,
            lastSignatures: Map<string, string>,
            currentSignatures: Map<string, string>,
            output: Record<string, string>,
            capturedBytes: number
          ): number => {
            if (relPath.endsWith("/")) return capturedBytes;
            if (isPrivateMeadowHomePath(relPath)) {
              const signature = "omitted:private-meadow-document";
              currentSignatures.set(relPath, signature);
              if (signature !== lastSignatures.get(relPath)) {
                output[relPath] = "[content omitted: private Meadow document]";
              }
              return capturedBytes;
            }
            const resolved = path.resolve(configDir, relPath);
            if (!resolved.startsWith(configDir + path.sep)) return capturedBytes;
            try {
              const stat = statSync(resolved);
              if (!stat.isFile()) return capturedBytes;

              if (stat.size > MAX_TICK_UNCOMMITTED_CONTENT_BYTES) {
                const signature = `omitted:size=${stat.size}:mtime=${stat.mtimeMs}`;
                currentSignatures.set(relPath, signature);
                if (signature !== lastSignatures.get(relPath)) {
                  output[relPath] = `[content omitted: ${stat.size} bytes exceeds tick capture limit]`;
                }
                return capturedBytes;
              }

              // Fast path: if (mtimeMs, size) is unchanged since we already
              // hashed and emitted this file in lastSignatures, skip reading
              // and SHA-256 hashing its bytes.
              const statKey = `${stat.mtimeMs}:${stat.size}`;
              const prevSig = lastSignatures.get(relPath);
              const cachedStat = lastStatSignatureByPath.get(relPath);
              if (
                prevSig !== undefined
                && !prevSig.startsWith("deferred:")
                && cachedStat
                && cachedStat.statKey === statKey
                && cachedStat.signature === prevSig
              ) {
                currentSignatures.set(relPath, prevSig);
                return capturedBytes;
              }

              const bytes = readFileSync(resolved);
              const hash = createHash("sha256").update(bytes).digest("hex");
              const signature = `sha256:${hash}:size=${stat.size}`;
              lastStatSignatureByPath.set(relPath, { statKey, signature });
              if (signature === prevSig) {
                currentSignatures.set(relPath, signature);
                return capturedBytes;
              }
              // Images, fonts and other binary files cannot be shown as text;
              // a UTF-8 decode would only garble them. The placeholder still
              // changes whenever the bytes do.
              if (!isUtf8Text(bytes)) {
                currentSignatures.set(relPath, signature);
                output[relPath] = `[content omitted: binary file, ${stat.size} bytes, sha256 ${hash}]`;
                return capturedBytes;
              }
              if (!finalTick && capturedBytes + stat.size > MAX_TICK_UNCOMMITTED_CONTENT_TOTAL_BYTES) {
                // Not recorded as captured, so a later tick retries it.
                currentSignatures.set(relPath, `deferred:${signature}`);
                output[relPath] = `[content omitted: tick content capture exceeded ${MAX_TICK_UNCOMMITTED_CONTENT_TOTAL_BYTES} bytes]`;
                return capturedBytes;
              }
              currentSignatures.set(relPath, signature);
              output[relPath] = bytes.toString("utf8");
              return capturedBytes + stat.size;
            } catch {
              // Skip unreadable or transient files; listings/statuses still capture their presence.
            }
            return capturedBytes;
          };

          for (const file of uncommittedFiles) {
            const normalizedStatus = file.status.includes("?") || file.status.includes("A") || file.status === "new"
              ? "new"
              : file.status.includes("D") || file.status === "deleted"
                ? "deleted"
                : "modified";
            if (normalizedStatus === "deleted") continue;
            capturedUncommittedContentBytes = captureFileContentIfChanged(
              file.path,
              lastUncommittedContentSignatureByPath,
              currentUncommittedContentSignatureByPath,
              uncommittedFileContents,
              capturedUncommittedContentBytes
            );
          }
          lastUncommittedContentSignatureByPath = currentUncommittedContentSignatureByPath;

          // Capture tick file bytes when the bytes change, not on every
          // polling interval. logs/ is in the standard gitignore; its files
          // churn rapidly during a run and aren't useful as tick-stamped
          // content, so skip them here just like the `files` listing above
          // does.
          const ignoredFileContents: Record<string, string> = {};
          const currentIgnoredContentSignatureByPath = new Map<string, string>();
          let capturedIgnoredContentBytes = 0;
          for (const relPath of ignoredFiles) {
            if (relPath.startsWith("logs/") || relPath.endsWith("/")) continue;
            capturedIgnoredContentBytes = captureFileContentIfChanged(
              relPath,
              lastIgnoredContentSignatureByPath,
              currentIgnoredContentSignatureByPath,
              ignoredFileContents,
              capturedIgnoredContentBytes
            );
          }
          lastIgnoredContentSignatureByPath = currentIgnoredContentSignatureByPath;

          const hasUncommittedFileContents = Object.keys(uncommittedFileContents).length > 0;
          const hasIgnoredFileContents = Object.keys(ignoredFileContents).length > 0;

          const additionalTickData = _tickCaptureRegistry.latestData;
          const additionalTickDataKey = JSON.stringify(additionalTickData);
          const shouldCaptureAdditionalTickData =
            isCheckpoint ||
            finalTick ||
            additionalTickDataKey !== lastAdditionalTickDataKey;
          if (shouldCaptureAdditionalTickData) {
            lastAdditionalTickDataKey = additionalTickDataKey;
          }

          // Listings usually repeat from one tick to the next; a field left
          // out of a row means it is unchanged since the previous row.
          const listings = { files, uncommittedFiles, ignoredFiles, gitBranchHeads, s3Keys: latestS3Keys };
          const changedListings: Partial<typeof listings> = {};
          const encodedListings = new Map<string, string>();
          for (const key of Object.keys(listings) as (keyof typeof listings)[]) {
            const encoded = JSON.stringify(listings[key]);
            if (encoded !== lastListingByField.get(key)) {
              encodedListings.set(key, encoded);
              Object.assign(changedListings, { [key]: listings[key] });
            }
          }

          const entry = {
            timestamp: new Date().toISOString(),
            tickIndex: tickIndex++,
            isCheckpoint,
            ...(_tickCaptureRegistry.sourceCommand?.current && { sourceCommand: { ..._tickCaptureRegistry.sourceCommand.current } satisfies SourceCommand }),
            ...(checkpointMessage !== undefined && { checkpointMessage }),
            ...changedListings,
            ...(hasUncommittedFileContents && { uncommittedFileContents }),
            ...(hasIgnoredFileContents && { ignoredFileContents }),
            ...(gitHeadSha !== undefined && { gitHeadSha }),
            ...(shouldCaptureAdditionalTickData && additionalTickData),
          };
          appendTickEntrySync(tickLogPath, entry);
          for (const [key, encoded] of encodedListings) lastListingByField.set(key, encoded);
        } catch (err) {
          console.error("tick capture error:", err);
        }
      }

      // S3 key capture: runs async alongside sync tick capture.
      // The latest S3 key list is stored in a variable that captureTickSync reads.
      let latestS3Keys: string[] = [];
      let s3Capturing = false;
      const captureS3Keys = async () => {
        if (s3Capturing) return;
        s3Capturing = true;
        try {
          latestS3Keys = (await minioS3.listKeys()).sort();
        } catch { /* ignore — MinIO may not be ready yet */ }
        s3Capturing = false;
      };
      captureS3Keys(); // initial capture
      const s3TickTimer = setInterval(captureS3Keys, tickIntervalMs);

      let additionalTickCapturePromise: Promise<void> | null = null;
      const captureAdditionalTickData = async () => {
        if (_tickCaptureRegistry.handlers.length === 0) return;
        if (additionalTickCapturePromise) return additionalTickCapturePromise;
        additionalTickCapturePromise = (async () => {
          const fragments = await Promise.all(
            _tickCaptureRegistry.handlers.map(async (handler) => {
              try {
                return await handler();
              } catch (err) {
                console.error("tick extension capture error:", err);
                return {};
              }
            })
          );
          _tickCaptureRegistry.latestData = Object.assign({}, ...fragments);
        })().finally(() => {
          additionalTickCapturePromise = null;
        });
        return additionalTickCapturePromise;
      };
      _tickCaptureRegistry.captureNow = captureAdditionalTickData;
      _tickCaptureRegistry.captureCheckpoint = message => {
        writeFileSync(checkpointMarkerPath, message);
        captureTickSync();
      };
      await captureAdditionalTickData(); // establish extension baselines before tick 0
      const additionalTickTimer = setInterval(
        captureAdditionalTickData,
        additionalTickIntervalMs
      );

      captureTickSync(); // tick 0 immediately
      const tickTimer = setInterval(captureTickSync, tickIntervalMs);

      // Capture frontend console logs and page errors
      const logEntries: string[] = [];
      page.on("console", (msg) => {
        logEntries.push(
          `${new Date().toISOString()} [${msg.type()}] ${msg.text()}`
        );
      });
      page.on("pageerror", (error) => {
        logEntries.push(`${new Date().toISOString()} [error] ${error.message}`);
      });

      await use(artifactDir);

      // --- Teardown ---

      // Stop tick recording and capture final tick
      clearInterval(tickTimer);
      clearInterval(s3TickTimer);
      clearInterval(additionalTickTimer);
      await captureS3Keys(); // final S3 capture before last tick
      await captureAdditionalTickData(); // final extension capture before last tick
      captureTickSync({ finalTick: true });

      // Snapshot the MeadowHome config dir: its full git history plus a
      // commit of the final working tree, stored in the run's shared object
      // store so scenarios share one copy of the fixture content.
      const meadowHomeStateRepo = path.join(artifactDir, "meadowHome-state-repo");
      snapshotHomeRepository({
        homeDirectory: configDir,
        destination: meadowHomeStateRepo,
        sharedObjectsDirectory: path.join(path.dirname(artifactDir), SHARED_OBJECTS_DIRECTORY),
        excludedTopLevel: ["logs*"],
        finalStatusPath: path.join(artifactDir, MEADOW_HOME_FINAL_STATUS_FILE),
        // A fresh index: the checkpoints' warm index uses different excludes.
        observedBranchCommits,
      });

      // Write frontend log
      writeFileSync(
        path.join(artifactDir, "frontend.log"),
        logEntries.join("\n")
      );

      // Copy backend log
      const { logsDirectory } = testServer;
      const backendLog = path.join(logsDirectory, "meadow.log");
      if (existsSync(backendLog)) {
        copyFileSync(backendLog, path.join(artifactDir, "backend.log"));
      }

      // Copy structured backend telemetry separately from prose logs. The
      // perf wrapper converts this JSONL file into VictoriaMetrics series.
      const backendTelemetry = path.join(logsDirectory, "telemetry.jsonl");
      if (existsSync(backendTelemetry) && statSync(backendTelemetry).size > 0) {
        copyFileSync(backendTelemetry, path.join(artifactDir, "backend-telemetry.jsonl"));
      }

      // Copy backend/frontend stderr captures — these surface crash traces
      // and static-frontend proxy errors that would otherwise be lost.
      // Only copy when non-empty to avoid cluttering artifact dirs.
      // (Extension fixtures that spawn their own processes, e.g. a
      // cloudServer fixture, copy their own stderr logs separately.)
      for (const name of ["backend-stderr.log", "frontend-stderr.log"]) {
        const src = path.join(logsDirectory, name);
        if (existsSync(src) && statSync(src).size > 0) {
          copyFileSync(src, path.join(artifactDir, name));
        }
      }

      // Persist expected error windows so the assembly step can exclude them from counts
      if (expectedErrorWindows.length > 0) {
        writeFileSync(
          path.join(artifactDir, "expected-error-windows.json"),
          JSON.stringify(expectedErrorWindows.map(w => ({
            pattern: w.pattern.source,
            startTime: w.startTime,
            endTime: w.endTime,
          })))
        );
      }

      // Record end time early (always needed for duration calculations).
      const endTime = new Date();
      writeFileSync(
        path.join(artifactDir, "end-time.txt"),
        endTime.toISOString()
      );

      // Run guardrails, collecting failures so we can write status.txt
      // and assemble artifacts BEFORE re-throwing.
      const guardrailErrors: Error[] = [];

      // Guardrail: fail tests whose body time drifts well past the expected
      // envelope. Stress runs may relax this without changing normal defaults.
      // Every checkpoint captures a restorable saved state inside the body,
      // which costs noticeable time under full-suite parallel load.
      const startTimeStr = readFileSync(path.join(artifactDir, "start-time.txt"), "utf8").trim();
      const durationMs = endTime.getTime() - new Date(startTimeStr).getTime();
      const MAX_TEST_DURATION_MS =
        parseInt(process.env.E2E_MAX_TEST_BODY_DURATION_MS || "", 10) || 60_000;
      if (durationMs > MAX_TEST_DURATION_MS) {
        guardrailErrors.push(
          new Error(`Test body took ${(durationMs / 1000).toFixed(1)}s — exceeds the ${MAX_TEST_DURATION_MS / 1000}s limit`)
        );
      }

      // Guardrail: fail test if any log contains ERROR or WARN entries
      // Backend format: [ERROR] or [WARN ] (uppercase, padEnd(5))
      // Frontend format: [error] or [warning] (lowercase, Playwright msg.type())
      const errorWarnPattern = /\[(ERROR|WARN|error|warning)\s*]/;
      // Browser resource-loading 403/404 from preview iframe are expected in e2e
      // (e.g. iframe reloads while a new preview is being generated)
      const benignPatterns = [
        // Browser resource-loading 403/404 from preview iframe are expected in e2e
        // (e.g. iframe reloads while a new preview is being generated)
        /Failed to load resource: the server responded with a status of 403/,
        /Failed to load resource: the server responded with a status of 404/,
      ];

      // Check if a log line's timestamp falls within an expected error window
      const isCoveredByExpectedWindow = (line: string): boolean => {
        if (expectedErrorWindows.length === 0) return false;
        // Extract ISO timestamp from start of line (both backend and frontend formats)
        const tsMatch = line.match(/^(\d{4}-\d{2}-\d{2}T[\d:.]+Z?)/);
        if (!tsMatch) return false;
        const lineTime = tsMatch[1];
        return expectedErrorWindows.some(w =>
          w.pattern.test(line) && lineTime >= w.startTime && (w.endTime === null || lineTime <= w.endTime)
        );
      };

      const allErrorWarnLines: string[] = [];
      for (const { label, content } of [
        { label: "backend", content: existsSync(backendLog) ? readFileSync(backendLog, "utf8").trim() : "" },
        { label: "frontend", content: logEntries.join("\n") },
      ]) {
        if (!content) continue;
        for (const line of content.split("\n")) {
          if (errorWarnPattern.test(line) && !benignPatterns.some(p => p.test(line)) && !isCoveredByExpectedWindow(line)) {
            allErrorWarnLines.push(`[${label}] ${line}`);
          }
        }
      }
      if (allErrorWarnLines.length > 0) {
        guardrailErrors.push(
          new Error(`Logs should have no ERROR/WARN entries:\n${allErrorWarnLines.join("\n")}`)
        );
      }

      // Write status and failure reason reflecting guardrail results
      const finalStatus = guardrailErrors.length > 0 ? "failed" : (testInfo.status || "unknown");
      writeFileSync(
        path.join(artifactDir, "status.txt"),
        finalStatus
      );
      if (guardrailErrors.length > 0) {
        writeFileSync(
          path.join(artifactDir, "failure-reason.txt"),
          guardrailErrors.map(e => e.message).join("\n")
        );
      }

      // NOTE: assembleTestArtifacts() is NOT called here — it runs in the
      // post-run assembleRun() step instead.  This keeps the browser context
      // (and video recording) alive only for the actual test + lightweight
      // teardown, rather than bloating the video with 10-20s of git/IO work
      // that has nothing to do with the test itself.

      // Now throw the first guardrail error (if any) to fail the test
      if (guardrailErrors.length > 0) {
        throw guardrailErrors[0];
      }

    },
    { auto: true },
  ],

  baseURL: async ({ testServer }, use) => {
    await use(`http://127.0.0.1:${testServer.frontendPort}`);
  },

  minioS3: async ({ testServer }, use) => {
    const s3 = new MinioS3(testServer.minioEndpoint, testServer.minioBucket, expect);
    await use(s3);
    s3.destroy();
  },

  meadowCli: async ({ testServer, artifactDir }, use) => {
    await use(new MeadowCli(testServer.runtimeSessionPath, artifactDir));
  },

  _expectedErrorWindows: async ({}, use) => {
    const windows: { pattern: RegExp; startTime: string; endTime: string | null }[] = [];
    await use(windows);
  },

  expectLogErrors: async ({ _expectedErrorWindows: windows }, use) => {
    const fn = (pattern: RegExp) => {
      const entry = { pattern, startTime: new Date().toISOString(), endTime: null as string | null };
      windows.push(entry);
      return () => { entry.endTime = new Date().toISOString(); };
    };
    await use(fn);
  },

  demonstrateStep: async ({ artifactDir, sourceCommand }, use, testInfo) => {
    const evidenceFile = path.join(artifactDir, WORKFLOW_STEP_EVIDENCE_FILE);
    const recorder = new WorkflowStepRecorder(testInfo.file, readFileSync(testInfo.file, 'utf8'),
      evidence => writeFileSync(evidenceFile, JSON.stringify(evidence)));
    // A rerun under the same run id must not keep evidence from an earlier attempt.
    writeFileSync(evidenceFile, '[]');
    await use(demonstrateStepAsCommand(recorder, sourceCommand));
  },

  sourceCommand: async ({ _tickCaptureRegistry }, use, testInfo) => {
    const tracker = new SourceCommandTracker(testInfo.file);
    _tickCaptureRegistry.sourceCommand = tracker;
    await use(tracker.run);
  },

  _additionalCheckpointHandlers: async ({}, use) => {
    await use([]);
  },

  _tickCaptureRegistry: async ({}, use) => {
    await use({
      handlers: [],
      latestData: {},
      captureNow: async () => {},
      captureCheckpoint: () => {},
    });
  },

  checkpoint: async ({ page, artifactDir, testServer, fixtureHome, _additionalCheckpointHandlers, _tickCaptureRegistry, _keyFrameRecorder }, use, testInfo) => {
    // --- Setup ---

    const { minioEndpoint, configDir } = testServer;
    const { codeRevision, uncommittedCode } = getRunSetupMetadata();
    const uncommittedLogPath = path.join(artifactDir, "meadowHome-uncommitted.jsonl");
    const checkpointRepo = path.join(artifactDir, CHECKPOINT_REPO_DIRECTORY);

    // Rerunning a scenario under the same run id reuses its artifact directory.
    // Start this execution's checkpoints over, so checkpoint N is always the
    // Nth one captured here and never an earlier execution's.
    rmSync(checkpointRepo, { recursive: true, force: true });
    rmSync(uncommittedLogPath, { force: true });

    const minioStateRepo = minioEndpoint ? path.join(artifactDir, "minio-state-repo") : null;
    const minioTimelinePath = minioStateRepo ? path.join(minioStateRepo, "timeline.jsonl") : null;
    let minioRepoInitialized = false;
    if (minioStateRepo) {
      rmSync(minioStateRepo, { recursive: true, force: true });
      mkdirSync(path.join(minioStateRepo, "objects"), { recursive: true });
      initGitRepo(minioStateRepo, "minio-checkpoint");
      minioRepoInitialized = true;
    }

    // --- The checkpoint function ---

    const checkpoints: RecordedCheckpoint[] = [];
    let lastCheckpointSummary: { index: number; commit: string } | null = null;
    const checkpointMetadataPath = path.join(artifactDir, 'checkpoints.json');
    writeFileSync(checkpointMetadataPath, '[]');
    const checkpointFn = async (text: string | ConceptText, options: CheckpointOptions = {}) => {
      const message = typeof text === 'string' ? text : renderConceptText(text);
      const target = options.homeDirectory !== undefined ? options : undefined;
      if (target && (!target.partition || !target.ports)) throw new Error('A checkpoint target requires homeDirectory, partition, and ports.');
      const checkpointId = checkpoints.length + 1;
      const checkpointHome = target?.homeDirectory ?? configDir;
      const checkpointPartition = target?.partition ?? testServer.localServices.partition;

      // Check for uncommitted files in the app's configDir.
      const gitDir = path.join(checkpointHome, ".git");
      if (existsSync(gitDir)) {
        try {
          const statusOutput = execFileSync("git", ["status", "--porcelain", "-z"], {
            cwd: checkpointHome,
            encoding: "utf8",
          });
          const records = statusOutput.split("\0").filter((r) => r.length > 0);
          const uncommittedFiles = records.map((record) => ({
            status: record.slice(0, 2).trim(),
            path: record.slice(3),
          }));
          appendFileSync(
            uncommittedLogPath,
            JSON.stringify({
              timestamp: new Date().toISOString(),
              message,
              uncommittedFiles,
            }) + "\n"
          );
        } catch (err) {
          console.error("uncommitted check error:", err);
        }
      }

      // The App Place the page is at, and every open dialog, so a fork can
      // open the same screen and escaped dialogs are caught.
      const screen = await readPlaceAndDialogs(page);

      // Capture a restorable saved state: the whole home plus active Local
      // Services partitions in a single pass. State-repo mirrors (MinIO and
      // extension handlers) read directly from the captured part staging dirs
      // via afterPartsCaptured so backing services are never queried twice.
      const captured = await captureCheckpoint({
        ...screen,
        repo: checkpointRepo,
        homeDirectory: checkpointHome,
        parts: testServer.localServices.parts,
        containers: testServer.localServices.containers,
        partition: checkpointPartition,
        message,
        codeRevision,
        uncommittedCode,
        ports: target?.ports ?? testServer.checkpointPorts,
        fixtureHome,
        scenario: testInfo.title,
        sharedObjectsDirectory: path.join(path.dirname(artifactDir), SHARED_OBJECTS_DIRECTORY),
        ...(target ? {} : {
          homeIndexPath: testServer.homeIndexPath,
          homeGitIndexPath: testServer.homeGitIndexPath,
        }),
        previousCheckpoint: lastCheckpointSummary,
        afterPartsCaptured: async (capturedParts) => {
          const minioSnap = capturedParts.minio;
          if (minioStateRepo && minioTimelinePath && minioSnap && (minioSnap.hasState || minioRepoInitialized)) {
            try {
              if (!minioRepoInitialized) {
                mkdirSync(path.join(minioStateRepo, "objects"), { recursive: true });
                initGitRepo(minioStateRepo, "minio-checkpoint");
                minioRepoInitialized = true;
              }
              const objectsDir = path.join(minioStateRepo, "objects");
              if (existsSync(objectsDir)) {
                rmSync(objectsDir, { recursive: true });
              }
              const capturedObjectsDir = path.join(minioSnap.directory, "objects");
              if (existsSync(capturedObjectsDir)) {
                cpSync(capturedObjectsDir, objectsDir, { recursive: true });
              } else {
                mkdirSync(objectsDir, { recursive: true });
              }
              gitCommitIfChanged(minioStateRepo, message, minioTimelinePath);
            } catch (err) {
              console.error("minio checkpoint error:", err);
            }
          }

          for (const handler of target ? [] : _additionalCheckpointHandlers) {
            await handler(message, { capturedParts });
          }
        },
      });
      lastCheckpointSummary = { index: captured.index, commit: captured.commit };

      // Every open dialog must be a linkable App Place or a declared transient.
      const escaped = screen.openDialogs?.filter(dialog => dialog.classification === "unaddressable") ?? [];
      if (escaped.length > 0) {
        throw new Error(
          `Checkpoint "${message}" found ${escaped.length === 1 ? "an open dialog" : "open dialogs"} that App Places cannot reach: `
          + `${escaped.map(dialog => `"${dialog.name}"`).join(", ")} (at ${screen.place}). Declare each as a surface or a transient `
          + "in the contracts/places file of the area that renders it.",
        );
      }

      // Record this boundary before the next phase can change state or replace
      // its marker. Short phases may complete between periodic ticks.
      if (options.keyFrames?.length) await _keyFrameRecorder.capture(options.keyFrames, checkpointId);
      const command = _tickCaptureRegistry.sourceCommand?.current;
      checkpoints.push({ id: checkpointId, message,
        ...(typeof text === 'string' ? {} : { text }),
        timestamp: new Date().toISOString(), sourceLine: command?.status === 'running' ? command.line : undefined });
      writeFileSync(checkpointMetadataPath, JSON.stringify(checkpoints, null, 2));
      _tickCaptureRegistry.captureCheckpoint(message);
    };

    await use(checkpointFn);

    // MinIO history is read through git; its objects join the run's shared
    // store and the downloaded object files are dropped.
    if (minioRepoInitialized && minioStateRepo && existsSync(path.join(minioStateRepo, ".git"))) {
      moveObjectsToSharedStore(
        path.join(minioStateRepo, ".git"),
        path.join(path.dirname(artifactDir), SHARED_OBJECTS_DIRECTORY)
      );
      dropCommittedWorkTree(minioStateRepo, ["timeline.jsonl"]);
    }
  },

  assertMeadowHomeState: async ({ testServer, artifactDir }, use) => {
    const { configDir } = testServer;
    const fn = async (opts?: { allowedUntracked?: string[]; allowedModified?: string[] }) => {
      const gitDir = path.join(configDir, ".git");
      if (!existsSync(gitDir)) {
        throw new Error(
          `assertMeadowHomeState: configDir ${configDir} is not a git repo`
        );
      }
      // Use -z so paths are NUL-separated and never quoted/escaped.
      const out = execFileSync("git", ["status", "--porcelain", "-z"], {
        cwd: configDir,
        encoding: "utf8",
      });
      const records = out.split("\0").filter((r) => r.length > 0);
      const untracked: string[] = [];
      const modified: { status: string; path: string }[] = [];
      for (const rec of records) {
        const status = rec.slice(0, 2);
        const filePath = rec.slice(3);
        if (status === "??") {
          untracked.push(filePath);
        } else {
          modified.push({ status, path: filePath });
        }
      }
      const allowedU = new Set(opts?.allowedUntracked ?? []);
      const allowedM = new Set(opts?.allowedModified ?? []);
      const unexpectedU = untracked.filter((p) => !allowedU.has(p));
      const unexpectedM = modified.filter((m) => !allowedM.has(m.path));
      if (unexpectedU.length === 0 && unexpectedM.length === 0) {
        writeFileSync(
          path.join(artifactDir, "final-meadowhome-state-check.json"),
          JSON.stringify({
            mode: "asserted",
            accepted: true,
            timestamp: new Date().toISOString(),
            allowedUntracked: opts?.allowedUntracked ?? [],
            allowedModified: opts?.allowedModified ?? [],
            observedUntracked: untracked,
            observedModified: modified,
          }, null, 2)
        );
        return;
      }

      const lines: string[] = [
        "assertMeadowHomeState: MeadowHome has unexpected uncommitted state.",
      ];
      if (unexpectedU.length > 0) {
        lines.push("  Unexpected untracked:");
        for (const p of unexpectedU) lines.push(`    ?? ${p}`);
      }
      if (unexpectedM.length > 0) {
        lines.push("  Unexpected modified:");
        for (const m of unexpectedM) lines.push(`    ${m.status} ${m.path}`);
      }
      lines.push("");
      lines.push("  If this state is intentional, allow it explicitly:");
      const u = unexpectedU.map((p) => JSON.stringify(p)).join(", ");
      const m = unexpectedM.map((x) => JSON.stringify(x.path)).join(", ");
      lines.push(
        `    await assertMeadowHomeState({ allowedUntracked: [${u}], allowedModified: [${m}] })`
      );
      throw new Error(lines.join("\n"));
    };
    await use(fn);
  },

  skipMeadowHomeStateCheck: async ({ artifactDir }, use) => {
    await use(async () => {
      writeFileSync(
        path.join(artifactDir, "final-meadowhome-state-check.json"),
        JSON.stringify({
          mode: "skipped",
          accepted: true,
          timestamp: new Date().toISOString(),
        }, null, 2)
      );
    });
  },

  addKeyFrame: async ({ _keyFrameRecorder }, use) => {
    await use((...concepts) => _keyFrameRecorder.capture(concepts));
  },

  _keyFrameRecorder: async ({ page, artifactDir }, use) => {
    const keyFrames: RecordedKeyFrame[] = [];
    writeFileSync(path.join(artifactDir, 'keyframes.json'), '[]');
    const { codeRevision, uncommittedCode } = getRunSetupMetadata();

    const docIdCounts = new Map<string, number>();

    const capture = async (concepts: readonly { id: string }[], checkpointId?: number) => {
      if (concepts.length === 0) throw new Error("A keyframe requires at least one concept");
      const primaryConcept = concepts[0];
      const count = (docIdCounts.get(primaryConcept.id) ?? 0) + 1;
      docIdCounts.set(primaryConcept.id, count);
      const filename = count === 1
        ? `keyframe-${primaryConcept.id}.png`
        : `keyframe-${primaryConcept.id}-${count}.png`;
      await page.screenshot({ path: path.join(artifactDir, filename) });
      const timestamp = new Date().toISOString();
      for (const concept of concepts) {
        keyFrames.push({ docId: concept.id, filename, timestamp, codeRevision, uncommittedCode, checkpointId });
      }
    };

    await use({ capture });

    // Teardown: write keyframes.json so artifact assembly can find them
    if (keyFrames.length > 0) {
      writeFileSync(
        path.join(artifactDir, "keyframes.json"),
        JSON.stringify(keyFrames, null, 2)
      );
    }
  },
});

export { expect };
