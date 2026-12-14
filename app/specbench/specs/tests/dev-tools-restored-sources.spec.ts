/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AcceptedSourcingState, SourceGraphFiles } from '../src/run/utils/index.js';
import { test, expect } from '../src/run/test-fixtures.js';
import { startDevTools } from '../src/run/devTools.js';
import { BundleListPage, BundleEditorPage } from '../src/run/pages/index.js';
import { SourcesControl } from '../src/run/pages/areas/bundle/sourcing/SourcesControl.js';
import { conceptLink, sourceSnapshot, sourceChange, folderNode, collectionNode, scenarioSections, checkpoint as checkpointConcept, bundleSource, startingSelection, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace, sourceSetupEdit } from '../../../concepts/index.js';
import { getRuntimePaths } from '../../../runtime/supervisor/src/runtimePaths.js';
import { readRuntimeSessionDescriptor } from '../../../runtime/supervisor/src/sessionDescriptor.js';
import { postRuntimeControl, waitForRuntimeHomeRelease } from '../../../runtime/supervisor/src/runtimeClient.js';

test.use({ bundleMode: 'mixed-starts' });
test.use({ fixtureHome: 'home_fixture_multi_source', executionSurfaces: ['dev-tools', 'browser'] });

const name = linkedScenarioName(conceptText`Dev Tools restores accepted ${conceptLink(bundleSource.id, "multi-source")} starts without inventing source changes`);

const description = linkedScenarioDescription(conceptText`Restore an accepted page-and-folder collection into a new Dev Tools home.
Refreshing the relocated sources must leave the accepted snapshot alone;
a real edit after restoration must still produce a readable ${conceptLink(sourceReviewWorkspace.id, "source review")}.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Accept a folder alongside the existing ${conceptLink(startingSelection.id, "page start")}, then capture it.` },
  openCheckpointIntoOwnDevToolsHome: { type: 'test', text: conceptText`Open the ${conceptLink(checkpointConcept.id, "checkpoint")} into its own Dev Tools home and launch the web app.` },
  verifyScenarioRestoredCollectionHasNoPhantom: { type: 'test', text: conceptText`Check that the restored collection has no phantom changes after ${conceptLink(sourceSnapshot.id, "refreshing")} sources.` },
  realChangeInForkStillDiscoveredExplained: { type: 'test', text: conceptText`A real change in the ${conceptLink(checkpointConcept.id, "fork")} is still discovered and explained.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceSetupEdit, sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '2e2a6687-4377-4afb-bcfd-496e131dce69' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, artifactDir, checkpoint, skipMeadowHomeStateCheck }, testInfo) => {
  await test.step(sections.steps.setup, async () => {
    const list = new BundleListPage(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickBundle('multi-source-page'));
    const editor = new BundleEditorPage(page, expect);
    await sourceCommand(() => editor.waitForLoad('multi-source-page'));
    await sourceCommand(() => editor.waitForSourceCheck());
    const sources = new SourcesControl(page, expect);
    await sourceCommand(() => sources.open());
    await sourceCommand(() => sources.editStartingSelections());
    await sourceCommand(() => sources.addStartingSelection());
    await sourceCommand(() => sources.setStartingSelection(2, 'research', 'folder', 'Same'));
    await sourceCommand(() => sources.saveWithoutMaterialChanges());
    await sourceCommand(() => checkpoint(conceptText`the accepted ${conceptLink(collectionNode.id, "collection")} retains the original page and adds the ${conceptLink(folderNode.id, "folder start")}`));
  });

  const { devHomes, devTools } = await test.step(sections.steps.openCheckpointIntoOwnDevToolsHome, async () => {
    const devHomes = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-restored-sources-'));
    const devTools = await sourceCommand(() => startDevTools(expect, {
      MEADOW_HOME_DIRECTORY_OVERRIDE: path.join(devHomes, 'normal-home'),
      MEADOW_DEV_HOMES_DIRECTORY: devHomes,
      MEADOW_E2E_RUNS_DIRECTORY: path.dirname(path.dirname(artifactDir)),
    }));
    return { devHomes, devTools };
  });

  let forkHome = '';

  try {
    const { forkEditor, refresh } = await test.step(sections.steps.verifyScenarioRestoredCollectionHasNoPhantom, async () => {
      const opened = await sourceCommand(() => fetch(`${devTools.serverUrl}/api/saved-states/open`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: { kind: 'checkpoint', runId: path.basename(path.dirname(artifactDir)),
          scenario: path.basename(artifactDir), checkpoint: 1 }, serviceTarget: 'local', launch: 'browser', targetPath: '/bundle/multi-source-page' }),
      }));
      expect(opened.ok).toBe(true);
      const { state, destination } = await sourceCommand(() => opened.json()) as { state: { homeDirectory: string }; destination: string };
      forkHome = state.homeDirectory;

      const acceptedId = new AcceptedSourcingState(forkHome, 'multi-source-page').current.acceptedId;
      await sourceCommand(() => page.goto(destination));
      const forkEditor = new BundleEditorPage(page, expect);
      await sourceCommand(() => forkEditor.waitForLoad('multi-source-page'));
      await sourceCommand(() => forkEditor.waitForSourceCheck());
      const refresh = () => Promise.all([
        page.waitForResponse(response => response.url().includes('/sourcing/scan') && response.request().method() === 'POST' && response.ok()),
        page.getByTestId('sourcing-status').getByRole('button', { name: 'Refresh sources', exact: true }).click(),
      ]);
      await sourceCommand(() => refresh());
      await sourceCommand(() => expect(page.getByTestId('sourcing-status').getByRole('button', { name: /source changes.*Review/i })).toHaveCount(0));
      expect(new AcceptedSourcingState(forkHome, 'multi-source-page').current).toMatchObject({ acceptedId });
      expect(new AcceptedSourcingState(forkHome, 'multi-source-page').current.candidateId).toBeUndefined();
      await sourceCommand(() => checkpoint(conceptText`the restored collection has no phantom changes after ${conceptLink(sourceSnapshot.id, "refreshing")} sources`, { keyFrames: [checkpointConcept, startingSelection] }));
      return { forkEditor, refresh };
    });

    await test.step(sections.steps.realChangeInForkStillDiscoveredExplained, async () => {
      new SourceGraphFiles(path.join(forkHome, 'source_graphs')).append('multi-source/notes/Overview.md', '\nA real edit after restoring the checkpoint.\n');
      await sourceCommand(() => refresh());
      await sourceCommand(() => forkEditor.sourceReview.open());
      await sourceCommand(() => forkEditor.sourceReview.expectModified('_mw_sources/source000001/Overview.md'));
      await sourceCommand(() => checkpoint(conceptText`the restored collection reviews a real ${conceptLink(sourceChange.id, "source edit")}`, { keyFrames: [bundleSource] }));
    });
  } finally {
    await sourceCommand(() => page.goto('about:blank').catch(() => undefined));
    await sourceCommand(() => devTools.stop());
    if (forkHome) {
      const descriptorPath = getRuntimePaths(forkHome).sessionDescriptor;
      if (fs.existsSync(descriptorPath)) {
        const descriptor = readRuntimeSessionDescriptor(descriptorPath);
        await sourceCommand(() => postRuntimeControl(descriptor, '/shutdown', { force: true }));
        await sourceCommand(() => waitForRuntimeHomeRelease(descriptor));
      }
    }
    await sourceCommand(() => testInfo.attach('dev-tools-processes.log', { body: devTools.logs(), contentType: 'text/plain' }));
    fs.rmSync(devHomes, { recursive: true, force: true });
  }

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
