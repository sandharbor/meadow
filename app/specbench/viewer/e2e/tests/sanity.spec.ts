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

import { test, expect } from "@playwright/test";
import {
  ensureMixedSurfaceArtifact,
  ensurePublishFlowArtifact,
  type MixedSurfaceFixture,
  type PublishFlowFixture,
} from "../fixtures/publish-flow-fixture.js";
import {
  ensureAgentEvalArtifact,
  type AgentEvalFixture,
} from "../fixtures/agent-eval-fixture.js";

// First sanity test for the SpecBench viewer's own e2e suite. Proves the
// fixture plumbing works end-to-end: the cached publish-flow artifact
// loads into the SpecBench viewer and contains multiple ticks AND multiple
// home commits. This is intentionally minimal — future tests will exercise
// specific tabs and behaviors.

let fixture: PublishFlowFixture;
let mixedSurfaceFixture: MixedSurfaceFixture;
let agentEvalFixture: AgentEvalFixture;

test.beforeAll(() => {
  fixture = ensurePublishFlowArtifact();
  mixedSurfaceFixture = ensureMixedSurfaceArtifact(fixture);
  agentEvalFixture = ensureAgentEvalArtifact();
});

test("cached publish-flow artifact has multiple ticks and multiple home commits", async ({
  page,
  request,
}) => {
  const { runId, testSlug } = fixture;

  // 1. API-level sanity (fails fast with clear message if the fixture is
  //    malformed or the server can't read it).
  const manifestRes = await request.get(`/api/${runId}/${testSlug}/manifest`);
  expect(manifestRes.ok()).toBe(true);
  const manifest = (await manifestRes.json()) as { ticks?: unknown[] };
  expect(
    Array.isArray(manifest.ticks) ? manifest.ticks.length : 0,
    "manifest should contain multiple ticks"
  ).toBeGreaterThan(1);

  const homeCommitsRes = await request.get(
    `/api/${runId}/${testSlug}/home-commits`
  );
  expect(homeCommitsRes.ok()).toBe(true);
  const homeCommits = (await homeCommitsRes.json()) as unknown[];
  expect(
    homeCommits.length,
    "scenario should have multiple MeadowHome home commits"
  ).toBeGreaterThan(1);

  // 2. UI-level sanity: load the scenario page and confirm it renders
  //    the scenario. We assert the breadcrumb shows the readable test name (proof
  //    the client-side router mounted ScenarioViewer for this artifact)
  //    and that the tick dropdown button is present (proof ScenarioViewer
  //    detected hasTicks=true from the manifest).
  //
  //    We intentionally do NOT assert on the "Tick X/Y" counter text —
  //    that only renders after a tick is selected (initial state shows
  //    "Tick: --"). Future specs that exercise tick navigation will
  //    assert on the counter directly.
  await page.goto(`/${runId}/${testSlug}`);
  await expect(page.getByRole('banner').getByText(testSlug.replace(/-/g, ' '), { exact: true }).and(page.locator(':visible'))).toBeVisible();
  await expect(page.getByRole("link", { name: "Single file", exact: true })).toHaveAttribute(
    "href",
    `/${runId}?mode=single-file`
  );
  await expect(page.getByRole("button", { name: /^Tick(?::| \d+\/)/ })).toBeVisible();
});

test("playback speed cannot reach an unsupported rate", async ({ page }) => {
  const { runId, testSlug } = fixture;

  await page.goto(`/${runId}/${testSlug}?speed=1`);

  const speedSlider = page.getByRole("slider", { name: "Playback speed" });
  await expect(speedSlider).toHaveAttribute("min", "7");
  await expect(speedSlider).toHaveValue("7");
  await expect(page.getByText("7%", { exact: true })).toBeVisible();

  await speedSlider.press("End");
  await expect(speedSlider).toHaveValue("100");
  await speedSlider.press("Home");
  await expect(speedSlider).toHaveValue("7");

  const playbackRate = await page.locator("video").evaluate(
    (video) => (video as unknown as { playbackRate: number }).playbackRate,
  );
  expect(playbackRate).toBeCloseTo(0.07);
  await expect(page.getByRole("link", { name: "Reports", exact: true })).toBeVisible();
});

test("run detail filters scenarios by bundle-origin mode", async ({ page }) => {
  const { runId } = fixture;

  await page.goto(`/${runId}`);

  const singleFile = page.getByRole("button", { name: "Single file", exact: true });
  const singleFolder = page.getByRole("button", { name: "Single folder", exact: true });
  const multipleFolders = page.getByRole("button", { name: "Multiple folders", exact: true });
  await expect(singleFile).toBeVisible();
  await page.getByRole('group', { name: 'Starts with', exact: true }).getByRole('button', { name: /^and \d+ hidden$/ }).click();
  await expect(singleFolder).toBeVisible();
  await expect(multipleFolders).toBeVisible();
  const scenarioCard = page.getByText("publish flow uploads files to minio", { exact: true }).first();
  await expect(scenarioCard).toBeVisible();

  await multipleFolders.click();
  await expect(page).toHaveURL(new RegExp(`[?&]mode=multiple-folders(?:&|$)`));
  await expect(multipleFolders).toHaveAttribute("aria-pressed", "true");
  await expect(scenarioCard).toHaveCount(0);

  await singleFile.click();
  await expect(page.getByText("publish flow uploads files to minio", { exact: true }).first()).toBeVisible();
});

test("run detail allows selecting web app and CLI interfaces together", async ({ page }) => {
  const { runId } = mixedSurfaceFixture;
  await page.goto(`/${runId}`);

  const interfacePicker = page.getByRole("group", { name: "Interface" });
  const all = interfacePicker.getByRole("button", { name: "All", exact: true });
  const browser = interfacePicker.getByRole("button", { name: "Web App", exact: true });
  const cli = interfacePicker.getByRole("button", { name: "CLI", exact: true });
  const browserScenario = page.getByText("Browser publish flow", { exact: true }).first();
  const cliScenario = page.getByText("CLI bundle nodes", { exact: true }).first();

  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(browserScenario).toBeVisible();
  await expect(cliScenario).toBeVisible();

  await cli.click();
  await expect(page).toHaveURL(new RegExp(`[?&]surface=cli(?:&|$)`));
  await expect(cli).toHaveAttribute("aria-pressed", "true");
  await expect(cliScenario).toBeVisible();
  await expect(browserScenario).toHaveCount(0);
  await expect(page.getByRole("button", { name: "List", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Videos", exact: true })).toHaveCount(0);

  await browser.click();
  await expect(page).toHaveURL(new RegExp(`[?&]surface=browser(?:&|$)`));
  await expect(browserScenario).toBeVisible();
  await expect(cliScenario).toBeVisible();
  await expect(cli).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Videos", exact: true })).toBeVisible();

  await all.click();
  await expect(page).not.toHaveURL(/[?&]surface=/);
  await expect(browserScenario).toBeVisible();
  await expect(cliScenario).toBeVisible();
});

test("test code opens referenced CLI JSON fixtures in a modal", async ({ page }) => {
  const { runId, cliTestSlug } = mixedSurfaceFixture;
  await page.goto(`/${runId}/${cliTestSlug}`);

  const fixtureLink = page.getByRole("button", {
    name: "Open fixture big-bundle-all-nodes.json",
  });
  await expect(fixtureLink).toBeVisible();
  await fixtureLink.click();

  const dialog = page.getByRole("dialog", { name: "big-bundle-all-nodes.json" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("pre")).toContainText('"bundle": "meadow-test-bundle-big"');
  await expect(dialog.locator("pre")).toContainText('"tracked": true');

  await dialog.getByRole("button", { name: "Close fixture" }).click();
  await expect(dialog).toHaveCount(0);
});

test("agent evaluation view compares trials and exposes frozen failure evidence", async ({
  page,
  request,
}) => {
  const { runId, failedTrialId, passedTrialId } = agentEvalFixture;

  const runResponse = await request.get(`/api/agent-runs/${runId}`);
  expect(runResponse.ok()).toBe(true);
  const run = await runResponse.json() as { trials: { trialId: string }[] };
  expect(run.trials.map((trial) => trial.trialId)).toEqual([
    failedTrialId,
    passedTrialId,
  ]);

  await page.goto(`/agents/${runId}`);
  await expect(page.getByRole("heading", { name: "Repeated trial comparison" })).toBeVisible();
  await expect(page.getByRole("link", { name: failedTrialId })).toBeVisible();
  await expect(page.getByRole("link", { name: passedTrialId })).toBeVisible();

  await page.getByRole("link", { name: failedTrialId }).click();
  await expect(page.getByRole("heading", { name: "Chronological conversation and terminal evidence" })).toBeVisible();
  await expect(page.getByText(/Scored · autonomous/i).first()).toBeVisible();
  await expect(page.getByText(/Post-freeze · retrospective/i)).toBeVisible();
  await expect(page.getByText("Exit 1", { exact: true })).toBeVisible();
  await expect(page.getByText("generation failed", { exact: false })).toBeVisible();
  await expect(page.getByText("1 failed", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: /frozen-state\/meadow_home.yaml/ }).click();
  await expect(page.getByText("bundles: []", { exact: false })).toBeVisible();
});
