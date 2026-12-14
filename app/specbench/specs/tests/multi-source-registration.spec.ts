/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../src/run/utils/index.js';
import path from 'node:path';

import { test, expect } from '../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent, SelectedPageDetailComponent, Pill } from '../src/run/pages/index.js';
import { SourcesControl } from '../src/run/pages/areas/bundle/sourcing/SourcesControl.js';
import { conceptLink, sourceReviewAcceptance, scenarioSections, bundleSource, frontier, sourceSnapshot, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, bundleCuration, sourceReviewWorkspace, sourceSetupEdit } from '../../../concepts/index.js';
import type { BundleConfig } from '../../../contracts/types/shared/bundle-config/bundleConfig.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: 'home_fixture_multi_source' });

const name = linkedScenarioName(conceptText`${conceptLink(bundleSource.id, "Multi-source")} registration admits a ${conceptLink(frontier.id, "frontier")} reference only after its page enters the normal boundary`);

const description = linkedScenarioDescription(conceptText`Register another source containing a ${conceptLink(frontier.id, "frontier")} reference. That page should enter the
bundle only when normal traversal reaches it within the configured boundary.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`${conceptLink(frontier.id, "Frontier")} references and unrelated indexed pages do not prompt source registration.` },
  expandNormalTraversalBoundaryDepthChangeMoves: { type: 'test', text: conceptText`Expand the normal traversal boundary; the depth change ${conceptLink(bundleSource.id, "moves")} into sourcing for review.` },
  registerNewlyReferencedSource: { type: 'test', text: conceptText`Register the ${conceptLink(bundleSource.id, "newly referenced source")}.` },
  inspectSavedSourceRegistration: { type: 'test', text: conceptText`Inspect the saved ${conceptLink(bundleSource.id, "source registration")}.` },
});
const areas = scenarioAreas([bundleSourcing, bundleCuration], { subAreas: [sourceSetupEdit, sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '01fdc497-0439-4ac2-9272-220e4ef9504e' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, skipMeadowHomeStateCheck }) => {
  const { slug, editor, sources, filters } = await test.step(sections.steps.setup, async () => {
    const slug = 'multi-source-omitted';
    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle(slug));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad(slug));
    await sourceCommand(() => editor.waitForSourceCheck());
    const sources = new SourcesControl(page, expect);
    await sourceCommand(() => sources.expectNotice());
    const filters = new FilterPanelComponent(page, expect);
    await sourceCommand(() => filters.enableFilter('Frontier'));
    await sourceCommand(() => editor.expectGraphNodePresent('file:_mw_sources/source000001/Frontier.md'));
    await sourceCommand(() => sources.expectNotice());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(frontier.id, "frontier")} references and unrelated indexed pages do not prompt source registration`, { keyFrames: [frontier, bundleSource] }));
    return { slug, editor, sources, filters };
  });

  await test.step(sections.steps.expandNormalTraversalBoundaryDepthChangeMoves, async () => {
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.clickListViewRowByNodeKey('file:_mw_sources/source000001/Start.md'));
    await sourceCommand(() => new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect).setOutlinksDepth(1));
    await sourceCommand(() => editor.sourceReview.accept());
    await sourceCommand(() => sources.expectNotice(['reference']));
    await sourceCommand(() => sources.reviewMissing());
    await sourceCommand(() => sources.expectReferences('reference', ['notes://Frontier', 'research://Report']));
    await sourceCommand(() => expect(page.getByTestId('source-reference-unrelated')).not.toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`newly admitted referrers group their ${conceptLink(bundleSource.id, "missing-source")} references`, { keyFrames: [bundleSource] }));
  });

  await test.step(sections.steps.registerNewlyReferencedSource, async () => {
    await sourceCommand(() => sources.addReferencedSource('reference', path.join(testServer.sourceGraphsDir, 'multi-source/reference')));
    await sourceCommand(() => sources.saveWithoutMaterialChanges());
    await sourceCommand(() => checkpoint(conceptText`registering a source with only ${conceptLink(frontier.id, "frontier")} references saves without material review`, { keyFrames: [sourceSnapshot] }));
  });

  await test.step(sections.steps.inspectSavedSourceRegistration, async () => {
    await sourceCommand(() => sources.expectNotice());
    const config = new MeadowHomeBundleConfig(testServer.configDir, "multi-source-omitted", expect).read() as BundleConfig;
    const referenceId = config.sources!.find(source => source.name === 'reference')!.id;
    await sourceCommand(() => filters.disableFilter('Frontier'));
    await sourceCommand(() => filters.expandFilterGroup('Folders'));
    await sourceCommand(() => filters.expectFolderCount('reference://', 0));
    await sourceCommand(() => filters.enableFilter('Frontier'));
    await sourceCommand(() => editor.clickListViewRowByNodeKey(`file:_mw_sources/${referenceId}/Study.md`));
    await sourceCommand(() => new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect).expectPill(Pill.Frontier));
    await sourceCommand(() => sources.expectNotice());
    await sourceCommand(() => checkpoint(conceptText`resolved reference pages retain the remaining traversal budget after ${conceptLink(sourceReviewAcceptance.id, "acceptance")}`, { keyFrames: [bundleSource, frontier] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
