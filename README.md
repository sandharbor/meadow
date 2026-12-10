# Meadow

[![CI](https://github.com/sandharbor/meadow/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sandharbor/meadow/actions/workflows/ci.yml)

Turn source graphs of notes into focused, shareable bundles and publish them as microsites.

<img src="ui.png" alt="Meadow UI" width="500">

Learn more about Meadow at [meadowshare.com](https://meadowshare.com).

# Node.js toolchain

Meadow development, tests, and builds use exactly Node.js 24.22.1 and npm
11.19.1, as recorded in `.node-version` and `.npm-version`. The standard
prepare, quickcheck, E2E, development, setup, and desktop-build entrypoints
reject a different active toolchain before installing dependencies or running
code.

The desktop distribution also bundles the official Node.js 24.22.1 binary for
the supervised Runtime. Electron's embedded Node.js is supplied by Electron
itself and is isolated from the supervised Runtime and development commands.

# Dev

See the Readme in `_agent` for how we do agentic development

# Running the development tooling

`/dev` skill (either on `main` or in a worktree.  Works from either place)

It starts the app's backend, frontend, and then `app/tooling/dev_tools`, which is
just a nice UI for launching the app with different configurations.

# Rust source dependency

Meadow's graph helper uses [Linkrange](https://github.com/sandharbor/linkrange).
Install Rust (Cargo) and Git, then run `./prepare`: it downloads the exact revision
in `app/runtime/native/working_graph/linkrange-version.json` and compiles the
helper from source. Development and Desktop/Command builds use the same native
build entrypoint; packaged applications contain the compiled helper and need no
Rust toolchain at runtime.

To develop Linkrange locally, bind a checkout with
`LINKRANGE_SOURCE_PATH=/absolute/path/to/linkrange node app/runtime/native/working_graph/prepare-linkrange.mjs`.
The binding persists for subsequent Cargo builds. Restore the pinned source with
`node app/runtime/native/working_graph/prepare-linkrange.mjs --pinned` (with the
override environment variable unset). Downloaded sources and the local binding
are ignored by Git. The committed fixture snapshot inside Linkrange makes its
Rust tests independently runnable.

# Building the app

There is an `app-build` skill that runs the build script under `app/hosts/desktop`

# Testing - Quick

`./quickcheck` recursively runs the `./quickcheck` files nested under the
`_module/scripts` directories.  Mostly that's linting and unit tests, but it can
also be small (quick) integration tests (like for the `runtime/native` Rust files)
or even slightly more comprehensive `app/runtime/system_tests` (which are still pretty
quick).

# Testing - E2E (Slow)

Run with the `/e2e` skill, which runs `app/specbench/specs/_module/scripts/slowcheck`

It runs a large number of end-to-end scenarios using Playwright, recording
videos and snapshotting state.

To see the results, use the `/specbench` skill. It starts SpecBench
(app/specbench/viewer), where you can browse each run, watch the videos, read
the documentation each scenario verifies, and open any checkpoint in Dev Tools.

# Sharing SpecBench reports

SpecBench's runs page offers **Run specs** for the entire suite. Its
**Shared** tab lists past publications and offers **Share…** for publishing
selected completed runs as a static website. Configure
report tooling with `MEADOW_TOOLING_CONFIG=/absolute/path/to/tooling.json` before
starting the tools, or save it as `.meadow-tooling.json` in the checkout. Relative
paths resolve against that file. For example:

```json
{
  "version": 1,
  "artifactsRoot": "~/meadow-specbench-artifacts/meadow",
  "publication": {
    "awsProfile": "my-developer-profile",
    "bucket": "my-report-bucket",
    "prefix": "specbench/meadow",
    "publicBaseUrl": "https://reports.example.com/specbench/meadow/"
  }
}
```

Authenticate that named profile with the AWS CLI. The bucket and HTTPS hosting
route must already exist. The destination review shows the profile, bucket,
path, and final URL before uploading. A neighboring `tooling.local.json` can
override configuration fields. Configure the same file for every launcher.
When a destination's prefix changes, list the earlier prefixes in the
publication's `previousPrefixes` so publications made there stay deletable.

For scripts, run `npm run publish:reports -- --run RUN_ID` from
`app/specbench/specs` to review a publication plan; add `--publish` to execute it.
The CLI uses the same implementation as the viewer. Local exports remain
available through `npm run export:website -- --run RUN_ID --out DIRECTORY`.
See the typed **Tooling Configuration** and **Report Publication** definitions
in `app/concepts/development/concepts.ts` for the behavioral contracts.
