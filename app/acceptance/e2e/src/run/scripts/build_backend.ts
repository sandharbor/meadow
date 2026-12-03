#!/usr/bin/env npx tsx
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

/**
 * Pre-compiles the runtime service and static E2E frontend server to plain JS
 * once per run so each test launches plain `node` instead of paying cold `tsx`
 * transpilation startup across hundreds of parallel child processes.
 *
 * Output preserves the exact directory hierarchy under
 * `app/runtime/service/node_modules/.cache/e2e-backend/` so all relative
 * `__dirname` / `import.meta.url` lookups (providers, migrations, generation
 * assets, shared data) and `node_modules` resolution work identically to the
 * compiled runtime payload.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const APP_DIR = path.resolve(import.meta.dirname, "../../../../..");
const SERVICE_DIR = path.join(APP_DIR, "runtime", "service");
const E2E_DIR = path.resolve(import.meta.dirname, "../../..");

const BACKEND_OUT_DIR = path.join(SERVICE_DIR, "node_modules", ".cache", "e2e-backend");
const BACKEND_STAMP_PATH = path.join(BACKEND_OUT_DIR, ".e2e-backend-stamp");
const BACKEND_ENTRY_PATH = path.join(
  BACKEND_OUT_DIR,
  "runtime",
  "service",
  "src",
  "shared",
  "app-shell",
  "index.js",
);

const STATIC_FRONTEND_SRC = path.join(import.meta.dirname, "start_static_frontend.ts");
const STATIC_FRONTEND_OUT = path.join(E2E_DIR, "node_modules", ".cache", "e2e-static-frontend.mjs");
const STATIC_FRONTEND_STAMP = path.join(E2E_DIR, "node_modules", ".cache", ".e2e-static-frontend-stamp");

const GENERATION_ASSET_DIRS = [
  "templates",
  "shared",
  "presets",
  "published_bundle_utils/srs",
];

interface EntryPair {
  in: string;
  out: string;
  mtimeMs: number;
  size: number;
}

function isSkippedDir(name: string): boolean {
  return (
    name === "node_modules"
    || name === "dist"
    || name === "test"
    || name === "tests"
    || name === "_module"
    || name === "check_support"
    || name.startsWith(".")
  );
}

function isCompiledTsFile(name: string): boolean {
  if (!name.endsWith(".ts")) return false;
  if (name.endsWith(".d.ts")) return false;
  if (name.endsWith(".test.ts") || name.endsWith(".spec.ts")) return false;
  return true;
}

function collectTsFiles(dir: string, appRoot: string, out: EntryPair[]): void {
  if (!fs.existsSync(dir)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (isSkippedDir(entry.name)) continue;
    const full = path.join(dir, entry.name);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      collectTsFiles(full, appRoot, out);
    } else if (stat.isFile() && isCompiledTsFile(entry.name)) {
      const rel = path.relative(appRoot, full).split(path.sep).join("/");
      out.push({
        in: full,
        out: rel.slice(0, -".ts".length),
        mtimeMs: stat.mtimeMs,
        size: stat.size,
      });
    }
  }
}

function collectBackendEntries(): EntryPair[] {
  const entries: EntryPair[] = [];
  const roots = [
    path.join(SERVICE_DIR, "src"),
    path.join(SERVICE_DIR, "types"),
    path.join(SERVICE_DIR, "models"),
    path.join(APP_DIR, "contracts"),
    path.join(APP_DIR, "shared_code"),
    path.join(APP_DIR, "concepts"),
  ];
  for (const root of roots) {
    collectTsFiles(root, APP_DIR, entries);
  }

  // Include every mounted publishing provider's backend/.
  const providersDir = path.join(APP_DIR, "publishing_providers");
  if (fs.existsSync(providersDir)) {
    for (const name of fs.readdirSync(providersDir).sort()) {
      if (isSkippedDir(name)) continue;
      const backendDir = path.join(providersDir, name, "backend");
      collectTsFiles(backendDir, APP_DIR, entries);
    }
  }
  return entries;
}

function ensureSymlink(target: string, linkPath: string): void {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  try {
    const existing = fs.lstatSync(linkPath);
    if (existing.isSymbolicLink() && fs.readlinkSync(linkPath) === target) {
      return;
    }
    fs.rmSync(linkPath, { recursive: true, force: true });
  } catch {
    // Missing: create below.
  }
  fs.symlinkSync(target, linkPath, "dir");
}

function loadEsbuild(): {
  build: (options: Record<string, unknown>) => Promise<unknown>;
} {
  const req = createRequire(path.join(SERVICE_DIR, "package.json"));
  return req("esbuild") as {
    build: (options: Record<string, unknown>) => Promise<unknown>;
  };
}

export async function buildBackendIfStale(): Promise<{
  backendEntryPath: string;
  staticFrontendEntryPath: string;
}> {
  const esbuild = loadEsbuild();

  // 1. Pre-compile runtime service tree if any TS source changed.
  const entries = collectBackendEntries();
  const hash = crypto.createHash("sha256");
  hash.update("v1-e2e-backend\n");
  for (const entry of entries) {
    hash.update(`${entry.out}:${entry.mtimeMs}:${entry.size}\n`);
  }
  const backendStamp = hash.digest("hex");
  const existingBackendStamp =
    fs.existsSync(BACKEND_STAMP_PATH) && fs.existsSync(BACKEND_ENTRY_PATH)
      ? fs.readFileSync(BACKEND_STAMP_PATH, "utf8").trim()
      : "";

  if (existingBackendStamp !== backendStamp) {
    const start = Date.now();
    const stagingDir = `${BACKEND_OUT_DIR}.staging-${process.pid}`;
    fs.rmSync(stagingDir, { recursive: true, force: true });
    fs.mkdirSync(stagingDir, { recursive: true });

    try {
      await esbuild.build({
        entryPoints: entries.map(entry => ({ in: entry.in, out: entry.out })),
        outdir: stagingDir,
        bundle: false,
        format: "esm",
        platform: "node",
        target: "node24",
        sourcemap: false,
        logLevel: "error",
      });

      // Mark cache tree as ESM so Node runs .js files as ES modules.
      fs.writeFileSync(
        path.join(stagingDir, "package.json"),
        `${JSON.stringify({ type: "module" })}\n`,
      );

      // Link shared_data and HTML generation assets where compiled modules expect them.
      ensureSymlink(
        path.join(APP_DIR, "shared_data"),
        path.join(stagingDir, "shared_data"),
      );
      const srcHtmlRoot = path.join(SERVICE_DIR, "src", "areas", "bundle", "generation", "html");
      const dstHtmlRoot = path.join(
        stagingDir,
        "runtime",
        "service",
        "src",
        "areas",
        "bundle",
        "generation",
        "html",
      );
      for (const rel of GENERATION_ASSET_DIRS) {
        ensureSymlink(path.join(srcHtmlRoot, rel), path.join(dstHtmlRoot, rel));
      }

      fs.writeFileSync(path.join(stagingDir, ".e2e-backend-stamp"), backendStamp);
      fs.rmSync(BACKEND_OUT_DIR, { recursive: true, force: true });
      fs.renameSync(stagingDir, BACKEND_OUT_DIR);
      process.stderr.write(`[e2e] Pre-compiled ${entries.length} backend modules in ${Date.now() - start}ms\n`);
    } catch (error) {
      fs.rmSync(stagingDir, { recursive: true, force: true });
      throw error;
    }
  }

  // 2. Pre-compile static frontend server to a single plain .mjs file.
  const sfStat = fs.statSync(STATIC_FRONTEND_SRC);
  const sfStamp = `v1:${sfStat.mtimeMs}:${sfStat.size}`;
  const existingSfStamp =
    fs.existsSync(STATIC_FRONTEND_STAMP) && fs.existsSync(STATIC_FRONTEND_OUT)
      ? fs.readFileSync(STATIC_FRONTEND_STAMP, "utf8").trim()
      : "";

  if (existingSfStamp !== sfStamp) {
    fs.mkdirSync(path.dirname(STATIC_FRONTEND_OUT), { recursive: true });
    const tempOut = `${STATIC_FRONTEND_OUT}.tmp-${process.pid}`;
    try {
      await esbuild.build({
        entryPoints: [STATIC_FRONTEND_SRC],
        outfile: tempOut,
        bundle: true,
        format: "esm",
        platform: "node",
        target: "node24",
        sourcemap: false,
        logLevel: "error",
      });
      fs.renameSync(tempOut, STATIC_FRONTEND_OUT);
      fs.writeFileSync(STATIC_FRONTEND_STAMP, sfStamp);
    } catch (error) {
      fs.rmSync(tempOut, { force: true });
      throw error;
    }
  }

  return {
    backendEntryPath: BACKEND_ENTRY_PATH,
    staticFrontendEntryPath: STATIC_FRONTEND_OUT,
  };
}

export function resolvePrebuiltBackendPaths(): {
  backendEntryPath: string;
  staticFrontendEntryPath: string;
} {
  return {
    backendEntryPath: BACKEND_ENTRY_PATH,
    staticFrontendEntryPath: STATIC_FRONTEND_OUT,
  };
}
