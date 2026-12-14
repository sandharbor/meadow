/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import path from 'node:path';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { bundleConfig, trackAddedPages, changesTray, scenarioSections, sourceReviewCleanup, sourceReviewAcceptance, orphan, blacklist, overrides, scopeExclusion, bridgeExclusion, conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Acceptance cleans unreachable configuration for both ${conceptLink(scopeExclusion.id, 'scope exclusion')}s and external orphans`);

const description = linkedScenarioDescription(conceptText`Combine a staged ${conceptLink(bridgeExclusion.id, 'bridge exclusion')} with an externally removed leaf link. Acceptance removes both
unreachable configurations, retains the causal blacklist, and leaves source files untouched.
Re-expansion tracks returning pages afresh and cannot revive the cleaned page's identity or depth override.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Accepted ${conceptLink(bundleConfig.id, "configuration")} includes the bridge dependents and the externally linked leaf.` },
  verifyScenarioBothExternalIntentionalDeparturesRequire: { type: 'test', text: conceptText`Check that both external and intentional departures require cleanup on ${conceptLink(sourceReviewAcceptance.id, "acceptance")}.` },
  returningPagesAreFreshAdditionsTrackedBy: { type: 'test', text: conceptText`Returning pages are fresh additions: tracked by default, without the cleaned ${conceptLink(overrides.id, "override")}.` },
  departingTrackedAfreshNewIdentityWithoutCleaned: { type: 'test', text: conceptText`Departing is tracked afresh: a new identity, without the cleaned ${conceptLink(overrides.id, "depth override")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });

test(name.name, { annotation: [{ type: 'scenario-id', description: '98d3a524-50f8-46a4-9213-a5404ef8c6ce' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, assertMeadowHomeState }) => {
  const { editor, sourcing, nodeConfig, original } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));

    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    const original = nodeConfig.readNodes();
    await sourceCommand(() => checkpoint(conceptText`accepted ${conceptLink(bundleConfig.id, "configuration")} includes the bridge dependents and the externally linked leaf`));
    return { editor, sourcing, nodeConfig, original };
  });

  await test.step(sections.steps.verifyScenarioBothExternalIntentionalDeparturesRequire, async () => {
    await sourceCommand(() => sourceChanges.apply('remove-leaf-link', 'sourcing-review-data'));
    await sourceCommand(() => Promise.all([
      page.waitForResponse(response => response.url().endsWith('/sourcing/scan') && response.ok()),
      page.getByRole('button', { name: 'Refresh sources', exact: true }).click(),
    ]));
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.setSelectedBlacklisted(true));
    for (const name of ['Leaf', 'Departing', 'Outside']) {
      await sourceCommand(() => sourcing.select(name));
      await sourceCommand(() => expect(sourcing.changeKind).toHaveText('Remove'));
      await sourceCommand(() => sourcing.expectSelectedRemovalReason('Not reachable'));
    }
    expect(nodeConfig.readNodes()).toEqual(original);
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Keep in config', exact: true })).toHaveCount(0));
    await sourceCommand(() => checkpoint(conceptText`both external and intentional departures require cleanup on ${conceptLink(sourceReviewAcceptance.id, "acceptance")}`, { keyFrames: [sourceReviewCleanup] }));
    await sourceCommand(() => sourcing.accept());
    for (const name of ['Leaf', 'Departing', 'Outside']) expect(nodeConfig.findNode({ bundleNodeName: name })).toBeUndefined();
    expect(nodeConfig.findNode({ bundleNodeName: 'Bridge' })?.listType).toBe('blacklist');
    for (const name of ['Leaf', 'Departing', 'Outside']) expect(fs.existsSync(path.join(testServer.sourceGraphsDir, 'sourcing-review-data', `${name}.md`))).toBe(true);
    await sourceCommand(() => checkpoint(conceptText`accepted configuration is cleaned while the ${conceptLink(blacklist.id, "blacklist")} and external files remain`));

    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.rightClickRow('Bridge'));
    await sourceCommand(() => page.getByRole('button', { name: 'Remove from Blacklist', exact: true }).click());
    await sourceCommand(() => expect(sourcing.root).toBeVisible());
    await sourceCommand(() => sourcing.expectTrackAdditions(true));
    await sourceCommand(() => sourcing.select('Departing'));
    await sourceCommand(() => expect(sourcing.changeKind).toHaveText('Add'));
  });

  await test.step(sections.steps.returningPagesAreFreshAdditionsTrackedBy, async () => {
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`returning pages are fresh additions without the cleaned ${conceptLink(overrides.id, "override")}`));
    await sourceCommand(() => sourcing.accept());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Departing'));
    await sourceCommand(() => editor.expectListViewRowByExactNameNotPresent('Leaf'));
  });

  await test.step(sections.steps.departingTrackedAfreshNewIdentityWithoutCleaned, async () => {
    const returning = nodeConfig.findNode({ bundleNodeName: 'Departing' }) as { bundleNodeId: string; outlinksDepth?: number } | undefined;
    expect(returning?.bundleNodeId).not.toBe('100000000004');
    expect(returning?.outlinksDepth).toBeUndefined();
    await sourceCommand(() => checkpoint(conceptText`accepted re-expansion admits returning material without resurrecting its old ${conceptLink(bundleConfig.id, "configuration")}`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl'], allowedModified: ['source_graphs/sourcing-review-data/Start.md'] }));
});
