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

// Development concepts name the machinery around the product: the states that
// Dev Tools opens and E2E scenarios start from, and the local services they use.

export const savedState = define({
  id: id.savedState, name: "Saved State", kind: "artifact",
  definition: text`A reproducible ${link(id.meadowHome, "Meadow Home")} starting point, together with any service state it depends on, that development tooling and acceptance scenarios can open.`,
  mechanics: [
    text`Its origin is an ${link(id.emptyHome, "Empty Home")}, a ${link(id.homeFixture, "Home Fixture")}, or a ${link(id.checkpoint, "Checkpoint")}. One shared opener serves Dev Tools and E2E, so a scenario's starting state is exactly what a developer opens for manual QA.`,
    text`Every opened saved state lives in its own home folder selected by MEADOW_HOME_DIRECTORY_OVERRIDE. The developer's real Meadow Home is never moved or replaced; Dev Tools opens it separately as Normal.`,
    text`Opening only writes files. Tooling never initializes Git or commits: the application or CLI establishes the home's first commit through shared runtime startup code, exactly as on a user's first launch.`,
    text`Opening reports what is being QA-ed: origin, the checkpoint it came from, ${link(id.serviceTarget, "Service Target")}, leased ${link(id.localServices, "Local Services")} partitions, the home path, the capturing code revision against the current checkout, and any home format upgrade applied on open.`,
  ],
  interplay: text`${link(id.sourceChange, "Source Changes")} apply to any open saved state whose isolated source graph they target, including a forked ${link(id.checkpoint, "Checkpoint")}.`,
  implementationRoles: ["open-fixture", "open-for-qa"] as const,
});

export const emptyHome = define({
  id: id.emptyHome, name: "Empty Home", aliases: ["Missing config", "fresh install"], kind: "state",
  definition: text`A ${link(id.savedState, "Saved State")} whose ${link(id.meadowHome, "Meadow Home")} folder does not exist yet.`,
  mechanics: [text`It reproduces a fresh install. The application creates the folder, writes its format manifest, and records the initial Meadow Home commit.`],
  interplay: text`It is distinct from a minimal ${link(id.homeFixture, "Home Fixture")}, which already contains application configuration and a source graph.`,
});

export const homeFixture = define({
  id: id.homeFixture, name: "Home Fixture", aliases: ["Fixture", "Home Fixtures"], kind: "artifact",
  definition: text`A hand-authored ${link(id.savedState, "Saved State")} checked in under shared_data/home_fixtures, paired with the fixture source graphs it references.`,
  mechanics: [
    text`Fixtures contain only authored files. A quickcheck rejects generated or machine-local content such as bundle raw and build folders, Git metadata, local resource overrides, secrets, and logs.`,
    text`Nothing writes fixtures automatically. Adding one is a deliberate change because development QA and acceptance scenarios both depend on it.`,
  ],
  interplay: text`Opening a fixture copies its files, isolates its source graphs, and rewrites source directories to the opened home. A ${link(id.checkpoint, "Checkpoint")} captures what a scenario did after starting from one.`,
});

export const checkpoint = define({
  id: id.checkpoint, name: "Checkpoint", kind: "artifact",
  definition: text`A named phase boundary in an acceptance scenario that captures a restorable ${link(id.savedState, "Saved State")}.`,
  mechanics: [
    text`Each checkpoint commits the complete ${link(id.meadowHome, "Meadow Home")}, including its Git repository, ignored files, generated bundle data, and isolated source graphs, into the scenario's artifact state repository. Every participating service part commits its state at the same moment.`,
    text`Checkpoint text can link concepts. Passing keyFrames to checkpoint captures their review image at that boundary and explicitly associates each concept with it. The simplified Test Code view displays the checkpoint prose at the code indentation, with concept-labelled thumbnails and the same hover preview as the timeline.`,
    text`It records the active service parts, the home format version, the application version, and the code revision. Capture refuses to run if the home is configured for anything other than ${link(id.localServices, "Local Services")}.`,
    text`Opening a checkpoint restores every part into a new home and fresh partitions: the captured data on the current code. Source locations in configuration, retained snapshots, and pending proposals move together into the restored home; relocation alone never creates a source update or makes a valid proposal stale. Older home formats upgrade through normal startup; newer or unsupported formats cannot be opened.`,
  ],
  interplay: text`A checkpoint is not a ${link(id.sourceSnapshot, "Source Snapshot")}; a scenario may checkpoint a home that contains many source snapshots. Commits made by the home itself during a run are ${link(id.homeCommit, "Home Commits")}.`,
  implementationRoles: ["capture", "restore"] as const,
});

export const homeCommit = define({
  id: id.homeCommit, name: "Home Commit", aliases: ["Home Commits"], kind: "artifact",
  definition: text`A Git commit made in a ${link(id.meadowHome, "Meadow Home")} and observed during an acceptance run.`,
  mechanics: [text`Run manifests list home commits separately from ${link(id.checkpoint, "Checkpoints")}. The first one, initial Meadow Home commit, is made by runtime startup.`],
  interplay: text`Home commits are application behavior under test; ${link(id.checkpoint, "Checkpoints")} are test-authored phase boundaries.`,
});

export const exemplarySpec = define({
  id: id.exemplarySpec, name: "Exemplary Spec", kind: "artifact", searchFacet: true,
  definition: text`An acceptance scenario deliberately held to a higher standard as part of a small reference set for improving all specs.`,
  mechanics: [
    text`Clearly described sections operate at the level of intent. Like deep modules, each section closes over a cohesive set of non-trivial steps. A section for nearly every line of code is too granular; too few sections leave meaningful phases unexplained.`,
    text`The description and sections link to concepts. Using the ubiquitous language makes the scenario conceptually cohesive and helps its reader remember the important ideas and areas it exercises.`,
    text`Mark a scenario with an explicit concept annotation for Exemplary Spec, keeping the connection in metadata and its description focused on the behavior under test. The concept filter gathers this deliberately small set so its qualities can be examined, refined, and translated into guidance for every spec.`,
  ],
  interplay: text`${link(id.checkpoint, "Checkpoints")} name useful states reached within these intent-level sections and can capture concept-linked keyframes as evidence.`,
});

export const localServices = define({
  id: id.localServices, name: "Local Services", kind: "service",
  definition: text`Locally run stand-ins for hosted backends, shared by acceptance scenarios and development tooling through leased partitions.`,
  mechanics: [
    text`One owner starts shared containers when needed and hands out partitions with string identities, such as an E2E worker or a Dev Tools fork. A partition names the storage bucket and table prefix; containers stop only when no partition is leased.`,
    text`Service parts are contributed by the open core (object storage and the static web server) and by mounted extensions. Each part knows how to start, clear, capture, and restore its partition.`,
  ],
  interplay: text`A ${link(id.serviceTarget, "Service Target")} of Local points an opened ${link(id.savedState, "Saved State")} at its leased partitions.`,
  implementationRoles: ["hold-containers", "serve-partition"] as const,
});

export const serviceTarget = define({
  id: id.serviceTarget, name: "Service Target", kind: "state",
  definition: text`The backend an opened ${link(id.savedState, "Saved State")} talks to: Local or Hosted Development.`,
  mechanics: [text`Local is the default action. Hosted Development is an explicit choice and is unavailable, with a reason, when the saved state already holds state in ${link(id.localServices, "Local Services")}, such as published content or a signed-in account.`],
  interplay: text`A forked ${link(id.checkpoint, "Checkpoint")} that used local services must stay Local; mixing its captured references with a hosted backend could not work.`,
});

export const toolDirectory = define({
  id: id.toolDirectory, name: "Tool Directory", aliases: ["Tools menu", "extension tools"], kind: "mechanism",
  definition: text`The development tools a developer moves between: Dev Tools, the E2E report viewer, and any mounted extension tools.`,
  mechanics: [
    text`Dev Tools and the E2E report viewer are built in. A directory mounted at tools/meadow-extension adds tools through its tools.json; each entry names a label, candidate local URLs, an optional path on a shared origin, and an ensure executable. Without that mount the directory holds only the built-in tools.`,
    text`Every tool's header has a Tools menu listing the whole directory with the current tool marked. Each server answers the menu from /api/tools after checking which tools answer; a tool that is not running is shown disabled with that reason.`,
    text`A page mounted under a base path on a shared origin links relatively to tools mounted beside it, so the menu works through whichever origin served the page. Other links use the tool's local URL.`,
    text`Launching any tool ensures the rest. tools/dev and tools/packet run tools/ensure-tools after their own tool is healthy; it reuses healthy instances without restarting them, opens no browser, and runs each extension tool's ensure executable.`,
  ],
  interplay: text`Dev Tools opens ${link(id.savedState, "Saved States")}; the report viewer hands a ${link(id.checkpoint, "Checkpoint")} to the Dev Tools instance the directory lists.`,
});

export const scenarioViewLink = define({
  id: id.scenarioViewLink, name: "Scenario View Link", kind: "mechanism",
  definition: text`A report URL that restores the selected evidence and visible controls on the reports list, a run overview, or an acceptance scenario.`,
  mechanics: [
    text`The query records the one-based tick, playback speed, log sources and levels, evidence tab, selected resources and file lenses, open menus, scroll positions, and floating concept details. Run overviews also retain their filter selections and customized mixes, result subtab, media size and speed, expanded filter rows, documentation browser and search, document display options, and open concept windows. Default settings can be omitted. Opening the URL applies the view after its captured evidence loads and leaves playback paused.`,
    text`The same view state works in the local Node-backed report and its standalone static export. Static navigation keeps the query within its hash route, so links work under a nested hosting path without a server fallback. Copy view link flushes pending scroll changes before copying.`,
  ],
  interplay: text`A ${link(id.reportCallout, "Report Callout")} adds shareable explanation to an element within this view; neither mechanism changes the recorded acceptance evidence.`,
  implementationRoles: ["query-state"] as const,
});

export const reportCallout = define({
  id: id.reportCallout, name: "Report Callout", kind: "mechanism",
  definition: text`A reader-authored explanation associated with an element in a published specification report export, forming a tour across its pages and included runs.`,
  mechanics: [
    text`An explicitly opted-in website export offers a Callout control. Hovering highlights a target; selecting it opens a plain-text editor without activating the target. Each callout stores its local report page, element reference, content, and view query in the URL. The shared tour travels with links throughout the export, including links opened in another tab. A tour can visit the reports list, run overviews, scenarios, and different runs included in that same export. Selecting, cycling to, or reopening a callout restores its captured tab, tick, filters, selected resources, open menus, scroll positions, and concept window before locating the target. View snapshots exclude the annotation list itself. Readers can cycle, close, reopen, delete, or share the annotations without a write API.`,
    text`Callouts are available only when the exporter enables them. Ordinary live reports and exports omit authoring controls. Element references prefer semantic anchors and otherwise use a structural path within the viewer version. A missing target is reported rather than attached to another element.`,
  ],
  interplay: text`${link(id.scenarioViewLink, "Scenario View Links")} carry both the view and its callouts. A report callout explains captured evidence; it is distinct from the product's ${link(id.callout, "Callout")} abstraction.`,
  implementationRoles: ["author-and-present"] as const,
});

export const developmentConcepts = [savedState, emptyHome, homeFixture, checkpoint, homeCommit, exemplarySpec, localServices, serviceTarget, toolDirectory, scenarioViewLink, reportCallout] as const;
