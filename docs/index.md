---
title: Introduction
slug: /
---

# bsbench

bsbench is a benchmarking suite for Roku's BrightScript runtime. It measures operations per second for BrightScript and SceneGraph patterns (string building, AA lookups, node creation, field access, and many more), so you can compare the real cost of different ways of writing the same code on real Roku hardware.

Benchmarks are written in [BrighterScript](https://github.com/rokucommunity/brighterscript). A compiler plugin wraps each test in a timed loop, auto-calibrates the iteration count, and runs every test on the main thread, the render thread and a task thread.

## Results

The full suite runs every night on every device in the RokuCommunity device pool. The [dashboard](/) and [benchmark pages](/benchmarks) show each benchmark per hardware model and per Roku OS build, how it changed over time, and how Roku OS versions and devices compare.

## Getting started

```bash
git clone https://github.com/rokucommunity/bsbench
cd bsbench
npm install
npm run benchmark -- --host 192.168.1.2 --password rokudev
```

You need a Roku with [developer mode](https://developer.roku.com/docs/developer-program/getting-started/developer-setup.md) enabled. The command builds the app, sideloads it, and prints results as it goes.

- [Running benchmarks](running.md): the CLI, filtering suites and threads, and saved results.
- [Writing benchmarks](writing-benchmarks.md): suites, tests, setup and variants.
- [Results format](results-format.md): how results are stored, and how renames and format changes are handled.
