import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { DataStore } from '../data/DataStore';
import { Catalog, computeCatalogHash, getRunFilePath, RunFile } from '../results/schema';
import { buildYear, computeOsSpeedups, computeOsTrend, computeQuickWin, computeRanking, downsampleWeekly, getCachedYears, publishSiteData, TrendPoint, updateYearCaches } from './rollup';

const tempDir = path.join(__dirname, '../../../.tmp/rollup-spec');
const dataDir = path.join(tempDir, 'data');
const outDir = path.join(tempDir, 'out');

function makeCatalog(): Catalog {
    const catalog: Catalog = {
        kind: 'bsbench-catalog',
        schemaVersion: 1,
        hash: undefined,
        suites: [{
            key: 'math', name: 'Math', aliases: [], runtime: 'brightscript', file: 'src/Math.bs', threads: ['main'],
            variants: [{ key: '', name: '', values: {} }],
            tests: [{ key: 'add', name: 'add', aliases: ['plus'], code: 'x = x + 1', codeHash: 'aaaaaaaaaaaa' }]
        }]
    };
    catalog.hash = computeCatalogHash(catalog);
    return catalog;
}

let counter = 0;
function writeRun(catalog: Catalog, startedAt: string, unit: string, model: string, version: string, usPerOp: number, testKey = 'add') {
    counter++;
    const run: RunFile = {
        kind: 'bsbench-run', schemaVersion: 1, runId: `${String(counter).padStart(8, '0')}-x`, status: 'complete',
        startedAt, finishedAt: startedAt, trigger: 'nightly',
        harness: { commit: 'abc', measurementVersion: 1 },
        device: { key: unit, modelNumber: model, modelName: 'Ultra' },
        firmware: { version, build: '100' },
        runtimes: {}, catalogHash: catalog.hash,
        benchmarks: [{ suite: 'math', name: 'Math', tests: [{ key: testKey, name: testKey, codeHash: 'aaaaaaaaaaaa' }], variants: [{ key: '', name: '' }] }],
        results: [{ suite: 'math', test: testKey, variant: '', thread: 'main', runtime: 'brightscript', usPerOp, samples: [[100, usPerOp * 100], [100, usPerOp * 100]] }],
        errors: []
    };
    const file = path.join(dataDir, getRunFilePath(run));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(run));
}

function readJson(file: string) {
    return JSON.parse(fs.readFileSync(path.join(outDir, file)).toString());
}

describe('rollup', () => {
    let catalog: Catalog;
    beforeEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
        catalog = makeCatalog();
        fs.mkdirSync(path.join(dataDir, 'catalog'), { recursive: true });
        fs.writeFileSync(path.join(dataDir, 'catalog', `${catalog.hash}.json`), JSON.stringify(catalog));
    });
    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('builds one series per unit and applies renames', () => {
        writeRun(catalog, '2026-01-01T07:00:00.000Z', 'roku-4900x-os15', '4900X', '15.1.2', 2, 'plus');
        writeRun(catalog, '2026-01-02T07:00:00.000Z', 'roku-4900x-os15', '4900X', '15.1.2', 2.2);
        writeRun(catalog, '2026-01-01T07:00:00.000Z', 'roku-4900x-os16', '4900X', '16.1.4', 1);
        const rollup = buildYear(new DataStore(dataDir).load(), 2026);
        const suite = rollup.suites.get('math');
        expect(suite.series.map(s => [s.test, s.unit, s.points.length])).to.eql([
            ['add', 'roku-4900x-os15', 2],
            ['add', 'roku-4900x-os16', 1]
        ]);
        expect(suite.firmwares).to.eql(['15.1.2.100', '16.1.4.100']);
        expect(rollup.runs).to.have.length(3);
    });

    it('caches finished years only, and the current year always comes from raw runs', () => {
        writeRun(catalog, '2025-06-01T07:00:00.000Z', 'u', '4850X', '15.0.0', 5);
        writeRun(catalog, '2026-06-01T07:00:00.000Z', 'u', '4850X', '16.0.0', 4);
        const store = new DataStore(dataDir).load();
        expect(updateYearCaches(store, 'missing', 2026)).to.eql([2025]);
        expect(getCachedYears(dataDir)).to.eql([2025]);
        //already cached
        expect(updateYearCaches(new DataStore(dataDir).load(), 'missing', 2026)).to.eql([]);

        //simulate the nightly job's sparse checkout: 2025's raw runs aren't there, only its cache
        fs.rmSync(path.join(dataDir, 'runs', '2025'), { recursive: true });
        writeRun(catalog, '2026-06-02T07:00:00.000Z', 'u', '4850X', '16.0.0', 3);
        publishSiteData({ dataDir, outDir, currentYear: 2026, log: () => { } });

        const index = readJson('index.json');
        expect(index.years).to.eql([2025, 2026]);
        expect(index.runCount).to.equal(3);
        expect(readJson('suites/math/trend-2025.json').series[0].points).to.have.length(1);
        expect(readJson('suites/math/trend-2026.json').series[0].points).to.have.length(2);
        expect(readJson('runs-2025.json').runs).to.have.length(1);
    });

    it('summarizes medians per model and firmware, merging units', () => {
        writeRun(catalog, '2026-01-01T07:00:00.000Z', 'roku-4900x-os15', '4900X', '15.1.2', 2);
        writeRun(catalog, '2026-01-02T07:00:00.000Z', 'roku-4900x-os15', '4900X', '15.1.2', 4);
        writeRun(catalog, '2026-01-03T07:00:00.000Z', 'roku-4900x-os15', '4900X', '15.1.2', 3);
        writeRun(catalog, '2026-01-01T07:00:00.000Z', 'roku-4900x-os16', '4900X', '16.1.4', 1);
        publishSiteData({ dataDir, outDir, currentYear: 2026, log: () => { } });
        const summary = readJson('suites/math/summary.json');
        const byFirmware = Object.fromEntries(summary.groups.map(g => [g[5], { median: g[6], count: g[9], units: g[12] }]));
        expect(byFirmware['15.1.2.100']).to.eql({ median: 3, count: 3, units: ['roku-4900x-os15'] });
        expect(byFirmware['16.1.4.100']).to.eql({ median: 1, count: 1, units: ['roku-4900x-os16'] });

        const index = readJson('index.json');
        expect(index.models.map(m => [m.modelNumber, m.units])).to.eql([['4900X', ['roku-4900x-os15', 'roku-4900x-os16']]]);
        expect(index.suites[0]).to.include({ key: 'math', testCount: 1 });
    });

    it('publishes older years at weekly resolution', () => {
        for (let day = 1; day <= 14; day++) {
            writeRun(catalog, `2024-01-${String(day).padStart(2, '0')}T07:00:00.000Z`, 'u', '4850X', '14.0.0', day);
        }
        writeRun(catalog, '2026-01-01T07:00:00.000Z', 'u', '4850X', '16.0.0', 1);
        publishSiteData({ dataDir, outDir, currentYear: 2026, log: () => { } });
        const old = readJson('suites/math/trend-2024.json');
        expect(old.resolution).to.equal('weekly');
        //jan 1 2024 is a monday: two full weeks
        expect(old.series[0].points.map(p => p[1])).to.eql([4, 11]);
        expect(readJson('suites/math/trend-2026.json').resolution).to.equal('daily');
    });

    it('tracks Roku OS speed version to version, each test compared only with itself', () => {
        //one unit: 2 runs on 15.x at 2 µs/op, then 2 runs on 16.x at 1 µs/op (twice as fast)
        writeRun(catalog, '2026-01-01T07:00:00.000Z', 'u', '4850X', '15.1.2', 2);
        writeRun(catalog, '2026-01-02T07:00:00.000Z', 'u', '4850X', '15.1.2', 2);
        writeRun(catalog, '2026-01-03T07:00:00.000Z', 'u', '4850X', '16.1.4', 1);
        writeRun(catalog, '2026-01-04T07:00:00.000Z', 'u', '4850X', '16.1.4', 1);
        publishSiteData({ dataDir, outDir, currentYear: 2026, log: () => { } });
        const overview = readJson('overview.json');

        expect(Object.keys(overview).sort()).to.eql(['osSpeedups', 'osTrend', 'schemaVersion']);
        expect(overview.osSpeedups).to.have.length(1);
        expect(overview.osSpeedups[0]).to.deep.include({ suite: 'math', testName: 'add', change: 2, models: 1 });
        expect(overview.osSpeedups[0].example).to.include({ model: '4850X', fromFw: '15.1.2.100', toFw: '16.1.4.100', fromUs: 2, toUs: 1 });
        expect(overview.osTrend.versions).to.eql([
            { fw: '15.1.2.100', index: 1, models: 1, tests: 0 },
            { fw: '16.1.4.100', previous: '15.1.2.100', change: 2, index: 2, models: 1, tests: 1 }
        ]);
    });

    it('averages each test against itself, and skips versions with no model on both sides', () => {
        const groups: any[] = [
            //model A: 15 -> 16, test a gets 2x faster, test b unchanged
            ['a', '', 'main', 'brightscript', 'A', '15.0.0.1', 4, 4, 4, 1, 0, 100, ['a']],
            ['b', '', 'main', 'brightscript', 'A', '15.0.0.1', 1, 1, 1, 1, 0, 100, ['a']],
            ['a', '', 'main', 'brightscript', 'A', '16.0.0.1', 2, 2, 2, 1, 0, 200, ['a']],
            ['b', '', 'main', 'brightscript', 'A', '16.0.0.1', 1, 1, 1, 1, 0, 200, ['a']],
            //model B only ever ran 17: nothing to compare it with
            ['a', '', 'main', 'brightscript', 'B', '17.0.0.1', 9, 9, 9, 1, 0, 300, ['b']]
        ];
        const trend = computeOsTrend([{ key: 's', groups }]);
        expect(trend.versions.map(v => [v.fw, v.change, v.index, v.tests])).to.eql([
            ['15.0.0.1', undefined, 1, 0],
            //geometric mean of 2 and 1
            ['16.0.0.1', 1.4142, 1.4142, 2],
            ['17.0.0.1', undefined, 1.4142, 0]
        ]);
    });

    it('ranks approaches across every hardware model, on each model\'s latest Roku OS', () => {
        const groups: any[] = [
            //model A: b is 4x slower on the latest OS; on the previous OS, a was twice as slow
            ['a', '', 'main', 'brightscript', 'A', '15.0.0.1', 4, 4, 4, 1, 0, 100, ['a']],
            ['b', '', 'main', 'brightscript', 'A', '15.0.0.1', 8, 8, 8, 1, 0, 100, ['a']],
            ['a', '', 'main', 'brightscript', 'A', '16.0.0.1', 2, 2, 2, 1, 0, 200, ['a']],
            ['b', '', 'main', 'brightscript', 'A', '16.0.0.1', 8, 8, 8, 1, 0, 200, ['a']],
            //model B: b is 9x slower
            ['a', '', 'main', 'brightscript', 'B', '16.0.0.1', 1, 1, 1, 1, 0, 200, ['b']],
            ['b', '', 'main', 'brightscript', 'B', '16.0.0.1', 9, 9, 9, 1, 0, 200, ['b']],
            //other threads: ignored, main is preferred
            ['b', '', 'task', 'brightscript', 'A', '16.0.0.1', 1, 1, 1, 1, 0, 200, ['a']]
        ];
        const ranking = computeRanking(groups, [{ key: 'a', name: 'Alpha' }, { key: 'b', name: 'Beta' }], [{ key: '' }]);
        expect(ranking).to.include({ thread: 'main', modelCount: 2 });
        expect(ranking.tests.map(t => [t.name, t.relative, t.fastestOn])).to.eql([['Alpha', 1, 2], ['Beta', 6, 0]]);
        //only model A has a previous OS: a got twice as fast, b stayed the same
        expect(ranking.tests[0].osChange).to.eql({ change: 2, models: 1, consistent: true });
        expect(ranking.tests[1].osChange).to.eql({ change: 1, models: 1, consistent: true });
    });

    it('keeps baseline tests out of the ranking, but measures them against the fastest approach', () => {
        const groups: any[] = [
            ['inline', '', 'main', 'brightscript', 'A', '16.0.0.1', 1, 1, 1, 1, 0, 200, ['a']],
            ['call', '', 'main', 'brightscript', 'A', '16.0.0.1', 4, 4, 4, 1, 0, 200, ['a']],
            ['callFromM', '', 'main', 'brightscript', 'A', '16.0.0.1', 8, 8, 8, 1, 0, 200, ['a']]
        ];
        const ranking = computeRanking(groups, [{ key: 'inline', name: '1 + 1', baseline: true }, { key: 'call', name: 'add(1, 1)' }, { key: 'callFromM', name: 'addFromM()' }], [{ key: '' }]);
        expect(ranking.tests.map(t => [t.test, t.relative, t.fastestOn])).to.eql([['call', 1, 1], ['callFromM', 2, 0]]);
        expect(ranking.baselines.map(t => [t.test, t.relative, t.fastestOn])).to.eql([['inline', 0.25, 0]]);
    });

    it('lists OS speedups only when a test got faster on every model, one per suite', () => {
        const suite = (key: string, groups: any[]) => ({ key, title: key, tests: [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }], variants: [{ key: '', name: '' }], groups });
        const speedups = computeOsSpeedups([
            //a: 3x faster on model X, 2x on Y -> counts; b: faster on X but slower on Y -> doesn't
            suite('s1', [
                ['a', '', 'main', 'brightscript', 'X', '15.0.0.1', 30, 30, 30, 1, 0, 1, ['x']],
                ['a', '', 'main', 'brightscript', 'X', '16.0.0.1', 10, 10, 10, 1, 0, 2, ['x']],
                ['a', '', 'main', 'brightscript', 'Y', '16.0.0.1', 8, 8, 8, 1, 0, 2, ['y']],
                ['a', '', 'main', 'brightscript', 'Y', '17.0.0.1', 4, 4, 4, 1, 0, 3, ['y']],
                ['b', '', 'main', 'brightscript', 'X', '15.0.0.1', 50, 50, 50, 1, 0, 1, ['x']],
                ['b', '', 'main', 'brightscript', 'X', '16.0.0.1', 5, 5, 5, 1, 0, 2, ['x']],
                ['b', '', 'main', 'brightscript', 'Y', '16.0.0.1', 5, 5, 5, 1, 0, 2, ['y']],
                ['b', '', 'main', 'brightscript', 'Y', '17.0.0.1', 6, 6, 6, 1, 0, 3, ['y']]
            ]),
            //nothing changed
            suite('s2', [
                ['a', '', 'main', 'brightscript', 'X', '15.0.0.1', 5, 5, 5, 1, 0, 1, ['x']],
                ['a', '', 'main', 'brightscript', 'X', '16.0.0.1', 5, 5, 5, 1, 0, 2, ['x']]
            ])
        ]);
        expect(speedups.map(s => [s.suite, s.test, s.change, s.models])).to.eql([['s1', 'a', 2.449, 2]]);
        //the example is the model with the longest history (oldest starting version)
        expect(speedups[0].example).to.include({ model: 'X', fromFw: '15.0.0.1', toFw: '16.0.0.1', fromUs: 30, toUs: 10, change: 3 });
    });

    it('finds the quick win: how much faster the best approach is than the common one', () => {
        const groups: any[] = [
            ['typeCheck', '', 'main', 'brightscript', 'A', '16.0.0.1', 12, 12, 12, 1, 0, 200, ['a']],
            ['getInterface', '', 'main', 'brightscript', 'A', '16.0.0.1', 1, 1, 1, 1, 0, 200, ['a']],
            ['other', '', 'main', 'brightscript', 'A', '16.0.0.1', 3, 3, 3, 1, 0, 200, ['a']]
        ];
        const tests = [{ key: 'typeCheck', name: 'type check', common: true }, { key: 'getInterface', name: 'getInterface' }, { key: 'other', name: 'other' }];
        const win = computeQuickWin(computeRanking(groups, tests, [{ key: '' }]));
        expect(win).to.eql({
            common: { test: 'typeCheck', name: 'type check', us: 12 },
            fastest: { test: 'getInterface', name: 'getInterface', us: 1 },
            ratio: 12
        });
        //no win when the common way is already the fastest, or there's no common test
        expect(computeQuickWin(computeRanking(groups, tests.map(t => ({ ...t, common: t.key === 'getInterface' })), [{ key: '' }]))).to.equal(undefined);
        expect(computeQuickWin(computeRanking(groups, tests.map(t => ({ key: t.key, name: t.name })), [{ key: '' }]))).to.equal(undefined);
    });

    it('downsamples by monday-start weeks', () => {
        const day = (d: number) => Date.UTC(2026, 0, d) / 1000;
        //jan 5 2026 is a monday
        const points: TrendPoint[] = [[day(4), 10, 1, 0, 0], [day(5), 1, 1, 0, 0], [day(6), 3, 1, 1, 0], [day(11), 2, 1, 1, 0], [day(12), 7, 1, 1, 0]];
        expect(downsampleWeekly(points)).to.eql([
            [day(29 - 31), 10, 1, 0, 0],
            [day(5), 2, 1, 1, 0],
            [day(12), 7, 1, 1, 0]
        ]);
    });
});
