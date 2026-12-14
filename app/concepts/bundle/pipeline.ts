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

import { coreConceptIds as id } from "../ids.js";
import { conceptLink as link, conceptText as text, defineMeadowConcept as define } from "../language.js";

export const pipeline = define({
  id: id.pipeline, name: "Pipeline", kind: "process", appAreaIds: [id.bundle],
  definition: text`The sequence that turns material from one or more ${link(id.source, "sources")} into output for a ${link(id.sink, "sink")}.`,
  mechanics: [text`${link(id.bundleCuration, "Curation")} selects pages. ${link(id.bundlePlacement, "Placement")} determines their addresses. ${link(id.htmlGeneration, "HTML Generation")} renders the site. One Preview action can run several stages.`],
  interplay: text`${link(id.bundleReview, "Review")} presents generated output before ${link(id.bundleSharing, "Sharing")} delivers it.`,
});

export const sink = define({
  id: id.sink, name: "Sink", kind: "interface", appAreaIds: [id.bundle],
  definition: text`A destination that receives output from a ${link(id.pipeline, "pipeline")}.`,
  mechanics: [text`A generated site receives pages and assets at destination-relative paths. Sharing can then deliver a reviewed version to a local export folder or publishing destination.`],
  interplay: text`A sink receives output while a ${link(id.source, "Source")} supplies material for selection.`,
});
