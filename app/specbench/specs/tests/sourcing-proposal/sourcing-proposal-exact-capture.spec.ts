/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { AcceptedSourcingState, SourceGraphFiles } from '../../src/run/utils/index.js';
import path from 'node:path';
import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, PreviewPublishModal } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, scenarioSections, pendingSourceProposal, pendingProposalRevalidation, sourceChangesDuringReview, sourceReviewAcceptance, sourceSnapshot, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, bundleGeneration, sourceReviewWorkspace } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.Example });

const name = linkedScenarioName(conceptText`Sourcing accepts the exact ${conceptLink(pendingSourceProposal.id, "reviewed capture")} while newer live sources remain available`);

const description = linkedScenarioDescription(conceptText`Review a captured text and diagram revision B, then edit both live files again to C. A background
check reports ${conceptLink(sourceChangesDuringReview.id, "newer material")} while the comparison stays on B. Accept and generate B, then open
the subsequent C ${conceptLink(pendingSourceProposal.id, "proposal")}. Each phase preserves the exact capture that its review displays.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Accepted text and diagram are the original ${conceptLink(sourceSnapshot.id, "revision")} A.` },
  captureBReviewBothTextImageBefore: { type: 'test', text: conceptText`Capture B and review both its text and image before any ${conceptLink(sourceChangesDuringReview.id, "further source edits")}.` },
  secondEditDuringReviewDeliberatelyEphemeralIt: { type: 'test', text: conceptText`A second edit during the review is deliberately ephemeral: it races the ${conceptLink(pendingSourceProposal.id, "retained capture")}.` },
  acceptanceGenerationUseBIncludingImageWhile: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Acceptance")} and generation use B, including its image, while live C waits.` },
  cOfferedSeparatelyBAsComparisonBaseline: { type: 'test', text: conceptText`C is offered separately, with B as its ${conceptLink(pendingSourceProposal.id, "comparison baseline")}.` },
  finishThisScenarioSubsequentProposalAcceptedAll: { type: 'test', text: conceptText`Finish this scenario with the subsequent ${conceptLink(pendingSourceProposal.id, "proposal")} accepted and all business state saved.` },
});
const areas = scenarioAreas([bundleSourcing, bundleGeneration], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'a1240dd2-45c4-4c32-a1e7-6fc8ff7e2786' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, sourceChanges, testServer, checkpoint, addKeyFrame, assertMeadowHomeState }) => {
  const { editor, sourcing, state } = await test.step(sections.steps.setup, async () => {
    await sourceCommand(() => page.clock.install());
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('example-bundle'));
    await sourceCommand(() => editor.waitForLoad('example-bundle'));

    const state = () => new AcceptedSourcingState(testServer.configDir, "example-bundle").current;
    await sourceCommand(() => checkpoint(conceptText`accepted text and diagram are the original ${conceptLink(sourceSnapshot.id, "revision")} A`));
    return { editor, sourcing, state };
  });

  const { candidateB } = await test.step(sections.steps.captureBReviewBothTextImageBefore, async () => {
    await sourceCommand(() => sourceChanges.apply('revise-biases-and-diagram', 'example-bundle-data'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => sourcing.open());
    const candidateB = state().candidateId;
    await sourceCommand(() => sourcing.compare('Cognitive Biases'));
    await sourceCommand(() => expect(sourcing.comparison).toContainText('Reviewed revision B explains'));
    await sourceCommand(() => sourcing.closeComparison());
    await sourceCommand(() => sourcing.compare('Mental Models Diagram'));
    const proposedImage = sourcing.comparison.getByRole('img', { name: 'after captured source', exact: true });
    await sourceCommand(() => expect.poll(() => proposedImage.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0));
    await sourceCommand(() => addKeyFrame(sourceSnapshot));
    await sourceCommand(() => sourcing.closeComparison());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(pendingSourceProposal.id, "revision")} B text and diagram are captured and reviewable`));
    return { candidateB };
  });

  await test.step(sections.steps.secondEditDuringReviewDeliberatelyEphemeralIt, async () => {
    const sourceRoot = path.join(testServer.sourceGraphsDir, 'example-bundle-data');
    for (const relative of ['Cognitive Biases.md', 'images/Mental Models Diagram.svg']) {

      new SourceGraphFiles(sourceRoot).replaceText(relative, 'Reviewed revision B', 'Live revision C');
    }
    await sourceCommand(() => page.clock.fastForward(30000));
    await sourceCommand(() => expect(sourcing.root.getByRole('status').filter({ hasText: 'Newer sources available' })).toBeVisible());
    expect(state().candidateId).toBe(candidateB);
    await sourceCommand(() => sourcing.compare('Cognitive Biases'));
    await sourceCommand(() => expect(sourcing.comparison).toContainText('Reviewed revision B explains'));
    await sourceCommand(() => expect(sourcing.comparison).not.toContainText('Live revision C'));
    await sourceCommand(() => checkpoint(conceptText`B remains under review while the newer C ${conceptLink(sourceChangesDuringReview.id, "revision")} is available`, { keyFrames: [sourceChangesDuringReview] }));
  });

  const { preview } = await test.step(sections.steps.acceptanceGenerationUseBIncludingImageWhile, async () => {
    await sourceCommand(() => sourcing.closeComparison());
    await sourceCommand(() => sourcing.accept());
    expect(state().acceptedId).toBe(candidateB);
    await sourceCommand(() => editor.clickPreview());
    const preview = new PreviewPublishModal(page, expect);
    await sourceCommand(() => preview.waitForPreviewComplete());
    await sourceCommand(() => preview.expectUntrackedPagesWarning());
    const generatedText = new AcceptedSourcingState(testServer.configDir, "example-bundle").retainedPageText("Cognitive Biases.md");
    expect(generatedText).toContain('Reviewed revision B');
    expect(generatedText).not.toContain('Live revision C');
    const imageResponse = await sourceCommand(() => page.request.get('/api/bundles/example-bundle/generation/source-file/images%2FMental%20Models%20Diagram.svg'));
    expect(imageResponse.ok()).toBe(true);
    expect(await sourceCommand(() => imageResponse.text())).toContain('Reviewed revision B');
    await sourceCommand(() => checkpoint(conceptText`accepted and ${conceptLink(bundleGeneration.id, "generated")} material use the reviewed B capture`));
    return { preview };
  });

  await test.step(sections.steps.cOfferedSeparatelyBAsComparisonBaseline, async () => {
    await sourceCommand(() => preview.closeModal());
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => sourcing.open());
    expect(state().candidateId).not.toBe(candidateB);
    await sourceCommand(() => sourcing.compare('Cognitive Biases'));
    await sourceCommand(() => expect(sourcing.comparison).toContainText('Reviewed revision B'));
    await sourceCommand(() => expect(sourcing.comparison).toContainText('Live revision C'));
    await sourceCommand(() => checkpoint(conceptText`a subsequent ${conceptLink(pendingSourceProposal.id, "proposal")} compares C against accepted B`));
  });

  await test.step(sections.steps.finishThisScenarioSubsequentProposalAcceptedAll, async () => {
    await sourceCommand(() => sourcing.closeComparison());
    await sourceCommand(() => sourcing.accept());
    await sourceCommand(() => checkpoint(conceptText`both revisions have distinct ${conceptLink(sourceSnapshot.id, "accepted source")} history entries`));
    // Preview outputs and the externally edited fixture sources are intentionally uncommitted;
    // proposal, accepted configuration, and tracking metadata must all be saved.
  });

  await sourceCommand(() => assertMeadowHomeState({
    allowedUntracked: ['bundles/example-bundle/build/', 'bundles/example-bundle/html/',
      'bundles/example-bundle/raw/generation_inputs/', 'bundles/example-bundle/raw/tracked_page_content/', 'source_graphs/.source-changes.jsonl'],
    allowedModified: ['source_graphs/example-bundle-data/Cognitive Biases.md', 'source_graphs/example-bundle-data/images/Mental Models Diagram.svg'],
  }));
});
