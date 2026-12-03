#!/usr/bin/env node
/**
 * Build the static results website.
 *
 *   npm run site:build -- --data-dir ./results --out-dir ./out/site
 *
 * The website never reads raw run files directly. This script reads every run through the versioned readers
 * (so old schema versions keep working), applies renames, and writes small derived JSON files:
 *  - data/index.json            runs, devices (with firmware history), suites
 *  - data/suites/<key>.json     every data point for one suite, plus its code
 * Derived files are rebuilt from scratch every time, so their shape can change freely.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yargs from 'yargs';
import { DataStore } from '../data/DataStore';
import { compareFirmware, parseFirmware, toKey } from '../results/schema';

export interface BuildSiteOptions {
    dataDir: string;
    outDir: string;
    /** copy raw run files into the site so they can be downloaded. Default true */
    includeRaw?: boolean;
}

export function buildSite(options: BuildSiteOptions) {
    const store = new DataStore(options.dataDir).load();
    const siteSrc = path.resolve(__dirname, '../../../site');

    fs.rmSync(options.outDir, { recursive: true, force: true });
    copyDir(siteSrc, options.outDir);
    const dataOut = path.join(options.outDir, 'data');

    const definitions = store.getSuiteDefinitions();

    //runs table. Points reference runs by index into this array
    const runs = store.runs.map(({ run, file }) => ({
        id: run.runId,
        file: file,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        status: run.status,
        trigger: run.trigger,
        device: run.device.key,
        model: run.device.modelNumber ?? run.device.key,
        firmware: {
            version: run.firmware.version,
            build: run.firmware.build,
            buildNumber: run.firmware.buildNumber,
            full: parseFirmware(run.firmware).full
        },
        commit: run.harness.commit,
        dirty: run.harness.dirty,
        measurementVersion: run.harness.measurementVersion,
        catalogHash: run.catalogHash,
        filtered: !!(run.harness.options?.only?.length || run.harness.options?.threads?.length),
        resultCount: run.results.length,
        errorCount: run.errors.length,
        runtimes: run.runtimes
    }));

    //devices, with the firmware versions each one has run
    const devices = new Map<string, any>();
    for (const { run } of store.runs) {
        let device = devices.get(run.device.key);
        if (!device) {
            device = { ...run.device, firmwares: new Map(), runCount: 0 };
            devices.set(run.device.key, device);
        }
        //newest run's metadata wins
        Object.assign(device, run.device, { firmwares: device.firmwares, runCount: device.runCount + 1, lastRun: run.startedAt });
        const full = parseFirmware(run.firmware).full;
        const fw = device.firmwares.get(full) ?? { version: run.firmware.version, build: run.firmware.build, buildNumber: run.firmware.buildNumber, full: full, firstSeen: run.startedAt, runCount: 0 };
        fw.lastSeen = run.startedAt;
        fw.runCount++;
        device.firmwares.set(full, fw);
    }

    //points per suite: [runIndex, testKey, variantKey, thread, runtime, usPerOp, cv%, codeHash]
    const pointsBySuite = new Map<string, any[]>();
    const errorsBySuite = new Map<string, any[]>();
    store.runs.forEach(({ run }, runIndex) => {
        const codeHashes = new Map<string, string>();
        for (const b of run.benchmarks) {
            const suiteKey = store.canonicalSuiteKey(b.suite);
            for (const t of b.tests) {
                codeHashes.set(`${suiteKey}/${store.canonicalTestKey(suiteKey, t.key)}`, t.codeHash);
            }
        }
        for (const r of run.results) {
            const suiteKey = store.canonicalSuiteKey(r.suite);
            const testKey = store.canonicalTestKey(suiteKey, r.test);
            const perSample = r.samples.filter(s => s[0] > 0).map(([iterations, elapsed]) => elapsed / iterations);
            const points = pointsBySuite.get(suiteKey) ?? [];
            points.push([
                runIndex,
                testKey,
                r.variant,
                r.thread,
                r.runtime,
                round(r.usPerOp),
                round(coefficientOfVariation(perSample) * 100, 2),
                codeHashes.get(`${suiteKey}/${testKey}`) ?? null
            ]);
            pointsBySuite.set(suiteKey, points);
        }
        for (const e of run.errors) {
            if (!e.suite) {
                continue;
            }
            const suiteKey = store.canonicalSuiteKey(e.suite);
            const errors = errorsBySuite.get(suiteKey) ?? [];
            errors.push({ run: runIndex, ...e, suite: suiteKey, test: e.test ? store.canonicalTestKey(suiteKey, e.test) : undefined });
            errorsBySuite.set(suiteKey, errors);
        }
    });

    //suites that only exist in results (no catalog) still get a page, using names from the run snapshots
    for (const suiteKey of pointsBySuite.keys()) {
        if (!definitions.has(suiteKey)) {
            const snapshot = [...store.runs].reverse().map(x => x.run.benchmarks.find(b => store.canonicalSuiteKey(b.suite) === suiteKey)).find(x => x);
            definitions.set(suiteKey, {
                retired: true,
                suite: {
                    key: suiteKey,
                    name: snapshot?.name ?? suiteKey,
                    aliases: [],
                    runtime: snapshot?.runtime ?? 'brightscript',
                    file: undefined,
                    threads: [],
                    variants: (snapshot?.variants ?? []).map(v => ({ ...v, values: {} })),
                    tests: (snapshot?.tests ?? []).map(t => ({ key: t.key, name: t.name, aliases: [], code: undefined, codeHash: t.codeHash }))
                }
            });
        }
    }

    const suites = [];
    fs.mkdirSync(path.join(dataOut, 'suites'), { recursive: true });
    for (const [key, { suite, retired }] of definitions) {
        const points = pointsBySuite.get(key) ?? [];
        const runIndexes = new Set(points.map(p => p[0]));
        const fileName = `${toKey(key)}.json`;
        writeJson(path.join(dataOut, 'suites', fileName), {
            ...suite,
            retired: retired,
            points: points,
            errors: errorsBySuite.get(key) ?? []
        });
        suites.push({
            key: key,
            name: suite.name,
            description: suite.description,
            runtime: suite.runtime,
            file: fileName,
            retired: retired,
            testCount: suite.tests.length,
            variantCount: suite.variants.filter(v => v.key).length,
            threads: suite.threads,
            pointCount: points.length,
            devices: [...new Set([...runIndexes].map(i => runs[i].device))].sort(),
            lastRunAt: [...runIndexes].map(i => runs[i].startedAt).sort().pop()
        });
    }
    suites.sort((a, b) => a.name.localeCompare(b.name));

    //hardware models. Several device slots can share a model (e.g. one unit locked to each Roku OS version)
    const models = new Map<string, any>();
    for (const device of devices.values()) {
        const key = device.modelNumber ?? device.key;
        const model = models.get(key) ?? { modelNumber: key, modelName: device.modelName, friendlyModelName: device.friendlyModelName, isTv: device.isTv, isStick: device.isStick, devices: [], firmwares: new Map() };
        model.devices.push(device.key);
        for (const fw of device.firmwares.values()) {
            const existing = model.firmwares.get(fw.full);
            model.firmwares.set(fw.full, existing
                ? { ...existing, firstSeen: [existing.firstSeen, fw.firstSeen].sort()[0], lastSeen: [existing.lastSeen, fw.lastSeen].sort()[1], runCount: existing.runCount + fw.runCount, devices: [...existing.devices, device.key] }
                : { ...fw, devices: [device.key] });
        }
        models.set(key, model);
    }

    writeJson(path.join(dataOut, 'index.json'), {
        generatedAt: new Date().toISOString(),
        runs: runs,
        models: [...models.values()].map(m => ({
            ...m,
            devices: m.devices.sort(),
            firmwares: [...m.firmwares.values()].sort((a, b) => compareFirmware(a, b))
        })).sort((a, b) => a.modelNumber.localeCompare(b.modelNumber)),
        devices: [...devices.values()].map(d => ({
            ...d,
            firmwares: [...d.firmwares.values()].sort((a, b) => compareFirmware(a, b))
        })).sort((a, b) => a.key.localeCompare(b.key)),
        suites: suites,
        problems: store.problems
    });

    if (options.includeRaw !== false) {
        for (const { file } of store.runs) {
            const dest = path.join(dataOut, 'raw', file);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(path.join(options.dataDir, file), dest);
        }
    }
    console.log(`Built site with ${runs.length} run(s), ${suites.length} suite(s), ${devices.size} device(s) -> ${options.outDir}`);
    for (const problem of store.problems) {
        console.warn(`WARNING: skipped ${problem.file}: ${problem.message}`);
    }
}

function coefficientOfVariation(values: number[]) {
    if (values.length < 2) {
        return 0;
    }
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    if (mean === 0) {
        return 0;
    }
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1);
    return Math.sqrt(variance) / mean;
}

function round(value: number, significant = 6) {
    if (!value) {
        return 0;
    }
    return Number(value.toPrecision(significant));
}

function writeJson(file: string, data: any) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
}

function copyDir(src: string, dest: string) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const from = path.join(src, entry.name);
        const to = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDir(from, to);
        } else {
            fs.copyFileSync(from, to);
        }
    }
}

if (require.main === module) {
    const argv = yargs
        .option('data-dir', { type: 'string', default: 'results', description: 'Folder with runs/ and catalog/ (a data branch checkout, or local ./results)' })
        .option('out-dir', { type: 'string', default: 'out/site', description: 'Where to write the website' })
        .option('raw', { type: 'boolean', default: true, description: 'Copy raw run files into the site' })
        .argv;
    buildSite({
        dataDir: path.resolve(argv['data-dir']),
        outDir: path.resolve(argv['out-dir']),
        includeRaw: argv.raw
    });
}
