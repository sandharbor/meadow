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

// Worker script for parallel test artifact assembly.
// Invoked via child_process.fork() from assembleRun().
// Supports both persistent pool mode (--pool, IPC messages) and single-directory CLI mode.
import { packSharedObjectStore } from "../run/stateRepoCompaction.ts";
import { assembleTestArtifacts } from "./assemble.ts";

type PoolRequest =
  | { type: "assemble"; id: number; testDir: string }
  | { type: "pack"; id: number; sharedObjectsDirectory: string }
  | { type: "shutdown" };

if (process.argv[2] === "--pool") {
  process.on("message", (message: PoolRequest) => {
    if (!message || typeof message !== "object") return;
    if (message.type === "shutdown") {
      process.exit(0);
    }
    if (message.type === "assemble") {
      try {
        assembleTestArtifacts(message.testDir, { dropTickLog: true });
        process.send?.({ type: "result", id: message.id, ok: true });
      } catch (err) {
        console.error(`assemble-worker: ${message.testDir}: ${err}`);
        process.send?.({ type: "result", id: message.id, ok: false, error: String(err) });
      }
      return;
    }
    if (message.type === "pack") {
      try {
        const { packedObjects } = packSharedObjectStore(message.sharedObjectsDirectory);
        process.send?.({ type: "pack-result", id: message.id, ok: true, packedObjects });
      } catch (err) {
        process.send?.({ type: "pack-result", id: message.id, ok: false, error: String(err) });
      }
    }
  });
} else {
  const testDir = process.argv[2];
  if (!testDir) {
    console.error("assemble-worker: missing testDir argument");
    process.exit(1);
  }

  try {
    assembleTestArtifacts(testDir, { dropTickLog: true });
    process.exit(0);
  } catch (err) {
    console.error(`assemble-worker: ${testDir}: ${err}`);
    process.exit(1);
  }
}
