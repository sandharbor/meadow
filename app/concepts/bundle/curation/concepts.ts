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

import { designPressureIds } from "../../documentIds.js";
import { coreConceptIds } from "../../ids.js";
import { conceptLink, conceptText, defineMeadowConcept } from "../../language.js";

const curationArea = [coreConceptIds.bundleCuration] as const;

export const blacklist = defineMeadowConcept({
  id: coreConceptIds.blacklist,
  name: "Bundle Node Blacklisting",
  aliases: ["Bundle Page Blacklisting", "Blacklist"],
  kind: "mechanism",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`The explicit exclusion of a ${conceptLink(coreConceptIds.fileNode, "source file")} or a ${conceptLink(coreConceptIds.folderNode, "folder")} and its subtree from a bundle.`,
  mechanics: [
    conceptText`A page blacklist stops traversal through that page; independent routes can retain its descendants. Blacklisting a folder excludes its entire subtree, including descendants linked from elsewhere.`,
    conceptText`Removing the blacklist restores pages that remain reachable under the bundle's other constraints.`,
  ],
  interplay: conceptText`Blacklisting constrains ${conceptLink(coreConceptIds.tracking, "Bundle Node Tracking")} and protects the generated graph before ${conceptLink(coreConceptIds.htmlGeneration, "HTML Bundle Generation")}.`,
});

export const bundleConfig = defineMeadowConcept({
  id: coreConceptIds.bundleConfig,
  name: "Bundle Node Configuration",
  aliases: ["Bundle Page Configuration", "Bundle Config"],
  kind: "artifact",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`The durable configuration that records a bundle node's inclusion and applicable traversal or membership choices.`,
  mechanics: [
    conceptText`${conceptLink(coreConceptIds.fileNode, "File Nodes")} and ${conceptLink(coreConceptIds.folderNode, "Folder Nodes")} can have traversal depths. A ${conceptLink(coreConceptIds.collectionNode, "Collection Node")} records its ordered members by ID.`,
    conceptText`Curation tracking and simple settings save immediately. Traversal edits and exclusions with wider graph effects are staged in a sourcing proposal; Later preserves the draft and Discard restores accepted configuration. Acceptance commits the reviewed settings with their captured material.`,
  ],
  interplay: conceptText`${conceptLink(coreConceptIds.overrides, "Page Configuration Overrides")} exposes pages whose settings differ from bundle defaults; ${conceptLink(coreConceptIds.initialPage, "Initial Bundle Page")} has additional invariants.`,
});

export const callout = defineMeadowConcept({
  id: coreConceptIds.callout,
  name: "Callout",
  kind: "interface",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`A contextual message or action surface that textually explains a system condition requiring attention.`,
  mechanics: [
    conceptText`A callout remains tied to the condition that produced it and offers only actions that can resolve or inspect that condition.`,
  ],
  interplay: conceptText`Callouts surface conditions such as ${conceptLink(coreConceptIds.sensitive, "Sensitive Bundle Pages")}, untracked pages before generation, and failures handled by ${conceptLink(coreConceptIds.startupRecovery, "Safe Startup Recovery")}.`,
});

export const filters = defineMeadowConcept({
  id: coreConceptIds.filters,
  name: "Custom Filtering",
  aliases: ["Command Selector", "Command Filter", "Custom Filter", "Custom Filters", "Filters", "Filter"],
  kind: "mechanism",
  searchFacet: false,
  appAreaIds: curationArea,
  subAreas: [{ areaId: coreConceptIds.bundleCuration, order: 1 }],
  definition: conceptText`The curation feature for creating and managing reusable rules that select and optionally act on matching pages.`,
  mechanics: [
    conceptText`An enabled filter appears in matching nodes' hover explanations even without a Highlight action. The explanation shows its highlight color when present and + sensitive when its Mark Sensitive action applies. Saving an edited filter immediately updates the node presentation.`,
    conceptText`A Command Selector passes deterministic batches of candidate nodes and initial-node context to an external program through versioned JSON. The Runtime schedules real subprocesses, validates exactly one boolean decision per node, and shares those decisions with Curation, source review and the CLI. Defaults are four nodes per batch and four simultaneous invocations.`,
    conceptText`Command evaluation starts automatically and reconciles captured input changes. Exact successful invocations, including their batch peers, are cached locally across reopening and Runtime restarts. Actions and display names do not invalidate classification. Rerun bypasses cached decisions; external dependencies and remote model changes require that explicit refresh.`,
    conceptText`Progress distinguishes cached completion, pending, running and failed nodes. Pause stops new batches while active batches finish. Errors retain bounded diagnostics and affected nodes; repair the program and rerun. A superseded input revision cannot replace current decisions.`,
    conceptText`While command results are unresolved, the view explains that classification is incomplete and preserves known filter restrictions while keeping unresolved possible matches visible; completed matches can already supply highlights.`,
    conceptText`Custom filters define matching criteria and optional actions, can be viewed alone, and are evaluated against changing page data. Their matching sets can participate in ${conceptLink(coreConceptIds.filterMixing, "Filter Mixing")}.`,
  ],
  interplay: conceptText`Specialized filters expose ${conceptLink(coreConceptIds.frontier, "Frontier Bundle Pages")}, ${conceptLink(coreConceptIds.sensitive, "Sensitive Bundle Pages")}, ${conceptLink(coreConceptIds.overrides, "Page Configuration Overrides")}, and ${conceptLink(coreConceptIds.linkGap, "In-Link Gaps")}. A Mark Sensitive action provides ${conceptLink(coreConceptIds.filterSensitivity, "Filter-Derived Sensitivity")}.`,
});

export const filterMixing = defineMeadowConcept({
  id: coreConceptIds.filterMixing,
  name: "Filter Mixing",
  aliases: ["Filter Mix", "Mix Filters"],
  kind: "mechanism",
  searchFacet: false,
  appAreaIds: curationArea,
  subAreas: [{ areaId: coreConceptIds.bundleCuration, order: 2 }],
  definition: conceptText`The curation feature for combining filter results into a set expression that determines the visible pages.`,
  mechanics: [
    conceptText`Any combines matching sets, All intersects them, and Without subtracts later terms from the first. Groups and term order determine how the expression is evaluated.`,
    conceptText`Solo and hidden choices produce a default mix. The Mix Filters editor supports changing operators, grouping and reordering terms, and resetting the mix. Graph and list views use the same result.`,
  ],
  interplay: conceptText`Mixes combine built-in filters, selection, ${conceptLink(coreConceptIds.folderFilter, "Source Folder Filters")}, and rules from ${conceptLink(coreConceptIds.filters, "Custom Filtering")}. Mixing existing filters does not require creating a custom filter.`,
});

export const sourceSensitivity = defineMeadowConcept({
  id: coreConceptIds.sourceSensitivity,
  name: "Source-Marked Sensitivity",
  aliases: ["Source Sensitivity", "Source-Sensitive"],
  kind: "mechanism",
  searchFacet: true,
  parentId: coreConceptIds.sensitive,
  appAreaIds: [coreConceptIds.bundleCuration, coreConceptIds.bundleSourcing],
  definition: conceptText`Sensitivity declared directly in source material, such as meadow-sensitive: true YAML front matter in a Markdown file.`,
  mechanics: [
    conceptText`The captured source marking makes that node sensitive independently of custom filters. Source review uses the marking in its reviewed capture; accepting the capture carries it into curation.`,
    conceptText`Marking or unmarking a Markdown source edits its front matter. Removing that marking does not remove sensitivity supplied by an enabled Mark Sensitive filter. Sensitivity does not propagate to descendants or collection members.`,
  ],
  interplay: conceptText`${conceptLink(coreConceptIds.sourceSnapshot, "Source Snapshots")} retain the marking. Source markings and ${conceptLink(coreConceptIds.filterSensitivity, "Filter-Derived Sensitivity")} both contribute to the effective state of a ${conceptLink(coreConceptIds.sensitive, "Sensitive Bundle Node")}.`,
  implementationRoles: ["apply-source-marking"] as const,
});

export const filterSensitivity = defineMeadowConcept({
  id: coreConceptIds.filterSensitivity,
  name: "Filter-Derived Sensitivity",
  aliases: ["Sensitivity Filters", "Sensitive via Filter"],
  kind: "mechanism",
  searchFacet: true,
  parentId: coreConceptIds.sensitive,
  appAreaIds: curationArea,
  definition: conceptText`An enabled custom filter's Mark Sensitive action makes matching nodes effectively sensitive, even when their source does not mark them sensitive.`,
  mechanics: [
    conceptText`Effective sensitivity combines ${conceptLink(coreConceptIds.sourceSensitivity, "Source-Marked Sensitivity")} with matches from enabled bundle and global filters that have a Mark Sensitive action. Filter matches follow each filter's selector criteria and do not rewrite source sensitivity markings.`,
    conceptText`An unresolved Command Selector is neither a negative decision nor a completed assessment. Union and intersection preserve known answers; automatic tracking, sensitivity confirmation and generation require the relevant assessment to be resolved. A force rerun immediately exposes unresolved status and prevents policy decisions until replacement classification succeeds.`,
    conceptText`The selected node's Sensitive badge has a question-mark explanation. A source marking explains meadow-sensitive in the source; otherwise the explanation lists every enabled filter supplying sensitivity.`,
    conceptText`Source review identifies these pages as Sensitive via filter. Its automatic tracking skips them and lists the exact skipped pages in the ${conceptLink(coreConceptIds.trackingChangesPanel, "Tracking Changes Panel")} before acceptance. Acceptance includes their source material in the snapshot without automatically tracking it.`,
    conceptText`For example, a filter matching titles containing confidential can protect newly discovered notes and planning pages while allowing a public update from the same source change to be tracked.`,
  ],
  interplay: conceptText`${conceptLink(coreConceptIds.filters, "Custom Filters")} supply the matching rules and action; their matches become ${conceptLink(coreConceptIds.sensitive, "Sensitive Bundle Pages")}. The assessment applies to ${conceptLink(coreConceptIds.sourceSnapshot, "Source Snapshots")} and constrains ${conceptLink(coreConceptIds.tracking, "Bundle Node Tracking")}.`,
  implementationRoles: ["derive-sensitivity", "assess-source-sensitivity"] as const,
});

export const folderFilter = defineMeadowConcept({
  id: coreConceptIds.folderFilter,
  name: "Source Folder Filter",
  aliases: ["Folder Filter"],
  kind: "ui-sub-area",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`The hierarchical filter for focusing curation on selected source folders.`,
  mechanics: [
    conceptText`It presents recursive page counts, nested activity, title filtering, soloing, hiding, and reset behavior. With multiple configured sources it groups folders beneath canonical source names, including zero-count sources; a single source omits that extra grouping. Folder controls identify a source by its stable identity plus the relative directory, so equal folder names stay independent and settings survive source rename and graph refresh within the editor session.`,
  ],
  interplay: conceptText`It changes the visible source scope without itself changing ${conceptLink(coreConceptIds.tracking, "Bundle Node Tracking")} or the structure of a ${conceptLink(coreConceptIds.folderBundles, "Folder-Derived Bundle")}.`,
});

export const frontier = defineMeadowConcept({
  id: coreConceptIds.frontier,
  name: "Frontier Bundle Page",
  aliases: ["Frontier", "Frontier Bundle Pages"],
  kind: "state",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`A reachable page just beyond the bundle's current traversal boundary.`,
  mechanics: [
    conceptText`The Frontier filter shows the frontier in both curation and sourcing. Viewing it changes no sources; a depth override or other boundary edit that would admit frontier pages enters sourcing as a pending proposal. Curation shows the frontier only while no source changes are waiting for review. Frontier depth bounds exploration beyond the normal traversal boundary. Depth overrides on frontier-only pages are ignored, including overrides that would shorten exploration; exhausted incoming-link traversal remains exhausted. Stop and exclusion policies still apply.`,
    conceptText`An embedded asset at the boundary remains directly trackable without expanding ordinary page traversal. Direct embeds in HTML pages are retained, including stylesheets, scripts, images, and embedded documents. Supported images in other source formats are retained when the image extension setting is enabled.`,
  ],
  interplay: conceptText`An ordinary frontier page is visible for boundary reasoning but cannot become a ${conceptLink(coreConceptIds.tracking, "tracked bundle page")} until the graph constraints admit it; required embedded assets are the deliberate exception.`,
});

export const frontierPendingSources = defineMeadowConcept({
  id: coreConceptIds.frontierPendingSources,
  name: "Newer source material pauses frontier exploration",
  kind: "behavioral-rule",
  searchFacet: false,
  parentId: coreConceptIds.frontier,
  appAreaIds: curationArea,
  definition: conceptText`The frontier is unavailable when live included sources differ from the capture being reviewed.`,
  mechanics: [conceptText`Rationale: Sourcing must not combine reviewed links with destinations discovered from different live material. A pending proposal alone does not prevent frontier exploration.`, conceptText`Example: With the frontier visible, rename a reachable page. The next frontier request explains why it is unavailable; both the reviewed capture and the accepted snapshot remain unchanged until their separate explicit actions.`],
  interplay: conceptText`This is a behavioral rule of ${conceptLink(coreConceptIds.frontier, "Frontier Bundle Pages")}.`,
});

export const frontierDismissal = defineMeadowConcept({
  id: coreConceptIds.frontierDismissal,
  name: "Disabling the frontier clears its unavailable notice",
  kind: "behavioral-rule",
  searchFacet: false,
  parentId: coreConceptIds.frontier,
  appAreaIds: curationArea,
  definition: conceptText`Turning off the frontier filter clears its unavailable notice without updating or accepting source material.`,
  mechanics: [conceptText`Rationale: Acknowledging a notice is not acceptance of source changes. Source review remains a separate user decision.`, conceptText`Example: After newer source material pauses exploration, turn off Frontier. The notice closes and the current proposal remains available.`],
  interplay: conceptText`This is a behavioral rule of ${conceptLink(coreConceptIds.frontier, "Frontier Bundle Pages")}.`,
});

export const frontierEmbeddedAssets = defineMeadowConcept({
  id: coreConceptIds.frontierEmbeddedAssets,
  name: "Embedded assets cross the traversal boundary",
  kind: "behavioral-rule",
  searchFacet: false,
  parentId: coreConceptIds.frontier,
  appAreaIds: curationArea,
  definition: conceptText`Files directly embedded in an included HTML page are retained at the traversal boundary. Embedded stylesheets and scripts in other source formats, and supported images when enabled, receive the same exception. Ordinary links receive no exception.`,
  mechanics: [conceptText`Rationale: Required embedded assets preserve an included page while ordinary links remain governed by traversal depth. This exception includes a directly embedded file without granting more traversal through that file; stop and exclusion policies still apply.`, conceptText`Example: At depth zero, an HTML page retains its stylesheet, script sources, SVG image, and iframe document. The iframe's own links do not gain additional depth. With image extension enabled, ![[diagram.png]] can retain the diagram, while [[diagram.png]] remains an ordinary frontier page.`],
  interplay: conceptText`This is a behavioral rule of ${conceptLink(coreConceptIds.frontier, "Frontier Bundle Pages")}.`,
});

export const frontierLiveDiscovery = defineMeadowConcept({
  id: coreConceptIds.frontierLiveDiscovery,
  name: "Frontier exploration checks live sources",
  kind: "behavioral-rule",
  searchFacet: false,
  parentId: coreConceptIds.frontier,
  appAreaIds: curationArea,
  definition: conceptText`Requesting the frontier verifies that live included sources still match the reviewed capture before showing additional pages.`,
  mechanics: [conceptText`Rationale: Frontier discovery is temporary and does not retain its page contents. Offline curation and generation continue from the accepted snapshot.`, conceptText`Example: Take the source directory offline: accepted pages still load, while requesting the frontier shows an unavailable notice.`],
  interplay: conceptText`This is a behavioral rule of ${conceptLink(coreConceptIds.frontier, "Frontier Bundle Pages")}.`,
});

export const initialPage = defineMeadowConcept({
  id: coreConceptIds.initialPage,
  name: "Initial Bundle Page",
  aliases: ["Initial Page"],
  kind: "entity",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`The depth-zero page that establishes the root of a page-derived bundle graph.`,
  mechanics: [
    conceptText`It cannot be untracked, blacklisted, or stripped of the constraints required to keep the bundle graph valid.`,
  ],
  interplay: conceptText`Its depth settings belong to the base bundle configuration rather than ${conceptLink(coreConceptIds.overrides, "Page Configuration Overrides")}.`,
});

export const labels = defineMeadowConcept({
  id: coreConceptIds.labels,
  name: "Graph Title Labels",
  aliases: ["Show Titles"],
  kind: "ui-sub-area",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`The graph overlay that displays page titles for nodes selected by a filter.`,
  mechanics: [
    conceptText`Each filter can request labels for its matches without changing which pages the filter selects.`,
  ],
  interplay: conceptText`Title labels explain the result of a ${conceptLink(coreConceptIds.filters, "Custom Filter")} without changing bundle membership or graph traversal.`,
});

export const linkGap = defineMeadowConcept({
  id: coreConceptIds.linkGap,
  name: "In-Link Gap",
  aliases: ["Link Gap"],
  kind: "mechanism",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`A measured difference between a page's source-graph in-links and the in-links represented in its bundle graph.`,
  mechanics: [
    conceptText`The in-link-gap filter calculates a useful threshold and identifies pages whose missing context may deserve review.`,
  ],
  interplay: conceptText`It is a specialized ${conceptLink(coreConceptIds.filters, "Custom Filter")} that reveals structural omissions rather than directly expanding the graph.`,
});

export const links = defineMeadowConcept({
  id: coreConceptIds.links,
  name: "Node Link Details",
  aliases: ["Links", "Bundle Page Links"],
  parentId: coreConceptIds.nodeDetails,
  kind: "ui-sub-area",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`The in-link and out-link relationships shown for a selected bundle page.`,
  mechanics: [
    conceptText`The link surface supports page-to-page navigation and distinguishes destinations absent from the current graph.`,
  ],
  interplay: conceptText`Link inspection explains ${conceptLink(coreConceptIds.paths, "Curation Paths")} and can expose pages that lie at the ${conceptLink(coreConceptIds.frontier, "Frontier")}.`,
});

export const overrides = defineMeadowConcept({
  id: coreConceptIds.overrides,
  name: "Page Configuration Override",
  aliases: ["Overrides", "Override"],
  kind: "state",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`A per-page traversal setting that differs from the bundle's default configuration.`,
  mechanics: [
    conceptText`The Overrides filter highlights affected pages and excludes the initial page's base settings.`,
    conceptText`A depth override stages traversal from the selected page in sourcing. Newly admitted pages receive provisional tracking choices under the proposal preference and sensitivity policy; acceptance applies both material and resolved tracking decisions.`,
  ],
  interplay: conceptText`Overrides are stored in ${conceptLink(coreConceptIds.bundleConfig, "Bundle Page Configuration")} and alter the graph boundary that produces ${conceptLink(coreConceptIds.frontier, "Frontier Bundle Pages")}.`,
});

export const paths = defineMeadowConcept({
  id: coreConceptIds.paths,
  name: "Curation Path",
  aliases: ["Paths", "Curation Paths"],
  kind: "mechanism",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`A structural or traversal route that explains how Meadow reached a page in the working graph.`,
  mechanics: [
    conceptText`Path-oriented workflows select relevant routes and expose the sequence of relationships leading to a node. Each step's depth, inherited budgets, overrides, and remaining budgets describe its arrival along the displayed path. An intermediate page may have a shorter independent arrival with less remaining budget; its own shortest path must not replace the arrival that enabled traversal to the selected endpoint. The route diagram shows the shortest arrival and the other useful budget combinations, retaining their paired budgets and exact steps. When an override makes arrivals equivalent for traversal, a route supplying the largest inherited budget in each overridden direction remains available to explain what was replaced. Such explanatory arrivals never expand traversal or change remaining-depth summaries. Route indicators distinguish arrivals retained for traversal from explanation-only arrivals using recorded provenance, not numeric maxima or which route the user selected. Multiple independent budget pairs may be retained; older snapshots with no provenance status do not infer it. Simple depth summaries show independent maxima across arrivals. These maxima do not form a combined traversal state: outlink/inlink arrivals of 5/0 and 2/3 do not permit traversal as 5/3.`,
  ],
  interplay: conceptText`${conceptLink(coreConceptIds.links, "Bundle Page Links")} provide the local edges; curation paths assemble those edges into an explanation of reachability.`,
});

export const sensitive = defineMeadowConcept({
  id: coreConceptIds.sensitive,
  name: "Sensitive Bundle Node",
  aliases: ["Sensitive Bundle Page", "Sensitive", "Sensitive Bundle Pages"],
  kind: "state",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`A bundle node marked as requiring protection from casual inclusion in a bundle. Sensitivity applies individually to file, folder, and collection nodes; it does not propagate to descendants or members.`,
  mechanics: [
    conceptText`Sensitive nodes are excluded from bulk tracking and remain available for deliberate, node-specific review. This includes pages protected by ${conceptLink(coreConceptIds.filterSensitivity, "Filter-Derived Sensitivity")}. Source review automatically tracks safe additions by default, lists sensitive skipped additions in its ${conceptLink(coreConceptIds.trackingChangesPanel, "Tracking Changes Panel")}, and lets the user select an individual skipped page for review. Acceptance leaves skipped pages untracked in ordinary curation.`,
  ],
  interplay: conceptText`The design pressure to ${conceptLink(designPressureIds.preventAccidentalSharing, "prevent accidental sharing of sensitive material")} motivates this protection. Sensitivity constrains ${conceptLink(coreConceptIds.tracking, "Bundle Node Tracking")} and is surfaced through ${conceptLink(coreConceptIds.filters, "Custom Filters")} and ${conceptLink(coreConceptIds.callout, "Curation Callouts")}.`,
});

export const nodeDetails = defineMeadowConcept({
  id: coreConceptIds.nodeDetails, name: "Node Details", kind: "ui-sub-area", searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`Inspect a selected node and access its contextual details while curating a bundle.`,
  mechanics: [
    conceptText`The selected-node panel and node context menu expose information and actions for that node. Details include its identity, location, configuration, links, and reachability.`,
    conceptText`${conceptLink(coreConceptIds.nodePathDetails, "Node Path Details")} explains how the graph reached it; ${conceptLink(coreConceptIds.links, "Node Link Details")} inspects its immediate incoming and outgoing relationships.`,
  ],
  interplay: conceptText`${conceptLink(coreConceptIds.sourceGraphSearch, "Graph Search")} and graph selection locate the node. These inspection tools explain it without changing which nodes belong to the bundle.`,
});

export const nodePathDetails = defineMeadowConcept({
  id: coreConceptIds.nodePathDetails, name: "Node Path Details", kind: "ui-sub-area", searchFacet: true,
  appAreaIds: curationArea, parentId: coreConceptIds.nodeDetails,
  definition: conceptText`The node's path dialog explaining how traversal reached it in the bundle graph.`,
  mechanics: [conceptText`Inspect the route's steps, depth constraints, inherited budgets, and overrides, then return to the selected node.`],
  interplay: conceptText`It is part of ${conceptLink(coreConceptIds.nodeDetails, "Node Details")} and presents ${conceptLink(coreConceptIds.paths, "Curation Paths")}.`,
});

export const sourceGraphSearch = defineMeadowConcept({
  id: coreConceptIds.sourceGraphSearch,
  name: "Graph Search",
  aliases: ["Source Graph Search"],
  kind: "ui-sub-area",
  searchFacet: true,
  appAreaIds: curationArea,
  definition: conceptText`The graph editor's search region for finding pages by title in the graph you're curating.`,
  mechanics: [
    conceptText`Search narrows graph-visible pages and supports navigation to the matching page's context.`,
  ],
  interplay: conceptText`It searches the graph being curated; ${conceptLink(coreConceptIds.generatedBundleSearch, "Generated Bundle Search")} is a distinct reader-facing capability over generated output.`,
});

export const tracking = defineMeadowConcept({
  id: coreConceptIds.tracking,
  name: "Bundle Node Tracking",
  aliases: ["Bundle Page Tracking", "Tracking"],
  kind: "mechanism",
  searchFacet: true,
  appAreaIds: [coreConceptIds.bundleCuration, coreConceptIds.bundleReview],
  definition: conceptText`The explicit decision that a reachable bundle node belongs in a bundle.`,
  mechanics: [
    conceptText`Single-page and bounded bulk tracking operations persist immediately when they do not require a compound draft.`,
    conceptText`Tracking retains a local source copy. A safely tracked page can remain absent from generated output when every route to it crosses excluded content; generation applies traversal constraints separately.`,
  ],
  interplay: conceptText`${conceptLink(coreConceptIds.blacklist, "Bundle Node Blacklisting")}, ${conceptLink(coreConceptIds.sensitive, "Sensitivity")}, and graph reachability constrain which pages can be tracked; review shows the output consequences.`,
});

export const trackedBundleNode = defineMeadowConcept({
  id: coreConceptIds.trackedBundleNode, name: "Tracked Bundle Node", kind: "state", searchFacet: false,
  appAreaIds: curationArea, parentId: coreConceptIds.tracking,
  definition: conceptText`A file, folder, or collection node whose inclusion is recorded in the bundle's saved configuration.`,
  mechanics: [conceptText`Tracking and effective sensitivity are independent. A tracked node can become sensitive without being silently untracked. Required starting nodes retain their existing inclusion constraints.`],
  interplay: conceptText`${conceptLink(coreConceptIds.tracking, "Bundle Node Tracking")} records inclusion. ${conceptLink(coreConceptIds.changesSinceTracking, "Changes Since Tracking")} revisits relevant changes after that decision.`,
});

export const changesSinceTracking = defineMeadowConcept({
  id: coreConceptIds.changesSinceTracking, name: "Changes Since Tracking", kind: "process", searchFacet: true,
  appAreaIds: [coreConceptIds.bundleCuration, coreConceptIds.bundleSourcing, coreConceptIds.bundleGeneration],
  definition: conceptText`Relevant differences between a tracked bundle node's current state and its recorded inclusion decision.`,
  mechanics: [conceptText`Changed file content produces an advisory finding. A node becoming effectively sensitive produces a visible review item. Neither finding blocks generation or sharing. Reviewed inclusion decisions update their evidence; simply opening review or generating output does not.`,
    conceptText`Evidence is node-local. Folder contents and collection members do not inherit sensitivity. Existing records without a reviewed sensitivity baseline must not be presented as a fabricated historical decision.`],
  interplay: conceptText`${conceptLink(coreConceptIds.trackedBundleNode, "Tracked Bundle Nodes")} retain their inclusion until changed. ${conceptLink(coreConceptIds.trackedNodeBecomesSensitive, "Tracked Bundle Node Becomes Sensitive")} explains the sensitivity-specific review.`,
  implementationRoles: ["assess-changes"] as const,
});

export const trackedNodeBecomesSensitive = defineMeadowConcept({
  id: coreConceptIds.trackedNodeBecomesSensitive, name: "Tracked Bundle Node Becomes Sensitive", kind: "behavioral-rule", searchFacet: false,
  parentId: coreConceptIds.changesSinceTracking,
  semanticTitle: conceptText`${conceptLink(coreConceptIds.trackedBundleNode, "Tracked Bundle Node")} has ${conceptLink(coreConceptIds.changesSinceTracking, "Changes Since Tracking")} to its ${conceptLink(coreConceptIds.sensitive, "Sensitivity")}.`,
  appAreaIds: [coreConceptIds.bundleCuration, coreConceptIds.bundleSourcing, coreConceptIds.bundleGeneration],
  definition: conceptText`A tracked node now assessed as sensitive is surfaced for review without revoking its existing inclusion or blocking generation.`,
  mechanics: [conceptText`Sensitivity filter policy saves immediately in sourcing and curation. The existing source review workspace exposes Modified → Sensitivity changed and explains the source marking or named global or bundle filters involved. Keep tracked confirms inclusion, Blacklist deliberately excludes the node, and Untrack for now leaves its inclusion for further curation. These choices are staged until acceptance. Blacklist uses the existing boundary review, including traversal effects, folder subtree exclusion, and consent when newer material is needed. Excluded nodes no longer need sensitivity confirmation; their scope and configuration changes remain reviewable. Discarding review preserves saved filter policy and unresolved findings.`,
    conceptText`Preview shows a persistent warning with a review action alongside any untracked-node warning. Review uses captured material without an implicit source refresh. Removing the last sensitivity cause removes the issue; an otherwise empty review offers Done.`,
    conceptText`File, folder, and collection nodes are assessed individually. Required nodes cannot be untracked or blacklisted. Shared filter changes are surfaced when affected bundles are opened. Cause descriptions state only events established by recorded evidence.`],
  interplay: conceptText`${conceptLink(coreConceptIds.filterSensitivity, "Filter-Derived Sensitivity")} and source markings supply effective sensitivity. ${conceptLink(coreConceptIds.sourceReviewWorkspace, "Source Review Workspace")} hosts decisions.`,
});

export const curationConcepts = [
  trackedBundleNode, changesSinceTracking, trackedNodeBecomesSensitive,
  blacklist,
  bundleConfig,
  callout,
  filters,
  filterMixing,
  filterSensitivity,
  sourceSensitivity,
  folderFilter,
  frontier,
  frontierPendingSources,
  frontierDismissal,
  frontierEmbeddedAssets,
  frontierLiveDiscovery,
  initialPage,
  labels,
  linkGap,
  links,
  overrides,
  paths,
  sensitive,
  sourceGraphSearch,
  nodeDetails,
  nodePathDetails,
  tracking,
] as const;
