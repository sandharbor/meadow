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

export * from "./types.js";
export * from "./ids.js";
export * from "./language.js";
export * from "./registry.js";
export * from "./acceptance.js";
export * from "./documents.js";
export * from "./documentIds.js";
export * from "./designPressures.js";
export * from "./workflows.js";
export * from "./contributions.js";

export * from "./bundle/appAreas.js";
export * from "./bundle/nodeIdentity.js";
export * from "./bundle/nodeKinds.js";
export * from "./bundle/bundles/concepts.js";
export * from "./bundle/sourcing/concepts.js";
export * from "./bundle/sourcing/proposedReview.js";
export * from "./bundle/sourcing/sourceChanges.js";
export * from "./bundle/curation/concepts.js";
export * from "./bundle/pipeline.js";
export * from "./bundle/placement/concepts.js";
export * from "./bundle/generation/concepts.js";
export * from "./bundle/review/concepts.js";
export * from "./bundle/sharing/concepts.js";
export * from "./application/concepts.js";
export * from "./runtime/concepts.js";
export * from "./development/concepts.js";
export * from "./development/proposedReviewTooling.js";

import { nodeKindConcepts } from "./bundle/nodeKinds.js";
import { bundleIdentityConcepts } from "./bundle/nodeIdentity.js";
import { applicationConcepts } from "./application/concepts.js";
import { appAreaConcepts } from "./bundle/appAreas.js";
import { bundleCollectionConcepts } from "./bundle/bundles/concepts.js";
import { sourcingConcepts } from "./bundle/sourcing/concepts.js";
import { sourceChangeTypeConcepts } from "./bundle/sourcing/sourceChanges.js";
import { proposedSourceReviewConcepts } from "./bundle/sourcing/proposedReview.js";
import { curationConcepts } from "./bundle/curation/concepts.js";
import { pipeline, sink } from "./bundle/pipeline.js";
import { placementConcepts } from "./bundle/placement/concepts.js";
import { generationConcepts } from "./bundle/generation/concepts.js";
import { reviewConcepts } from "./bundle/review/concepts.js";
import { sharingConcepts } from "./bundle/sharing/concepts.js";
import { assertConceptRegistry } from "./registry.js";
import { runtimeOwnershipConcepts } from "./runtime/concepts.js";
import { developmentConcepts } from "./development/concepts.js";
import { proposedReviewToolingConcepts } from "./development/proposedReviewTooling.js";
import type { AnyMeadowConcept } from "./types.js";
import type { Workflow, WorkflowStep } from "./workflows.js";

export const acceptanceConcepts = [
  ...bundleIdentityConcepts,
  ...nodeKindConcepts,
  ...bundleCollectionConcepts,
  ...sourcingConcepts,
  ...proposedSourceReviewConcepts,
  ...sourceChangeTypeConcepts,
  ...curationConcepts,
  pipeline, sink,
  ...placementConcepts,
  ...generationConcepts,
  ...reviewConcepts,
  ...sharingConcepts,
  ...applicationConcepts,
  ...developmentConcepts,
  ...proposedReviewToolingConcepts,
] as const satisfies readonly AnyMeadowConcept[];

export const allCoreConcepts = [
  ...appAreaConcepts,
  ...acceptanceConcepts,
  ...runtimeOwnershipConcepts,
] as const satisfies readonly AnyMeadowConcept[];

/** Base workflows and their steps. Each step is defined once and ordered by its workflow. */
export const coreWorkflows = [] as const satisfies readonly Workflow[];
export const coreWorkflowSteps = [] as const satisfies readonly WorkflowStep[];

assertConceptRegistry(allCoreConcepts);
