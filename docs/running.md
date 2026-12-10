# Running benchmarks

## From the command line

From the repo root (the extra `--` is intentional, it passes the rest to bsbench):

```bash
npm run benchmark -- --host 192.168.1.2 --password rokudev
```

This builds the app, sideloads it to the Roku, and streams its output. Each test warms up, picks an iteration count that fills a fixed sample time, runs several samples, and prints a table per suite when it's done. The full suite takes hours, so you'll usually want to filter it.

`--host` and `--password` can also come from the `ROKU_HOST` and `ROKU_PASSWORD` environment variables (or a `.env` file you export yourself).

## Choosing what to run

### Suites: `--only`

Each pattern is a case-insensitive regular expression matched against the suite name. Multiple patterns are OR'd together.

```bash
# one suite
npm run benchmark -- --host 192.168.1.2 --password rokudev --only roRegex

# several suites
npm run benchmark -- --host 192.168.1.2 --password rokudev --only roRegex StringConcat

# suites starting with "Field", or with "String"
npm run benchmark -- --host 192.168.1.2 --password rokudev --only "^Field" "^String"

# an exact name
npm run benchmark -- --host 192.168.1.2 --password rokudev --only "^IsNumber$"
```

Pass `--only` with no patterns to pick suites from an interactive list (type to filter, space to select).

You can also add `@only` above a suite's `@suite()` annotation while you're working on it. Remove it before committing.

### Threads: `--threads`

Every suite runs on the `main`, `render` and `task` threads by default. To run only some of them:

```bash
npm run benchmark -- --host 192.168.1.2 --password rokudev --only "^IsNumber$" --threads main
```

### Units: `--microseconds`

Results print in operations per second by default. `--microseconds` prints microseconds per operation instead. Saved results always store raw timings, so this only changes what's printed.

## Saved results

Every run writes a results file into `./results`:

```
results/
    runs/2026/12/03/4850x_1a2b3c4d.json   the raw samples, device model, Roku OS version and build, bsbench commit
    catalog/<hash>.json                   the benchmark names and source code the run was built from
```

| Option | Default | What it does |
|---|---|---|
| `--out-dir <folder>` | `results` | Where to write results |
| `--no-save` | | Don't write a results file |
| `--device-key <name>` | the model number | A name for this device. Two devices of the same model need different names (e.g. `ultra-os15`, `ultra-os16`). Also `BSBENCH_DEVICE_KEY` |
| `--trigger <name>` | `manual` | Recorded in the results file (`nightly` in CI) |
| `--idle-timeout <minutes>` | `10` | If the Roku prints nothing for this long, treat it as hung (see below) |
| `--retries <count>` | `2` | How many times to relaunch the app after it hangs |
| `--relaunch-minutes <minutes>` | `15` | Relaunch the app between suites once it has run this long, so each chunk of a long run gets a fresh app. `0` turns it off |
| `--app-check-interval <seconds>` | `60` | How often to ask the Roku whether the app is still running, to move on right away if it crashed. `0` turns it off |
| `--timeout <minutes>` | `600` | Stop and save partial results after this long |

If the Roku stops responding partway through (a suite that crashes or deadlocks the app), bsbench skips the rest of that suite, relaunches the app, and continues with the suites that haven't run yet. Everything goes into the same results file. The suite that hung is listed in the file's `errors`, and the run is marked `partial`.

The command exits with `0` when the run finished, `2` when it stopped early but saved partial results, and `1` on errors.

> [!NOTE]
> Only one program can use the Roku's debug console (port 8085) at a time. Close any telnet sessions or VS Code debug sessions connected to the device first, or bsbench stops with an error saying the console is in use.

## Viewing your results

To browse your own results with this website:

```bash
npm run site:data -- --data-dir results   # roll results/ up into docs/static/data
npm run docs                              # http://localhost:3000/bsbench/
```

## From VS Code

Open the folder in VS Code and start the debug configuration from `.vscode/launch.json`. This runs the app with the debugger attached and prints results to the debug console, but doesn't save a results file.
