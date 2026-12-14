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

import type {
  CreateBundleCliResult,
  DescribeBundleNodeCliResult,
  FindBundleNodeCliResult,
  MutateBundleNodeCliResult,
} from "../../../contracts/types/shared/cli/cliOperations.js";
import { materializeCreateSafeBundleSource } from "../src/agent-evals/scenarios/createSafeBundle.js";
import { conceptLink, nodeDetails, bundleConfig, overrides, blacklist, sourceSensitivity, tracking, scenarioSections, bundles, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from "../../../concepts/index.js";
import { cli } from "../../../concepts/index.js";
import { expect, test } from "../src/run/test-fixtures.js";

test.use({ bundleMode: "single-file" });
test.use({ executionSurface: "cli" });
test.use({ fixtureHome: "home_fixture_minimal" });
test.use({ recordVideo: false });

const name = linkedScenarioName(conceptText`CLI supports every single-node inspection and ${conceptLink(bundleCuration.id, "curation")} operation by path or ID`);

const description = linkedScenarioDescription(conceptText`Inspect and curate individual pages through the ${conceptLink(cli.id, "CLI")} using paths and stable IDs. Check
tracking, concurrent edits, depth overrides, blacklisting, sensitivity, and cross-bundle
lookup.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Two ${conceptLink(bundles.id, "bundles")} share the same read-only source.` },
  inspectPageRelatedPaths: { type: 'test', text: conceptText`Inspect a ${conceptLink(nodeDetails.id, "page")} and its related paths.` },
  trackPageInBothBundles: { type: 'test', text: conceptText`Track the page in both ${conceptLink(bundles.id, "bundles")}.` },
  editTwoNodesConcurrently: { type: 'test', text: conceptText`Edit two ${conceptLink(bundleConfig.id, "node configurations")} concurrently.` },
  findPageAcrossBundles: { type: 'test', text: conceptText`Find the page across ${conceptLink(bundles.id, "bundles")}.` },
  overrideInheritTraversalDepths: { type: 'test', text: conceptText`${conceptLink(overrides.id, "Override")} and inherit traversal depths.` },
  blacklistRestorePage: { type: 'test', text: conceptText`${conceptLink(blacklist.id, "Blacklist")} and restore the page.` },
  changeSourceSensitivity: { type: 'test', text: conceptText`Change ${conceptLink(sourceSensitivity.id, "source sensitivity")}.` },
  untrackPage: { type: 'test', text: conceptText`${conceptLink(tracking.id, "Untrack")} the page.` },
  checkNodeCommandHelp: { type: 'test', text: conceptText`Check ${conceptLink(cli.id, "node command help")}.` },
});
const areas = scenarioAreas([bundleCuration, bundles]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '03acf875-6cf1-4d17-a98d-a389f02fea68' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  assertMeadowHomeState,
  meadowCli,
  checkpoint,
}) => {

  const source = materializeCreateSafeBundleSource();
  const create = async (slug?: string): Promise<CreateBundleCliResult> => meadowCli.runJson([
    "bundles",
    "create",
    "--source",
    source.directory,
    "--entry",
    "Notable Mental Models.md",
    ...(slug ? ["--slug", slug] : []),
  ], { artifactName: `create-${slug ?? "primary"}` });

  try {
    await test.step(sections.steps.setup, async () => {
      await sourceCommand(() => create());
      await sourceCommand(() => create("node-operations-copy"));

      await sourceCommand(() => checkpoint(conceptText`two ${conceptLink(bundles.id, "bundles")} share the same read-only source`));
    });

    await test.step(sections.steps.inspectPageRelatedPaths, async () => {
      const described = await sourceCommand(() => meadowCli.runJson<DescribeBundleNodeCliResult>([
        "bundle", "node", "describe", "notable-mental-models",
        "--path", "Charlie Munger.md",
      ], { artifactName: "describe-charlie-by-path" }));
      expect(described).toMatchObject({
        schemaVersion: 1,
        operation: "bundle.node.describe",
        slug: "notable-mental-models",
        locator: { kind: "path", value: "Charlie Munger.md" },
        node: {
          bundleNodeKey: "file:Charlie Munger.md",
          bundleNodeName: "Charlie Munger",
          depth: expect.any(Number),
          tracked: false,
        },
      });
      expect(described.related.pathToHere.at(-1)?.bundleNodeKey).toBe("file:Charlie Munger.md");
      expect(described.related.children.map(node => node.bundleNodeName)).toEqual([
        "Latticework of Mental Models",
        "Man with a Hammer",
        "Thoughts on Munger's Investment Portfolio",
      ]);
      expect(described.related.deeperPathsFromHere.map(node => node.bundleNodeName)).toEqual([
        "Charlie Munger",
        "Latticework of Mental Models",
        "Man with a Hammer",
        "Thoughts on Munger's Investment Portfolio",
      ]);
      for (const related of Object.values(described.related).flat()) {
        expect(related).toEqual(expect.objectContaining({
          bundleNodeKey: expect.any(String),
          bundleNodeName: expect.any(String),
          depth: expect.any(Number),
        }));
      }
      expect(described.related.allPathsFromHere[0].bundleNodeKey).toBe("file:Charlie Munger.md");
      expect(described.related.deeperPathsFromHere[0].bundleNodeKey).toBe("file:Charlie Munger.md");

      await sourceCommand(() => checkpoint(conceptText`${conceptLink(nodeDetails.id, "page")} details include related traversal paths`));
    });

    const { nodeId } = await test.step(sections.steps.trackPageInBothBundles, async () => {
      const tracked = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "track", "notable-mental-models",
        "--path", "Charlie Munger.md",
      ], { artifactName: "track-charlie-by-path" }));
      expect(tracked).toMatchObject({
        operation: "bundle.node.track",
        changed: true,
        mutationBehavior: {
          atomicity: "atomic",
          idempotency: "idempotent",
          staleWrite: "rejects-stale",
        },
        node: {
          tracked: true,
          blacklisted: false,
          bundleNodeId: expect.stringMatching(/^[a-z0-9]{12}$/),
        },
      });
      const nodeId = tracked.node.bundleNodeId!;

      const trackedAgain = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "track", "notable-mental-models", "--id", nodeId,
      ], { artifactName: "retry-track-charlie-by-id" }));
      expect(trackedAgain.changed).toBe(false);

      const copyTracked = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "track", "node-operations-copy",
        "--path", "file:Charlie Munger.md",
      ], { artifactName: "track-charlie-in-copy" }));
      expect(copyTracked.node.bundleNodeId).not.toBe(nodeId);

      await sourceCommand(() => checkpoint(conceptText`${conceptLink(tracking.id, "tracking")} retries preserve identity and copies use separate identities`));
      return { nodeId };
    });

    await test.step(sections.steps.editTwoNodesConcurrently, async () => {
      await sourceCommand(() => create("node-operations-concurrent"));
      const [concurrentCharlie, concurrentWarren] = await sourceCommand(() => Promise.all([
        meadowCli.runJson<MutateBundleNodeCliResult>([
          "bundle", "node", "track", "node-operations-concurrent",
          "--path", "Charlie Munger.md",
        ], { artifactName: "concurrent-track-charlie" }),
        meadowCli.runJson<MutateBundleNodeCliResult>([
          "bundle", "node", "track", "node-operations-concurrent",
          "--path", "Warren Buffett.md",
        ], { artifactName: "concurrent-track-warren" }),
      ]));
      const concurrentCharlieId = concurrentCharlie.node.bundleNodeId!;
      const concurrentWarrenId = concurrentWarren.node.bundleNodeId!;
      await sourceCommand(() => Promise.all([
        meadowCli.runJson<MutateBundleNodeCliResult>([
          "bundle", "node", "blacklist", "node-operations-concurrent",
          "--id", concurrentCharlieId,
        ], { artifactName: "concurrent-blacklist-charlie" }),
        meadowCli.runJson<MutateBundleNodeCliResult>([
          "bundle", "node", "set-depths", "node-operations-concurrent",
          "--id", concurrentWarrenId, "--outlinks", "1", "--inlinks", "0",
        ], { artifactName: "concurrent-set-warren-depths" }),
      ]));
      const [concurrentCharlieState, concurrentWarrenState] = await sourceCommand(() => Promise.all([
        meadowCli.runJson<DescribeBundleNodeCliResult>([
          "bundle", "node", "describe", "node-operations-concurrent",
          "--id", concurrentCharlieId,
        ], { artifactName: "describe-concurrent-charlie" }),
        meadowCli.runJson<DescribeBundleNodeCliResult>([
          "bundle", "node", "describe", "node-operations-concurrent",
          "--id", concurrentWarrenId,
        ], { artifactName: "describe-concurrent-warren" }),
      ]));
      expect(concurrentCharlieState.node).toMatchObject({ tracked: true, blacklisted: true });
      expect(concurrentWarrenState.node.config).toMatchObject({ outlinksDepth: 1, inlinksDepth: 0 });

      await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleConfig.id, "concurrent edits")} preserve both node updates`));
    });

    await test.step(sections.steps.findPageAcrossBundles, async () => {
      const found = await sourceCommand(() => meadowCli.runJson<FindBundleNodeCliResult>([
        "bundle", "node", "find-in-bundles", "notable-mental-models", "--id", nodeId,
      ], { artifactName: "find-charlie-in-bundles" }));
      expect(found.bundles.map(bundle => ({ slug: bundle.slug, blacklisted: bundle.blacklisted }))).toEqual([
        { slug: "node-operations-concurrent", blacklisted: true },
        { slug: "node-operations-copy", blacklisted: false },
        { slug: "notable-mental-models", blacklisted: false },
      ]);

      await sourceCommand(() => checkpoint(conceptText`the page is found in all three ${conceptLink(bundles.id, "bundles")}`));
    });

    await test.step(sections.steps.overrideInheritTraversalDepths, async () => {
      const depths = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "set-depths", "notable-mental-models", "--id", nodeId,
        "--outlinks", "5", "--inlinks", "2",
      ], { artifactName: "set-charlie-depths" }));
      expect(depths).toMatchObject({
        operation: "bundle.node.set-depths",
        changed: true,
        node: { config: { outlinksDepth: 5, inlinksDepth: 2 } },
      });

      const inheritedDepths = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "set-depths", "notable-mental-models", "--id", nodeId,
        "--outlinks", "inherit", "--inlinks", "inherit",
      ], { artifactName: "clear-charlie-depths" }));
      expect(inheritedDepths.changed).toBe(true);
      expect(inheritedDepths.node.config).not.toHaveProperty("outlinksDepth");
      expect(inheritedDepths.node.config).not.toHaveProperty("inlinksDepth");

      await sourceCommand(() => checkpoint(conceptText`${conceptLink(overrides.id, "depth overrides")} can return to inherited values`));
    });

    await test.step(sections.steps.blacklistRestorePage, async () => {
      const blacklisted = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "blacklist", "notable-mental-models", "--id", nodeId,
      ], { artifactName: "blacklist-charlie" }));
      expect(blacklisted).toMatchObject({ changed: true, node: { tracked: true, blacklisted: true } });

      const unblacklisted = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "unblacklist", "notable-mental-models", "--id", nodeId,
      ], { artifactName: "unblacklist-charlie" }));
      expect(unblacklisted).toMatchObject({ changed: true, node: { tracked: true, blacklisted: false } });

      await sourceCommand(() => checkpoint(conceptText`${conceptLink(blacklist.id, "blacklisting")} is reversible`));
    });

    await test.step(sections.steps.changeSourceSensitivity, async () => {
      const sensitive = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "mark-sensitive", "notable-mental-models", "--id", nodeId,
      ], { artifactName: "mark-charlie-sensitive" }));
      expect(sensitive).toMatchObject({ changed: true, node: { sensitive: false }, sourceUpdate: { sensitive: true, requiresSnapshotAcceptance: true } });

      const notSensitive = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "mark-not-sensitive", "notable-mental-models",
        "--path", "Charlie Munger.md",
      ], { artifactName: "mark-charlie-not-sensitive" }));
      expect(notSensitive).toMatchObject({ changed: true, node: { sensitive: false } });

      await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceSensitivity.id, "source sensitivity")} changes require checkpoint acceptance`));
    });

    await test.step(sections.steps.untrackPage, async () => {
      const untracked = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "untrack", "notable-mental-models", "--id", nodeId,
      ], { artifactName: "untrack-charlie-by-id" }));
      expect(untracked).toMatchObject({ changed: true, node: { tracked: false } });
      expect(untracked.node.bundleNodeId).toBeUndefined();

      const untrackedAgain = await sourceCommand(() => meadowCli.runJson<MutateBundleNodeCliResult>([
        "bundle", "node", "untrack", "notable-mental-models",
        "--path", "Charlie Munger.md",
      ], { artifactName: "retry-untrack-charlie-by-path" }));
      expect(untrackedAgain.changed).toBe(false);

      await sourceCommand(() => checkpoint(conceptText`${conceptLink(tracking.id, "untracking")} removes identity and can be retried`));
    });

    await test.step(sections.steps.checkNodeCommandHelp, async () => {
      const help = await sourceCommand(() => meadowCli.run(
        ["bundle", "node", "--help"],
        { artifactName: "single-node-help" },
      ));
      expect(help).toContain("Preferred stable ID returned after a node is tracked");
      expect(help).toContain("--outlinks <depth|inherit>");
      expect(help).toContain("find-in-bundles");
      void cli;
      void bundles;
      await sourceCommand(() => checkpoint(conceptText`help documents node identity ${conceptLink(bundleConfig.id, "depth")} and cross-bundle lookup`));
    });

    await sourceCommand(() => assertMeadowHomeState());
  } finally {
    source.cleanup();
  }
});
