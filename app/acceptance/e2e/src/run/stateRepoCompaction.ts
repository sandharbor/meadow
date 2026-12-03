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

// Scenario state repositories are mostly the same fixture content, copied
// into every scenario of a run. These helpers keep each repository fully
// readable through git while storing its objects once per run, in the object
// store the checkpoint repositories already share, instead of as plain files.

import { execFileSync, spawn } from "child_process";
import { createHash } from "crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import os from "os";
import path from "path";
import { deflateSync } from "zlib";

const MAX_GIT_OUTPUT = 1024 * 1024 * 1024;

/** Run-level object store, beside the scenario directories. */
export const SHARED_OBJECTS_DIRECTORY = "__checkpoint-objects";

function git(
  args: string[],
  options: { cwd?: string; env?: Record<string, string>; input?: string | Buffer } = {}
): Buffer {
  return execFileSync("git", args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    input: options.input,
    maxBuffer: MAX_GIT_OUTPUT,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function gitText(args: string[], options: Parameters<typeof git>[1] = {}): string {
  return git(args, options).toString("utf8").trim();
}

function hasPackFiles(objectsDir: string): boolean {
  const packDir = path.join(objectsDir, "pack");
  if (!existsSync(packDir)) return false;
  try {
    return readdirSync(packDir).some(name => name.endsWith(".pack"));
  } catch {
    return false;
  }
}

function copyLooseObjectAtomic(sourcePath: string, targetPath: string): void {
  if (existsSync(targetPath)) return;
  mkdirSync(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  try {
    copyFileSync(sourcePath, tempPath);
    renameSync(tempPath, targetPath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    if (!existsSync(targetPath)) throw error;
  }
}

/**
 * Copy every object in `sourceGitDir` into the shared store (skipping those
 * already there) and point `targetGitDir` at the store through alternates.
 * Unreachable objects are included: artifact refs may name replaced commits.
 */
function shareObjects(sourceGitDir: string, targetGitDir: string, sharedObjectsDirectory: string): void {
  mkdirSync(sharedObjectsDirectory, { recursive: true });
  const sourceObjectsDir = path.join(sourceGitDir, "objects");

  // Fast path: copy missing loose objects directly in Node without packing
  // and unpacking objects the shared store already holds.
  if (existsSync(sourceObjectsDir) && !hasPackFiles(sourceObjectsDir) && !hasPackFiles(sharedObjectsDirectory)) {
    for (const fanout of readdirSync(sourceObjectsDir)) {
      if (!/^[0-9a-f]{2}$/.test(fanout)) continue;
      const fanoutDir = path.join(sourceObjectsDir, fanout);
      for (const rest of readdirSync(fanoutDir)) {
        if (!/^[0-9a-f]{38}$/.test(rest)) continue;
        const target = path.join(sharedObjectsDirectory, fanout, rest);
        if (!existsSync(target)) {
          copyLooseObjectAtomic(path.join(fanoutDir, rest), target);
        }
      }
    }
  } else {
    const idsText = gitText(["--git-dir", sourceGitDir, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)"]);
    if (idsText.length > 0) {
      const missing = gitText(["--git-dir", targetGitDir, "cat-file", "--batch-check=%(objectname) %(objecttype)"], {
        env: { GIT_OBJECT_DIRECTORY: sharedObjectsDirectory },
        input: `${idsText}\n`,
      })
        .split("\n")
        .filter(line => line.endsWith(" missing"))
        .map(line => line.split(" ")[0]);
      if (missing.length > 0) {
        const pack = git(["--git-dir", sourceGitDir, "pack-objects", "--stdout", "-q"], {
          input: `${missing.join("\n")}\n`,
        });
        git(["--git-dir", targetGitDir, "unpack-objects", "-q"], {
          env: { GIT_OBJECT_DIRECTORY: sharedObjectsDirectory },
          input: pack,
        });
      }
    }
  }
  const objects = path.join(targetGitDir, "objects");
  mkdirSync(path.join(objects, "info"), { recursive: true });
  writeFileSync(path.join(objects, "info", "alternates"), `${path.relative(objects, sharedObjectsDirectory)}\n`);
}

/** Replace a repository's own objects with the run's shared store. */
export function moveObjectsToSharedStore(gitDir: string, sharedObjectsDirectory: string): void {
  shareObjects(gitDir, gitDir, sharedObjectsDirectory);
  const objects = path.join(gitDir, "objects");
  for (const entry of readdirSync(objects)) {
    if (entry !== "info") rmSync(path.join(objects, entry), { recursive: true, force: true });
  }
}

/** Git's id for a blob holding `bytes`. */
export function gitBlobId(bytes: Buffer): string {
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/**
 * Write `bytes` as a loose blob into an object directory and return its id.
 * Safe to call concurrently: an existing object is left alone and new ones
 * appear atomically.
 */
export function writeLooseBlob(objectsDirectory: string, bytes: Buffer): string {
  const id = gitBlobId(bytes);
  const target = path.join(objectsDirectory, id.slice(0, 2), id.slice(2));
  if (existsSync(target)) return id;
  mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  writeFileSync(temporary, deflateSync(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])));
  renameSync(temporary, target);
  return id;
}

/** Where a repository writes new objects: its first alternate, if any. */
export function objectsDirectoryOf(gitDir: string): string {
  const objects = path.join(gitDir, "objects");
  const alternates = path.join(objects, "info", "alternates");
  if (existsSync(alternates)) {
    const first = readFileSync(alternates, "utf8").split("\n").find(Boolean);
    if (first) return path.resolve(objects, first);
  }
  return objects;
}

/** The live home's `git status --porcelain` at teardown, beside the snapshot. */
export const MEADOW_HOME_FINAL_STATUS_FILE = "meadowHome-final-status.txt";

/** Ref holding the home's complete working tree at teardown. */
export const FINAL_WORKTREE_REF = "refs/meadow-e2e/final-worktree";

/**
 * Snapshot a live Meadow Home (a git work tree) into `destination` as a
 * compact repository: every ref and object, plus a commit at
 * FINAL_WORKTREE_REF holding every file in the working tree at teardown
 * (tracked, modified, untracked and ignored). Nothing is left on disk
 * beside `.git`, which has no index: the live home's `git status
 * --porcelain` is written to `finalStatusPath` instead, because status
 * cannot be recomputed without the files.
 */
export function snapshotHomeRepository(options: {
  homeDirectory: string;
  destination: string;
  sharedObjectsDirectory: string;
  /** Top-level names left out of the snapshot (glob, e.g. "logs*"). */
  excludedTopLevel: readonly string[];
  finalStatusPath: string;
  /** Optional warm Git index from checkpoint captures to reuse Git's stat cache. */
  homeIndexPath?: string;
  /** Optional observed commit SHAs to preserve under refs/meadow-e2e/observed/<sha>. */
  observedBranchCommits?: Iterable<string>;
}): void {
  const {
    homeDirectory,
    destination,
    sharedObjectsDirectory,
    excludedTopLevel,
    finalStatusPath,
    homeIndexPath,
    observedBranchCommits,
  } = options;
  const sourceGitDir = path.join(homeDirectory, ".git");
  const targetGitDir = path.join(destination, ".git");
  mkdirSync(destination, { recursive: true });
  // An empty template leaves out sample hooks and other boilerplate.
  git(["init", "--quiet", "--template=", destination]);
  shareObjects(sourceGitDir, targetGitDir, sharedObjectsDirectory);

  const refCommands: string[] = [];
  const refs = gitText(["--git-dir", sourceGitDir, "for-each-ref", "--format=%(objectname) %(refname)"]);
  if (refs) {
    for (const line of refs.split("\n")) {
      if (!line) continue;
      const [sha, ref] = line.split(" ");
      refCommands.push(`update ${ref} ${sha}\n`);
    }
  }

  // Copy HEAD directly from sourceGitDir instead of spawning symbolic-ref / rev-parse.
  const sourceHeadPath = path.join(sourceGitDir, "HEAD");
  if (existsSync(sourceHeadPath)) {
    writeFileSync(path.join(targetGitDir, "HEAD"), readFileSync(sourceHeadPath));
  }
  let head: string | null = null;
  const headText = existsSync(sourceHeadPath) ? readFileSync(sourceHeadPath, "utf8").trim() : "";
  if (headText.startsWith("ref: ")) {
    const refName = headText.slice(5).trim();
    const refFile = path.join(sourceGitDir, refName);
    if (existsSync(refFile)) {
      head = readFileSync(refFile, "utf8").trim() || null;
    } else if (refs) {
      for (const line of refs.split("\n")) {
        const [sha, ref] = line.split(" ");
        if (ref === refName) {
          head = sha;
          break;
        }
      }
    }
  } else if (/^[0-9a-f]{40}$/.test(headText)) {
    head = headText;
  }

  writeFileSync(finalStatusPath, git(["status", "--porcelain"], { cwd: homeDirectory }));

  const objectEnv = { GIT_OBJECT_DIRECTORY: sharedObjectsDirectory };
  const usingWarmIndex = Boolean(homeIndexPath && existsSync(homeIndexPath));
  const index = usingWarmIndex
    ? homeIndexPath!
    : path.join(os.tmpdir(), `meadow-home-snapshot-index-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    let tree = "";
    // The application may still be settling at teardown, so a generated
    // file can vanish between listing and reading. Retry until one pass
    // sees a consistent tree.
    for (let attempt = 1; ; attempt++) {
      try {
        if (!usingWarmIndex || attempt > 1) {
          rmSync(index, { force: true });
          rmSync(`${index}.lock`, { force: true });
        }
        const env = { ...objectEnv, GIT_INDEX_FILE: index };
        git(["--git-dir", targetGitDir, "--work-tree", homeDirectory, "add", "--all", "--force", "--", ".",
          // A glob matches the entry itself, `/**` everything beneath it.
          ...excludedTopLevel.flatMap(name => [`:(exclude,glob)${name}`, `:(exclude,glob)${name}/**`])], { env });
        tree = gitText(["--git-dir", targetGitDir, "write-tree"], { env });
        break;
      } catch (error) {
        const vanished = /unable to stat|No such file or directory|unable to index file/.test(String((error as { stderr?: unknown }).stderr ?? error));
        if (!vanished || attempt >= 5) throw error;
      }
    }
    const commit = gitText(["--git-dir", targetGitDir, "commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "Working tree at teardown"], {
      env: {
        ...objectEnv,
        GIT_AUTHOR_NAME: "meadow-e2e", GIT_AUTHOR_EMAIL: "e2e@meadow.invalid",
        GIT_COMMITTER_NAME: "meadow-e2e", GIT_COMMITTER_EMAIL: "e2e@meadow.invalid",
      },
    });
    refCommands.push(`update ${FINAL_WORKTREE_REF} ${commit}\n`);
    if (observedBranchCommits) {
      for (const sha of observedBranchCommits) {
        refCommands.push(`update refs/meadow-e2e/observed/${sha} ${sha}\n`);
      }
    }
    if (refCommands.length > 0) {
      git(["--git-dir", targetGitDir, "update-ref", "--stdin"], { input: refCommands.join("") });
    }
  } finally {
    if (!usingWarmIndex) rmSync(index, { force: true });
  }
}

function markAllSkipWorktree(repository: string, keep: readonly string[]): void {
  const gitDir = path.join(repository, ".git");
  const tracked = git(["--git-dir", gitDir, "--work-tree", repository, "ls-files", "-z"]).toString("utf8")
    .split("\0").filter(p => p && !keep.includes(p));
  if (tracked.length > 0) {
    git(["--git-dir", gitDir, "--work-tree", repository, "update-index", "-z", "--skip-worktree", "--stdin"], {
      input: tracked.map(p => `${p}\0`).join(""),
    });
  }
}

/**
 * Drop a state repository's working tree once its history is committed.
 * Readers use git; files listed in `keep` (such as a timeline) stay on disk.
 */
export function dropCommittedWorkTree(repository: string, keep: readonly string[]): void {
  markAllSkipWorktree(repository, keep);
  for (const entry of readdirSync(repository)) {
    if (entry !== ".git" && !keep.includes(entry)) rmSync(path.join(repository, entry), { recursive: true, force: true });
  }
}

/**
 * Packs written while scenarios still run. They live outside `pack/`, where
 * neither git nor the scenarios' copy-loose-objects fast path looks, and the
 * objects they hold stay loose until the run's final pack moves them in.
 */
const STAGED_PACKS_DIRECTORY = "staged-packs";

function looseObjectIds(sharedObjectsDirectory: string): string[] {
  const ids: string[] = [];
  for (const fanout of readdirSync(sharedObjectsDirectory)) {
    if (!/^[0-9a-f]{2}$/.test(fanout)) continue;
    for (const rest of readdirSync(path.join(sharedObjectsDirectory, fanout))) {
      if (/^[0-9a-f]{38}$/.test(rest)) ids.push(fanout + rest);
    }
  }
  return ids;
}

/** Object ids held by the staged packs, read from their version 2 indexes. */
function stagedObjectIds(stagedDirectory: string): Set<string> {
  const ids = new Set<string>();
  if (!existsSync(stagedDirectory)) return ids;
  for (const name of readdirSync(stagedDirectory)) {
    if (!name.endsWith(".idx")) continue;
    const idx = readFileSync(path.join(stagedDirectory, name));
    if (idx.readUInt32BE(0) !== 0xff744f63 || idx.readUInt32BE(4) !== 2) {
      throw new Error(`Unsupported pack index ${name}`);
    }
    const count = idx.readUInt32BE(8 + 255 * 4);
    const first = 8 + 256 * 4;
    for (let i = 0; i < count; i++) ids.add(idx.toString("hex", first + i * 20, first + (i + 1) * 20));
  }
  return ids;
}

/** Arguments that pack `ids` from the shared store into `<directory>/pack-*`. */
function packObjectsArgs(scratch: string, directory: string): string[] {
  return [
    "-c", "core.compression=1",
    "-c", "pack.compression=1",
    "--git-dir", scratch,
    "pack-objects",
    "-q",
    "--threads=0",
    "--window=2",
    "--depth=10",
    path.join(directory, "pack"),
  ];
}

function withScratchRepository<T>(run: (scratch: string) => T): T {
  const scratch = path.join(os.tmpdir(), `meadow-object-pack-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  git(["init", "--bare", "--quiet", "--template=", scratch]);
  try {
    return run(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * While scenarios run, pack the loose objects they have written so far into
 * a staged pack, so the run's final pack only has the remainder left to do.
 * Runs git at low priority beside the scenarios and never blocks the caller's
 * event loop. Returns how many objects it packed.
 */
export async function stageSharedObjectPack(
  sharedObjectsDirectory: string,
  minimumObjects: number,
): Promise<number> {
  if (!existsSync(sharedObjectsDirectory)) return 0;
  const stagedDirectory = path.join(sharedObjectsDirectory, STAGED_PACKS_DIRECTORY);
  const staged = stagedObjectIds(stagedDirectory);
  const ids = looseObjectIds(sharedObjectsDirectory).filter(id => !staged.has(id));
  if (ids.length < minimumObjects) return 0;
  mkdirSync(stagedDirectory, { recursive: true });
  const scratch = path.join(os.tmpdir(), `meadow-object-pack-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const run = (command: string, args: string[], input?: string) => new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, GIT_OBJECT_DIRECTORY: sharedObjectsDirectory },
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve() : reject(new Error(`${args.join(" ")} failed: ${stderr}`)));
    child.stdin.end(input ?? "");
  });
  try {
    await run("git", ["init", "--bare", "--quiet", "--template=", scratch]);
    // pack-objects writes the .pack and .rev before the .idx, so a staged pack
    // is only ever read once it is complete.
    await run("nice", ["-n", "10", "git", ...packObjectsArgs(scratch, stagedDirectory)], ids.map(id => `${id}\n`).join(""));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return ids.length;
}

/**
 * Pack the loose objects scenarios wrote into the run's shared store. A few
 * delta-compressed packs replace tens of thousands of small files. Every
 * loose object is packed, reachable or not, so no repository loses anything.
 * Packs staged during the run already hold most objects; only the rest is
 * packed here.
 */
export function packSharedObjectStore(sharedObjectsDirectory: string): { packedObjects: number } {
  if (!existsSync(sharedObjectsDirectory)) return { packedObjects: 0 };
  const stagedDirectory = path.join(sharedObjectsDirectory, STAGED_PACKS_DIRECTORY);
  const ids = looseObjectIds(sharedObjectsDirectory);
  if (ids.length === 0) {
    rmSync(stagedDirectory, { recursive: true, force: true });
    return { packedObjects: 0 };
  }
  // A staged pack without its index was interrupted; its objects are still loose.
  if (existsSync(stagedDirectory)) {
    for (const name of readdirSync(stagedDirectory)) {
      const base = name.replace(/\.(pack|idx|rev)$/, "");
      if (!existsSync(path.join(stagedDirectory, `${base}.idx`))) rmSync(path.join(stagedDirectory, name), { force: true });
    }
  }
  const staged = stagedObjectIds(stagedDirectory);
  const remaining = ids.filter(id => !staged.has(id));
  if (remaining.length > 0) {
    mkdirSync(stagedDirectory, { recursive: true });
    withScratchRepository(scratch => git(packObjectsArgs(scratch, stagedDirectory), {
      env: { GIT_OBJECT_DIRECTORY: sharedObjectsDirectory },
      input: remaining.map(id => `${id}\n`).join(""),
    }));
  }

  // Every loose object is now in a staged pack. Install the packs (each
  // index after its pack, as git expects) and drop the loose copies.
  const packDirectory = path.join(sharedObjectsDirectory, "pack");
  mkdirSync(packDirectory, { recursive: true });
  const names = readdirSync(stagedDirectory);
  for (const extension of [".pack", ".rev", ".idx"]) {
    for (const name of names.filter(entry => entry.endsWith(extension))) {
      renameSync(path.join(stagedDirectory, name), path.join(packDirectory, name));
    }
  }
  rmSync(stagedDirectory, { recursive: true, force: true });
  removeLooseObjectDirectories(sharedObjectsDirectory);
  return { packedObjects: ids.length };
}

/**
 * Remove the loose fanout directories. They move aside at once and are
 * deleted in the background: tens of thousands of unlinks would otherwise
 * hold up the end of the run.
 */
function removeLooseObjectDirectories(sharedObjectsDirectory: string): void {
  const fanouts = readdirSync(sharedObjectsDirectory).filter(entry => /^[0-9a-f]{2}$/.test(entry));
  const trash = path.join(os.tmpdir(), `meadow-loose-objects-${process.pid}-${Date.now()}`);
  try {
    mkdirSync(trash, { recursive: true });
    for (const fanout of fanouts) renameSync(path.join(sharedObjectsDirectory, fanout), path.join(trash, fanout));
    spawn("rm", ["-rf", trash], { detached: true, stdio: "ignore" }).unref();
  } catch {
    // A store on another volume cannot be moved aside; delete in place.
    for (const fanout of readdirSync(sharedObjectsDirectory).filter(entry => /^[0-9a-f]{2}$/.test(entry))) {
      rmSync(path.join(sharedObjectsDirectory, fanout), { recursive: true, force: true });
    }
    rmSync(trash, { recursive: true, force: true });
  }
}
