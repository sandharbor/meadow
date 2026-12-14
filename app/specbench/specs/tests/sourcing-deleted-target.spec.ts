/* Copyright 2026 Sand Harbor Software, LLC. Licensed under the Apache License, Version 2.0. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../src/run/test-fixtures.js';
import { prepareSourceScenario } from '../../../shared_code/shared_dev/sourceScenario.js';
import { BundleEditorPage } from '../src/run/pages/index.js';
import { conceptLink, sourceReviewAcceptance, scenarioSections, orphan, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas, bundleSourcing, sourceReviewWorkspace } from '../../../concepts/index.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`Sourcing explains a surviving section link to a ${conceptLink(orphan.id, "deleted file")} with file pills and an optional previous route`);

const description = linkedScenarioDescription(conceptText`Delete a file while leaving a section link that points to it. Review should identify the
${conceptLink(orphan.id, "missing file")} and optionally show the previously accepted route.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Open ${conceptLink(sourceReviewWorkspace.id, "source review")} from the CLI for the prepared deletion.` },
  verifyScenarioPreparedDeletionOpensDirectlyIn: { type: 'test', text: conceptText`Check that the prepared deletion opens directly in ${conceptLink(sourceReviewWorkspace.id, "source review")}.` },
  inspectMissingTarget: { type: 'test', text: conceptText`Inspect the ${conceptLink(orphan.id, "missing target")}.` },
  showPreviousRoute: { type: 'test', text: conceptText`Show the ${conceptLink(orphan.id, "previous route")}.` },
  acceptSourceUpdate: { type: 'test', text: conceptText`${conceptLink(sourceReviewAcceptance.id, "Accept the source update")}.` },
});
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [{ type: 'scenario-id', description: 'b6e58804-dcbc-44fa-9777-326aa3855648' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand, page, meadowCli, sourceChanges, checkpoint, addKeyFrame, skipMeadowHomeStateCheck }) => {

  let command = 0;
  const destination = await sourceCommand(() => prepareSourceScenario(
    args => meadowCli.run(args, { artifactName: `source-setup-${++command}` }),
    'meadow-test-bundle-big', () => sourceChanges.apply('delete-linked-section'),
  ));
  const navigationMutations: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && /\/sourcing\/(scan|accept)$/.test(request.url())) navigationMutations.push(request.url());
  });
  // Stand in for the browser: the opener hands over the launch URL, which
  // this page then opens, so the command can report the place it reached.
  const handoff = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-open-'));
  const opener = path.join(handoff, 'open.sh');
  const launched = path.join(handoff, 'launched-url');
  // e2e-allow-raw-data: Install a scenario-only URL opener that records the external handoff.
  fs.writeFileSync(opener, `#!/bin/sh\nprintf '%s' "$1" > ${JSON.stringify(launched)}\n`, { mode: 0o755 });
  const previousOpener = process.env.MEADOW_BROWSER_OPEN_EXECUTABLE;
  let opened: { url: string; requested: string; reached: string | null };

  try {
    await test.step(sections.steps.setup, async () => {
      process.env.MEADOW_BROWSER_OPEN_EXECUTABLE = opener;
      const command = meadowCli.runJson<{ url: string; requested: string; reached: string | null }>(
        ['bundle', 'open', 'meadow-test-bundle-big', '--surface', 'source-review'],
        { artifactName: 'open-source-review' },
      );
      await sourceCommand(() => expect.poll(() => fs.existsSync(launched), { timeout: 30_000 }).toBe(true));
      // e2e-allow-raw-data: Read the URL captured by the scenario-only external opener.
      await sourceCommand(() => page.goto(fs.readFileSync(launched, 'utf8')));
      opened = await sourceCommand(() => command);
    });
  } finally {
    if (previousOpener === undefined) delete process.env.MEADOW_BROWSER_OPEN_EXECUTABLE;
    else process.env.MEADOW_BROWSER_OPEN_EXECUTABLE = previousOpener;
    fs.rmSync(handoff, { recursive: true, force: true });
  }

  const { editor, review } = await test.step(sections.steps.verifyScenarioPreparedDeletionOpensDirectlyIn, async () => {
    expect(new URL(opened.url).pathname + new URL(opened.url).search).toBe(destination);
    expect(opened.reached).toBe(destination.replace('?surface=', '?editorMode=sourcing&surface='));
    const editor = new BundleEditorPage(page, expect);
    const review = editor.sourceReview;
    await sourceCommand(() => expect(page.getByTestId('sourcing-workspace')).toBeVisible());
    await sourceCommand(() => editor.expectSourceOrphanCount(1));
    await sourceCommand(() => checkpoint(conceptText`the prepared deletion opens directly in ${conceptLink(sourceReviewWorkspace.id, "source review")}`));
    return { editor, review };
  });

  await test.step(sections.steps.inspectMissingTarget, async () => {
    const orphans = await sourceCommand(() => review.reviewOrphans());
    const title = 't003 ---- page with section to link to';
    await sourceCommand(() => orphans.expectSummaryCount(1));
    await sourceCommand(() => orphans.expectCollapsedFile(title));
    await sourceCommand(() => addKeyFrame(orphan));
    await sourceCommand(() => orphans.toggleExplanationWithKeyboard(title));
    await sourceCommand(() => orphans.toggleExplanationWithKeyboard(title));
    await sourceCommand(() => orphans.expectCollapsedFile(title));
    await sourceCommand(() => orphans.showExplanation(title));
    await sourceCommand(() => orphans.expectMissingLinkedFile(title, 't003 - link to section.md', `${title}.md`));
    await sourceCommand(() => addKeyFrame(orphan));
    expect(navigationMutations).toEqual([]);
    await sourceCommand(() => checkpoint(conceptText`a surviving section link explains the ${conceptLink(orphan.id, "missing file")} without showing the full route`));
  });

  await test.step(sections.steps.showPreviousRoute, async () => {
    await sourceCommand(() => review.expectSelectedRoute(['main page']));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(orphan.id, "previous route")} is available when requested`, { keyFrames: [orphan] }));
  });

  await test.step(sections.steps.acceptSourceUpdate, async () => {
    await sourceCommand(() => review.accept());
    await sourceCommand(() => editor.expectSourceOrphanCount(0));
    await sourceCommand(() => checkpoint(conceptText`${conceptLink(sourceReviewAcceptance.id, "acceptance")} removes the deleted target configuration`));
  });

  await sourceCommand(() => skipMeadowHomeStateCheck());
});
