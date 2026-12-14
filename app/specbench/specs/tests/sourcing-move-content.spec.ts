/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import { test, expect } from '../src/run/test-fixtures.js';
import { BundleEditorPage } from '../src/run/pages/index.js';
import { prepareSourceScenario } from '../../../shared_code/shared_dev/sourceScenario.js';
import { conceptLink, scenarioSections, sourceMove, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewIdentity } from '../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`Sourcing compares edited content for a ${conceptLink(sourceMove.id, "move")} while showing its unchanged leading route once`);

const description = linkedScenarioDescription(conceptText`${conceptLink(sourceMove.id, "Move")} and edit a page at the same time. Review should compare the content and show the
unchanged leading part of its route only once.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`The prepared ${conceptLink(sourceMove.id, "move")} is ready for content review.` },
  compareMovedContent: { type: 'test', text: conceptText`Compare the ${conceptLink(sourceMove.id, "moved")} content.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewIdentity] });
test(name.name, { annotation: [{ type: 'scenario-id', description: '465772d6-3cc4-4f5d-8cc7-081292592343' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, meadowCli, sourceChanges, checkpoint, skipMeadowHomeStateCheck }) => {
  const { move } = await test.step(sections.steps.setup, async () => {
    let command = 0;
    const destination = await sourceCommand(() => prepareSourceScenario(
      args => meadowCli.run(args, { artifactName: `source-setup-${++command}` }),
      'meadow-test-bundle-big', () => sourceChanges.apply('move-and-edit-page'),
    ));
    await sourceCommand(() => page.goto(destination));
    const editor = new BundleEditorPage(page, expect);
    const move = await sourceCommand(() => editor.sourceReview.moveFrom('t024 - markdown links.md'));
    await sourceCommand(() => checkpoint(conceptText`the prepared ${conceptLink(sourceMove.id, "move")} is ready for content review`));
    return { move };
  });

  await test.step(sections.steps.compareMovedContent, async () => {
    await sourceCommand(() => move.expectSingleRoute(['main page.md']));
    await sourceCommand(() => move.compareContent());
    await sourceCommand(() => move.expectContentEdit('This test covers standard markdown link syntax.', 'This updated page demonstrates standard Markdown links after a directory move.'));
    await sourceCommand(() => checkpoint(conceptText`a ${conceptLink(sourceMove.id, "moved")} page with edited content offers an actual diff and one leading route`, { keyFrames: [sourceMove] }));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
