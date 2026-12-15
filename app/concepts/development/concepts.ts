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
// Dev Tools opens and SpecBench scenarios start from, and the local services they use.

export const savedState = define({
  id: id.savedState, name: "Saved State", kind: "artifact",
  definition: text`A reproducible ${link(id.meadowHome, "Meadow Home")} starting point, together with any service state it depends on, that development tooling and acceptance scenarios can open.`,
  mechanics: [
    text`Its origin is an ${link(id.emptyHome, "Empty Home")}, a ${link(id.homeFixture, "Home Fixture")}, or a ${link(id.checkpoint, "Checkpoint")}. One shared opener serves Dev Tools and SpecBench, so a scenario's starting state is exactly what a developer opens for manual QA.`,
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
    text`Dev Tools restores every part into a new home and fresh partitions on the current code. Source locations in configuration, retained snapshots, and pending proposals move together into the restored home; relocation alone never creates a source update or makes a valid proposal stale. Older home formats upgrade through normal startup; newer or unsupported formats cannot be opened.`,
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
    text`One owner starts shared containers when needed and hands out partitions with string identities, such as a SpecBench worker or a Dev Tools fork. A partition names the storage bucket and table prefix; containers stop only when no partition is leased.`,
    text`Built-in service parts provide object storage and the static web server; mounted extensions contribute additional parts. Each part knows how to start, clear, capture, and restore its partition.`,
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
  definition: text`The development tools a developer moves between: Dev Tools, ${link(id.specBench, "SpecBench")}, and any mounted extension tools.`,
  mechanics: [
    text`Dev Tools and SpecBench are built in. A directory mounted at tools/meadow-extension adds tools through its tools.json; each entry names a label, candidate local URLs, an optional path on a shared origin, and an ensure executable. Without that mount the directory holds only the built-in tools.`,
    text`Every tool's header has a Tools menu listing the whole directory with the current tool marked. Each server answers the menu from /api/tools after checking which tools answer; a tool that is not running is shown disabled with that reason.`,
    text`A page mounted under a base path on a shared origin links relatively to tools mounted beside it, so the menu works through whichever origin served the page. Other links use the tool's local URL.`,
    text`Launching any tool ensures the rest. tools/dev and tools/specbench run tools/ensure-tools after their own tool is healthy; it reuses healthy instances without restarting them, opens no browser, and runs each extension tool's ensure executable.`,
  ],
  interplay: text`Dev Tools opens ${link(id.savedState, "Saved States")}; the SpecBench viewer hands a ${link(id.checkpoint, "Checkpoint")} to the Dev Tools instance the directory lists.`,
});

export const specBench = define({
  id: id.specBench, name: "SpecBench", aliases: ["specification workbench", "E2E suite", "report viewer"], kind: "service",
  definition: text`The specification and verification workbench: executable scenarios, the documentation they verify, and the recorded evidence of each run, together with a viewer that reopens any recorded moment as a development starting point.`,
  mechanics: [
    text`Scenarios under app/specbench/specs describe behavior in prose linked to concepts and verify it by driving Meadow end to end. Each run records videos, logs, screenshots, and a ${link(id.checkpoint, "Checkpoint")} at every phase boundary.`,
    text`At run start, SpecBench records the base revision and a local Git commit of the working tree, including staged and unstaged edits, deletions, new non-ignored files, and the bound Linkrange library source. A private index and a dedicated reference keep the snapshot available without changing the developer's branch or staging area. Adding results to a run requires the same source tree.`,
    text`A local run can have a display name and description. The description starts with the run notes. Edits appear in run lists, Change Sets and future shares while the run ID, captured evidence, source revision and existing publications stay fixed.`,
    text`The viewer under app/specbench/viewer presents runs alongside the concepts and documents they exercise. Opening a checkpoint hands its ${link(id.savedState, "Saved State")} to Dev Tools, so the exact recorded state becomes a place to keep developing.`,
    text`Runs, ${link(id.changeSet, "Change Sets")}, and ${link(id.reportPublication, "Report Publications")} share one artifact root chosen by ${link(id.toolingConfiguration, "Tooling Configuration")}.`,
  ],
  interplay: text`SpecBench and Dev Tools are the built-in members of the ${link(id.toolDirectory, "Tool Directory")}. Specification text, verification, and the development environment meet at the same checkpoints, so the same artifact serves review and development.`,
});

export const scenarioViewLink = define({
  id: id.scenarioViewLink, name: "Scenario View Link", kind: "mechanism",
  definition: text`A report URL that restores the selected evidence and visible controls on the reports list, a run overview, or an acceptance scenario.`,
  mechanics: [
    text`The query records the one-based tick, playback speed, log sources and levels, evidence tab, selected resources and file lenses, open menus, scroll positions, and floating concept details. Run overviews also retain their filter selections and customized mixes, result subtab, media size and speed, expanded filter rows, documentation browser and search, document display options, and open concept windows. Default settings can be omitted. Opening the URL applies the view after its captured evidence loads and leaves playback paused.`,
    text`Browse docs groups documents by app area and nests subareas under their parents. The UI areas tab focuses on the UI hierarchy. The Workflows tab shows each workflow once across its declared app areas. Concepts classified as workflow subareas remain in App areas. Expanding a workflow reveals its numbered steps in order. The link restores the selected tab, expanded workflows, and catalog search.`,
    text`A run overview shows the To review row only when one of its scenarios has a pending or completed review. Incomplete always shows its count. Completed shows its count when at least one review is complete. Other filters do not hide the row. When the run has no matching reviews, a saved review filter or log view leaves the scenarios visible.`,
    text`The review menu in run details and on a scenario page shows the review status and editable note. Pending and completed reviews can be deleted with confirmation, including reviews without a note. Deletion removes that review, its note, and its log entries across local runs. The scenario can then be marked for a new review.`,
    text`On a run overview, Concepts lists acceptance concepts without a dedicated filter. Contributed concepts have their own row named for the run’s source. Each row starts on All and has independent type tabs. Changing tabs only changes which choices are shown. Selected pills lead the preview, and the All button clears only that row’s selections. The view link restores both tabs and expanded lists.`,
    text`Feature flags appear first among the run filters when scenarios explicitly declare them. Each declaration sets a boolean in the isolated ${link(id.meadowHome, 'Meadow Home')} and records that choice in the report. Selecting a flag shows both states. Its nested On and Off choices narrow to scenarios declaring true or false respectively. An omitted flag makes no coverage claim. A run with no declarations has no Feature flags row. Before Starts with, each scenario lists its declared flags, their On or Off states and whether each state matches the default captured at run time. Older reports use the current default when available. Each flag links back to that state in the run overview.`,
    text`The browser address tracks the current view in both the local Node-backed report and its standalone static export. Static navigation keeps the query within its hash route, so links work under a nested hosting path without a server fallback.`,
    text`A ${link(id.changeSet, "Change Set")} page records its open comparison, the unchanged-items toggle, and the scroll positions of each comparison pane, so a link reopens the same change at the same place.`,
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
    text`Callouts also target a ${link(id.changeSet, "Change Set")}'s description, its listed changes, and individual rows on either side of a comparison. The comparison is not a native modal dialog, so the callout tools remain usable over it; a target inside it records which side and comparison row it belongs to. Escape cancels picking or an open callout editor before it closes the comparison.`,
  ],
  interplay: text`${link(id.scenarioViewLink, "Scenario View Links")} carry both the view and its callouts. A report callout explains captured evidence; it is distinct from the product's ${link(id.callout, "Callout")} abstraction.`,
  implementationRoles: ["author-and-present"] as const,
});

export const toolingConfiguration = define({
  id: id.toolingConfiguration, name: "Tooling Configuration", kind: "mechanism",
  definition: text`A shared configuration for development tools, acceptance capture, and report publication.`,
  mechanics: [
    text`A .meadow-tooling.json file in the checkout supplies versioned JSON configuration; MEADOW_TOOLING_CONFIG explicitly selects another file. An adjacent .local.json file can override its fields. Relative paths resolve against the selected file, so every process agrees on their location. One resolver supplies the artifact root, persistent report-operation directory, capture profile, and optional publication destination to the runner, reporter, assembler, viewer, and Dev Tools. Artifact paths are configurable; the default is ~/meadow-specbench-artifacts/meadow.`,
    text`Additional labeled artifact sources can be configured for browsing, including configurationFile references that retain each source’s own local overrides. Each source has a distinct root and publication destination. Run URLs retain the source identity even when two sources contain the same local run ID. A capture records its actual mounted extensions independently of the configured profile.`,
    text`Publication requires an explicit AWS profile, bucket, nonempty path prefix, and HTTPS public base URL. These are developer tooling settings and never read credentials from a Meadow Home.`,
  ],
  interplay: text`The configuration supplies the artifact sources and destinations used by ${link(id.reportPublication, "Report Publication")}.`,
});

export const reportPublication = define({
  id: id.reportPublication, name: "Report Publication", kind: "artifact",
  definition: text`An immutable, shareable static website containing completed acceptance runs and any ${link(id.changeSet, "Change Sets")} that compare them.`,
  mechanics: [
    text`Run specs starts every scenario in the current capture profile. Share opens a run picker, reviews the AWS profile, bucket, path, and final URL, then explicitly publishes. Failed tests can be shared after their evidence finishes assembling. Missing or incompatible origin records and incomplete captures block publication.`,
    text`Each publication receives an export timestamp and unique suffix. An exclusive S3 reservation prevents replacing a previous publication. Scenario evidence, checkpoint packets, and the two browser builds can progress alongside bounded parallel uploads. S3 can copy large files from the previous publication at that destination when their freshly computed content hashes and types match and the source object still has its recorded ETag. Each copy belongs to the new report. If copying fails, SpecBench uploads the local bytes. The entry page uploads last and must match the public response before SpecBench records the receipt.`,
    text`Large shares export scenarios concurrently. Checkpoint packets read captured Git blobs directly and relocate home-specific paths. Identical scenario responses share one file, and large values in service snapshots refer to the report’s own Git blobs. The static viewer reconstructs the original values when a reviewer opens the snapshot. SpecBench compresses large manifests, preserves media byte ranges, and can reopen a file to retry an interrupted upload.`,
    text`Share accepts any selection of runs and Change Sets. Selecting a Change Set includes its Before and After runs, which the picker shows as required by it; each run is included once. Runs from different configured artifact sources can be published together to the chosen destination when each is eligible on its own. The plan fingerprints every selected Change Set, and publication stops if one changes after review. The website packages each Change Set's description and generated comparison, and its navigation offers a Change Sets tab.`,
    text`With the interactive browser app included, Open in Browser restores a ${link(id.checkpoint, "Checkpoint")} using the app built from its run's saved source. Each share rebuilds every distinct commit in an isolated directory. Matching locked dependency installs and compiler intermediates can be reused between builds. Before and After use their own builds and checkpoint packets. Runs predating source capture share evidence only. A missing recorded commit or failed build stops interactive publication.`,
    text`Published documentation comes from the selected runs' captured catalogs. Current checkout implementation details and boundaries are omitted. The site contains only the selected runs, offers no public publication index, and works without authentication.`,
    text`Sharing details expand the progress bar into concurrent tasks. Select elapsed time while sharing or the duration in Shared history to see their overlapping intervals. Total time runs from job creation through public verification. Timing stays on the local receipt. The CLI uses the same publication module and supports --publish --repeat COUNT to time independent shares of a fixed selection and report their median. Spec runs and publishing run in background processes, with progress logs and explicit cancellation. Publication receipts survive local artifact cleanup. Shared operation ownership prevents overlapping runs, publication, and environment changes.`,
  ],
  interplay: text`${link(id.toolingConfiguration, "Tooling Configuration")} chooses where reports are captured and published. ${link(id.scenarioViewLink, "Scenario View Links")} and ${link(id.reportCallout, "Report Callouts")} navigate and explain the published evidence.`,
});

export const changeSet = define({
  id: id.changeSet, name: "Change Set", kind: "artifact",
  definition: text`A saved, labeled review of what changed between two completed acceptance runs, with an optional author-written description.`,
  mechanics: [
    text`A Change Set records an explicit Before run and After run, each qualified by its artifact source, a label, and an optional Markdown description. The label and description can be edited; the pair of runs cannot. The Change Sets tab lists them beside Test Runs and Shared.`,
    text`The comparison is not stored. It is generated on demand from the two runs' captured evidence by the current reporting code and cached by its inputs and schema versions. Scenarios are matched by scenario ID and documents by document ID, and each is reported as added, removed, or modified; documents read as Created, Deleted, or Modified. Unchanged items can be shown on request.`,
    text`Each run captures a versioned review snapshot of the whole declared suite when it starts: every scenario's title, description, sections, checkpoints, and test source as they were declared, whether or not the scenario ran. A comparison between runs with review snapshots is complete. Older runs fall back to their declared inventory or only to the scenarios they executed, and the page states which limitation applies. A scenario that was not run is shown as declared but not run; nothing is filled in from the current checkout.`,
    text`Scenario text is compared through the same review projection that the simplified Test Code view shows, so a comparison reads like the scenario page. Opening a change shows a full-size comparison with Before and After side by side on wide screens and stacked on narrow ones. Removed rows are red and marked with a minus; added rows are green and marked with a plus. It opens at the first change and moves to the previous or next change.`,
    text`The run overview offers the Change Sets that include it, with none selected initially. Selecting one filters the run to affected scenarios. Added, Modified, and Deleted refine the selection alongside other filters and custom mixes. The Before run lists additions in a dialog, and the After run lists deletions there. A declared change without an execution in this run is listed separately. Scenario annotations start on in every view and offer the change status, the other execution when available, and the same comparison as the Change Set page. A shared overview uses only Change Sets included in the publication.`,
    text`Change Set Markdown is rendered without raw HTML; only web and mail links are followed.`,
  ],
  interplay: text`${link(id.reportPublication, "Report Publication")} packages Change Sets with the runs they compare, ${link(id.scenarioViewLink, "Scenario View Links")} restore an open comparison, and ${link(id.reportCallout, "Report Callouts")} can explain individual rows. A Change Set describes differences between acceptance runs; it is distinct from the product's ${link(id.sourceChange, "Source Changes")}.`,
  implementationRoles: ["review-changes"] as const,
});

export const developmentConcepts = [savedState, emptyHome, homeFixture, checkpoint, homeCommit, exemplarySpec, localServices, serviceTarget, toolDirectory, specBench, scenarioViewLink, reportCallout, toolingConfiguration, reportPublication, changeSet] as const;
