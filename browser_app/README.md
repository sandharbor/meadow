# Meadow Browser App

A standalone static browser build of Meadow using the real interface, curation services,
Rust/Linkrange graph traversal, Rust source-page search, HTML renderer, and generated preview.
It runs entirely in the browser with a module Service Worker, WebAssembly modules, and
IndexedDB-backed virtual storage.

It supports two modes:
- **Standalone example mode:** Open `index.html` to explore the example bundle, edit curation
  settings, generate previews, and reset state locally.
- **Checkpoint launch mode:** Open `index.html?checkpoint=<packet-url>` (used by exported E2E
  reports) to hydrate a precompiled checkpoint state packet directly into the browser runtime.

## Build & Run

From the repository root, prepare dependencies once (`./prepare`), install the WASI target
(`rustup target add wasm32-wasip1`), then:

```sh
cd browser_app
npm ci
npm run dev
```

Open `http://127.0.0.1:4195`.

## Verify

```sh
npm test
```

Builds the static artifact, compares native and WASM graph/search outputs, and runs the
Chromium Playwright suite (including subpath checkpoint packet launch).
