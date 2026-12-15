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

import { coreConceptIds as id } from "../../ids.js";
import { conceptLink as link, conceptText as text, defineMeadowConcept as define } from "../../language.js";

export const placementHooks = define({
  id: id.placementHooks, name: "Placement Hooks", aliases: ["Page Title Hook", "Page Title Normalization"],
  kind: "interface", appAreaIds: [id.bundlePlacement],
  subAreas: [{ areaId: id.bundlePlacement, order: 1 }],
  definition: text`Hooks that customize how ${link(id.bundlePlacement, "Placement")} names pages before rendering.`,
  mechanics: [
    text`The Page Title hook receives the bundle slug and the original page title. Its result supplies the displayed title and the preferred page name in the ${link(id.placementPlan, "Placement Plan")}. Source filenames stay unchanged.`,
    text`Edit Page Title under Customize → Hooks. A bundle hook normally overrides the global hook. In append mode, the global hook runs first and the bundle hook receives its result.`,
  ],
  interplay: text`If two pages still claim the same path, Meadow reports a ${link(id.placementConflict, "Placement Conflict")} before ${link(id.htmlGeneration, "HTML Generation")} writes pages.`,
  implementationRoles: ["normalize-page-title"] as const,
});

export const placementPlan = define({
  id: id.placementPlan, name: "Placement Plan", kind: "artifact", appAreaIds: [id.bundlePlacement, id.bundleGeneration],
  definition: text`The validated mapping from each rendered page's ${link(id.bundleNodeId, "Bundle Node ID")} to its output path for one run.`,
  mechanics: [
    text`The HTML destination starts empty. Placement reserves generated routes and applies the source layout and ${link(id.placementHooks, "Placement Hooks")}. Folder and collection starts reserve index.html for the entry. They and bundles using the multi-source layout assign deterministic alternatives to duplicate paths.`,
    text`Final page paths must be unique after Unicode normalization and case folding. Only Placement and Generation share the plan contract.`,
  ],
  interplay: text`${link(id.htmlGeneration, "HTML Generation")} uses the plan for page writes, navigation and links.`,
  implementationRoles: ["plan-pages"] as const,
});

export const placementConflict = define({
  id: id.placementConflict, name: "Placement Conflict", kind: "state", appAreaIds: [id.bundlePlacement],
  definition: text`Two or more pages still claim one destination after placement rules have run.`,
  mechanics: [text`Meadow identifies the destination and the competing sources before writing pages. Correct the ${link(id.placementHooks, "Page Title hook")} or change the tracked selection and retry. The last successful output remains available.`],
  interplay: text`An unresolved conflict prevents a ${link(id.placementPlan, "Placement Plan")} from reaching Generation.`,
});

export const placementConcepts = [placementHooks, placementPlan, placementConflict] as const;
