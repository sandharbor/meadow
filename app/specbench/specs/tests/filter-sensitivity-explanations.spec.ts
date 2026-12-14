/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { BundleEditorPage, FilterPanelComponent, SelectedPageDetailComponent } from '../src/run/pages/index.js';
import { Workflows } from '../src/run/workflows.js';
import { conceptLink, sensitive as sensitiveConcept, scenarioSections, filters, filterSensitivity, sourceSensitivity, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration } from '../../../concepts/index.js';
import { bigBundle } from '../src/bundle-docs/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`Node hovers and the Sensitive badge explain matching ${conceptLink(filters.id, "filters")} without requiring a highlight`);
const description = linkedScenarioDescription(conceptText`Create sensitivity-only ${conceptLink(filters.id, "filters")} in Big. Graph and list node hovers name the matching
filter and its + sensitive action without a color marker. The selected node explains one or several
sensitivity filters, while a ${conceptLink(sourceSensitivity.id, "source-sensitive")} node explains its meadow-sensitive marking.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Big is ready to explain ${conceptLink(sensitiveConcept.id, "sensitivity")}.` },
  applySensitivityOnlyFilterInspectMatchingGraph: { type: 'test', text: conceptText`Apply a sensitivity-only ${conceptLink(filters.id, "filter")} and inspect a matching graph node.` },
  explainSameMatchInListSelectedNode: { type: 'test', text: conceptText`Explain the same match in the list and the selected node's ${conceptLink(sensitiveConcept.id, "Sensitive")} badge.` },
  inspectReasonForSelectedNodeSSensitivity: { type: 'test', text: conceptText`Inspect the reason for the selected node's ${conceptLink(sensitiveConcept.id, "sensitivity")}.` },
  addSecondSensitivityFilterShowBothCauses: { type: 'test', text: conceptText`Add a second sensitivity ${conceptLink(filters.id, "filter")} and show both causes.` },
  inspectNodeWhoseSensitivityDeclaredInSource: { type: 'test', text: conceptText`Inspect a node whose ${conceptLink(sensitiveConcept.id, "sensitivity")} is declared in its source.` },
});
const areas = scenarioAreas([bundleCuration], { subAreas: [filters] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'aeea6748-a5bc-41e3-99eb-c17ba3fd8ab8' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, checkpoint, skipMeadowHomeStateCheck }) => {
  const { editor, filterPanel, detail, nodeKey } = await test.step(sections.steps.setup, async () => {
    const editor = new BundleEditorPage(page, expect);
    const filterPanel = new FilterPanelComponent(page, expect);
    const detail = new SelectedPageDetailComponent(editor.getSelectedPageRoot(), expect);
    const nodeKey = 'file:t013 ---- inlinks_depth - branch 2 - depth 1.md';
    await sourceCommand(() => new Workflows(page, expect).navigateToBigBundle());
    await sourceCommand(() => editor.waitForSourceCheck());
    await sourceCommand(() => checkpoint(conceptText`Big is ready to explain ${conceptLink(sensitiveConcept.id, "sensitivity")}`));
    return { editor, filterPanel, detail, nodeKey };
  });

  await test.step(sections.steps.applySensitivityOnlyFilterInspectMatchingGraph, async () => {
    await sourceCommand(() => filterPanel.clickAddCustomFilter());
    await sourceCommand(() => filterPanel.fillAndSaveCustomFilter({ name: 'Private inlinks', field: 'title', matchType: 'substring', value: 'inlink', markSensitive: true }));
    await sourceCommand(() => editor.sourceReview.expectSensitivityReviewReady());
    await sourceCommand(() => editor.sourceReview.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
    await sourceCommand(() => editor.sourceReview.close());
    await sourceCommand(() => filterPanel.enableAndSoloFilter('Private inlinks'));
    await sourceCommand(() => filterPanel.scrollFilterIntoView('Private inlinks'));
    await sourceCommand(() => editor.hoverGraphNode(nodeKey));
    await sourceCommand(() => editor.expectNodeHoverFilter('Private inlinks', { sensitive: true, colored: false }));
    await sourceCommand(() => checkpoint(conceptText`the graph hover names the sensitivity ${conceptLink(filters.id, "filter")} without a color marker`, { keyFrames: [filters, filterSensitivity] }));
  });

  await test.step(sections.steps.explainSameMatchInListSelectedNode, async () => {
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.hoverListNodeGlyph(nodeKey));
    await sourceCommand(() => editor.expectNodeHoverFilter('Private inlinks', { sensitive: true, colored: false }));
    await sourceCommand(() => checkpoint(conceptText`the list hover also shows the ${conceptLink(sensitiveConcept.id, "sensitivity")} action without a color marker`, { keyFrames: [filters] }));
  });

  await test.step(sections.steps.inspectReasonForSelectedNodeSSensitivity, async () => {
    await sourceCommand(() => editor.clickListViewRowByNodeKey(nodeKey));
    await sourceCommand(() => detail.hoverSensitivityExplanation(['Marked sensitive by this enabled filter:', 'Private inlinks']));
    await sourceCommand(() => checkpoint(conceptText`the selected node names its sensitivity ${conceptLink(filters.id, "filter")}`, { keyFrames: [filterSensitivity] }));
  });

  await test.step(sections.steps.addSecondSensitivityFilterShowBothCauses, async () => {
    await sourceCommand(() => filterPanel.clickAddCustomFilter());
    await sourceCommand(() => filterPanel.fillAndSaveCustomFilter({ name: 'Private branches', field: 'title', matchType: 'substring', value: 'branch', markSensitive: true }));
    await sourceCommand(() => editor.sourceReview.expectSensitivityReviewReady());
    await sourceCommand(() => editor.sourceReview.sensitivityReview.getByRole('button', { name: 'Close', exact: true }).click());
    await sourceCommand(() => editor.sourceReview.close());
    await sourceCommand(() => detail.hoverSensitivityExplanation(['Marked sensitive by these enabled filters:', 'Private inlinks', 'Private branches']));
    await sourceCommand(() => checkpoint(conceptText`the selected node lists both ${conceptLink(filters.id, "filters")} supplying sensitivity`, { keyFrames: [filterSensitivity] }));
  });

  await test.step(sections.steps.inspectNodeWhoseSensitivityDeclaredInSource, async () => {
    await sourceCommand(() => filterPanel.clickSoloOnFilter('Private inlinks'));
    await sourceCommand(() => editor.clickSelectNone());
    await sourceCommand(() => editor.clickListViewRowByNodeKey('file:t004 ---- sensitive page.md'));
    await sourceCommand(() => detail.hoverSensitivityExplanation(['meadow-sensitive is marked in the source.']));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(sourceSensitivity.id, "source-sensitive")} node explains its source marking`, { keyFrames: [sourceSensitivity] }));
  });

  void bigBundle;
  await sourceCommand(() => skipMeadowHomeStateCheck());
});
