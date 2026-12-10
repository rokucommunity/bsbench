# Results format

Nightly results are stored in a separate repository, [rokucommunity/bsbench-results](https://github.com/rokucommunity/bsbench-results), so this repo stays small to clone. It's cold storage: files are added, never changed.

```
runs/<yyyy>/<mm>/<dd>/<deviceKey>_<runId8>.json   one file per device per run (append-only)
catalog/<hash>.json                              benchmark names + source code, content-addressed
aliases.json                                     optional hand-written renames
```

Rolled-up data for finished years is derived from these files, so it isn't stored here (see below).

Everything runs from this repo: [`.github/workflows/nightly.yml`](https://github.com/rokucommunity/bsbench/blob/master/.github/workflows/nightly.yml) runs the suite on each device, commits the new run files to bsbench-results, and deploys this website.

## Identity of a data point

A measurement is identified by:

| dimension | example | where it comes from |
|---|---|---|
| suite key | `is-number` | kebab-cased namespace name, or `@suite({ key: "..." })` |
| test key | `multi-type-check` | kebab-cased `@test("name")`, or `@test({ name: "...", key: "..." })` |
| variant key | `value='a'` | the variant values from `@suite({ variants: ... })`. `""` if none |
| thread | `main`, `render`, `task` | |
| runtime | `brightscript`, `hermes` | the engine that ran the timed code, sent by the device with each result |
| device key | `roku-4850x` | CI runner label (`--device-key`), defaults to the model number |
| firmware | `16.1.4` build `1210` | device-info, stored per run |

Keys are derived from names with `toKey()` (`scripts/src/results/schema.ts`), so cosmetic renames (`Push And Join` →
`push and join`) don't change identity. The compiler rejects two tests in a suite with the same key.

### Models vs. units

The website groups by **hardware model** (`device.modelNumber`) first, then Roku OS build. The device key is a
**unit**: one physical device in the pool (in CI, the runner's own label, e.g. `bronley-a4`). Several units can share
a model. Units of a model are merged everywhere on the site: the trend chart draws one line per Roku OS build, so it
doesn't matter which unit ran on a given night.

### One run per model, Roku OS build and day

Every device in the pool runs every night, but `npm run data:ingest` stores only one run per hardware model, Roku OS
build and day (`getDuplicateKey` in `scripts/src/data/ingest.ts`). Four Ultras on the same build measure the same
thing, so one is kept: a complete run over a partial one, then the first to finish. A different Roku OS build is a
different key, so when Roku updates some units before others, a run on each build is kept. Runs started differently
(nightly vs. manual), with different benchmark code, or with a suite filter are never merged with each other.
`--keep-duplicates` stores everything.

Serial numbers, device ids, MAC addresses and network names are never stored. `device.fingerprint` is a one-way hash
of the UDN, so two physical units of the same model can be told apart.

## Renaming a benchmark

Raw files are never rewritten. Renames are applied when reading:

```brighterscript
@suite({ aliases: ["OldSuiteName"] })
namespace NewSuiteName
    @test({ name: "new name", aliases: ["old name"] })
    sub _()
    end sub
end namespace
```

Aliases can be old names or old keys. The website shows old results under the new name. For anything the annotation
can't express (a suite that was deleted and re-added, fixing history after the fact), add `aliases.json` to bsbench-results:

```json
{
    "suites": { "old-suite-key": "new-suite-key" },
    "tests": { "new-suite-key/old-test-key": "new-test-key" }
}
```

`npm run data:ingest` warns when a key that has stored results disappears without an alias, which is what an
accidental rename looks like.

Changing a test's *code* without renaming it is also tracked: every run records a `codeHash` per test (setup + body +
teardown + variant values + the suite's other functions, whitespace-insensitive). Code outside the suite's namespace
isn't included, so a benchmark should keep the code it times inside its own namespace. The trend chart marks the point where the hash changed, so a jump
caused by editing the benchmark isn't mistaken for a Roku OS regression. Harness changes that make all numbers
incomparable (a new timer, a new calibration target) should bump `MEASUREMENT_VERSION` in `schema.ts`.

## Backwards compatibility

- Every run and catalog file has `kind` and `schemaVersion`.
- **Additive changes don't bump the version.** Readers ignore unknown fields and fill defaults for missing optional
  ones (`readRun()` / `readCatalog()`).
- Values are named fields, never positions in an array: a sample is `{ "iterations": …, "elapsedMicroseconds": … }`.
  Arrays only hold a series of the same kind of thing.
- **Breaking changes bump the version** and add a migration to `runMigrations` in `schema.ts`. Old files are upgraded
  in memory when read; they are never rewritten on disk.
- Every schema version has a frozen fixture in `scripts/src/results/fixtures/`. `npm test` loads each one through the
  current reader, so a change that breaks old files fails CI. Never edit or delete a fixture.
- A reader that sees a *newer* schema than it knows refuses the file (and the site build skips it with a warning)
  instead of misreading it.
- The website only reads rolled-up files (see below), which are rebuilt from raw runs, so their shape can change freely.
  Cached rollups live under a folder named for `ROLLUP_SCHEMA_VERSION`, so a cache in an older shape is never read.

## JavaScript (Hermes)

`runtime` is its own dimension, so a JavaScript port of a benchmark correlates with the BrightScript one by sharing the
suite and test keys: a JS suite with key `add-vs-increment` and tests `add` / `increment` shows up as extra columns on
the same page. The catalog records `runtime` per suite, and each run records `runtimes.hermes.bytecodeVersion` from
device-info. Every `bsbench:result` line says which runtime produced it (the BrightScript harness sends
`"runtime": "brightscript"`). The JS runner itself isn't built yet; it only needs to emit the same lines with
`"runtime": "hermes"`.

## How the website reads results

The website never loads raw run files. `npm run site:data` (`scripts/src/site/rollup.ts`) rolls them up into small files under `docs/static/data/`, which are published with the site:

| File | Contents |
|---|---|
| `index.json` | hardware models, device units, Roku OS versions, categories, and each suite's title, description and headline finding |
| `overview.json` | the dashboard: the tests that clearly got faster or slower on the latest Roku OS update, each compared only with its own earlier results |
| `suites/<key>/summary.json` | names, code, and medians per test, variant, thread, runtime, model and Roku OS build |
| `suites/<key>/trend-<yyyy>.json` | one point per run for that year (weekly medians for years before last year) |
| `runs-<yyyy>.json` | every run that year, with a link to its raw file |

A page loads `index.json`, then only the suite you open and the years its chart shows. Everything is served by GitHub Pages, so there are no API rate limits.

Rolled-up data for a finished year never changes, so CI keeps it in the GitHub Actions cache (`.rollup-cache/`), not
in bsbench-results. Each nightly build only reads the current year's raw runs (a partial clone), so it doesn't slow down
as years of data pile up. A monthly full rebuild regenerates every cached year from raw runs, so renames added later
also apply to old data. If the Actions cache is ever evicted, the next build checks out the missing years and rebuilds
them (slower, same result). Runs are read one at a time, so memory stays flat however many years there are. Locally,
the cache goes in `<data-dir>/rollups/` unless you pass `--cache-dir`.

## Do we store every night?

Yes, one run per model and Roku OS build (see above). Every night is a different measurement (noise, thermal state,
firmware updates that land silently). What *is* duplicated night to night is the metadata, which is why benchmark
source code lives in content-addressed `catalog/` files instead of in each run.

A full run is ~2,300 results at ~480 bytes each, so a run file is roughly 1.1 MB, or about 125 KB once git compresses
it. With about 5 distinct model and Roku OS builds that's roughly 230 MB a year in the repo. The website doesn't
grow with it: rolled-up data is about 25 MB a year, and older years are published as weekly medians. If the results repo
grows too large, `npm run data:ingest -- --policy changed` skips storing a run when the same device already has a run
with the same firmware, benchmark code and harness commit in the last 7 days (`--heartbeat-days`).

## Long runs

A full run takes about 2.5 hours. The runner relaunches the app between suites every 15 minutes (`--relaunch-minutes`,
`0` turns it off), continuing with the suites that haven't run, so each chunk gets a fresh app. The app also tells
Roku OS a key was pressed between tests, so the screensaver never starts (it kills or freezes a sideloaded app). A test sample that returns
`invalid` is recorded in the run's `errors`, since it means the test itself is broken.
