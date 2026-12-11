# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Project Is

**bsbench** is a benchmarking suite for Roku's BrightScript/SceneGraph runtime, written in BrighterScript (a typed superset of BrightScript). It measures operations-per-second for various BrightScript language constructs so developers can compare the relative cost of different coding patterns on real Roku hardware.

## Commands

```bash
npm install            # Install deps (postinstall runs: ropm copy)
npm run build          # Compile BrighterScript → BrightScript (output: ./dist/)
npm run benchmark -- --host ROKU_IP --password ROKU_DEV_PASSWORD  # Build + sideload + run
npm run package        # Package ./dist/ → ./out/bsbench.zip (no sideload)
npm test               # Unit tests (plugin, results format, rollups)
npm run docs           # Website dev server (docs + results), http://localhost:3000/bsbench/
```

To run a single benchmark suite, add `@only` annotation to the target namespace, then run normally. Remove before committing.

## Architecture

The system has these parts, working together at build time and on the device:

### 1. Benchmark Source Files (`src/source/benchmarks/*.bs`)
Each file declares one suite via BrighterScript annotations:
- `@suite()` on a `namespace` — declares a suite; accepts optional config with `variants` map for parameterized runs
- `@test("name")` on a `sub`/`function` — declares a benchmark case
- `@test({ name: "name", firmware: ">=15.3" })` — runs the test only on devices whose Roku OS version is in the range; others print `skipped: ...`. Space-separated comparators are ANDed (`">=12.0 <15.3"`); operators are `>=`, `<=`, `>`, `<`, `=`. Use it for APIs newer (or older) than some of the firmware we run on.
- `setup()` / `teardown()` inside the namespace — bodies get injected into every test by the plugin

### 2. BrighterScript Compiler Plugin (`scripts/src/Plugin.ts`)
The core build-time transformation engine, registered in `bsconfig.json`. It:
- Wraps each `@test` body in a `for __bsbench_i = 0 to iterations` loop
- Injects `setup()` and `teardown()` body statements into each test
- Sandwiches `roTimeSpan` calls around the loop for timing (`CreateObject("roTimeSpan")` before, `.TotalMicroseconds()` after)
- Expands `variants` configs into multiple suite entries
- Injects an `allSuites` const array into `bsbench.bs` — no runtime reflection needed

### 3. BrightScript Runtime (`src/source/bsbench.bs`)
Runs on the Roku device:
- Auto-calibrates the iteration count per test, then times several samples (the target duration and sample count are in `runTest`/`calibrate`)
- Emits `bsbench:<event> <JSON>` lines to the console (consumed by the Node.js orchestrator, see section 5). `bs_const=PRINT_STATUS=true` in `src/manifest` turns them on; `.vscode/launch.json` turns them off for debug sessions

### 4. Node.js Orchestrator (`scripts/src/`)
- `cli.ts` — parses `--host`/`--password` args, runs `Runner`
- `Runner.ts` — builds, zips, sideloads via `roku-deploy`, listens on telnet, parses the `bsbench:` event lines
- `TelnetMonitor.ts` — wraps a Node.js socket connecting to Roku's debug port 8085, emits buffered lines

### 5. Results storage and website
- Device prints `bsbench:<start|result|error|done> <json>` lines (see `reportEvent` in `bsbench.bs`); every line carries the build-time `runId`. Keep event JSON keys lowercase (or set them with `data["key"]`): BrightScript lowercases AA keys from literals and dot assignment, so `suiteCount` arrives as `suitecount`.
- `Runner.ts` writes `results/runs/<yyyy>/<mm>/<dd>/<device>_<runId8>.json` plus a content-addressed `results/catalog/<hash>.json` (names, keys, source code) built by the plugin.
- `scripts/src/results/schema.ts` — file types, `toKey()` and the readers (`readRun`/`readCatalog`), which only read the current format. A breaking format change migrates the files stored in bsbench-results instead of adding code to read old formats.
- Nothing the website shows is hard-coded: categories, devices, Roku OS versions and the rest come from the stored runs and catalogs when the site is built. A suite names its own category (`@suite({ category: "Strings" })`).
- `scripts/src/data/` — `DataStore` (loads a results dir, applies aliases) and `ingest.ts` (merges CI artifacts into a bsbench-results checkout).
- `scripts/src/site/rollup.ts` — rolls raw runs up into per-year caches (kept in the GitHub Actions cache in CI, `--cache-dir`) and the small files the website reads (`docs/static/data/`, never committed).
- `docs/` is the Docusaurus website (docs pages + React results pages in `docs/src/pages/`, Chart.js). It has its own `package.json`. Use `Array.from()` instead of spreading a `Set`/`Map` there: the site's Babel output turns `[...set]` into `[].concat(set)`.
- Raw results live in the separate rokucommunity/bsbench-results repo (cold storage); `nightly.yml` pushes to it with a short-lived token from the RokuCommunity bot (GitHub App).
- Suite/test keys are the identity of stored history. When renaming, add `aliases`. See `docs/results-format.md`.
- New suites need `title`, `category` (the topic's display name) and `description` in `@suite({...})`. An optional markdown write-up goes in the comment block directly above `@suite`. See `docs/writing-benchmarks.md`.

## BrighterScript Plugin API Notes

- **`findChildren`**: always pass `{ walkMode }` explicitly — the default also visits expressions.`*Recursive` options to cross into child function bodies.
- **Diagnostics**: `program.diagnostics.register({ location, severity, code, message })` — use `astNode.location`, not `.range`.
- **Removing nodes**: `editor.arraySplice(parentArray, array.indexOf(node), 1)`.

## BrightScript Language Notes

- **Suppressing unused variable warnings**: prefix the variable name with `_` (e.g., `catch _e`, `sub doNothing(_p0)`). BrightScript will not warn about unused variables whose names start with `_`.
- **Type literals**: use `&` suffix for `LongInteger` literals (e.g. `0&`, `1000&`), `#` suffix for `Double` literals (e.g. `1.0#`), `!` suffix for `Float`. No suffix means `Integer` (32-bit).
- **Type conversion functions**: BrightScript provides `CInt()` (Float→Integer, rounds), `CDbl()` (Integer→Float, despite the name returns single precision), `CSng()` (Integer→Float), `Fix()` (Float→Integer, truncates), `Int()` (Float→Integer, floor) — there is no `CLngInt()`, `LongInt()`, or similar for casting to `LongInteger`. To coerce to `LongInteger`, assign into a typed variable or use a `&`-suffixed expression.
- **Integer overflow**: `Integer` is 32-bit (max ~2.1 billion). Use `LongInteger` (64-bit) for iteration counts or microsecond values that could exceed this.

## Plugin Transforms (What the Plugin Does to Test Functions)

- `setup()`/`teardown()` bodies are inlined into each test, then the functions are removed from the output.
- `__bsbench_suppressVarWarnings = [...]` is injected after timing to suppress Roku's unused-variable warnings.

## Key Config Files

| File | Purpose |
|---|---|
| `bsconfig.json` | BSC config: `rootDir=./src`, `stagingDir=./dist`, registers `scripts/src/Plugin.ts` as compiler plugin |
| `src/manifest` | Roku manifest; `bs_const=PRINT_STATUS=true` turns on the `bsbench:` event lines |
| `.vscode/launch.json` | Debug config; overrides `PRINT_STATUS=false` to silence the event lines during interactive debugging |
