/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { SourcingProposalState } from '../../src/run/state/SourcingProposalState.js';
import path from 'node:path';

import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, tracking, sourceReviewAcceptance, trackingSensitivityDialog, changesTray, scenarioSections, pendingProposalRevalidation, sourceChangesDuringReview, pendingSourceProposal, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Updating a sourcing ${conceptLink(pendingSourceProposal.id, "proposal")} preserves applicable decisions and exposes invalidated decisions`);

const description = linkedScenarioDescription(conceptText`${conceptLink(pendingProposalRevalidation.id, "Refresh")} after a tracked page loses its route. The ${conceptLink(pendingSourceProposal.id, "proposal")} keeps a compatible untrack choice and
exposes the now-unavailable tracked target. A disconnected-source failure preserves that complete
proposal; the user can leave the unavailable page untracked and accept the reviewed capture.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The reviewed capture has explicit ${conceptLink(tracking.id, "tracking")} and untracking choices.` },
  discoveryAnnouncesNewerMaterialWithoutReplacingCapture: { type: 'test', text: conceptText`Discovery announces ${conceptLink(sourceChangesDuringReview.id, "newer material")} without replacing the capture or its decisions.` },
  unavailableSourceCannotReplaceExistingCaptureOr: { type: 'test', text: conceptText`An unavailable source cannot replace the ${conceptLink(pendingSourceProposal.id, "existing capture")} or any pending decisions.` },
  verifyScenarioFailedRefreshKeepsCompleteProposal: { type: 'test', text: conceptText`Check that failed ${conceptLink(pendingProposalRevalidation.id, "refresh")} keeps the complete proposal intact while its source is unavailable.` },
  resolvingUnavailableChoicePermitsAcceptanceWithoutSilently: { type: 'test', text: conceptText`Resolving the unavailable choice permits ${conceptLink(sourceReviewAcceptance.id, "acceptance")} without silently restoring it.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '47eff446-9951-43f2-9c24-e60fea06abfc' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, assertMeadowHomeState, expectLogErrors }) => {
  const { editor, sourcing, proposal, captured } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const proposal = new SourcingProposalState(testServer, 'sourcing-review');

    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourcing.openByLink('sourcing-review'));
    await sourceCommand(() => sourcing.select('Reference'));
    await sourceCommand(() => sourcing.untrackSelected());
    await sourceCommand(() => sourcing.select('Leaf'));
    await sourceCommand(() => sourcing.untrackSelected());
    await sourceCommand(() => sourcing.trackSelected());
    const captured = proposal.current.candidateSnapshotId;
    await sourceCommand(() => checkpoint(conceptText`the reviewed capture has explicit ${conceptLink(tracking.id, "tracking")} and untracking choices`));
    return { editor, sourcing, proposal, captured };
  });

  await test.step(sections.steps.discoveryAnnouncesNewerMaterialWithoutReplacingCapture, async () => {
    await sourceCommand(() => sourceChanges.apply('remove-leaf-link', 'sourcing-review-data'));
    await sourceCommand(() => sourcing.later());
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => expect(sourcing.root.getByRole('status')).toContainText('Newer sources available'));
    await sourceCommand(() => expect(proposal.current.candidateSnapshotId).toBe(captured));
    await sourceCommand(() => checkpoint(conceptText`newer sources are available while the ${conceptLink(pendingSourceProposal.id, "reviewed capture")} remains unchanged`));
    await sourceCommand(() => sourcing.updateSources());
    await sourceCommand(() => expect(proposal.current.candidateSnapshotId).not.toBe(captured));
    await sourceCommand(() => expect(proposal.current.tracking['file:Routes/Reference.md']).toMatchObject({ track: false, origin: 'explicit' }));
    await sourceCommand(() => expect(proposal.current.tracking['file:Leaf.md'].invalidated).toContain('no longer included'));
    await sourceCommand(() => expect(sourcing.root.getByRole('button', { name: 'Accept changes', exact: true })).toBeDisabled());
    await sourceCommand(() => sourcing.reviewTrackingChoices(1));
    await sourceCommand(() => expect(sourcing.sensitivityReview).toContainText('This page is no longer included'));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(pendingProposalRevalidation.id, "refreshed")} proposal retains the applicable choice and exposes the invalidated target`, { keyFrames: [pendingProposalRevalidation] }));
    await sourceCommand(() => sourcing.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
  });

  const { beforeFailure, source, endExpectedErrors } = await test.step(sections.steps.unavailableSourceCannotReplaceExistingCaptureOr, async () => {
    const beforeFailure = proposal.serialized;
    const source = path.join(testServer.sourceGraphsDir, 'sourcing-review-data');
    await sourceCommand(() => fs.renameSync(source, `${source}-unavailable`));
    const endExpectedErrors = expectLogErrors(/disconnected: its directory is unavailable|server responded with a status of 409/);
    return { beforeFailure, source, endExpectedErrors };
  });

  try {
    await test.step(sections.steps.verifyScenarioFailedRefreshKeepsCompleteProposal, async () => {
      await sourceCommand(() => sourcing.refreshSourcesButton.click());
      await sourceCommand(() => expect(sourcing.root.getByRole('alert')).toContainText('disconnected'));
      await sourceCommand(() => expect(proposal.serialized).toBe(beforeFailure));
      await sourceCommand(() => checkpoint(conceptText`failed ${conceptLink(pendingProposalRevalidation.id, "refresh")} keeps the complete proposal intact while its source is unavailable`));
    });
  } finally {
    await sourceCommand(() => fs.renameSync(`${source}-unavailable`, source));
    await sourceCommand(() => endExpectedErrors());
  }

  await test.step(sections.steps.resolvingUnavailableChoicePermitsAcceptanceWithoutSilently, async () => {
    await sourceCommand(() => sourcing.reviewTrackingChoices(1));
    await sourceCommand(() => sourcing.resolveSensitiveTracking('Leaf.md', false));
    await sourceCommand(() => sourcing.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
    await sourceCommand(() => sourcing.accept());
    const nodeConfig = new MeadowHomeBundleConfig(testServer.configDir, "sourcing-review", expect);
    for (const name of ['Leaf', 'Reference']) await sourceCommand(() => expect(nodeConfig.findNode({ bundleNodeName: name })).toBeUndefined());
    await sourceCommand(() => expect(fs.existsSync(path.join(source, 'Leaf.md'))).toBe(true));
    await sourceCommand(() => checkpoint(conceptText`acceptance installs the ${conceptLink(pendingProposalRevalidation.id, "refreshed")} scope and both resolved untrack choices`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl'], allowedModified: ['source_graphs/sourcing-review-data/Start.md'] }));
});
