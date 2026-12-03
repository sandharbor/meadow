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

import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24);

/**
 * Where source trees expanded for one Meadow Home are kept. The cache is
 * derived data: removing it only means trees are expanded again on demand.
 */
export function sourceCacheDirectoryForHome(homeDirectory: string): string {
  return path.join(os.tmpdir(), 'meadow-source-cache', hash(path.resolve(homeDirectory)));
}

/** Where one source branch's expanded trees are kept for a Meadow Home. */
export function sourceCacheDirectoryForBranch(homeDirectory: string, branch: string): string {
  return path.join(sourceCacheDirectoryForHome(homeDirectory), hash(branch));
}
