# Meadow concepts

This directory is the canonical home of Meadow's ubiquitous language. A
`MeadowConcept` names a stable domain or architectural distinction that people,
tests, documentation, and implementation need to discuss consistently.

Concepts are source metadata, not production behavior. Production code must not
load the registry at runtime. Type-only participation declarations may refer to
concepts because they are erased during compilation.

## What belongs here

Add a concept when a distinction is durable enough that several parts of the
system need the same name, or when misunderstanding it would make a design or
acceptance decision ambiguous. Do not add every class, helper, screen, or test.
The registry describes the system's language, not its symbol table.

Definitions live in the app-area directory that owns the idea. Cross-cutting
concepts live in the narrowest honest central area and name their distributed
implementation through participation declarations. App areas are concepts too.

Every concept has a stable `id`, display `name`, shallow `kind`, `definition`,
`mechanics`, and `interplay`. Use `conceptText` and `conceptLink` for prose so
relationships are checked against the known concept IDs. `relatedConceptIds()`
derives related terms from outgoing links, structural relationships, and incoming
links; do not maintain a second related-terms list.

## Connecting implementation

When a concept declares `implementationRoles`, each role must be claimed beside
an actual implementation symbol—not in a sidecar file:

```ts
import type { runtimeService } from "../../../concepts/index.js";
import type { ParticipatesIn } from "../../../concepts/index.js";

export type RuntimeServiceMeadowConceptParticipations = [
  ParticipatesIn<typeof runtimeService, "start-service", typeof startRuntimeService>,
];
```

Participation declaration names end in `MeadowConceptParticipations`. This
creates compile-time pressure in both directions: renaming the role or the
implementation symbol breaks type checking, while the declaration emits no
JavaScript. A distributed behavior such as Cooperative Handoff is represented by
several such declarations at its real participants.

## Acceptance and documentation

Acceptance tests import concept values, link them in prose, and pass them to
`addKeyFrame()`. Reports and labs render projections of those same values.
References provide discoverability, while executable assertions establish
verification; no separate `ScenarioDoc` prose record is canonical. New tests
should reuse an existing concept when they exercise the same
language, and introduce or sharpen a concept only when the domain distinction is
genuinely new.

## Behavioral rules

The Frontier pilot uses `kind: "behavioral-rule"` with a `parentId` naming its
owning concept. Each rule states one promise in `definition` and explains its
rationale and a concrete example in `mechanics`. It remains prose metadata;
execution and conditions stay in TypeScript tests.

Import a specific rule alongside its concept in a SpecBench scenario and pass the rule
to `addKeyFrame(rule)` where the behavior is visible. The report derives scenario
coverage from imports and connects each rule to its keyframes. Concept navigation
links to child rules and back to the parent. Evidence always belongs to the
selected run and scenario result. This pilot does not reclassify existing tests.

## Search facets

Set `searchFacet: true` on concepts that are useful category-level filters in
acceptance reports, such as Images, HTML Generation, and Frontier Bundle
Page. Facet eligibility is explicit and independent of concept kind or test
coverage; omission defaults to false. Behavioral rules use `searchFacet: false`
and remain accessible through their parent concept and direct evidence links.
The report keeps every concept available for documentation and screenshot
navigation, while only opted-in facets appear in the run filter pills.

Use `subAreas: [{ areaId, order }]` to expose an existing concept as a workflow
sub-area strictly contained within its single app area. Registry validation rejects
sub-areas associated with multiple areas. Run reports show an indented, parent-labeled
row for each selected area with sub-areas, in that area's declared workflow
order. Each row's All control clears only that parent's sub-area selections;
sub-area selections combine with other report filters. Expanded scenario
metadata shows Starts with, Areas, each area's declared sub-areas, then Concepts.
Source Setup - New and Source Setup - Edit precede Source Review Identity and
Source Review Workspace within Sourcing;
Custom Filtering and Filter Mixing are workflow sub-areas of Curation.
Generation contains Bundle Customization, with Generation Hooks, Generated Bundle
Search, and Tag Page Generation nested underneath it. Sharing contains Publishing, Local Export, Publication
Revision, and Published Bundle Deletion. A sub-area must be strictly contained
within one app area. Concepts that span areas, such as Open Knowledge Format,
Sources Export, and Generated Bundle Version, remain general concepts.
Source Setup - New and Source Review Workspace belong to Sourcing: launching
setup from Bundles or reusing the graph editor does not give those workflows
another owning area.
Use a sub-area concept's `parentId` to nest it beneath another sub-area in the
same owning area. Other concept parent relationships do not create filter rows.
Scenarios explicitly declare the parent and the child they exercise. Selecting
the parent shows its child row; selecting a child narrows to that child's evidence.
The child's All control returns to its parent, while the area's All control
clears the whole branch. Child-only bookmarks reveal their parent row as well.
Sub-areas appear under their parent areas instead of in the general concept
filters. Direct concept selections from documentation and bookmarked URLs remain
available in the expanded Concepts row.
Source-change subtype definitions live in separate shared files with type-only implementation links from their canonical concept documents. Scenarios link the specific subtype they assert and capture its evidence with addKeyFrame. The run overview nests Modify and Remove subtype rows under selected source-change categories, using captured concept associations rather than inferring coverage from titles or current code. A sub-area keeps
its canonical concept definition and documentation.

## UI sub-areas

Use `kind: "ui-sub-area"` for a named part of the user interface that a person
recognizes and uses: a panel, tab, browser region, details region, search surface,
or named graph overlay. It is broader than an implementation component. Each
has exactly one owning `appAreaIds` entry, checked by document validation.
A code, CLI, storage, or generic architectural interface keeps its own kind.
A workflow or behavior does not become a UI sub-area merely because it uses UI.

The current product UI inventory is:

| Owning app area | UI sub-areas |
| --- | --- |
| Bundles | Find in Bundles |
| Sourcing | Changes Tray (Page Identity Panel, Page Changes Panel, Configuration Removals Panel, Setting Changes Panel, Tracking Changes Panel, Configuration Conflicts Dialog, Tracking Sensitivity Dialog, Track Added Pages); Page Changes Filters |
| Curation | Graph Search, Graph Title Labels, Node Details, Node Path Details, Node Link Details, Source Folder Filter |
| Review | Changes Tab, Preview Browser |

Generation and Sharing currently document workflows, capabilities, artifacts,
and provider interfaces rather than named UI regions. Source Setup, Source Review
Identity, and Source Review Workspace describe sourcing workflows; Custom
Filtering and Filter Mixing describe rules and their composition. Bundle
Customization, Generation Hooks, Generated Bundle Search, and Tag Page Generation
describe output configuration or reader capabilities. App Place and Callout are
general UI abstractions, not particular owned regions. Area Boundary Map is a
report-tool documentation view with no declared product app-area owner; it stays
a development capability rather than acquiring an unrelated lifecycle owner.

UI sub-areas appear in a separate row below each selected app area, using the
run's recorded concept associations. When several area contexts are visible,
a small heading identifies each owner once; its indented rows show their category
labels, such as Sub-areas, UI sub-areas, and Source changes. A single selected
area needs only category labels. Child-only bookmarks and mixes retain owner
headings when needed to identify inferred areas. Workflow Sub-areas continue
to use explicit `scenarioAreas` declarations. UI choices combine by Any, and
combine with workflow choices and other filter rows by All. All clears only that
owner's UI choices. Document-backed filter pills have a filtering body and a separate lighter right
segment with a gray document arrow. Only the arrow opens details, preserving all
filters. Areas, workflow and UI sub-areas, fixture bundles, and core or contributed
concepts use this control. Source-change types, execution surfaces, and Starts with
use it when the captured catalog contains their canonical counterpart. Starting
shapes have typed concepts under Starting Selection; run capture associates both
the parent and the variant from the explicit bundleMode declaration. These
associations describe the scenario's declared structure, not proof of a behavior.
Starts with carries the shape pill, so generic Concepts metadata omits this duplicate.
All and status options have no per-option canonical document and no arrow.
Documentation links and direct concept bookmarks still work.
Existing `scenarioAreas([...], { subAreas: [...] })` entries naming reclassified UI concepts
remain accepted through the actual owning area, and old `subarea` bookmarks for
those identities resolve to the UI row when the captured catalog classifies them
as UI sub-areas. New UI associations use the usual concept imports and links;
they do not infer scenario app-area membership.

The catalog already captures `kind` and `appAreaIds`. A captured run retains its
original classification, including older interface/workflow groupings. It needs
a fresh run capture to acquire new grouping metadata. Runs with no catalog use
the existing visibly labeled current-documentation fallback. Reassembly never
rewrites a captured catalog. A UI sub-area's `parentId` nests it under another
UI sub-area with the same owner. Only the top-level regions appear initially;
selecting one reveals its children in an indented row. A single expanded region
needs no repeated heading; multiple expanded regions each show their name above
their children. Children refine their parent branch and combine by Any with other
UI branches. All in a child row returns to the parent; All in the area's UI row
clears every branch. Child-only bookmarks reveal their ancestors.

Sourcing exposes Changes Tray beside Page Changes Filters. The latter reveals
Source changes and its existing Modify/Remove subtype rows. These categories
refine only the Page Changes Filters branch when other UI branches are selected.
UI ancestors are derived only from the captured UI hierarchy; old flat catalogs
and source-change bookmarks retain their original behavior.

## Scenario areas

Each scenario declares its app areas and sub-areas explicitly with
`scenarioAreas`. Reports, `--area` runs, and the Sub-areas row read only this
declaration. A concept's `appAreaIds` describe the concept itself and never
reach the scenarios that link it. List an area when the scenario acts in it or
verifies an outcome it owns, not when setup merely passes through it. A scenario
outside every app area declares `scenarioAreas([])`. Each listed sub-area must
belong to a listed area.

## Scenario interfaces

A scenario can exercise multiple interfaces: Web App, Dev Tools, and CLI.
Declare them with `test.use({ executionSurfaces: ['dev-tools', 'browser'] })`
when a scenario crosses interfaces. The report's Interface row supports multiple
selections with the same any-match behavior as Tags. Interface selections
combine with the other filter rows. Legacy single-interface reports still work.

## Linked scenario names and descriptions

Keep scenario-specific names and descriptions beside the executable test. Use
typed `conceptText` and `conceptLink` values to refer to reusable concepts defined
in this registry. `linkedScenarioName` supplies Playwright's plain-text name and
its captured rich annotation; `linkedScenarioDescription` supplies the formal
description annotation. Put the name before the description:

```ts
const name = linkedScenarioName(conceptText`Review ${conceptLink(scopeExclusion.id, 'scope exclusion')}s`);

const description = linkedScenarioDescription(conceptText`Stage a ${conceptLink(bridgeExclusion.id, 'bridge exclusion')} before acceptance.`);
const areas = scenarioAreas([bundleSourcing], { subAreas: [sourceReviewWorkspace] });
test(name.name, { annotation: [scenarioIdentity, name.annotation, description.annotation, areas.annotation] }, async () => {
  // Test behavior.
});
```

Import the linked concept value from the registry. Missing exports and unknown
concept IDs fail the standard TypeScript checks. Reports capture the text
segments with the run rather than rebuilding old prose from edited specs. Quickcheck
requires every scenario to declare both variables, pass `name.name` as the test
title, and include both annotations. Reports retain support for older captures
that used the block comment immediately before the test.
The simplified Test Code pane starts with the captured name and description,
then the first declared section and its code. Configuration, metadata, and the
test wrapper preceding that section are hidden, along with the matching closing
test wrapper. The final standalone `skipMeadowHomeStateCheck()` call is also
hidden as test infrastructure. Scenarios without captured
sections retain the `test.use` setup and test body, hiding everything before the
first top-level `test.use` and the prose declarations (or legacy description
comment). The name and description scroll with the code;
the original source line numbers still anchor ticks and checkpoints. “show the real code”
reveals the original source.
Concept links in a captured name or description open the shared floating concept details
within the report. Select related scenarios shows the count in that run and
opens the run with that concept selected.

## Scenario sections

Declare linked section prose for each scenario beside their name and description:

```ts
const sections = scenarioSections({
  setup: { type: 'setup', text: conceptText`Open the accepted bundle.` },
  review: { type: 'test', text: conceptText`Review the proposed ${conceptLink(bridgeExclusion.id, 'bridge exclusion')}.` },
});
// Include sections.annotation in the scenario's annotation array.
// Inside the test callback:
await test.step(sections.steps.setup, async () => {
  // Establish and checkpoint the starting state.
});
await test.step(sections.steps.review, async () => {
  // Act, assert the outcome, and checkpoint it.
});
```

The keyed declaration preserves order and supplies checked step names. Only the
first section may have type `setup`; subsequent sections use `test`. Use short
prose explaining the action and expected result, with document links where useful.
Each multiline step surrounds its own code and can end with a checkpoint.
When later sections need a value created by a step, return an object from the
step and destructure it at the test level (`const { editor } = await test.step(...)`).
The simplified code view keeps the original value declarations and hides this
transfer scaffolding. Mutable variables shared with callbacks stay in the test's
outer scope, preserving one binding across phases.

Sections are captured before execution so the report retains the whole scenario
even when an early step fails. The simplified Test Code view replaces the
section declaration and step wrappers with linked inline prose blocks. Original
line numbers still anchor commands and checkpoints; “show the real code” reveals
the declarations and wrappers. Details offers a Show sections checkbox, initially
off, which shows the test sections in order and omits setup. Older scenarios and
captures without sections keep their existing display.

## Exemplary specs and checkpoint evidence

Import `exemplarySpec` and add `{ type: 'concept', description: exemplarySpec.id }`
to the scenario's annotations to mark it as part of the small reference set.
Keep this connection in metadata rather than mentioning exemplary status in the
scenario's name or description. The Exemplary Spec concept documents the
qualities being held to a higher standard; its search facet gathers those
scenarios for review.

Checkpoints accept plain strings or checked linked text and can capture their
keyframes directly:

```ts
await sourceCommand(() => checkpoint(
  conceptText`Review the ${conceptLink(orphan.id, 'orphaned configuration')}.`,
  { keyFrames: [treatAsDifferentPages, orphan] },
));
```

Each listed concept shares the image captured at that checkpoint. The recording
retains the linked prose and explicit keyframe association. The simplified code
view shows checkpoint prose at the code's indentation, with a row of named
thumbnails using the timeline's hover preview. The real-code toggle reveals the
whole call. Standalone `addKeyFrame()` remains useful for intermediate images.

## Shared documents and design pressures

`MeadowDocument` supplies a stable ID, name, linked description, optional app-area
associations, and ordered sections. Sections contain paragraphs or lists of
`DocumentText`. This is the existing text/link encoding, so older captured
`concept-link` segments remain readable. `documentText` and `documentLink` are
authoring aliases with checked `CoreDocumentId` references.

`documentKind` chooses the document schema; `kind` retains a concept's domain
classification. `conceptDocument()` projects the canonical definition into the
description and Mechanics/Interplay sections without a second prose registry.
Fixtures use the same surface with a short description. Scenario name and
description annotations remain beside executable tests and use the same linked
text. Contract type documentation can later have a minimal schema with a checked
type-only reference; do not import production values to populate documentation.

Design pressures use `documentKind: 'design-pressure'` and require Motivation,
Response, and Tradeoffs sections. They explain why several mechanisms coexist.
They live in `designPressures`, outside `allCoreConcepts` and `acceptanceConcepts`,
so importing a pressure does not turn it into an ordinary concept filter or a
claim of test coverage. For a scenario that explicitly demonstrates the pressure:

```ts
const pressures = scenarioDesignPressures([preventAccidentalSharing]);
// Include pressures.annotation beside name, description, areas, and scenario-id.
```

Quickcheck checks literal declarations, known pressure IDs, duplicates, and the
annotation. Static declarations also cover skipped scenarios. A link in prose
does not imply a pressure association. The first pressure explains protection
against accidental sharing through source markings, filter-derived sensitivity,
safe automatic tracking, renewed explicit decisions, generation, and publishing.
Its Changes Since Tracking rules distinguish advisory findings and reviewed inclusion decisions.

`documentPassages()` traverses descriptions and every section block. Validation,
related links, and contextual backlinks use this traversal. `loadDocumentRegistry()`
is the tooling-only composition path for core concepts, optional contributions,
pressures, and fixtures. IDs and names/aliases are validated across document kinds.

## Workflows and step checks

A workflow describes an end-to-end behavior that crosses actors, processes, or
services: who starts it, who takes part, what each party does, and how it
recovers. Workflows use `documentKind: 'workflow'` and require Purpose and
boundaries, Trigger and inputs, Participants, and Outcomes; Alternate paths and
recovery is optional. Each step is its own document with `documentKind:
'workflow-step'` and requires Who acts and What happens; Inputs, Outputs and
state changes, and Delays, cancellation, and recovery are optional. A step has a
stable, addressable ID such as `checkout/create-purchase`.

```ts
const { defineWorkflow, defineWorkflowStep } = createWorkflowLanguage<KnownId>();
export const createPurchaseStep = defineWorkflowStep({
  id: 'checkout/create-purchase', name: 'Create the purchase', workflowId: 'checkout',
  description: text`…`, actor: text`…`, behavior: [text`…`, text`…`],
});
export const checkout = defineWorkflow({
  id: 'checkout', name: 'Checkout', description: text`…`, purpose: text`…`,
  trigger: text`…`, participants: [text`…`], outcomes: [text`…`],
  steps: [startStep, createPurchaseStep],
});
```

A section value is a paragraph or a list of paragraphs. The workflow's `steps`
order becomes `stepIds`; each step names its `workflowId`. Validation requires
the two to agree. Every workflow has at least one step, and each step belongs to
exactly one workflow that lists it once. Put alternate paths on the step that
owns them, and link to that step from the workflow's Alternate paths section.

Scenarios associate an exact check with the step it demonstrates by wrapping it:

```ts
await demonstrateStep(createPurchaseStep, () => checkoutPage.expectPurchaseCreated());
```

The step must be an imported workflow step, and the call must be written
directly in the scenario file. Run capture records the call's lines statically
in `scenario-documents.json`, including for skipped and filtered scenarios.
At runtime, the fixture writes `workflow-step-evidence.json`. That file records
whether each reached check passed or failed. The two records stay separate:

- A declared check with no evidence was not reached.
- A failed check stays failed even when another check for the step passed.
- Only a recorded pass is evidence from that run.

Associate the assertion that shows the step's behavior, not the action that
triggers it. A step may have checks in several scenarios. A step with no checks
is shown as having none. Full workflow coverage is never inferred: a workflow
relates to a scenario only through that scenario's step checks.

In the report's Test Code view, each declared check has a small step indicator
colored by this run's result. The indicator opens the step's details, which give
its position in the workflow and list every scenario and exact check associated
with it, with each check's status. Those links open the scenario at the check's
line. A workflow's details list its ordered steps with per-step result counts.

## Contributed documents and ownership

A module mounted at `meadow-extension/index.ts` may export `documentContribution`:

```ts
export const documentContribution = {
  concepts, designPressures, workflows, workflowSteps,
} as const satisfies DocumentContribution;
```

Every kind is optional, and each document must be listed under its own kind.
`loadDocumentRegistry()` merges contributions with the base documents and
validates them together, and records which IDs were contributed.

References are one-way. Base documents and base scenarios may reference only
base documents. Contributed documents and contributed scenarios may reference
both. This covers every relation: linked prose in any section, app areas,
sub-areas, parents, workflow steps, scenario imports, explicit associations,
and step checks. The registry enforces this through the identity of the catalog
that supplied each document, not through file paths. Scenario ownership comes
from where the source really lives: a file beneath a `meadow-extension` mount,
or one that resolves outside this repository, is contributed. This holds even
when contributed files are copied or linked into the checkout. Contributed
scenarios use the extension's own `conceptText` and `conceptLink`, which accept
both base and contributed IDs.

Documents may belong to several app areas and appear in each area's browser.
Area association does not make a concept a workflow sub-area; that still requires
`subAreas` and containment within a single area. The viewer shows kind and area links under the title and distinguishes
browsing from explicit scenario selection. Concepts are documented ideas; tagging
is their use as filters, with `searchFacet` retaining the curated filter list.

## Captured document history

The parent test reporter writes `documents.json` once at run start: the document
catalog and the full declared scenario association index, even for a filtered
run. Each scenario writes resolved concept, area, sub-area, fixture, and pressure
IDs, and its workflow step checks, to `scenario-documents.json`. Assembly reads those IDs without re-resolving
old imports through current export names. Partial reruns retain the run's catalog.

Run navigation passes its context through links and new document pages. Results
come from that run; declared examples absent from it are shown as not run. Missing
legacy pressure associations stay distinct from explicit empty associations.
Older runs without a catalog use a visibly identified current-documentation
fallback. Corrupt captures report an error. Implementation navigation is labelled
Current code and always checks the current inline participation locations.

## Area boundary map

The SpecBench viewer's closed Area boundaries disclosure reads current public exports
and shared symbol usage through the same ownership policy as the boundary checks.
It presents five lifecycle lanes, with separate groups for APIs, types, documented
data and artifacts, runtime values, and shared capabilities. Shared declarations
appear only when used across multiple lifecycle areas; aliases and transitive
shared declaration dependencies resolve to their original symbols. Bundles and
App Shell are shown as additional named participants. Category disclosures keep
large shared directories manageable, and search narrows the map.

Code reference documents are generated current-code details, not canonical ideas
or captured run metadata. Their path-based identities may change when code moves.
Use the linked concept document's stable ID to discuss and link a higher-level
idea. Inline participations connect concepts to several implementation locations,
including contract interfaces and type aliases. Current reference pages show
those higher-level explanations alongside declarations and consumer locations.
The document browser nests Design pressures beside App areas and All documents;
its compact search includes descriptions, aliases, and complete section text.


## Semantic titles

Every document may carry an optional `semanticTitle` using the existing checked
linked-text representation. Keep `name` as a readable plain title. The document
viewer shows the semantic phrase underneath as AKA, with each linked term
navigating to its document. Semantic titles participate in passage validation,
backlinks, related documents, search, and run captures. Old captures without the
field remain readable; reassembly never replaces captured title text.

Changes Since Tracking describes relevant differences since a node's recorded
inclusion decision. Tracked Bundle Node Becomes Sensitive is its node-local
sensitivity rule, covering files, folders, and collections without inheritance.
Generation and sharing remain available with a visible review warning.
