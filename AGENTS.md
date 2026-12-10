# Agent Instructions

## Docs

Project specifications are typed TypeScript documents under `app/concepts/`.
The SpecBench viewer renders these canonical concepts, shared documents, and design
pressures. Read `app/concepts/README.md` for authoring conventions and update the
owning definition with the implementation. Do not create or synchronize a
parallel Markdown specification.

## Ubiquitous Language

`app/concepts/` is the canonical, type-checked registry of Meadow's stable
domain and architecture language. When a change introduces or materially
changes a distinction that people, acceptance tests, documentation, or several
implementation areas need to name consistently, update the relevant
`MeadowConcept` with the code. Do not create parallel canonical prose in test
metadata or a sidecar file.

Concepts follow the existing app-area hierarchy. Cross-cutting concepts belong
in the narrowest honest central area and connect to their real implementation
symbols through inline, type-only `MeadowConceptParticipations` declarations.
This is design pressure, not a requirement to model every code symbol: add a
concept only for durable ubiquitous language, not for every helper, class, UI
control, or test. Read [`app/concepts/README.md`](app/concepts/README.md) before
adding or reorganizing concepts.

Documents share linkable descriptions and sections through `MeadowDocument`.
Keep each kind's authoring schema: concepts retain their existing identity and
type-only participations; design pressures explain motivation, responses, and
tradeoffs. Declare scenario pressure associations explicitly with
`scenarioDesignPressures`; imports and prose links alone are not verification.
See the shared-document and run-capture guidance in `app/concepts/README.md`.

## App-area interfaces

Outside callers must use an area's `exported.ts`, never its private files.
Keep that file to explicit named re-exports, at most 100 lines and 15 exports,
with the standard narrow-interface guidance comment. Service operations name
the actual caller: `<caller>Command...` or `<caller>Query...`. The checker matches
that caller to the importing file, including aliases; there is no general prefix.
The closed caller set and UI/type conventions are defined in
`app/concepts/bundle/appAreas.ts` and enforced by `check_area_boundaries.js`.
Prefer durable data flowing from sourcing through curation, generation, review,
and sharing. Widening an interface deserves architectural reconsideration.

## After Making Changes

Always run the `./quickcheck` script after making changes:

```bash
./quickcheck
```

This script must always pass. If it doesn't pass, that's a problem even if the
failure seems unrelated to the change you just made. It is our safety net.

The quickcheck script runs validation across all the modules (directories
containing _module folders)

## Building

To build the Electron app and launch it in test mode, run the `/app-build` skill
