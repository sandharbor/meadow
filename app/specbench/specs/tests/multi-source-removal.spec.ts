/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import path from 'node:path';
import { SourceGraphFiles, MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import { test, expect } from '../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../src/run/pages/index.js';
import { SourcesControl } from '../src/run/pages/areas/bundle/sourcing/SourcesControl.js';
import { conceptLink, orphan, sourceReviewAcceptance, bundle, scenarioSections, bundleSource, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace, sourceSetupEdit } from '../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });
test.use({ fixtureHome: 'home_fixture_multi_source' });

const name = linkedScenarioName(conceptText`${conceptLink(bundleSource.id, "Multi-source")} removal reviews orphans and ignored source names stay quiet until reconsidered`);

const description = linkedScenarioDescription(conceptText`Remove a registered source and review its ${conceptLink(orphan.id, "orphaned pages")}. Ignored source names should
stay quiet until the user chooses to reconsider them.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The ${conceptLink(bundleSource.id, "reference source")} and its original pages are connected.` },
  removeReferenceSource: { type: 'test', text: conceptText`Remove the ${conceptLink(bundleSource.id, "reference source")}.` },
  acceptSourceUpdate: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Accept the source update")}.` },
  ignoreMissingSourceReminder: { type: 'test', text: conceptText`Ignore the ${conceptLink(bundleSource.id, "missing source")} reminder.` },
  addAnotherReferenceIgnoredSource: { type: 'test', text: conceptText`Add another reference to the ${conceptLink(bundleSource.id, "ignored source")}.` },
  reconsiderIgnoredSource: { type: 'test', text: conceptText`Reconsider the ${conceptLink(bundleSource.id, "ignored source")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceSetupEdit, sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '94c8b2ba-c324-4d76-ac2e-c6923fcb3356' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, sources, bundleConfig, study, referenceFile, referenceContent } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('multi-source-page'));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad('multi-source-page'));
    await sourceCommand(() => editor.waitForSourceCheck());
    const sources = new SourcesControl(page, expect);
    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, 'multi-source-page', expect);
    const study = bundleConfig.requireNode({ bundleNodeName: 'Study' });
    const referenceFile = path.join(testServer.sourceGraphsDir, 'multi-source/reference/Study.md');
    const referenceContent = new SourceGraphFiles(path.dirname(referenceFile)).text(path.basename(referenceFile));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(bundleSource.id, "reference source")} and its original pages are connected`));
    return { editor, sources, bundleConfig, study, referenceFile, referenceContent };
  });

  await test.step(sections.steps.removeReferenceSource, async () => {
    await sourceCommand(() => sources.open());
    await sourceCommand(() => sources.remove('source000003'));
    await sourceCommand(() => sources.stage());
    await sourceCommand(() => editor.sourceReview.orphans.expectSummaryCount(2));
    await sourceCommand(() => editor.sourceReview.orphans.showExplanation('Study'));
    expect(bundleConfig.findNode({ bundleNodeId: study.bundleNodeId })).toEqual(study);
    await sourceCommand(() => checkpoint(conceptText`deliberate removal offers mandatory cleanup while preserving saved configuration until ${conceptLink(sourceReviewAcceptance.id, "acceptance")}`, { keyFrames: [bundleSource] }));
  });

  await test.step(sections.steps.acceptSourceUpdate, async () => {
    await sourceCommand(() => editor.sourceReview.accept());
    expect(bundleConfig.findNode({ bundleNodeId: study.bundleNodeId })).toBeUndefined();
    expect(bundleConfig.findNode({ bundleNodeName: 'Appendix' })).toBeUndefined();
    expect(new SourceGraphFiles(path.dirname(referenceFile)).text(path.basename(referenceFile))).toBe(referenceContent);
    expect(bundleConfig.read().sourceOutputLayout).toBe('multi');
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(bundleSource.id, "source removal")} cleans both unreachable entries and preserves the source files`));
  });

  await test.step(sections.steps.ignoreMissingSourceReminder, async () => {
    await sourceCommand(() => sources.expectNotice(['reference']));
    await sourceCommand(() => sources.reviewMissing());
    await sourceCommand(() => sources.setIgnored('reference', true));
    await sourceCommand(() => sources.close());
    await sourceCommand(() => page.reload());
    await sourceCommand(() => editor.waitForLoad('multi-source-page'));
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => sources.expectNotice());
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(bundleSource.id, "ignored source name")} stays quiet after reloading`));
  });

  await test.step(sections.steps.addAnotherReferenceIgnoredSource, async () => {
    await sourceCommand(() => sourceChanges.apply('add-reference-to-start', 'multi-source'));
    await sourceCommand(() => editor.checkSourceChanges());
    await sourceCommand(() => editor.sourceReview.open());
    await sourceCommand(() => editor.sourceReview.accept());
    await sourceCommand(() => sources.expectNotice());
    expect(bundleConfig.read().ignoredSourceNames).toContain('reference');
    await sourceCommand(() => sources.open());
    await sourceCommand(() => sources.expectReferences('reference', ['notes://Start', 'notes://Frontier']));
    await sourceCommand(() => checkpoint(conceptText`the saved ${conceptLink(bundleSource.id, "ignored name")} also suppresses a newly captured reference`, { keyFrames: [bundleSource] }));
  });

  await test.step(sections.steps.reconsiderIgnoredSource, async () => {
    await sourceCommand(() => sources.setIgnored('reference', false));
    await sourceCommand(() => sources.close());
    await sourceCommand(() => sources.expectNotice(['reference']));
    const otherConfig = new MeadowHomeBundleConfig(testServer.configDir, 'multi-source-mixed', expect).read();
    expect(otherConfig.sources).toHaveLength(3);
    expect(otherConfig.ignoredSourceNames ?? []).toEqual([]);
    await sourceCommand(() => checkpoint(conceptText`reconsidering the source restores its notice without changing the other ${conceptLink(bundle.id, "bundle")}`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
