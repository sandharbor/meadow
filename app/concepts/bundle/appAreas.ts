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

import { coreConceptIds } from "../ids.js";
import { conceptLink, conceptText, defineMeadowConcept } from "../language.js";

export const bundle = defineMeadowConcept({
  id: coreConceptIds.bundle,
  name: "Bundle",
  kind: "app-area",
  definition: conceptText`The application area concerned with selecting knowledge, generating durable outputs, reviewing changes, and sharing those outputs.`,
  mechanics: [
    conceptText`Its child areas separate collection management, sourcing, curation, placement, generation, review, and sharing responsibilities.`,
    conceptText`Each area has one deliberately narrow exported.ts interface on each implementation surface. All outside callers, including the application shell, use named exports from that interface; private implementations stay inside their area.`,
    conceptText`Public service operations name their actual permitted caller followed by Command for business mutations or Query for reads. The closed caller vocabulary is bundles, sourcing, curation, placement, generation, review, sharing, and appShell; there is no general caller. Type exports use CallerType, UI components use CallerComponent, state hooks use useCallerState, and shell-mounted router objects use appShellRouter. These prefixes identify the importer, not the area providing the capability.`,
    conceptText`Boundary checks validate the importing file's owner as well as the exported name, allow only explicit named re-exports of owned implementation, and limit each exported.ts to 100 lines and 15 exports. Queries may cache results but must not change business state; commands own their mutation safeguards. Naming is linted; these behavioral semantics remain covered by tests and review.`,
    conceptText`Contract types follow the same areas and shared hierarchy. An area-private contract is available only to that same area across registered implementation and test surfaces; shared and unowned code cannot import it. Shared contracts have named owners and exist for data that must cross areas or serve infrastructure. Split mixed declarations so a shared record does not expose an area's private types. The common boundary checker and surface registry enforce this alongside the narrower implementation interfaces.`,
    conceptText`Prefer leaving durable data for the next area over back-and-forth calls. The usual flow is sourcing → curation → placement → generation → review → sharing. A specific query against another area's policy is allowed when its owner deliberately exposes it; genuinely shared capabilities belong in shared rather than a general public-interface escape.`,
  ],
  interplay: conceptText`${conceptLink(coreConceptIds.bundles, "Bundles")} manages the collection surface; ${conceptLink(coreConceptIds.bundleSourcing, "Sourcing")}, ${conceptLink(coreConceptIds.bundleCuration, "Curation")}, ${conceptLink(coreConceptIds.bundlePlacement, "Placement")}, ${conceptLink(coreConceptIds.bundleGeneration, "Generation")}, ${conceptLink(coreConceptIds.bundleReview, "Review")}, and ${conceptLink(coreConceptIds.bundleSharing, "Sharing")} carry a bundle through its lifecycle.`,
});

export const bundles = defineMeadowConcept({
  id: coreConceptIds.bundles,
  name: "Bundles",
  kind: "app-area",
  parentId: coreConceptIds.bundle,
  definition: conceptText`The application area for the bundle collection and bundle-level navigation or actions.`,
  mechanics: [
    conceptText`It lists current and archived bundles, selects a bundle, and supports operations that span several bundles.`,
  ],
  interplay: conceptText`It chooses the bundle whose pages are managed in ${conceptLink(coreConceptIds.bundleCuration, "Curation")} and whose outputs move through ${conceptLink(coreConceptIds.bundleGeneration, "Generation")}, ${conceptLink(coreConceptIds.bundleReview, "Review")}, and ${conceptLink(coreConceptIds.bundleSharing, "Sharing")}.`,
});

export const bundleSourcing = defineMeadowConcept({
  id: coreConceptIds.bundleSourcing,
  name: "Bundle Sourcing",
  aliases: ["Sourcing"],
  kind: "app-area",
  parentId: coreConceptIds.bundle,
  definition: conceptText`The application area for configuring sources and starting selections, discovering source material, resolving source identities, and accepting immutable source snapshots.`,
  mechanics: [
    conceptText`${conceptLink(coreConceptIds.sourceSetupNew, "Source Setup - New")} chooses sources and starting pages or folders during bundle creation. ${conceptLink(coreConceptIds.sourceSetupEdit, "Source Setup - Edit")} changes those settings for an existing bundle.`,
    conceptText`It captures candidate updates without changing the accepted material and explains moves, source edits, and lost connections before acceptance.`,
  ],
  interplay: conceptText`It supplies the accepted ${conceptLink(coreConceptIds.sourceSnapshot, "Source Snapshot")} used by ${conceptLink(coreConceptIds.bundleCuration, "Curation")} and ${conceptLink(coreConceptIds.bundleGeneration, "Generation")}.`,
});

export const bundleCuration = defineMeadowConcept({
  id: coreConceptIds.bundleCuration,
  name: "Bundle Curation",
  aliases: ["Curation"],
  kind: "app-area",
  parentId: coreConceptIds.bundle,
  definition: conceptText`The application area for deciding which source pages belong in a bundle and how its graph is bounded.`,
  mechanics: [
    conceptText`It applies filters, graph boundaries, page tracking, sensitivity, and page-level configuration to the accepted source snapshot.`,
  ],
  interplay: conceptText`Its selected and configured graph is the input to ${conceptLink(coreConceptIds.bundlePlacement, "Placement")}; pending consequences are inspected in ${conceptLink(coreConceptIds.bundleReview, "Bundle Review")}.`,
});

export const bundlePlacement = defineMeadowConcept({
  id: coreConceptIds.bundlePlacement,
  name: "Bundle Placement",
  aliases: ["Placement"],
  kind: "app-area",
  parentId: coreConceptIds.bundle,
  definition: conceptText`The application area that assigns destination paths to curated pages.`,
  mechanics: [
    conceptText`Placement reads the curated graph, output layout and page-title settings. It leaves source files, source addresses and tracking decisions unchanged.`,
    conceptText`The Page Title hook still receives the bundle slug and page title. Its result supplies the displayed title and the name used when planning a page route.`,
  ],
  interplay: conceptText`Between ${conceptLink(coreConceptIds.bundleCuration, "Curation")} and ${conceptLink(coreConceptIds.bundleGeneration, "Generation")}, it produces a ${conceptLink(coreConceptIds.placementPlan, "Placement Plan")} or reports a ${conceptLink(coreConceptIds.placementConflict, "Placement Conflict")}.`,
});

export const bundleGeneration = defineMeadowConcept({
  id: coreConceptIds.bundleGeneration,
  name: "Bundle Generation",
  aliases: ["Generation"],
  kind: "app-area",
  parentId: coreConceptIds.bundle,
  definition: conceptText`The application area for turning a curated bundle graph into generated outputs.`,
  mechanics: [
    conceptText`It produces HTML, exports, assets, and versioned output from the configured bundle.`,
  ],
  interplay: conceptText`It consumes the ${conceptLink(coreConceptIds.placementPlan, "Placement Plan")} and the graph prepared by ${conceptLink(coreConceptIds.bundleCuration, "Bundle Curation")}, exposes changes through ${conceptLink(coreConceptIds.bundleReview, "Bundle Review")}, and supplies artifacts to ${conceptLink(coreConceptIds.bundleSharing, "Bundle Sharing")}.`,
});

export const bundleReview = defineMeadowConcept({
  id: coreConceptIds.bundleReview,
  name: "Bundle Review",
  aliases: ["Review"],
  kind: "app-area",
  parentId: coreConceptIds.bundle,
  definition: conceptText`The application area for previewing generated output and reviewing pending file changes.`,
  mechanics: [
    conceptText`It presents generated results, file lifecycles, comparisons, and decisions before outputs are saved or shared.`,
  ],
  interplay: conceptText`It explains the effects of ${conceptLink(coreConceptIds.bundleCuration, "Bundle Curation")} and ${conceptLink(coreConceptIds.bundleGeneration, "Bundle Generation")} before ${conceptLink(coreConceptIds.bundleSharing, "Bundle Sharing")} publishes or removes output.`,
});

export const bundleSharing = defineMeadowConcept({
  id: coreConceptIds.bundleSharing,
  name: "Bundle Sharing",
  aliases: ["Sharing"],
  kind: "app-area",
  parentId: coreConceptIds.bundle,
  definition: conceptText`The application area for delivering or removing generated bundle artifacts through a selected publishing or export interface.`,
  mechanics: [
    conceptText`It coordinates provider operations, local exports, publication state, and removal of shared artifacts.`,
    conceptText`It owns publishing-provider contracts, discovery, activation, configuration, and execution. Provider packages use the same areas/bundle/sharing hierarchy on their backend and frontend surfaces. The application shell asks Sharing to register routes, supply migration scopes, and initialize resources at startup; other areas request specific publication operations rather than receiving provider instances.`,
  ],
  interplay: conceptText`It receives approved output from ${conceptLink(coreConceptIds.bundleReview, "Bundle Review")} and artifacts from ${conceptLink(coreConceptIds.bundleGeneration, "Bundle Generation")} without taking ownership of their creation.`,
});

export const sharedSourcingCuration = defineMeadowConcept({
  implementationRoles: ['render-shared-editor'],
  id: coreConceptIds.sharedSourcingCuration,
  name: "Shared Sourcing and Curation",
  kind: "app-area",
  parentId: coreConceptIds.bundle,
  definition: conceptText`A restricted shared application area for editor behavior used by sourcing and curation.`,
  mechanics: [
    conceptText`It owns common graph presentation, filtering and view-state machinery, selection, and reusable sidebar pieces. Sourcing keeps ownership of discovery, capture, proposals, and acceptance; curation keeps ownership of tracking and presentation policy.`,
    conceptText`Only sourcing and curation consume its narrow named exported interface. Generation, review, sharing, general shared code, and the application shell cannot import it directly. The shell composes area-owned facades. It cannot import sourcing or curation implementations: mode-specific data and actions enter through explicit inputs.`,
    conceptText`The same export-count, file-length, and private-import checks apply, together with negative boundary tests for disallowed consumers and reverse dependencies. Adding code here requires a common editor responsibility rather than convenience.`,
    conceptText`Contract types under areas/bundle/shared-sourcing-curation are restricted to sourcing, curation, and this common area across registered surfaces. General shared code and other areas cannot import them. Globally consumed persisted records stay under named shared owners.`,
  ],
  interplay: conceptText`It supports ${conceptLink(coreConceptIds.sourceReviewWorkspace, "Source Review Workspace")} while preserving the ownership of ${conceptLink(coreConceptIds.bundleSourcing, "Sourcing")} and ${conceptLink(coreConceptIds.bundleCuration, "Curation")}.`,
});

export const appAreaConcepts = [
  bundle,
  bundles,
  bundleSourcing,
  bundleCuration,
  bundlePlacement,
  bundleGeneration,
  bundleReview,
  bundleSharing,
  sharedSourcingCuration,
] as const;

/** App areas exposed as acceptance filters; `bundle` is their grouping root. */
export const acceptanceAppAreaConcepts = [
  bundles,
  bundleSourcing,
  bundleCuration,
  bundlePlacement,
  bundleGeneration,
  bundleReview,
  bundleSharing,
] as const;
