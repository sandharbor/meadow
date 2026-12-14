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

export const placementPlan = define({
  id: id.placementPlan, name: "Placement Plan", kind: "artifact", appAreaIds: [id.bundlePlacement, id.bundleGeneration],
  definition: text`The validated mapping from each rendered page's ${link(id.bundleNodeId, "Bundle Node ID")} to its output path for one run.`,
  mechanics: [
    text`The HTML destination starts empty. Placement reserves generated routes and applies the source layout and title settings. Folder and collection starts reserve index.html for the entry. They and bundles using the multi-source layout assign deterministic alternatives to duplicate paths.`,
    text`Final page paths must be unique after Unicode normalization and case folding. Only Placement and Generation share the plan contract.`,
  ],
  interplay: text`${link(id.htmlGeneration, "HTML Generation")} uses the plan for page writes, navigation and links.`,
  implementationRoles: ["plan-pages"] as const,
});

export const placementConflict = define({
  id: id.placementConflict, name: "Placement Conflict", kind: "state", appAreaIds: [id.bundlePlacement],
  definition: text`Two or more pages still claim one destination after placement rules have run.`,
  mechanics: [text`Meadow identifies the destination and the competing sources before writing pages. Correct the Page Title hook or change the tracked selection and retry. The last successful output remains available.`],
  interplay: text`An unresolved conflict prevents a ${link(id.placementPlan, "Placement Plan")} from reaching Generation.`,
});

export const placementConcepts = [placementPlan, placementConflict] as const;
