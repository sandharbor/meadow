/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig, MeadowHomeFilters } from '../../src/run/utils/index.js';
import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage, FilterPanelComponent } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { sourceChange, sourceReviewAcceptance, pageChangesFilters, pageChangesPanel, trackingChangesPanel, settingChangesPanel, changesTray, conceptLink, scenarioSections, sourceConfigurationChange, proposalConfigurationDraft, sourceReviewWorkspace, tracking, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-file" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Sourcing summarizes staged settings and ${conceptLink(tracking.id, "tracking")} edits without adding a graph change category`);

const description = linkedScenarioDescription(conceptText`Review a changed source alongside staged traversal, tracking, bundle and global filters. The
${conceptLink(changesTray.id, 'Changes Tray')} beside Accept changes counts the page changes, staged settings, and tracking changes; each
item opens readable details, including before/after values, global scope, and pages that can be
selected in the graph. Soloing Untracked changes presentation, while acceptance still applies the
complete proposal.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Establish the starting state: ordinary source changes are visible in ${conceptLink(sourceReviewWorkspace.id, 'Source Review Workspace')} before staging additional settings.` },
  verifyScenarioTrayUnderAcceptChangesLists: { type: 'test', text: conceptText`Verify that the ${conceptLink(changesTray.id, 'Changes Tray')} lists each kind of staged change.` },
  inspectStagedSettings: { type: 'test', text: conceptText`Inspect previous and proposed values in the ${conceptLink(settingChangesPanel.id, 'Setting Changes Panel')}.` },
  inspectStagedTrackingChangeRemovalsUntrackPages: { type: 'test', text: conceptText`Inspect the staged tracking change in the ${conceptLink(trackingChangesPanel.id, 'Tracking Changes Panel')}; removals that untrack pages follow behind a toggle.` },
  inspectPageChangeTray: { type: 'test', text: conceptText`Inspect a page in the ${conceptLink(pageChangesPanel.id, 'Page Changes Panel')} and select it in the graph.` },
  soloUntrackedPages: { type: 'test', text: conceptText`Solo untracked pages while the ${conceptLink(changesTray.id, 'Changes Tray')} retains the complete proposal.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'd1647330-ccf7-428a-8bb5-87e69537129a' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, sourceChanges, checkpoint, addKeyFrame, assertMeadowHomeState }) => {
  const { sourcing, filters } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    const filters = new FilterPanelComponent(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-review'));
    await sourceCommand(() => editor.waitForLoad('sourcing-review'));
    await sourceCommand(() => sourceChanges.apply('remove-leaf-link', 'sourcing-review-data'));
    await sourceCommand(() => Promise.all([
      page.waitForResponse(response => response.url().endsWith('/sourcing/scan') && response.ok()),
      page.getByRole('button', { name: 'Refresh sources', exact: true }).click(),
    ]));
    await sourceCommand(() => sourcing.open());
    await sourceCommand(() => checkpoint(conceptText`ordinary ${conceptLink(sourceChange.id, "source changes")} are visible before staging additional settings`));
    return { sourcing, filters };
  });

  await test.step(sections.steps.verifyScenarioTrayUnderAcceptChangesLists, async () => {
    await sourceCommand(() => sourcing.select('Bridge'));
    await sourceCommand(() => sourcing.setSelectedOutlinkDepth(0));
    await sourceCommand(() => filters.expandFilterGroup('Modify'));
    await sourceCommand(() => filters.expectSourceChangeCount('Config change', 1));
    await sourceCommand(() => sourcing.expectModificationSubtype('Config change'));
    await sourceCommand(() => addKeyFrame(sourceConfigurationChange));
    await sourceCommand(() => sourcing.select('Reference'));
    await sourceCommand(() => sourcing.untrackSelected());
    await sourceCommand(() => filters.clickAddCustomFilter());
    await sourceCommand(() => filters.fillAndSaveCustomFilter({ name: 'Bridge emphasis', field: 'title', matchType: 'substring', value: 'Bridge' }));
    await sourceCommand(() => filters.clickAddCustomFilter());
    await sourceCommand(() => filters.fillAndSaveCustomFilter({ name: 'Shared retained review', field: 'title', matchType: 'substring', value: 'Retained', scope: 'global' }));
    await sourceCommand(() => sourcing.expectAcceptedChanges([/^\d+ page changes$/, '3 setting changes', '4 tracking changes']));
    await sourceCommand(() => checkpoint(conceptText`the tray under ${conceptLink(sourceReviewAcceptance.id, "Accept changes")} lists each kind of staged change`, { keyFrames: [proposalConfigurationDraft, changesTray] }));
  });

  const { settings } = await test.step(sections.steps.inspectStagedSettings, async () => {
    const settings = await sourceCommand(() => sourcing.openAcceptedChangeDetail('3 setting changes', 'Setting changes'));
    await sourceCommand(() => expect(settings).toContainText('Outlink depth'));
    await sourceCommand(() => expect(settings).toContainText('Before this proposal'));
    await sourceCommand(() => expect(settings).toContainText('Default'));
    await sourceCommand(() => expect(settings).toContainText('Bridge emphasis'));
    await sourceCommand(() => expect(settings).toContainText('Shared retained review'));
    await sourceCommand(() => expect(settings).toContainText('All bundles'));
    await sourceCommand(() => expect(settings).not.toContainText('Reference'));
    await sourceCommand(() => expect(settings).not.toContainText('bundleNodeId'));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(settingChangesPanel.id, "setting changes")} show each staged setting before and after`, { keyFrames: [proposalConfigurationDraft, settingChangesPanel] }));
    return { settings };
  });

  await test.step(sections.steps.inspectStagedTrackingChangeRemovalsUntrackPages, async () => {
    const trackingChanges = await sourceCommand(() => sourcing.openAcceptedChangeDetail('4 tracking changes', 'Tracking changes'));
    await sourceCommand(() => expect(settings).toBeHidden());
    const untracked = trackingChanges.getByTestId('tracking-change').filter({ hasText: 'Reference' });
    await sourceCommand(() => expect(untracked).toContainText('Not Tracked'));
    await sourceCommand(() => expect(trackingChanges.getByTestId('tracking-removal')).toHaveCount(0));
    await sourceCommand(() => trackingChanges.getByTestId('tracking-removals-toggle').click());
    await sourceCommand(() => expect(trackingChanges.getByTestId('tracking-removal')).toHaveCount(3));
    await sourceCommand(() => expect(trackingChanges.getByTestId('tracking-removal').first()).toContainText('Not Tracked (removed)'));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(tracking.id, "tracking")} changes show the untracked page and the removals that untrack pages`, { keyFrames: [proposalConfigurationDraft, trackingChangesPanel] }));
  });

  await test.step(sections.steps.inspectPageChangeTray, async () => {
    const pageChanges = await sourceCommand(() => sourcing.openAcceptedChangeDetail(/^\d+ page changes$/, 'Page changes'));
    await sourceCommand(() => expect(pageChanges.getByRole('region', { name: 'Modify', exact: true })).toContainText('Start'));
    await sourceCommand(() => expect(pageChanges.getByRole('region', { name: 'Remove', exact: true })).toContainText('Leaf'));
    await sourceCommand(() => addKeyFrame(sourceReviewWorkspace, pageChangesPanel));
    await sourceCommand(() => sourcing.selectAcceptedPageChange('Leaf'));
    await sourceCommand(() => sourcing.expectSelectedChangeSummary('Leaf', 'Remove'));
    await sourceCommand(() => checkpoint(conceptText`selecting a page change in the ${conceptLink(changesTray.id, "tray")} selects it in the graph`, { keyFrames: [sourceReviewWorkspace] }));
  });

  await test.step(sections.steps.soloUntrackedPages, async () => {
    await sourceCommand(() => filters.enableAndSoloFilter('Untracked'));
    await sourceCommand(() => sourcing.select('Reference'));
    await sourceCommand(() => sourcing.expectNoSelectedSourceChange());
    await sourceCommand(() => expect(sourcing.selectedPage.getByText('Not Tracked', { exact: true })).toBeVisible());
    await sourceCommand(() => expect(sourcing.root.getByRole('checkbox', { name: /Staged decision/ })).toHaveCount(0));
    await sourceCommand(() => checkpoint(conceptText`the ordinary Untracked ${conceptLink(pageChangesFilters.id, "filter")} shows an unchanged page with a staged untrack choice`));
    await sourceCommand(() => sourcing.accept());
    const bundleConfig = new MeadowHomeBundleConfig(testServer.configDir, 'sourcing-review', expect);
    const savedFilters = new MeadowHomeFilters(testServer.configDir, 'sourcing-review');
    expect(bundleConfig.nodeNamed('Bridge').outlinksDepth).toBe(0);
    expect(bundleConfig.findNode({ bundleNodeName: 'Reference' })).toBeUndefined();
    expect(savedFilters.bundleFilterNamed('Bridge emphasis')).toBeDefined();
    expect(savedFilters.globalFilterNamed('Shared retained review')).toBeDefined();
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewAcceptance.id, "acceptance")} applies all settings filters tracking and source changes despite the solo`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['source_graphs/.source-changes.jsonl'], allowedModified: ['source_graphs/sourcing-review-data/Start.md'] }));
});
