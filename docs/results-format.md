# Results format

Nightly results are stored in a separate repository, [rokucommunity/bsbench-results](https://github.com/rokucommunity/bsbench-results), so this repo stays small to clone. New runs only add files; stored files change only when the format does (see
"Changing the format").

```
runs/<yyyy>/<mm>/<dd>/<deviceKey>_<runId8>.json   one file per device per run, in its run date's folder (append-only)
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
build and day (`getDuplicateKey` in `scripts/src/data/ingest.ts`). Several units of one model on the same build
measure the same thing, so one is kept: a complete run over a partial one, then the first to finish. A different Roku
OS build is a different key, so when Roku updates some units before others, a run on each build is kept. Runs started
differently (nightly vs. manual), with different benchmark code, or with a suite filter are never merged with each
other.

### Run date

"Day" above is a run's `date` (`YYYY-MM-DD`, US Eastern): the day its nightly was *meant* to run, set once when the
workflow starts and passed to every device. GitHub often starts scheduled workflows hours late, and a device that
failed can be re-run days later ("Re-run failed jobs"), but its results still count for, are filed under, and are
charted on the day of the rest of their batch. `startedAt` stays the real time. A re-run more than 7 days after its
batch counts for the day it actually ran instead. Runs recorded without a `date` use `startedAt`, in US Eastern.

Serial numbers, device ids, MAC addresses and network names are never stored. `device.fingerprint` is a one-way hash
of the UDN, so two physical units of the same model can be told apart.

## Renaming a benchmark

Renames don't touch stored files. They're applied when reading:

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
accidental rename looks like. It's never too late: an alias added months later reconnects the old results, since
nothing stored is changed. The current year picks it up on the next build; older years at the next monthly rebuild.

Changing a test's *code* without renaming it is also tracked: every run records a `codeHash` per test (setup + body +
teardown + variant values + the suite's other functions, whitespace-insensitive). Code outside the suite's namespace
isn't included, so a benchmark should keep the code it times inside its own namespace. The trend chart marks the point where the hash changed, so a jump
caused by editing the benchmark isn't mistaken for a Roku OS regression. The harness is tracked the same way: every run
records `harness.measurementHash`, a hash of the code that does the timing (`src/source/bsbench.bs` and the compiler
plugin). Any edit to those files changes it, so a change means "the numbers may not be comparable, check", not that
they aren't.

## Changing the format

- Every run and catalog file has `kind` and `schemaVersion`.
- **Only the current format is read.** A breaking change bumps `schemaVersion` and migrates every file stored in
  bsbench-results in the same change. The readers never learn old formats.
- **Additive changes don't bump the version.** Readers ignore unknown fields and fill defaults for missing optional
  ones (`readRun()` / `readCatalog()`).
- Values are named fields, never positions in an array: a sample is `{ "iterations": …, "elapsedMicroseconds": … }`.
  Arrays only hold a series of the same kind of thing.
- A file in any other format is refused (and the site build skips it with a warning) instead of being misread.
- `npm test` writes a run file and a catalog the way the runner and compiler do, and reads them back.
- The website only reads rolled-up files (see below), which are rebuilt from raw runs, so their shape can change freely.
  Cached rollups live under a folder named for a hash of the rollup code, so any change to that code starts a fresh
  cache, and a cache in an older shape is never read.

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
| `os-compare.json` | per-version medians, for comparing any two Roku OS versions on the Roku OS page |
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
source code lives in content-addressed `catalog/` files instead of in each run. Run files are JSON, which git
compresses well. The website doesn't grow with the stored history: older years are published as weekly medians.

## Long runs

A full run takes hours. The runner relaunches the app between suites every 15 minutes (`--relaunch-minutes`,
`0` turns it off), continuing with the suites that haven't run, so each chunk gets a fresh app. The app also tells
Roku OS a key was pressed between tests, so the screensaver never starts (it kills or freezes a sideloaded app). A test sample that returns
`invalid` is recorded in the run's `errors`, since it means the test itself is broken.
