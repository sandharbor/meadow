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

const name = linkedScenarioName(conceptText`Retrying a failed ${conceptLink(softwareUpdate.id, "update")} check still requires Download approval`);

const description = linkedScenarioDescription(conceptText`The ${conceptLink(desktopHost.id, 'Desktop Host')} reports that checking for updates failed after offering a release. Opening ${conceptLink(softwareUpdate.id, 'Software Update')} from the application menu offers Try Again for the failed check. Retrying asks the host only to check; a subsequent offer still needs a separate Download approval.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Start Meadow while the ${conceptLink(desktopHost.id, 'Desktop Host')} reports a failed check after offering a release; the title bar shows the failure.` },
  openFailedUpdateDetails: { type: 'test', text: conceptText`Choose Check for Updates in the application menu. ${conceptLink(softwareUpdate.id, 'Software Update')} explains the failure and offers only Try Again.` },
  retryOperation: { type: 'test', text: conceptText`Try Again asks the ${conceptLink(desktopHost.id, 'Desktop Host')} to check again; the new offer still waits for Download approval.` },
});
const areas = scenarioAreas([]);
test(name.name, { annotation: [{ type: 'scenario-id', description: '745712f9-1497-456e-9bd3-5d7bfc9ce836' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  testServer,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const failed: SoftwareUpdateState = {
    phase: 'error',
    failedOperation: 'check',
    currentVersion: '0.5.61',
    version: '0.6.0',
    error: 'Meadow could not check for updates. Check your internet connection and try again.',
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
    await sourceCommand(() => checkpoint(conceptText`The title bar reports that checking for updates failed after offering Meadow 0.6.0; no ${conceptLink(softwareUpdate.id, 'Software Update')} retry has been approved in this session.`));
    return { host, indicator, dialog };
  });

  await test.step(sections.steps.openFailedUpdateDetails, async () => {
    await sourceCommand(() => host.chooseCheckForUpdatesMenuItem());
    await sourceCommand(() => dialog.expectVisible());
    await sourceCommand(() => dialog.expectText('Update Error'));
    await sourceCommand(() => dialog.expectText(/could not check for updates/i));
    await sourceCommand(() => dialog.expectAction('Try Again'));
    await sourceCommand(() => dialog.expectNoAction('Restart to Update'));
    await sourceCommand(() => dialog.expectNoAction('Download'));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "failed check")} is explained and only Try Again is offered`, { keyFrames: [softwareUpdate] }));
  });

  await test.step(sections.steps.retryOperation, async () => {
    await sourceCommand(() => dialog.choose('Try Again'));
    await sourceCommand(() => host.expectApprovals(['check']));
    await sourceCommand(() => host.report({ ...failed, phase: 'available', failedOperation: undefined, error: undefined }));
    await sourceCommand(() => dialog.expectAction('Download'));
    await sourceCommand(() => host.expectApprovals(['check']));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "retried check")} offered Meadow 0.6.0 and waits for Download approval`, { keyFrames: [softwareUpdate] }));
    await sourceCommand(() => dialog.choose('Download'));
    await sourceCommand(() => host.expectApprovals(['check', 'download']));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
