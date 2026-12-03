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

import { defineConfig } from "@playwright/test";
import { existsSync, readFileSync } from "fs";
import os from "os";
import path from "path";

const WORKERS = parseInt(process.env.E2E_WORKERS || "", 10) || Math.min(os.cpus().length, 12);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

interface ScheduledProject {
  name: string;
  testMatch?: RegExp[];
  testIgnore?: RegExp[];
  workers?: number;
}

/**
 * The run's schedule, written by the E2E CLI: one project per tier, in the
 * order Playwright should dispatch them, then a remainder project for every
 * spec no tier names.
 */
function loadScheduledProjects(): ScheduledProject[] | undefined {
  const scheduleFile = process.env.E2E_SCHEDULE_FILE;
  if (!scheduleFile || !existsSync(scheduleFile)) return undefined;
  const tiers = JSON.parse(readFileSync(scheduleFile, "utf8")) as { name: string; specs: string[]; workers?: number }[];
  if (tiers.length === 0) return undefined;
  const testsRoot = path.resolve(import.meta.dirname, "tests").split(path.sep).join("/");
  const matcher = (rel: string) => new RegExp(`^${escapeRegExp(`${testsRoot}/${rel}`)}$`);
  const projects: ScheduledProject[] = tiers.map(tier => ({
    name: tier.name,
    testMatch: tier.specs.map(matcher),
    ...(tier.workers ? { workers: tier.workers } : {}),
  }));
  projects.push({ name: "standard", testIgnore: tiers.flatMap(tier => tier.specs).map(matcher) });
  return projects;
}

const scheduledProjects = loadScheduledProjects();

export default defineConfig({
  testDir: "./tests",
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: 0,
  workers: WORKERS,
  reporter: [["list"], ["./src/run/artifactReporter.ts"]],
  ...(scheduledProjects ? { projects: scheduledProjects } : {}),

  globalSetup: "./globalSetup.ts",
  globalTeardown: "./globalTeardown.ts",

  use: {
    trace: "on-first-retry",
    // video + viewport are configured in the custom context fixture
    // (test-fixtures.ts) so that recording starts only after testServer
    // is ready — see context override there.
  },
});
