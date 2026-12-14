/*
Copyright 2026 Sand Harbor Software, LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import type { StartupFailureDiagnostic } from '../../../contracts/types/shared/app-shell/startupRecovery.js';
import { renderStartupRecoveryHtml } from '../../../shared_code/utils/startupRecoveryHtml.js';
import { conceptLink, runtimeService, scenarioSections, callout, startupRecovery, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas } from '../../../concepts/index.js';
import { expect, test } from '../src/run/test-fixtures.js';

test.use({ fixtureHome: 'home_fixture_minimal' });
test.use({ bundleMode: 'single-file' });

const commonDiagnostic: Omit<StartupFailureDiagnostic, 'category' | 'title' | 'summary'> = {
  schemaVersion: 1,
  selectedHomePath: '/Users/example/Meadow Home',
  bootstrapPath: '/Users/example/.config/meadow/bootstrap_config.yaml',
  relevantPath: null,
  appVersion: '0.5.41',
  supportedHomeFormatMinimum: 0,
  supportedHomeFormatMaximum: 1,
  lastSuccessfulMigration: null,
  checkpointId: null,
  checkpointPath: null,
  checkpointAvailable: false,
};

const name = linkedScenarioName(conceptText`Known Runtime blockers explain the active session and offer direct ${conceptLink(startupRecovery.id, "recovery")}`);

const description = linkedScenarioDescription(conceptText`Start with known Runtime session blockers. The ${conceptLink(startupRecovery.id, "recovery")} screen should explain the active
session and offer the appropriate direct recovery action.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Browser session blocks a ${conceptLink(runtimeService.id, "Runtime")} handoff.` },
  checkRunningOperationBlocker: { type: 'test', text: conceptText`Check a ${conceptLink(startupRecovery.id, "running-operation blocker")}.` },
  checkDelayedOwnershipRelease: { type: 'test', text: conceptText`Check ${conceptLink(startupRecovery.id, "delayed ownership release")}.` },
});
const areas = scenarioAreas([]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '02011ac3-f228-454b-8be1-3bb2acbbf912' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { show } = await test.step(sections.steps.setup, async () => {
    const show = async (diagnostic: StartupFailureDiagnostic): Promise<void> => {
      await page.setContent(renderStartupRecoveryHtml(diagnostic));
      await expect(page.getByRole('banner').getByText('Meadow', { exact: true })).toBeVisible();
      await expect(page.getByText('Your Home is safe.', { exact: false })).toBeVisible();
    };

    await sourceCommand(() => show({
      ...commonDiagnostic,
      category: 'runtime-busy',
      title: 'Meadow is already open in your browser',
      summary: 'The browser session is keeping another copy of Meadow active. You can move this Home into the app now.',
      runtimeBlocker: {
        instanceId: 'runtime-a',
        supervisorPid: 123,
        appVersion: '0.5.40',
        startedAt: '2026-09-01T12:00:00.000Z',
        clientLeases: 1,
        browserSessions: 1,
        operationLeases: 0,
        sessionAvailable: true,
      },
    }));
    await sourceCommand(() => expect(page.getByText('Browser session', { exact: true })).toBeVisible());
    await sourceCommand(() => expect(page.getByText('Meadow 0.5.40 · 1 browser window')).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Open here instead' })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Return to browser' })).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`browser session blocks a ${conceptLink(runtimeService.id, "Runtime")} handoff`, { keyFrames: [startupRecovery, callout] }));
    return { show };
  });

  await test.step(sections.steps.checkRunningOperationBlocker, async () => {
    await sourceCommand(() => show({
      ...commonDiagnostic,
      category: 'runtime-busy',
      title: 'Meadow is finishing work in another session',
      summary: 'Another Meadow session is running a background operation. Meadow paused so two copies cannot change this Home at once.',
      runtimeBlocker: {
        instanceId: 'runtime-b',
        supervisorPid: 456,
        appVersion: '0.5.40',
        startedAt: '2026-09-01T12:00:00.000Z',
        clientLeases: 1,
        browserSessions: 0,
        operationLeases: 1,
        sessionAvailable: true,
      },
    }));
    await sourceCommand(() => expect(page.getByText('Background operation', { exact: true })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Try again' })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Stop other session and open here' })).toBeVisible());
    await sourceCommand(() => checkpoint(conceptText`active operation blocks a ${conceptLink(runtimeService.id, "Runtime")} handoff`, { keyFrames: [startupRecovery, callout] }));
  });

  await test.step(sections.steps.checkDelayedOwnershipRelease, async () => {
    await sourceCommand(() => show({
      ...commonDiagnostic,
      category: 'runtime-unavailable',
      title: 'A previous Meadow session is still closing',
      summary: 'That session still has exclusive access to this Home, but Meadow can no longer reconnect to it. Meadow will wait rather than opening a second copy.',
      runtimeBlocker: {
        instanceId: 'runtime-c',
        supervisorPid: 789,
        appVersion: null,
        startedAt: null,
        clientLeases: 0,
        browserSessions: 0,
        operationLeases: 0,
        sessionAvailable: false,
      },
    }));
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Try again' })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Open here instead' })).toHaveCount(0));
    await sourceCommand(() => checkpoint(conceptText`previous ${conceptLink(runtimeService.id, "Runtime")} is still releasing Home ownership`, { keyFrames: [startupRecovery, callout] }));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
