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

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resolveUpdateConfiguration,
  UPDATE_DISABLED_REASONS,
  updateLocation,
  type ResolveUpdateConfigurationOptions,
} from '../../../../../hosts/desktop/src/updateConfiguration';
import { updaterDiagnostics } from '../../../../../hosts/desktop/src/updaterDiagnostics';

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function fixture(files: { defaults?: unknown; override?: unknown } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'meadow-update-settings-'));
  directories.push(directory);
  const defaultSettingsPath = path.join(directory, 'app', 'update-settings.json');
  const overridePath = path.join(directory, 'userData', 'update-override.json');
  fs.mkdirSync(path.dirname(defaultSettingsPath));
  fs.mkdirSync(path.dirname(overridePath));
  const write = (file: string, value: unknown) => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  if (files.defaults !== undefined) write(defaultSettingsPath, files.defaults);
  if (files.override !== undefined) write(overridePath, files.override);
  const record = vi.fn();
  const options: ResolveUpdateConfigurationOptions = {
    packaged: true,
    platform: 'darwin',
    arch: 'arm64',
    defaultSettingsPath,
    overridePath,
    diagnostic: updaterDiagnostics(record),
  };
  return { options, record, overridePath, write };
}

const production = { baseUrl: 'https://meadowshare.com/app/', channel: 'production' };

describe('update feed location', () => {
  it('derives <base>metadata/<channel>/<arch>/ and keeps deployment path prefixes', () => {
    expect(updateLocation(production, 'arm64').feedUrl).toBe('https://meadowshare.com/app/metadata/production/arm64/');
    expect(updateLocation({ baseUrl: 'https://dev.meadowshare.com/app', channel: 'test' }, 'arm64'))
      .toEqual({ baseUrl: 'https://dev.meadowshare.com/app/', channel: 'test', feedUrl: 'https://dev.meadowshare.com/app/metadata/test/arm64/' });
    expect(updateLocation({ baseUrl: 'http://127.0.0.1:8123/', channel: 'test' }, 'arm64').feedUrl)
      .toBe('http://127.0.0.1:8123/metadata/test/arm64/');
    expect(updateLocation({ baseUrl: 'http://localhost:8123/releases', channel: 'test' }, 'arm64').feedUrl)
      .toBe('http://localhost:8123/releases/metadata/test/arm64/');
  });

  it('requires HTTPS or loopback HTTP without credentials, query or fragment', () => {
    for (const baseUrl of [
      'http://meadowshare.com/app/',
      'file:///tmp/app/',
      'https://user:password@meadowshare.com/app/',
      'https://meadowshare.com/app/?token=secret',
      'https://meadowshare.com/app/#fragment',
      'not a url',
      '',
    ]) {
      expect(() => updateLocation({ baseUrl, channel: 'test' }, 'arm64'), baseUrl).toThrow();
    }
  });

  it('accepts exactly baseUrl and a known channel', () => {
    expect(() => updateLocation({ ...production, channel: '../production' }, 'arm64')).toThrow(/channel/);
    expect(() => updateLocation({ ...production, channel: 'beta' }, 'arm64')).toThrow(/channel/);
    expect(() => updateLocation({ ...production, feed: 'test' }, 'arm64')).toThrow(/exactly baseUrl and channel/);
    expect(() => updateLocation({ baseUrl: production.baseUrl }, 'arm64')).toThrow(/exactly baseUrl and channel/);
    expect(() => updateLocation([production], 'arm64')).toThrow(/JSON object/);
    expect(() => updateLocation(production, 'ia32')).toThrow(/architecture/);
  });
});

describe('update configuration', () => {
  it('uses the bundled default when there is no override', () => {
    const { options, record } = fixture({ defaults: production });
    expect(resolveUpdateConfiguration(options)).toEqual({
      kind: 'enabled',
      overridden: false,
      location: { ...production, feedUrl: 'https://meadowshare.com/app/metadata/production/arm64/' },
    });
    expect(record).toHaveBeenCalledWith('updater.configuration.selected', expect.objectContaining({
      configurationSource: 'default',
      overridePresent: 'false',
      metadataUrl: 'https://meadowshare.com/app/metadata/production/arm64/latest-mac.yml',
    }));
  });

  it('prefers the per-user override over the bundled default', () => {
    const { options, record } = fixture({ defaults: production, override: { baseUrl: 'http://127.0.0.1:8123/', channel: 'test' } });
    expect(resolveUpdateConfiguration(options)).toMatchObject({
      kind: 'enabled',
      overridden: true,
      location: { channel: 'test', feedUrl: 'http://127.0.0.1:8123/metadata/test/arm64/' },
    });
    expect(record).toHaveBeenCalledWith('updater.configuration.selected', expect.objectContaining({
      configurationSource: 'override',
      defaultFeedUrl: 'https://meadowshare.com/app/metadata/production/arm64/',
    }));
  });

  it('lets an override configure a build that has no bundled feed', () => {
    const { options } = fixture({ override: { ...production, channel: 'test' } });
    expect(resolveUpdateConfiguration(options)).toMatchObject({ kind: 'enabled', overridden: true });
  });

  it('disables updates with a reason when nothing can be updated', () => {
    expect(resolveUpdateConfiguration(fixture().options)).toEqual({ kind: 'disabled', reason: 'This build has no update feed.' });
    expect(resolveUpdateConfiguration({ ...fixture({ defaults: production }).options, packaged: false }))
      .toEqual({ kind: 'disabled', reason: UPDATE_DISABLED_REASONS.unpackaged });
    expect(resolveUpdateConfiguration({ ...fixture({ defaults: production }).options, platform: 'linux' }))
      .toEqual({ kind: 'disabled', reason: UPDATE_DISABLED_REASONS.unsupportedPlatform });
  });

  it('disables updates, naming the file, when the chosen settings are invalid', () => {
    const invalidOverride = fixture({ defaults: production, override: 'invalid configuration' });
    expect(resolveUpdateConfiguration(invalidOverride.options)).toEqual({
      kind: 'disabled',
      reason: expect.stringMatching(/^The update settings in update-override\.json are invalid: .*not valid JSON/),
    });
    expect(invalidOverride.record).toHaveBeenCalledWith('updater.configuration.failed', expect.objectContaining({ configurationSource: 'override' }));
    const insecureDefault = fixture({ defaults: { baseUrl: 'http://meadowshare.com/app/', channel: 'production' } });
    expect(resolveUpdateConfiguration(insecureDefault.options)).toEqual({
      kind: 'disabled',
      reason: expect.stringMatching(/^The update settings in update-settings\.json are invalid: .*HTTPS/),
    });
  });
});

describe('updater diagnostics', () => {
  it('prefixes every event and keeps public URLs while omitting credentials and URL tokens', () => {
    const record = vi.fn();
    const diagnostic = updaterDiagnostics(record);
    diagnostic('installer.error', {
      message: 'Failed https://user:password@example.com/dist/Meadow.zip?token=secret#fragment',
      artifactUrl: 'https://example.com/dist/Meadow.zip',
      percent: 25,
    });
    diagnostic('updater.check.started', { feedUrl: 'not-a-url https://[bad' });
    expect(record).toHaveBeenNthCalledWith(1, 'updater.installer.error', {
      message: 'Failed https://example.com/dist/Meadow.zip',
      artifactUrl: 'https://example.com/dist/Meadow.zip',
      percent: 25,
    });
    expect(record).toHaveBeenNthCalledWith(2, 'updater.check.started', { feedUrl: 'not-a-url [invalid URL]' });
  });
});
