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

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { acquireLocalServices } from "../../tooling/local_services/src/index.js";
import { resolveNativeRustBinaryPathFromRuntimeParent } from "../../shared_code/utils/nativeRustBinaryPath.js";
import { e2eLocalServicesHolder } from "./src/run/localServicePartitions.js";
import { buildFrontendIfStale } from "./src/run/scripts/build_frontend.js";
import { buildBackendIfStale } from "./src/run/scripts/build_backend.js";

const E2E_DIR = import.meta.dirname;
const REPO_ROOT = path.resolve(E2E_DIR, "../../..");
const APP_DIR = path.join(REPO_ROOT, "app");

export interface RunSetupMetadata {
  codeRevision: string;
  uncommittedCode: boolean;
  frontendDistDir: string;
  backendEntryPath: string;
  staticFrontendEntryPath: string;
  nativeBinaries: {
    FAST_GIT_OPS_PATH: string;
    WORKING_GRAPH_PATH: string;
    SOURCE_PAGE_SEARCH_BY_TITLE_PATH: string;
  };
}

export function runMetadataPath(runId = process.env.E2E_RUN_ID || "default"): string {
  const safeRunId = runId.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "default";
  return path.join(os.tmpdir(), "meadow_parallel", safeRunId, "_run_meta.json");
}

// The run holds Local Services for its whole duration. Workers lease their
// own partitions; containers keep running for any open Dev Tools fork.
// Pre-building frontend/backend and caching repo Git metadata once here
// avoids repeating that work across every worker and every scenario.
export default async function globalSetup(): Promise<void> {
  const [, backendBuild] = await Promise.all([
    acquireLocalServices(e2eLocalServicesHolder()),
    buildBackendIfStale(),
  ]);

  const frontendDistDir = buildFrontendIfStale();
  writeFileSync(path.join(E2E_DIR, ".frontend-dist-dir"), frontendDistDir, "utf8");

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

  const metadata: RunSetupMetadata = {
    codeRevision,
    uncommittedCode,
    frontendDistDir,
    backendEntryPath: backendBuild.backendEntryPath,
    staticFrontendEntryPath: backendBuild.staticFrontendEntryPath,
    nativeBinaries: {
      FAST_GIT_OPS_PATH: resolveNativeRustBinaryPathFromRuntimeParent({
        runtimeParentDir: APP_DIR,
        cratePathSegments: ["fast_git_ops", "fast_git_ops_code"],
        binaryName: "fast_git_ops_bin",
        envVar: "FAST_GIT_OPS_PATH",
      }),
      WORKING_GRAPH_PATH: resolveNativeRustBinaryPathFromRuntimeParent({
        runtimeParentDir: APP_DIR,
        cratePathSegments: ["working_graph", "working_graph_code"],
        binaryName: "working_graph_bin",
        envVar: "WORKING_GRAPH_PATH",
      }),
      SOURCE_PAGE_SEARCH_BY_TITLE_PATH: resolveNativeRustBinaryPathFromRuntimeParent({
        runtimeParentDir: APP_DIR,
        cratePathSegments: ["source_page_search_by_title", "source_page_search_by_title_code"],
        binaryName: "source_page_search_by_title_bin",
        envVar: "SOURCE_PAGE_SEARCH_BY_TITLE_PATH",
      }),
    },
  };

  const metaFile = runMetadataPath();
  mkdirSync(path.dirname(metaFile), { recursive: true });
  writeFileSync(metaFile, JSON.stringify(metadata), "utf8");
}
