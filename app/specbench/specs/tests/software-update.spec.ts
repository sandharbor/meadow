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

const name = linkedScenarioName(conceptText`A failed ${conceptLink(softwareUpdate.id, "update")} download stays retryable without offering installation`);

const description = linkedScenarioDescription(conceptText`The ${conceptLink(desktopHost.id, 'Desktop Host')} reports that downloading an offered release failed. Opening ${conceptLink(softwareUpdate.id, 'Software Update')} from the application menu explains that Meadow is unchanged and offers Try Again, never Restart to Update. Try Again asks the host to download the release again.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Start Meadow while the ${conceptLink(desktopHost.id, 'Desktop Host')} reports a failed download of an offered release; the title bar shows the failure.` },
  openFailedUpdateDetails: { type: 'test', text: conceptText`Choose Check for Updates in the application menu. ${conceptLink(softwareUpdate.id, 'Software Update')} explains the failure and offers only Try Again.` },
  retryDownload: { type: 'test', text: conceptText`Try Again asks the ${conceptLink(desktopHost.id, 'Desktop Host')} to download the release again, and the dialog follows the reported progress.` },
});
const areas = scenarioAreas([]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '08283c70-2042-4ae9-a2e3-39709b66458c' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  testServer,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const failed: SoftwareUpdateState = {
    phase: 'error',
    failedOperation: 'download',
    currentVersion: '0.5.61',
    version: '0.6.0',
    error: 'The update could not be downloaded. Meadow is unchanged; try again.',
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
    await sourceCommand(() => checkpoint(conceptText`The title bar reports that downloading Meadow 0.6.0 failed; no ${conceptLink(softwareUpdate.id, 'Software Update')} step has been approved.`));
    return { host, indicator, dialog };
  });

  await test.step(sections.steps.openFailedUpdateDetails, async () => {
    await sourceCommand(() => host.chooseCheckForUpdatesMenuItem());
    await sourceCommand(() => dialog.expectVisible());
    await sourceCommand(() => dialog.expectText('Update Error'));
    await sourceCommand(() => dialog.expectText(/could not be downloaded/i));
    await sourceCommand(() => dialog.expectText(/Meadow is unchanged/i));
    await sourceCommand(() => dialog.expectAction('Try Again'));
    await sourceCommand(() => dialog.expectNoAction('Restart to Update'));
    await sourceCommand(() => dialog.expectNoAction('Download'));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "failed download")} is explained, Meadow is unchanged, and only Try Again is offered`, { keyFrames: [softwareUpdate] }));
  });

  await test.step(sections.steps.retryDownload, async () => {
    await sourceCommand(() => dialog.choose('Try Again'));
    await sourceCommand(() => host.expectApprovals(['download']));
    await sourceCommand(() => host.report({ ...failed, phase: 'downloading', error: undefined, percent: 10 }));
    await sourceCommand(() => dialog.expectDownloadProgress(10));
    await sourceCommand(() => indicator.expectLabel('Downloading 10%'));
    await sourceCommand(() => dialog.expectNoAction('Restart to Update'));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "retried download")} is in progress and installation is still not offered`));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
