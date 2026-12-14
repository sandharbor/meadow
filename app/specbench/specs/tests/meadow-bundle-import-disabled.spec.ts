/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import path from 'node:path';
import { test, expect } from '../src/run/test-fixtures.js';
import { Fixture } from '../src/run/workflows.js';
import { BundleListPage, CreateAndEditBundleModal } from '../src/run/pages/index.js';
import {
  scenarioSections, meadowBundleStart, bundleSource, conceptText, conceptLink,
  linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundles, bundleSourcing, sourceSetupNew,
} from '../../../concepts/index.js';

test.use({ featureFlags: { meadowBundleImport: false } });
test.use({ bundleMode: 'mixed-starts' });
test.use({ fixtureHome: Fixture.MultiSource });

const name = linkedScenarioName(conceptText`With import off, ${conceptLink(sourceSetupNew.id, "bundle creation")} offers only ${conceptLink(bundleSource.id, "local sources")}`);
const description = linkedScenarioDescription(conceptText`Turning off ${conceptLink(meadowBundleStart.id, 'Meadow Bundle')} import removes both ways to start from a published bundle. Multiple sources still accepts a local directory.`);
const sections = scenarioSections({
  checkStarts: { type: 'test', text: conceptText`Open ${conceptLink(sourceSetupNew.id, 'Source Setup - New')} and check that the choices are a page, folders, and multiple sources.` },
  checkSources: { type: 'test', text: conceptText`Choose Multiple sources and add a local ${conceptLink(bundleSource.id, 'Source')}. The form offers no way to add a Meadow bundle.` },
});
const areas = scenarioAreas([bundles, bundleSourcing], { subAreas: [sourceSetupNew] });

test(name.name, { annotation: [
  { type: 'scenario-id', description: '446c7b8c-cd1d-471d-9e51-837a4341722f' },
  name.annotation, description.annotation, areas.annotation, sections.annotation,
] }, async ({ sourceCommand, page, testServer, checkpoint, assertMeadowHomeState }) => {
  const { create } = await test.step(sections.steps.checkStarts, async () => {
    const list = new BundleListPage(page, expect);
    const create = new CreateAndEditBundleModal(page, expect);
    await sourceCommand(() => list.goto());
    await sourceCommand(() => list.clickCreateNewBundle());
    await sourceCommand(() => create.expectLocalEntryStrategiesOnly());
    await sourceCommand(() => checkpoint(conceptText`the three ${conceptLink(sourceSetupNew.id, "local creation choices")} are available`, { keyFrames: [sourceSetupNew] }));
    return { create };
  });

  await test.step(sections.steps.checkSources, async () => {
    await sourceCommand(() => create.chooseEntryStrategy('Multiple sources'));
    await sourceCommand(() => create.expectLocalSourcesOnly());
    await sourceCommand(() => create.addLocalSource(1, 'notebook', path.join(testServer.sourceGraphsDir, 'field-notebook')));
    await sourceCommand(() => create.expectSourceName(1, 'notebook'));
    await sourceCommand(() => create.expectLocalSourcesOnly());
    await sourceCommand(() => checkpoint(conceptText`a ${conceptLink(bundleSource.id, "local source")} is named and no bundle import control appears`, { keyFrames: [bundleSource] }));
  });
  await sourceCommand(() => assertMeadowHomeState());
});
