/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { MeadowHomeBundleConfig } from '../../src/run/utils/index.js';
import { test, expect } from '../../src/run/test-fixtures.js';
import { BundleListPage, BundleEditorPage } from '../../src/run/pages/index.js';
import { SourcingWorkspacePage } from '../../src/run/pages/areas/bundle/sourcing/SourcingWorkspacePage.js';
import { Fixture } from '../../src/run/workflows.js';
import { conceptLink, pendingSourceProposal, folderNode, scenarioSections, sourceReviewTrigger, blacklist, sourceReviewWorkspace, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleCuration, bundleSourcing } from '../../../../concepts/index.js';

test.use({ bundleMode: "single-folder" });
test.use({ fixtureHome: Fixture.SourcingReview });

const name = linkedScenarioName(conceptText`Sourcing previews ${conceptLink(folderNode.id, "folder")} ${conceptLink(blacklist.id, "blacklist")} and unblacklist reachability consequences`);

const description = linkedScenarioDescription(conceptText`An ${conceptLink(folderNode.id, "empty folder")} can be excluded immediately with Undo. Excluding Branch also removes two pages
outside its subtree and requires a ${conceptLink(pendingSourceProposal.id, "proposal")}, while Reference retains its independently reached
page. Accept the exclusion, then remove it in curation and review the returning material.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The graph has an ${conceptLink(folderNode.id, "empty folder")} and a branch reaching outside its subtree.` },
  verifyScenarioBlacklistingEmptyFolderChangesOnly: { type: 'test', text: conceptText`Check that ${conceptLink(blacklist.id, "blacklisting")} the empty folder changes only that folder and offers Undo.` },
});
const areas = scenarioAreas([bundleCuration, bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'c18a4909-4dec-4cd5-8755-beee93dceaa2' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const { editor, sourcing, configuration, original } = await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    const editor = new BundleEditorPage(page, expect);
    const sourcing = new SourcingWorkspacePage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('sourcing-folders'));
    await sourceCommand(() => editor.waitForLoad('sourcing-folders'));
    await sourceCommand(() => editor.switchToListView());

    const configuration = () => ({ nodes: new MeadowHomeBundleConfig(testServer.configDir, "sourcing-folders", expect).readNodes() });
    const original = configuration();
    await sourceCommand(() => checkpoint(conceptText`the graph has an ${conceptLink(folderNode.id, "empty folder")} and a branch reaching outside its subtree`));
    return { editor, sourcing, configuration, original };
  });

  await test.step(sections.steps.verifyScenarioBlacklistingEmptyFolderChangesOnly, async () => {
    await sourceCommand(() => editor.rightClickListViewRowByNodeKey('folder:Routes/Empty'));
    await sourceCommand(() => page.getByRole('button', { name: 'Blacklist', exact: true }).click());
    const undo = page.getByRole('button', { name: 'Undo blacklist change', exact: true });
    await sourceCommand(() => expect(undo).toBeVisible());
    await sourceCommand(() => expect(sourcing.root).toBeHidden());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(blacklist.id, "blacklisting")} the empty folder changes only that folder and offers Undo`));
    await sourceCommand(() => undo.click());
    await sourceCommand(() => expect(undo).toBeHidden());
    expect(configuration()).toEqual(original);

    await sourceCommand(() => editor.rightClickListViewRowByNodeKey('folder:Routes/Branch'));
    await sourceCommand(() => page.getByRole('button', { name: 'Blacklist', exact: true }).click());
    await sourceCommand(() => expect(sourcing.root).toBeVisible());
    expect(configuration()).toEqual(original);
    await sourceCommand(() => sourcing.select('Outside'));
    await sourceCommand(() => expect(sourcing.changeKind).toHaveText('Remove'));
    await sourceCommand(() => sourcing.expectSelectedRemovalReason('Not reachable'));
    await sourceCommand(() => sourcing.select('Retained'));
    await sourceCommand(() => sourcing.expectSelectedRoute(['Routes', 'Reference', 'Retained']));
    await sourceCommand(() => sourcing.expectNoSelectedSourceChange());
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(folderNode.id, "folder")} exclusion previews departures outside its subtree and the independent route`, { keyFrames: [sourceReviewWorkspace] }));
    await sourceCommand(() => sourcing.accept());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNameNotPresent('Outside'));
    await sourceCommand(() => editor.expectListViewRowByExactNameNotPresent('Departing'));
    expect(configuration().nodes.some((node: { bundleNodeName: string }) => node.bundleNodeName === 'Departing')).toBe(false);

    await sourceCommand(() => editor.rightClickListViewRowByNodeKey('folder:Routes/Branch'));
    await sourceCommand(() => page.getByRole('button', { name: 'Remove from Blacklist', exact: true }).click());
    await sourceCommand(() => expect(sourcing.root).toBeVisible());
    await sourceCommand(() => sourcing.select('Outside'));
    await sourceCommand(() => expect(sourcing.changeKind).toHaveText('Add'));
    await sourceCommand(() => checkpoint(conceptText`unblacklisting the ${conceptLink(folderNode.id, "folder")} stages the returning pages as a proposed expansion`));
    await sourceCommand(() => sourcing.accept());
    await sourceCommand(() => editor.switchToListView());
    await sourceCommand(() => editor.expectListViewRowByExactNamePresent('Outside'));
    await sourceCommand(() => checkpoint(conceptText`accepted expansion includes the outside pages with fresh ${conceptLink(bundleCuration.id, "curation")} settings`));
  });

  await sourceCommand(() => assertMeadowHomeState({ allowedUntracked: ['bundles/sourcing-folders/raw/folder_scope_snapshot.json'] }));
});
