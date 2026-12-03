# Results storage

Nightly results live on the orphan `data` branch, not on `master`. The website is rebuilt from that branch.

```
data/
    runs/<yyyy>/<mm>/<yyyy-mm-dd>_<deviceKey>_<runId8>.json   one file per device per run (append-only)
    catalog/<hash>.json                                       benchmark names + source code, content-addressed
    aliases.json                                              optional hand-written renames
```

## Identity of a data point

A measurement is identified by:

| dimension | example | where it comes from |
|---|---|---|
| suite key | `is-number` | kebab-cased namespace name, or `@suite({ key: "..." })` |
| test key | `multi-type-check` | kebab-cased `@test("name")`, or `@test({ name: "...", key: "..." })` |
| variant key | `value='a'` | the variant values from `@suite({ variants: ... })`. `""` if none |
| thread | `main`, `render`, `task` | |
| runtime | `brightscript`, `hermes` | defaults to `brightscript` |
| device key | `roku-4850x` | CI runner label (`--device-key`), defaults to the model number |
| firmware | `16.1.4` build `1210` | device-info, stored per run |

Keys are derived from names with `toKey()` (`scripts/src/results/schema.ts`), so cosmetic renames (`Push And Join` →
`push and join`) don't change identity. The compiler rejects two tests in a suite with the same key.

### Models vs. units

The website groups by **hardware model** (`device.modelNumber`) first, then Roku OS version. The device key is a
**unit**: one physical device in the pool. Several units can share a model, e.g. one 4900X locked to Roku OS 15 and
another locked to 16. Name their runner labels so they stay distinct (`roku-4900x-os15`, `roku-4900x-os16`). The
"By Roku OS version" chart then compares OS 15 and OS 16 on the same hardware, and the trend chart draws one line
style per unit. Use a label that names the slot, not the OS, if a unit will be upgraded over time.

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
can't express (a suite that was deleted and re-added, fixing history after the fact), add `data/aliases.json`:

```json
{
    "suites": { "old-suite-key": "new-suite-key" },
    "tests": { "new-suite-key/old-test-key": "new-test-key" }
}
```

`npm run data:ingest` warns when a key that has stored results disappears without an alias, which is what an
accidental rename looks like.

Changing a test's *code* without renaming it is also tracked: every run records a `codeHash` per test (setup + body +
teardown + variant values, whitespace-insensitive). The trend chart marks the point where the hash changed, so a jump
caused by editing the benchmark isn't mistaken for a Roku OS regression. Harness changes that make all numbers
incomparable (a new timer, a new calibration target) should bump `MEASUREMENT_VERSION` in `schema.ts`.

## Backwards compatibility

- Every run and catalog file has `kind` and `schemaVersion`.
- **Additive changes don't bump the version.** Readers ignore unknown fields and fill defaults for missing optional
  ones (`readRun()` / `readCatalog()`).
- **Breaking changes bump the version** and add a migration to `runMigrations` in `schema.ts`. Old files are upgraded
  in memory when read; they are never rewritten on disk.
- Every schema version has a frozen fixture in `scripts/src/results/fixtures/`. `npm test` loads each one through the
  current reader, so a change that breaks old files fails CI. Never edit or delete a fixture.
- A reader that sees a *newer* schema than it knows refuses the file (and the site build skips it with a warning)
  instead of misreading it.
- The website only reads derived files built by `scripts/src/site/buildSite.ts`, which are regenerated from scratch on
  every build, so their shape can change freely.

## JavaScript (Hermes)

`runtime` is its own dimension, so a JavaScript port of a benchmark correlates with the BrightScript one by sharing the
suite and test keys: a JS suite with key `add-vs-increment` and tests `add` / `increment` shows up as extra columns on
the same page. The catalog records `runtime` per suite, and each run records `runtimes.hermes.bytecodeVersion` from
device-info. The JS runner itself isn't built yet; it only needs to emit the same `bsbench:result` lines with
`"runtime": "hermes"`.

## Do we store every night?

Yes, by default. Every run is a different measurement (noise, thermal state, firmware updates that land silently), so
there's nothing to deduplicate in the measurements themselves. What *is* duplicated night to night is the metadata,
which is why benchmark source code lives in content-addressed `catalog/` files instead of in each run.

A full run is ~2,000 results. Each result is one line of ~150 bytes, so a run file is roughly 300 KB, and git
compresses these well because consecutive files are nearly identical in structure. If the branch grows too large,
`npm run data:ingest -- --policy changed` skips storing a run when the same device already has a run with the same
firmware, benchmark code and harness commit in the last 7 days (`--heartbeat-days`).
