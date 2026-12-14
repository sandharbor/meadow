/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, mixedStartingSelections, scenarioSections, sourceReviewWorkspace, tracking, sourceReviewCleanup, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Sourcing bulk ${conceptLink(tracking.id, "tracking")} explicitly reports departing comparison nodes it cannot track`);

const description = linkedScenarioDescription(conceptText`${conceptLink(tracking.id, "Track")} an eligible untracked candidate together with a departing comparison node. The action
stages the eligible page and explicitly names the departure it skipped. Acceptance applies the
complete scope and ${conceptLink(sourceReviewCleanup.id, "mandatory cleanup")} without any per-page source approval.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The proposed graph contains an eligible ${conceptLink(tracking.id, "untracked page")} and departing configured pages.` },
  verifyScenarioMixedSelectionContainsCandidateDeparting: { type: 'test', text: conceptText`Check that the ${conceptLink(mixedStartingSelections.id, "mixed selection")} contains a candidate and a departing comparison node.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'e6c2836c-da56-4f84-9488-64b007b3989a' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const { sourcing, proposal, saved } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));

    const saved = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText();
    await sourceCommand(() => sourcing.openByLink('sourcing-review'));
    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.setSelectedOutlinkDepth(0));
    await sourceCommand(() => sourcing.select('Reference'));
    await sourceCommand(() => sourcing.untrackSelected());
    await sourceCommand(() => checkpoint(conceptText`the proposed graph contains an eligible ${conceptLink(tracking.id, "untracked page")} and departing configured pages`));
    return { sourcing, proposal, saved };
  });

  await test.step(sections.steps.verifyScenarioMixedSelectionContainsCandidateDeparting, async () => {
    await sourceCommand(() => sourcing.addToSelection('Departing'));
    await sourceCommand(() => expect(sourcing.root.getByRole('button', { name: 'Track All', exact: true })).toBeEnabled());
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(mixedStartingSelections.id, "mixed selection")} contains a candidate and a departing comparison node`));
    await sourceCommand(() => sourcing.root.getByRole('button', { name: 'Track All', exact: true }).click());
    await sourceCommand(() => expect(sourcing.root.getByRole('status')).toContainText('Skipped 1 selected page: Departing'));
    expect(proposal.current.tracking['file:Routes/Reference.md']).toMatchObject({ track: true, origin: 'explicit' });
    expect(proposal.current.tracking['file:Departing.md']).toBeUndefined();
    expect(new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect).readNodesText()).toBe(saved);
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(tracking.id, "bulk action")} explicitly reports the skipped departure and stages only the eligible page`, { keyFrames: [sourceReviewWorkspace] }));
    await sourceCommand(() => sourcing.accept());
    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    expect(nodeConfig.findNode({ bundleNodeName: 'Reference' })).toBeDefined();
    expect(nodeConfig.findNode({ bundleNodeName: 'Departing' })).toBeUndefined();
    await sourceCommand(() => checkpoint(conceptText`acceptance applies the full source proposal including ${conceptLink(sourceReviewCleanup.id, "cleanup")} of the skipped departure`));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
