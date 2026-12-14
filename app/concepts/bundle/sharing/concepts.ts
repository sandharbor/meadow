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

const area = [id.bundleSharing] as const;

export const publishing = define({
  id: id.publishing, name: "Publishing", kind: "process", searchFacet: true, appAreaIds: area,
  subAreas: [{ areaId: id.bundleSharing, order: 1 }],
  definition: text`The flow that makes reviewed generated bundle output available through a publishing destination.`,
  mechanics: [text`It transfers saved generated artifacts through the selected destination and records the resulting publication state.`],
  interplay: text`It consumes ${link(id.bundleGeneration, "Bundle Generation")} output after ${link(id.bundleReview, "Bundle Review")} and can use ${link(id.s3, "S3-Compatible Object Storage")}.`,
});

export const localExport = define({
  id: id.localExport, name: "Local Export", kind: "capability", searchFacet: true, appAreaIds: area,
  subAreas: [{ areaId: id.bundleSharing, order: 2 }],
  definition: text`Save bundle output to a local folder or ZIP for use outside Meadow.`,
  mechanics: [
    text`The Local Export surface offers rendered bundle output, sources, and Open Knowledge Format. Rendered output can export a selected saved version or all versions, with an inventory that preserves locally deleted versions without inventing output folders.`,
    text`Export checks the selected saved output before copying it. Dirty current files block their own export; a retained frozen version remains independently exportable. Exported content omits private editorial notes and local source paths, and compressed web assets are made readable from disk.`,
  ],
  interplay: text`It delivers ${link(id.sourcesExport, "Sources Export")}, ${link(id.openKnowledgeFormat, "Open Knowledge Format")}, or ${link(id.versioning, "Generated Bundle Version")} output locally; ${link(id.publishing, "Publishing")} delivers output through a publishing destination.`,
});

export const publicationRevision = define({
  id: id.publicationRevision, name: "Publication Revision", kind: "entity", searchFacet: true, appAreaIds: area,
  subAreas: [{ areaId: id.bundleSharing, order: 3 }],
  definition: text`A provider-specific record that publishes one saved generated bundle version at one provider address.`,
  mechanics: [
    text`Changing either the generated version or the publish slug creates a revision. It records its predecessor, reader connection, retention choice, remote state, and immutable provider identity.`,
    text`Keeping an earlier publication revision preserves its URLs. Connecting the revisions lets a reader follow the ${link(id.newerVersionLink, "Newer Version Link")} from an older page.`,
    text`The provider’s successor manifest also directs a ${link(id.meadowBundleStart, "Meadow Bundle")} to the latest connected site. Meadow looks for its source files there and asks before switching. A disconnected revision offers no update.`,
    text`The provider's returned URL is the authoritative address to relay unchanged, including revision suffixes and encoded paths. It cannot be reconstructed from the bundle slug alone.`,
  ],
  interplay: text`${link(id.publishing, "Publishing")} creates and manages revisions independently for each provider, while ${link(id.versioning, "Generated Bundle Version")} remains provider-neutral.`,
});

export const newerVersionLink = define({
  id: id.newerVersionLink, name: "Newer Version Link", aliases: ["Open the newer version"], kind: "mechanism",
  parentId: id.publicationRevision, appAreaIds: area,
  implementationRoles: ["select-successor", "render-link"] as const,
  definition: text`The “Open the newer version” link on a retained ${link(id.publicationRevision, "Publication Revision")}. It lets readers open the newest connected publication revision or keep reading the page they opened.`,
  mechanics: [
    text`When an older page loads, it checks the provider’s successor manifest. The provider selects the newest revision still available along the connected sequence. A disconnected revision ends that sequence. If the lookup fails, the older page stays readable without the link.`,
    text`For example, publish two connected revisions, delete the first, then publish a connected third revision. The second offers a link to the third. The deleted first revision remains in publication history and has no entry in the successor manifest.`,
    text`The newer revision’s route index maps the current ${link(id.bundleNodeId, "Bundle Node ID")} to the matching page, even after a ${link(id.sourceMove, "Source Move")}. A page without an ID can match by path. If no page matches, the notice explains that the page is missing and the link opens the newer bundle’s entry page.`,
  ],
  interplay: text`${link(id.publishing, "Publishing")} updates the successor manifest. The reader chooses whether to follow the link. Opening an older URL never triggers an automatic redirect through this mechanism.`,
});

export const s3 = define({
  id: id.s3, name: "S3-Compatible Object Storage", aliases: ["S3", "Object Storage"], kind: "interface", searchFacet: true, appAreaIds: area,
  definition: text`The object-storage interface used to upload, list, and delete published bundle artifacts.`,
  mechanics: [text`The same contract can be exercised by a local-compatible service or a remote provider.`],
  interplay: text`${link(id.publishing, "Publishing")} writes artifacts through this interface and ${link(id.deletion, "Published Bundle Deletion")} removes them.`,
});

export const deletion = define({
  id: id.deletion, name: "Published Bundle Deletion", aliases: ["Deletion"], kind: "process", searchFacet: true, appAreaIds: area,
  subAreas: [{ areaId: id.bundleSharing, order: 4 }],
  definition: text`The confirmed removal of a bundle and any artifacts or publication state owned by it.`,
  mechanics: [text`Deletion coordinates local state removal with cleanup at each active sharing destination.`],
  interplay: text`It reverses the durable effects of ${link(id.publishing, "Publishing")} without redefining generation or review.`,
});

export const git = define({
  id: id.git, name: "Meadow Home Git History", aliases: ["Git"], kind: "mechanism", searchFacet: true, appAreaIds: area,
  definition: text`The repository history that durably records generated files and Meadow Home changes.`,
  mechanics: [text`Completed changes are committed promptly so the durable store is not left with untracked or uncommitted output.`],
  interplay: text`It records local effects of ${link(id.bundleGeneration, "Bundle Generation")} and ${link(id.bundleSharing, "Bundle Sharing")}.`,
});

export const providerSecrets = define({
  id: id.providerSecrets, name: "Publishing Provider Secrets", aliases: ["Provider Secrets"], kind: "mechanism", searchFacet: false, appAreaIds: area,
  definition: text`The private per-provider file in a Meadow Home where a publishing destination keeps credentials and other values that must not be shared.`,
  mechanics: [
    text`Each provider has app/publishing_providers/<provider>/pp_secrets.yaml beside its ordinary configuration. A bundle can have its own provider secrets under its configuration directory.`,
    text`Meadow Home Git history excludes these files through Meadow's managed ignore rules, so secrets never enter commits, checkpoints, or shared fixtures. Each provider defines and validates the fields it stores.`,
  ],
  interplay: text`${link(id.publishing, "Publishing")} reads a destination's credentials from these files, while ${link(id.git, "Meadow Home Git History")} records the rest of the Home. They are separate from the ${link(id.runtimeService, "Runtime capability")} that authenticates official clients to the local Runtime.`,
});

export const sharingConcepts = [publishing, localExport, publicationRevision, newerVersionLink, s3, deletion, git, providerSecrets] as const;
