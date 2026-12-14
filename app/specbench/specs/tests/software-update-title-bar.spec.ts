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

const name = linkedScenarioName(conceptText`The title-bar ${conceptLink(softwareUpdate.id, "update")} indicator downloads and restarts only after each approval`);

const description = linkedScenarioDescription(conceptText`When the ${conceptLink(desktopHost.id, 'Desktop Host')} finds a newer release, the title bar offers it without downloading it. The indicator opens ${conceptLink(softwareUpdate.id, 'Software Update')}, where Download and then Restart to Update are separate approvals; the indicator follows the download and the restart.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Start Meadow while the ${conceptLink(desktopHost.id, 'Desktop Host')} has found no newer release, so the title bar shows no update indicator.` },
  offerUpdate: { type: 'test', text: conceptText`A background check finds Meadow 0.6.0. The title bar offers the ${conceptLink(softwareUpdate.id, 'Software Update')} without asking the host to download it.` },
  approveDownload: { type: 'test', text: conceptText`Open ${conceptLink(softwareUpdate.id, 'Software Update')} from the indicator and choose Download. The dialog and the indicator follow the download's progress.` },
  approveRestart: { type: 'test', text: conceptText`Once the ${conceptLink(desktopHost.id, 'Desktop Host')} reports the release ready, Restart to Update is the separate approval that asks the host to install it.` },
});
const areas = scenarioAreas([]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'afca6dcc-b736-4554-95d9-17dda0789047' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  testServer,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const upToDate: SoftwareUpdateState = { phase: 'idle', currentVersion: '0.5.61' };
  const offered: SoftwareUpdateState = { ...upToDate, phase: 'available', version: '0.6.0' };

  const { host, indicator, dialog } = await test.step(sections.steps.setup, async () => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const host = new DesktopUpdateHost(page, expect);
    const indicator = new SoftwareUpdateIndicator(page, expect);
    const dialog = new SoftwareUpdateDialog(page, expect);
    await sourceCommand(() => host.install(testServer.getBackendConnectionForRendererTest(), upToDate));
    await sourceCommand(() => page.goto('/'));
    await sourceCommand(() => host.expectStateSubscribed());
    await sourceCommand(() => indicator.expectHidden());
    expect(pageErrors).toEqual([]);
    await sourceCommand(() => checkpoint(conceptText`Meadow is up to date, so the title bar shows no ${conceptLink(softwareUpdate.id, 'Software Update')} indicator.`));
    return { host, indicator, dialog };
  });

  await test.step(sections.steps.offerUpdate, async () => {
    await sourceCommand(() => host.report(offered));
    await sourceCommand(() => indicator.expectLabel('Update to 0.6.0'));
    await sourceCommand(() => indicator.expectClickableInsideDragRegion());
    await sourceCommand(() => host.expectApprovals([]));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "title bar")} offers Meadow 0.6.0 and nothing has been downloaded`, { keyFrames: [softwareUpdate] }));
  });

  await test.step(sections.steps.approveDownload, async () => {
    await sourceCommand(() => indicator.open());
    await sourceCommand(() => dialog.expectVisible());
    await sourceCommand(() => dialog.expectText('Meadow 0.6.0 is available'));
    await sourceCommand(() => dialog.expectNoAction('Restart to Update'));
    await sourceCommand(() => dialog.choose('Download'));
    await sourceCommand(() => host.expectApprovals(['download']));
    await sourceCommand(() => host.report({ ...offered, phase: 'downloading', percent: 40 }));
    await sourceCommand(() => dialog.expectDownloadProgress(40));
    await sourceCommand(() => indicator.expectLabel('Downloading 40%'));
    await sourceCommand(() => dialog.expectNoAction('Restart to Update'));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "approved download")} is 40% complete and restarting is not yet offered`));
  });

  await test.step(sections.steps.approveRestart, async () => {
    await sourceCommand(() => host.report({ ...offered, phase: 'ready', percent: 100 }));
    await sourceCommand(() => dialog.expectText('Meadow 0.6.0 is ready to install'));
    await sourceCommand(() => dialog.expectAction('Restart to Update'));
    await sourceCommand(() => indicator.expectLabel('Restart to update'));
    await sourceCommand(() => host.expectApprovals(['download']));
    await sourceCommand(() => checkpoint(conceptText`Meadow 0.6.0 is downloaded and waits for the Restart to ${conceptLink(softwareUpdate.id, "Update")} approval`, { keyFrames: [softwareUpdate] }));
    await sourceCommand(() => dialog.choose('Restart to Update'));
    await sourceCommand(() => host.expectApprovals(['download', 'install']));
    await sourceCommand(() => host.report({ ...offered, phase: 'installing', percent: 100 }));
    await sourceCommand(() => dialog.expectText('Restarting to install Meadow 0.6.0...'));
    await sourceCommand(() => indicator.expectLabel('Restarting…'));
    await sourceCommand(() => checkpoint(conceptText`the ${conceptLink(softwareUpdate.id, "restart")} was approved and Meadow is quitting to install 0.6.0`));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
