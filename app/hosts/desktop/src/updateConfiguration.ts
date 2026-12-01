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
import type { UpdaterDiagnostic } from './updaterDiagnostics';

/** Bundled beside package.json by the release build. Open-core builds have none. */
export const UPDATE_SETTINGS_FILE = 'update-settings.json';
/** Optional per-user override in Electron's userData directory. */
export const UPDATE_OVERRIDE_FILE = 'update-override.json';

export const UPDATE_CHANNELS = ['production', 'test'] as const;
export type UpdateChannel = typeof UPDATE_CHANNELS[number];

export interface UpdateSettings {
  baseUrl: string;
  channel: UpdateChannel;
}

export interface UpdateLocation extends UpdateSettings {
  /** The electron-updater generic feed: `<baseUrl>metadata/<channel>/<arch>/`. */
  feedUrl: string;
}

export type UpdateConfiguration =
  | { kind: 'enabled'; location: UpdateLocation; overridden: boolean }
  | { kind: 'disabled'; reason: string };

export const UPDATE_DISABLED_REASONS = {
  unpackaged: 'Updates are available in the installed app.',
  unsupportedPlatform: 'Updates are available in the macOS app.',
  noFeed: 'This build has no update feed.',
} as const;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const SUPPORTED_ARCHITECTURES = new Set(['arm64', 'x64']);

/** Validates update settings and derives the feed for one architecture. */
export function updateLocation(input: unknown, arch: string): UpdateLocation {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Update settings must be a JSON object.');
  }
  const record = input as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 2 || keys[0] !== 'baseUrl' || keys[1] !== 'channel') {
    throw new Error('Update settings must contain exactly baseUrl and channel.');
  }
  const { baseUrl, channel } = record;
  if (typeof baseUrl !== 'string' || baseUrl.length === 0) {
    throw new Error('Update settings baseUrl must be a non-empty string.');
  }
  if (!UPDATE_CHANNELS.includes(channel as UpdateChannel)) {
    throw new Error(`Update settings channel must be one of ${UPDATE_CHANNELS.join(', ')}.`);
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('Update settings baseUrl must be an absolute URL.');
  }
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    || url.username || url.password || url.search || url.hash) {
    throw new Error('Update base URL must use HTTPS (or loopback HTTP), without credentials, query, or fragment.');
  }
  if (!SUPPORTED_ARCHITECTURES.has(arch)) {
    throw new Error(`Updates are not published for the ${arch} architecture.`);
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return {
    baseUrl: url.href,
    channel: channel as UpdateChannel,
    feedUrl: new URL(`metadata/${channel as string}/${arch}/`, url).href,
  };
}

function readJson(filePath: string): unknown {
  const text = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${filePath} is not valid JSON.`);
  }
}

export interface ResolveUpdateConfigurationOptions {
  packaged: boolean;
  platform: NodeJS.Platform;
  arch: string;
  /** `<app.getAppPath()>/update-settings.json`. */
  defaultSettingsPath: string;
  /** `<userData>/update-override.json`. */
  overridePath: string;
  diagnostic: UpdaterDiagnostic;
}

/**
 * Chooses the update feed. The override wins over the bundled default; with
 * neither, updates are disabled with a reason the menu and dialog can show.
 */
export function resolveUpdateConfiguration(options: ResolveUpdateConfigurationOptions): UpdateConfiguration {
  const { diagnostic } = options;
  if (!options.packaged) return { kind: 'disabled', reason: UPDATE_DISABLED_REASONS.unpackaged };
  if (options.platform !== 'darwin') return { kind: 'disabled', reason: UPDATE_DISABLED_REASONS.unsupportedPlatform };

  const overridden = fs.existsSync(options.overridePath);
  const defaultPresent = fs.existsSync(options.defaultSettingsPath);
  diagnostic('updater.configuration.reading', {
    overrideFile: options.overridePath,
    overridePresent: String(overridden),
    defaultFile: options.defaultSettingsPath,
    defaultPresent: String(defaultPresent),
  });
  if (!overridden && !defaultPresent) return { kind: 'disabled', reason: UPDATE_DISABLED_REASONS.noFeed };

  try {
    const location = updateLocation(readJson(overridden ? options.overridePath : options.defaultSettingsPath), options.arch);
    let defaultFeedUrl = '';
    if (overridden && defaultPresent) {
      try {
        defaultFeedUrl = updateLocation(readJson(options.defaultSettingsPath), options.arch).feedUrl;
      } catch {
        defaultFeedUrl = '[invalid default]';
      }
    }
    diagnostic('updater.configuration.selected', {
      configurationSource: overridden ? 'override' : 'default',
      overridePresent: String(overridden),
      baseUrl: location.baseUrl,
      channel: location.channel,
      feedUrl: location.feedUrl,
      metadataUrl: new URL('latest-mac.yml', location.feedUrl).href,
      defaultFeedUrl: overridden ? defaultFeedUrl : location.feedUrl,
    });
    return { kind: 'enabled', location, overridden };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    diagnostic('updater.configuration.failed', { message, configurationSource: overridden ? 'override' : 'default' });
    return {
      kind: 'disabled',
      reason: `The update settings in ${overridden ? UPDATE_OVERRIDE_FILE : UPDATE_SETTINGS_FILE} are invalid: ${message}`,
    };
  }
}
