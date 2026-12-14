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

import { scenarioSections, softwareUpdate, desktopHost, conceptText, conceptLink, linkedScenarioName, linkedScenarioDescription, scenarioAreas } from '../../../concepts/index.js';
import { DesktopUpdateHost, SoftwareUpdateDialog, SoftwareUpdateIndicator, type SoftwareUpdateState } from '../src/run/pages/index.js';
import { expect, test } from '../src/run/test-fixtures.js';

test.use({ bundleMode: 'single-file' });

const name = linkedScenarioName(conceptText`Retrying installation requires explicit Restart to ${conceptLink(softwareUpdate.id, "Update")} approval`);

const description = linkedScenarioDescription(conceptText`The ${conceptLink(desktopHost.id, 'Desktop Host')} reports that installing a downloaded release failed. Opening ${conceptLink(softwareUpdate.id, 'Software Update')} from the application menu explains the installation failure and requires another explicit Restart to Update approval, without downloading again.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Start Meadow while the ${conceptLink(desktopHost.id, 'Desktop Host')} reports a failed installation of a downloaded release; the title bar shows the failure.` },
  openFailedUpdateDetails: { type: 'test', text: conceptText`Choose Check for Updates in the application menu. ${conceptLink(softwareUpdate.id, 'Software Update')} explains the failure and offers Restart to Update.` },
  retryOperation: { type: 'test', text: conceptText`Restart to Update asks the ${conceptLink(desktopHost.id, 'Desktop Host')} to retry installation, without another download.` },
});
const areas = scenarioAreas([]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'a32cfe55-c0e1-4010-9a95-d973c002ebaf' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  testServer,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const failed: SoftwareUpdateState = {
    phase: 'error',
    failedOperation: 'install',
    currentVersion: '0.5.61',
    version: '0.6.0',
    error: 'The update could not be installed. Meadow is unchanged; try again.',
  };

  const { host, indicator, dialog } = await test.step(sections.steps.setup, async () => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const host = new DesktopUpdateHost(page, expect);
    const indicator = new SoftwareUpdateIndicator(page, expect);
    const dialog = new SoftwareUpdateDialog(page, expect);
    await sourceCommand(() => host.install(testServer.getBackendConnectionForRendererTest(), failed));
    await sourceCommand(() => page.goto('/'));
    await sourceCommand(() => host.expectStateSubscribed());
    await sourceCommand(() => indicator.expectLabel('Update failed'));
    expect(pageErrors).toEqual([]);
    await sourceCommand(() => checkpoint(conceptText`The title bar reports that installing Meadow 0.6.0 failed; no ${conceptLink(softwareUpdate.id, 'Software Update')} retry has been approved in this session.`));
    return { host, indicator, dialog };
  });

  await test.step(sections.steps.openFailedUpdateDetails, async () => {
    await sourceCommand(() => host.chooseCheckForUpdatesMenuItem());
    await sourceCommand(() => dialog.expectVisible());
    await sourceCommand(() => dialog.expectText('Update Error'));
    await sourceCommand(() => dialog.expectText(/could not be installed/i));
    await sourceCommand(() => dialog.expectText(/Meadow is unchanged/i));
    await sourceCommand(() => dialog.expectAction('Restart to Update'));
    await sourceCommand(() => dialog.expectNoAction('Try Again'));
    await sourceCommand(() => dialog.expectNoAction('Download'));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "failed installation")} is explained and a fresh restart approval is required`, { keyFrames: [softwareUpdate] }));
  });

  await test.step(sections.steps.retryOperation, async () => {
    await sourceCommand(() => dialog.choose('Restart to Update'));
    await sourceCommand(() => host.expectApprovals(['install']));
    await sourceCommand(() => host.report({ ...failed, phase: 'installing', failedOperation: undefined, error: undefined }));
    await sourceCommand(() => dialog.expectText('Restarting to install Meadow 0.6.0...'));
    await sourceCommand(() => indicator.expectLabel('Restarting…'));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "installation retry")} was explicitly approved and no new download was requested`));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
