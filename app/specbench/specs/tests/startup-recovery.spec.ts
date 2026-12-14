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
import { conceptLink, meadowHome, migration, scenarioSections, callout, startupRecovery, conceptText, linkedScenarioName, linkedScenarioDescription, scenarioAreas } from '../../../concepts/index.js';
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

const name = linkedScenarioName(conceptText`${conceptLink(startupRecovery.id, "Startup recovery")} surfaces remain actionable and secret-free`);

const description = linkedScenarioDescription(conceptText`Exercise ${conceptLink(startupRecovery.id, "startup")} failure and recovery states. The screens should offer actionable
choices without exposing secrets.`);
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Invalid bootstrap ${conceptLink(startupRecovery.id, "recovery")} screen.` },
  checkUnsupportedHomeFormat: { type: 'test', text: conceptText`Check an unsupported ${conceptLink(meadowHome.id, "Home format")}.` },
  checkIncompleteMigration: { type: 'test', text: conceptText`Check an incomplete ${conceptLink(migration.id, "migration")}.` },
});
const areas = scenarioAreas([]);
test(name.name, { annotation: [{ type: 'scenario-id', description: 'f367e5cb-e72f-4b64-b120-ba1012226a1b' }, name.annotation, description.annotation, areas.annotation, sections.annotation] }, async ({ sourceCommand,
  page,
  checkpoint,
  assertMeadowHomeState,
}) => {
  const { show } = await test.step(sections.steps.setup, async () => {
    const show = async (diagnostic: StartupFailureDiagnostic): Promise<void> => {
      await page.setContent(renderStartupRecoveryHtml(diagnostic));
      await expect(page.getByRole('banner').getByText('Meadow', { exact: true })).toBeVisible();
      await expect(page.getByText('Meadow stopped before making recovery changes to your Home.')).toBeVisible();
      await expect(page.getByText('Technical details')).toBeVisible();
      await expect(page.getByText('Selected Meadow Home')).toBeHidden();
    };

    await sourceCommand(() => show({
      ...commonDiagnostic,
      category: 'invalid-syntax',
      title: 'The bootstrap file has invalid syntax',
      summary: 'Meadow preserved the existing bootstrap file and did not select a default Home.',
      relevantPath: commonDiagnostic.bootstrapPath,
    }));
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Show the file' })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Try again' })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Choose another Home…' })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Restore verified checkpoint' })).toHaveCount(0));
    await sourceCommand(() => page.evaluate(() => window.scrollTo(0, 0)));
    await sourceCommand(() => expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0));
    await sourceCommand(() => checkpoint(conceptText`invalid bootstrap ${conceptLink(startupRecovery.id, "recovery")} screen`, { keyFrames: [startupRecovery, callout] }));
    return { show };
  });

  await test.step(sections.steps.checkUnsupportedHomeFormat, async () => {
    await sourceCommand(() => show({
      ...commonDiagnostic,
      category: 'unsupported-home-format',
      title: 'This Meadow Home is not compatible with this app',
      summary: 'Meadow Home format 2 is newer than supported format 1.',
      relevantPath: '/Users/example/Meadow Home/meadow_home.yaml',
    }));
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Choose another Home…' })).toBeVisible());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Show this Home' })).toBeVisible());
    await sourceCommand(() => page.evaluate(() => window.scrollTo(0, 0)));
    await sourceCommand(() => expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0));
    await sourceCommand(() => checkpoint(conceptText`unsupported Home ${conceptLink(startupRecovery.id, "recovery")} screen`, { keyFrames: [startupRecovery, callout] }));
  });

  await test.step(sections.steps.checkIncompleteMigration, async () => {
    await sourceCommand(() => show({
      ...commonDiagnostic,
      category: 'incomplete-migration',
      title: 'A migration needs recovery',
      summary: 'Migration provider/example stopped in an ambiguous state. Meadow will not rerun it blindly.',
      relevantPath: '/Users/example/Meadow Home/migrations.yaml',
      lastSuccessfulMigration: 'core/previous-migration',
      checkpointId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      checkpointPath: '/Users/example/Meadow Home/.meadow-migration-recovery',
      checkpointAvailable: true,
    }));
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Show recovery files' })).toBeVisible());
    await sourceCommand(() => expect(page.getByText('Pre-migration Git commit', { exact: true })).toBeHidden());
    await sourceCommand(() => expect(page.getByText('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toBeHidden());
    await sourceCommand(() => expect(page.getByRole('button', { name: 'Restore verified checkpoint' })).toHaveCount(0));
    await sourceCommand(() => page.evaluate(() => window.scrollTo(0, 0)));
    await sourceCommand(() => expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0));
    await sourceCommand(() => checkpoint(conceptText`incomplete migration ${conceptLink(startupRecovery.id, "recovery")} screen`, { keyFrames: [startupRecovery, callout] }));
  });

  await sourceCommand(() => assertMeadowHomeState());
});
