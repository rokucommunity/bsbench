# bsbench
A benchmarking suite for Roku's BrightScript runtime (written in brighterscript)

## Steps to install:
```bash
git clone https://github.com/rokucommunity/bsbench
cd bsbench
npm install
```

## Running
### Through VSCode (recommended)
Open vscode, and start a new debug session to watch it run.
![Image](https://github.com/user-attachments/assets/47b651b2-2347-45dd-8822-9f88dd904e96)

![Image](https://github.com/user-attachments/assets/b2204179-d681-40fd-95a8-6ecd986bc5f5)


### Through the CLI
You can run the benchmark library from the cli as well. From within the project directory, run the following command (yes, the extra `--` is intentional):
```bash
npm run benchmark -- --host ROKU_IP_ADDRESS --password ROKU_DEV_PASSWORD
```

![Image](https://github.com/user-attachments/assets/b2204179-d681-40fd-95a8-6ecd986bc5f5)

#### Running specific suites with `--only`
Use `--only` to run a subset of suites by name. Each pattern is a case-insensitive regex matched against the suite name. Multiple patterns are OR'd together.

```bash
# Run a single suite
npm run benchmark -- --host ROKU_IP_ADDRESS --password ROKU_DEV_PASSWORD --only roRegex

# Run multiple suites
npm run benchmark -- --host ROKU_IP_ADDRESS --password ROKU_DEV_PASSWORD --only roRegex StringConcat

# Match suites starting with "Array"
npm run benchmark -- --host ROKU_IP_ADDRESS --password ROKU_DEV_PASSWORD --only "^Array"

# Match all Field* suites OR all String* suites
npm run benchmark -- --host ROKU_IP_ADDRESS --password ROKU_DEV_PASSWORD --only "^Field" "^String"
```

## Saved results
Every CLI run writes a results file to `./results/runs/...` (use `--out-dir` to change it, `--no-save` to skip). The file records the device model, Roku OS version and build, the bsbench commit, and the raw samples for every test.

## Website
The [bsbench website](https://rokucommunity.github.io/bsbench/) has the docs and the nightly results. Its source is in [`docs/`](docs/README.md):

```bash
npm run site:data -- --data-dir results   # roll your local results up for the results pages (optional)
npm run docs                              # http://localhost:3000/bsbench/
```

## Nightly runs
[`.github/workflows/nightly.yml`](.github/workflows/nightly.yml) runs the full suite every night on every Roku device runner that's online (see the comment at the top of the workflow), stores the raw results in [bsbench-results](https://github.com/rokucommunity/bsbench-results), and deploys the website. See [Results format](docs/results-format.md) for the storage layout, how renames are handled, and how the format changes.

### Renaming a benchmark
Results are keyed by suite/test name, so add the old name as an alias when renaming, or the old history shows up as a separate, retired benchmark. Forgetting isn't permanent: renames are applied when results are read, so adding the alias later reconnects the history.
```brighterscript
@suite({ aliases: ["OldSuiteName"] })
namespace NewSuiteName
    @test({ name: "new name", aliases: ["old name"] })
    sub _()
    end sub
end namespace
```
