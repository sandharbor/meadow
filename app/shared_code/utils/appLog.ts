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
import * as path from 'path';
import * as os from 'os';

/** Shared file destination; the Runtime owns rotation and retention. */
export function appLogDirectory(override?: string): string {
  return override || process.env.MEADOW_LOG_DIRECTORY_OVERRIDE || path.join(os.homedir(), 'Library', 'Logs', 'Meadow');
}

/** Safe before Runtime startup and during shutdown. Logging never stops the app. */
export function appendAppLog(message: string, directory = appLogDirectory()): void {
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.appendFileSync(path.join(directory, 'meadow.log'), `${new Date().toISOString()} - ${message}\n`, 'utf8');
  } catch { /* A diagnostic failure must not interfere with startup or updating. */ }
}
