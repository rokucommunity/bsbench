// FAKE DATA for previewing the website. Never ingest this into bsbench-results.
//
// Builds a made-up history for every suite in the latest catalog, on several fake device units and Roku OS versions.
// Every run is marked as fake three ways: trigger "synthetic", runId starting with "synthetic-", and harness.synthetic = true.
// Where a real measurement exists (from a real run file), it's used as the starting point; everything else is invented.
//
// usage: npm run site:demo   (or: node scripts/dev/make-synthetic-data.js <realResultsDir> <catalog.json> <outDir>)
// The output goes to .tmp/synthetic, which is git-ignored. data:ingest refuses these runs, so they can't reach the real results.
const fs = require('fs');
const path = require('path');
const [realDir = 'results', catalogPath = 'out/bsbench-catalog.json', out = '.tmp/synthetic'] = process.argv.slice(2);

function walk(dir) {
    return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]) : [];
}
function hash01(text) {
    let h = 2166136261;
    for (const c of text) {
        h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    }
    return ((h >>> 0) % 100000) / 100000;
}

const catalog = JSON.parse(fs.readFileSync(catalogPath));
//real µs/op values to anchor the fake ones, where we have them
const real = new Map();
let realRun;
for (const file of walk(path.join(realDir, 'runs')).filter(f => f.endsWith('.json'))) {
    const run = JSON.parse(fs.readFileSync(file));
    realRun = realRun && realRun.results.length > run.results.length ? realRun : run;
    for (const r of run.results) {
        real.set([r.suite, r.test, r.variant, r.thread].join('|'), r.usPerOp);
    }
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'catalog'), { recursive: true });
fs.writeFileSync(path.join(out, 'catalog', `${catalog.hash}.json`), JSON.stringify(catalog));
fs.writeFileSync(path.join(out, 'FAKE-DATA.md'), 'Everything in this folder is synthetic preview data made by scripts/dev/make-synthetic-data.js. Do not ingest it.\n');

//the shape of every run: each suite x test x variant x thread, with a base µs/op
const shape = [];
for (const suite of catalog.suites) {
    for (const test of suite.tests) {
        for (const variant of suite.variants) {
            for (const thread of suite.threads) {
                const id = [suite.key, test.key, variant.key, thread].join('|');
                //invented: log-uniform between 0.05 and 500 µs/op, with tests in a suite within ~30x of each other
                const suiteBase = Math.pow(10, hash01(suite.key) * 3 - 1.3);
                const invented = suiteBase * Math.pow(10, hash01(id) * 1.5) * (thread === 'main' ? 1 : 1 + (hash01(id + 't') - 0.4) * 0.3);
                shape.push({ suite: suite.key, test: test.key, variant: variant.key, thread, base: real.get(id) ?? invented, isReal: real.has(id), baseline: !!test.baseline, common: !!test.common });
            }
        }
    }
}
//case suites (`@test({ case, approach })`): time grows with the number in the case name ("16 elements"), and each
//approach has its own fixed cost and per-item cost, so lines can cross like real ones
const testsByKey = new Map(catalog.suites.flatMap(suite => suite.tests.map(t => [`${suite.key}|${t.key}`, t])));
for (const s of shape) {
    const test = testsByKey.get(`${s.suite}|${s.test}`);
    if (!test?.case || !test.approach || s.isReal) {
        continue;
    }
    const n = parseInt((test.case.match(/\d+/) ?? ['1'])[0], 10);
    const suiteBase = Math.pow(10, hash01(s.suite) * 3 - 1.3);
    const fixed = 0.5 + hash01(`${s.suite}|${test.approach}|fixed`) * 2;
    const perItem = 0.05 + hash01(`${s.suite}|${test.approach}|item`) * 0.3;
    s.base = suiteBase * (fixed + perItem * n) * (1 + (hash01(`${s.suite}|${test.case}|case`) - 0.5) * 0.2);
}
//baselines (`@test({ baseline: true })`) do the same work with less overhead, so make them 2-5x faster than the fastest
//approach next to them (same suite, variant and thread), unless a real measurement exists
for (const s of shape) {
    if (!s.baseline || s.isReal) {
        continue;
    }
    const others = shape.filter(o => !o.baseline && o.suite === s.suite && o.variant === s.variant && o.thread === s.thread);
    if (others.length) {
        s.base = Math.min(...others.map(o => o.base)) / (2 + hash01([s.suite, s.test, s.variant, s.thread, 'baseline'].join('|')) * 3);
    }
}
//common tests (`@test({ common: true })`) are the way most people write it, which is usually the slow way: make them
//2-8x slower than the fastest approach next to them, unless a real measurement exists
for (const s of shape) {
    if (!s.common || s.isReal) {
        continue;
    }
    const others = shape.filter(o => !o.baseline && !o.common && o.suite === s.suite && o.variant === s.variant && o.thread === s.thread);
    if (others.length) {
        s.base = Math.min(...others.map(o => o.base)) * (2 + hash01([s.suite, s.test, s.variant, s.thread, 'common'].join('|')) * 6);
    }
}
const benchmarks = catalog.suites.map(s => ({
    suite: s.key, name: s.name, runtime: s.runtime,
    tests: s.tests.map(t => ({ key: t.key, name: t.name, codeHash: t.codeHash })),
    variants: s.variants.map(v => ({ key: v.key, name: v.name }))
}));

//fake device pool. speed: relative to the 4850X. firmwares: [version, build]. Roku OS updates don't speed everything up:
//see `osChange` below
const devices = [
    { key: 'roku-4850x', modelNumber: '4850X', modelName: 'Ultra', speed: 1, days: 730, everyDays: 3, firmwares: [['15.1.2', '4120'], ['16.0.1', '1050'], ['16.1.4', '1210']] },
    { key: 'roku-4900x-os15', modelNumber: '4900X', modelName: 'Ultra', speed: 1.18, days: 120, everyDays: 1, firmwares: [['15.1.2', '4120']] },
    { key: 'roku-4900x-os16', modelNumber: '4900X', modelName: 'Ultra', speed: 1.18, days: 120, everyDays: 1, firmwares: [['16.0.1', '1050'], ['16.1.4', '1210']] },
    { key: 'roku-3941x', modelNumber: '3941X', modelName: 'Express 4K', speed: 0.55, days: 200, everyDays: 2, firmwares: [['15.1.2', '4120'], ['16.1.4', '1210']] },
    { key: 'roku-d000x', modelNumber: 'D000X', modelName: 'Roku TV', speed: 0.7, isTv: true, days: 90, everyDays: 1, firmwares: [['16.1.4', '1210']] }
];

/**
 * How much faster a test is on a Roku OS build than on 15.1.2, the oldest build here. Like real updates, most builds
 * leave almost every test where it was: each build changes about 6% of tests, anywhere from about 2x slower to 2.4x
 * faster (a bit under half of them slowdowns, mostly small, a few big), and nudges the rest by well under 1%. Changes
 * carry forward to later builds. Keyed by version (not device), so every device on a build agrees.
 */
const osVersions = ['15.1.2', '16.0.1', '16.1.4'];
function osChange(s, version) {
    let change = 1;
    for (const v of osVersions.slice(1, osVersions.indexOf(version) + 1)) {
        const id = [s.suite, s.test, s.variant, v].join('|');
        //skewed toward small changes: a cube keeps most near 0 and a few far out
        const amount = Math.pow(hash01(id + 'amount') * 2 - 1, 3);
        change *= hash01(id + 'changed') < 0.06
            ? Math.exp(0.1 * Math.sign(amount + 0.12) + amount * 0.8)
            : 1 + (hash01(id + 'nudge') - 0.5) * 0.01;
    }
    return change;
}

const end = Date.UTC(2026, 11, 2, 7, 0, 0);
let count = 0;
for (const device of devices) {
    for (let day = device.days; day >= 0; day -= device.everyDays) {
        const at = new Date(end - day * 86400000);
        const progress = 1 - day / device.days;
        const fwIndex = Math.min(device.firmwares.length - 1, Math.floor(progress * device.firmwares.length));
        const [version, build] = device.firmwares[fwIndex];
        const runId = `synthetic-${String(++count).padStart(6, '0')}`;
        const results = shape.map(s => {
            //nightly noise of about ±2%, and whatever this test's Roku OS builds changed
            const us = s.base / (device.speed * osChange(s, version)) * (1 + (Math.random() - 0.5) * 0.04);
            const iterations = Math.max(1, Math.round(500000 / us));
            const samples = Array.from({ length: 5 }, () => ({ iterations, elapsedMicroseconds: Math.round(us * iterations * (1 + (Math.random() - 0.5) * 0.02)) }));
            return { suite: s.suite, test: s.test, variant: s.variant, thread: s.thread, runtime: 'brightscript', usPerOp: Number(us.toPrecision(6)), samples };
        });
        const run = {
            kind: 'bsbench-run',
            schemaVersion: 1,
            runId,
            status: 'complete',
            startedAt: at.toISOString(),
            finishedAt: new Date(at.getTime() + 3 * 3600000).toISOString(),
            trigger: 'synthetic',
            harness: { commit: '0000000000000000000000000000000000000000', measurementVersion: 1, synthetic: true },
            device: { key: device.key, modelNumber: device.modelNumber, modelName: device.modelName, friendlyModelName: device.modelName, isTv: !!device.isTv, isStick: false, uiResolution: '1080p' },
            firmware: { version, build },
            runtimes: {},
            catalogHash: catalog.hash,
            benchmarks,
            results,
            errors: []
        };
        const date = run.startedAt.substring(0, 10);
        const file = path.join(out, 'runs', date.substring(0, 4), date.substring(5, 7), date.substring(8, 10), `${device.key}_${runId.substring(0, 8)}${count}.json`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(run));
    }
}
console.log(`wrote ${count} synthetic runs x ${shape.length} results to ${out}`);
