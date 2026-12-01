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

export interface ResourcesConfig {
  /** @deprecated Retired: the desktop update feed comes from update-settings.json. Tolerated in existing Homes; ignored. */
  appUpdateDNSName?: string;
  logDirectory?: string;
  backendPort?: number;
  frontendPort?: number;
  devToolsPort?: number;
  devToolsServerPort?: number;
}
