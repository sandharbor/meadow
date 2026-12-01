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

import { appendAppLog } from '../../../shared_code/utils/appLog';

export type UpdaterDiagnosticDetails = Record<string, string | number>;
export type UpdaterDiagnostic = (event: string, details?: UpdaterDiagnosticDetails) => void;

const MAX_DETAIL_LENGTH = 4096;

function redactUrls(value: string): string {
  return value.replace(/https?:\/\/[^\s"'<>]+/g, text => {
    try {
      const url = new URL(text);
      url.username = '';
      url.password = '';
      url.search = '';
      url.hash = '';
      return url.href;
    } catch {
      return '[invalid URL]';
    }
  });
}

/**
 * Structured updater evidence. Every event is named `updater.*` so one search
 * finds the whole trace. Public feed and artifact URLs stay searchable; URL
 * credentials, query strings and fragments are removed.
 */
export function updaterDiagnostics(
  record: (event: string, details: UpdaterDiagnosticDetails) => void,
): UpdaterDiagnostic {
  return (event, details = {}) => {
    const safe = Object.fromEntries(Object.entries(details).map(([key, value]) => [
      key,
      typeof value === 'string' ? redactUrls(value).slice(0, MAX_DETAIL_LENGTH) : value,
    ]));
    record(event.startsWith('updater.') ? event : `updater.${event}`, safe);
  };
}

/** Persist the same structured events before startup and through shutdown. */
export function persistentUpdaterDiagnostics(
  directory: () => string,
  context: UpdaterDiagnosticDetails,
  record: UpdaterDiagnostic = () => undefined,
): UpdaterDiagnostic {
  const persist = updaterDiagnostics((event, details) => {
    const level = /(?:failed|error)$/.test(event) ? 'ERROR' : /warning$/.test(event) ? 'WARN' : 'INFO';
    appendAppLog(`[${level.padEnd(5)}] ${event}: ${JSON.stringify(details)}`, directory());
    record(event, details);
  });
  return (event, details) => persist(event, { ...context, ...details });
}
