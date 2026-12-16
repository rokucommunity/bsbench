import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { DataStore } from './DataStore';
import { findOrphanedKeys, ingest } from './ingest';
import { Catalog, computeCatalogHash, getRunFilePath, RunFile } from '../results/schema';

const tempDir = path.join(__dirname, '../../../.tmp/datastore-spec');
const dataDir = path.join(tempDir, 'data');
const incomingDir = path.join(tempDir, 'incoming');

function makeCatalog(suites: Array<{ key: string; aliases?: string[]; tests: Array<{ key: string; aliases?: string[] }> }>): Catalog {
    const catalog: Catalog = {
        kind: 'bsbench-catalog',
        schemaVersion: 1,
        hash: undefined,
        suites: suites.map(s => ({
            key: s.key,
            name: s.key,
            aliases: s.aliases ?? [],
            runtime: 'brightscript',
            file: `src/${s.key}.bs`,
            threads: ['main'],
            variants: [{ key: '', name: '', values: {} }],
            tests: s.tests.map(t => ({ key: t.key, name: t.key, aliases: t.aliases ?? [], code: 'x = 1', codeHash: 'aaaaaaaaaaaa' }))
        }))
    };
    catalog.hash = computeCatalogHash(catalog);
    return catalog;
}

let runCounter = 0;
function makeRun(catalog: Catalog, startedAt: string, results: Array<[suite: string, test: string]>, overrides: Partial<RunFile> = {}): RunFile {
    runCounter++;
    return {
        kind: 'bsbench-run',
        schemaVersion: 1,
        runId: `${String(runCounter).padStart(8, '0')}-run`,
        status: 'complete',
        startedAt: startedAt,
        finishedAt: startedAt,
        trigger: 'nightly',
        harness: { commit: 'abc', measurementHash: 'aaaaaaaaaaaa' },
        device: { key: 'ultra', modelNumber: '4850X' },
        firmware: { version: '16.1.4', build: '1210' },
        runtimes: {},
        catalogHash: catalog.hash,
        benchmarks: [],
        results: results.map(([suite, test]) => ({ suite, test, variant: '', thread: 'main', runtime: 'brightscript', usPerOp: 1, samples: [{ iterations: 100, elapsedMicroseconds: 100 }] })),
        errors: [],
        ...overrides
    };
}

function write(dir: string, file: string, data: any) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), JSON.stringify(data));
}

function writeRun(dir: string, run: RunFile) {
    write(dir, getRunFilePath(run), run);
}

describe('DataStore', () => {
    beforeEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });
    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('follows suite and test renames declared in a newer catalog', () => {
        const oldCatalog = makeCatalog([{ key: 'old-suite', tests: [{ key: 'old-test' }] }]);
        const newCatalog = makeCatalog([{ key: 'new-suite', aliases: ['old-suite'], tests: [{ key: 'new-test', aliases: ['old-test'] }] }]);
        write(dataDir, `catalog/${oldCatalog.hash}.json`, oldCatalog);
        write(dataDir, `catalog/${newCatalog.hash}.json`, newCatalog);
        writeRun(dataDir, makeRun(oldCatalog, '2026-01-01T00:00:00.000Z', [['old-suite', 'old-test']]));
        writeRun(dataDir, makeRun(newCatalog, '2026-02-01T00:00:00.000Z', [['new-suite', 'new-test']]));

        const store = new DataStore(dataDir).load();
        expect(store.canonicalSuiteKey('old-suite')).to.equal('new-suite');
        expect(store.canonicalTestKey('new-suite', 'old-test')).to.equal('new-test');

        const definitions = store.getSuiteDefinitions();
        expect([...definitions.keys()]).to.eql(['new-suite']);
        expect(definitions.get('new-suite').suite.tests.map(t => t.key)).to.eql(['new-test']);
        expect(findOrphanedKeys(store)).to.eql([]);
    });

    it('supports hand-written renames in aliases.json, including chains', () => {
        const catalog = makeCatalog([{ key: 'c', tests: [{ key: 't' }] }]);
        write(dataDir, `catalog/${catalog.hash}.json`, catalog);
        write(dataDir, 'aliases.json', { suites: { a: 'b', b: 'c' }, tests: { 'c/old': 't' } });
        writeRun(dataDir, makeRun(catalog, '2026-01-01T00:00:00.000Z', [['a', 'old']]));
        const store = new DataStore(dataDir).load();
        expect(store.canonicalSuiteKey('a')).to.equal('c');
        expect(store.canonicalTestKey('c', 'old')).to.equal('t');
        expect(findOrphanedKeys(store)).to.eql([]);
    });

    it('does not loop forever on circular aliases', () => {
        write(dataDir, 'aliases.json', { suites: { a: 'b', b: 'a' } });
        const store = new DataStore(dataDir).load();
        expect(['a', 'b']).to.include(store.canonicalSuiteKey('a'));
    });

    it('warns when a key disappears without an alias', () => {
        const oldCatalog = makeCatalog([{ key: 'suite', tests: [{ key: 'before' }] }]);
        const newCatalog = makeCatalog([{ key: 'suite', tests: [{ key: 'after' }] }]);
        write(dataDir, `catalog/${oldCatalog.hash}.json`, oldCatalog);
        write(dataDir, `catalog/${newCatalog.hash}.json`, newCatalog);
        writeRun(dataDir, makeRun(oldCatalog, '2026-01-01T00:00:00.000Z', [['suite', 'before']]));
        writeRun(dataDir, makeRun(newCatalog, '2026-02-01T00:00:00.000Z', [['suite', 'after']]));
        const warnings = findOrphanedKeys(new DataStore(dataDir).load());
        expect(warnings).to.have.length(1);
        expect(warnings[0]).to.include('"suite/before"');
    });

    it('skips unreadable files instead of failing', () => {
        write(dataDir, 'runs/2026/01/bad.json', { kind: 'bsbench-run', schemaVersion: 999 });
        const store = new DataStore(dataDir).load();
        expect(store.runs).to.have.length(0);
        expect(store.problems[0].message).to.include('Update bsbench');
    });

    describe('ingest', () => {
        it('copies new runs and catalogs, and never overwrites', () => {
            const catalog = makeCatalog([{ key: 's', tests: [{ key: 't' }] }]);
            const run = makeRun(catalog, '2026-01-01T00:00:00.000Z', [['s', 't']]);
            write(incomingDir, `catalog/${catalog.hash}.json`, catalog);
            writeRun(incomingDir, run);

            const first = ingest({ dataDir, from: [incomingDir], log: () => { } });
            expect(first.added).to.eql([getRunFilePath(run)]);
            expect(first.catalogs).to.eql([catalog.hash]);

            const second = ingest({ dataDir, from: [incomingDir], log: () => { } });
            expect(second.added).to.eql([]);
            expect(second.skipped[0]).to.include('already exists');
        });

        it('keeps one run per model, Roku OS build and day: complete first, then the first to finish', () => {
            const catalog = makeCatalog([{ key: 's', tests: [{ key: 't' }] }]);
            write(dataDir, `catalog/${catalog.hash}.json`, catalog);
            const night = '2026-03-01T07:00:00.000Z';
            const ultra = (unit: string, finishedAt: string, overrides: Partial<RunFile> = {}) => makeRun(catalog, night, [['s', 't']], {
                device: { key: unit, modelNumber: '4850X' }, finishedAt: finishedAt, ...overrides
            });
            //four Ultras on the same build: a4 finished first but only partly, so a6 (complete) is kept
            writeRun(incomingDir, ultra('bronley-a4', '2026-03-01T09:00:00.000Z', { status: 'partial' }));
            writeRun(incomingDir, ultra('bronley-a5', '2026-03-01T10:30:00.000Z'));
            writeRun(incomingDir, ultra('bronley-a6', '2026-03-01T10:00:00.000Z'));
            //one Ultra already on a newer build: kept, it's a different build
            writeRun(incomingDir, ultra('bronley-a7', '2026-03-01T11:00:00.000Z', { firmware: { version: '16.1.0', build: '900' } }));
            //another model: kept
            writeRun(incomingDir, makeRun(catalog, night, [['s', 't']], { device: { key: 'bronley-a2', modelNumber: '3960X' } }));
            //a manual run with a suite filter measures something else: kept
            writeRun(incomingDir, ultra('bronley-a5', '2026-03-01T12:00:00.000Z', { trigger: 'manual', harness: { commit: 'abc', measurementHash: 'aaaaaaaaaaaa', options: { only: ['s'] } } }));

            const summary = ingest({ dataDir, from: [incomingDir], log: () => { } });
            expect(summary.added.map(x => x.split('/')[4].split('_')[0]).sort()).to.eql(['bronley-a2', 'bronley-a5', 'bronley-a6', 'bronley-a7']);
            expect(summary.skipped.filter(x => x.includes('same model, Roku OS build and day'))).to.have.length(2);

            //a re-run of the workflow the same day doesn't add another copy
            fs.rmSync(incomingDir, { recursive: true, force: true });
            writeRun(incomingDir, ultra('bronley-a4', '2026-03-01T15:00:00.000Z'));
            expect(ingest({ dataDir, from: [incomingDir], log: () => { } }).added).to.eql([]);
        });

        it('stores a re-run of failed devices as if it had run with the rest of the batch', () => {
            const catalog = makeCatalog([{ key: 's', tests: [{ key: 't' }] }]);
            write(dataDir, `catalog/${catalog.hash}.json`, catalog);
            const night = '2026-03-01T07:00:00.000Z';
            const ultra = (unit: string, status: 'complete' | 'partial') => makeRun(catalog, night, [['s', 't']], {
                device: { key: unit, modelNumber: '4850X' }, status: status, finishedAt: '2026-03-01T09:00:00.000Z'
            });
            const runFiles = () => fs.readdirSync(path.join(dataDir, 'runs/2026/03/01')).sort();
            //the batch: one Ultra finished, but only partly. The other Ultras and the only 3960X failed outright
            writeRun(incomingDir, ultra('bronley-a4', 'partial'));
            ingest({ dataDir, from: [incomingDir], log: () => { } });

            //"Re-run failed jobs": the workflow downloads every device's results again, old and new
            const a5 = ultra('bronley-a5', 'complete');
            const a6 = { ...ultra('bronley-a6', 'complete'), finishedAt: '2026-03-01T09:30:00.000Z' };
            const a2 = makeRun(catalog, night, [['s', 't']], { device: { key: 'bronley-a2', modelNumber: '3960X' } });
            writeRun(incomingDir, a5);
            writeRun(incomingDir, a6);
            writeRun(incomingDir, a2);
            const summary = ingest({ dataDir, from: [incomingDir], log: () => { } });

            //the complete Ultra replaces the partial one (only one per model and build is kept), and the 3960X is added
            expect(summary.replaced).to.have.length(1);
            expect(runFiles()).to.eql([getRunFilePath(a2), getRunFilePath(a5)].map(x => path.basename(x)).sort());
            //a6 (finished later than a5), and the replaced a4, which is downloaded again but must not come back
            expect(summary.skipped.filter(x => x.includes('same model'))).to.have.length(2);
        });

        it('files a re-run days later with its batch, by run date', () => {
            const catalog = makeCatalog([{ key: 's', tests: [{ key: 't' }] }]);
            write(dataDir, `catalog/${catalog.hash}.json`, catalog);
            const partial = makeRun(catalog, '2026-03-01T07:00:00.000Z', [['s', 't']], { date: '2026-03-01', status: 'partial' });
            writeRun(incomingDir, partial);
            ingest({ dataDir, from: [incomingDir], log: () => { } });

            //the same model re-run three days later, still for the 1st
            fs.rmSync(incomingDir, { recursive: true, force: true });
            const rerun = makeRun(catalog, '2026-03-04T14:00:00.000Z', [['s', 't']], { date: '2026-03-01', device: { key: 'bronley-a5', modelNumber: '4850X' } });
            writeRun(incomingDir, rerun);
            const summary = ingest({ dataDir, from: [incomingDir], log: () => { } });
            expect(summary.replaced).to.have.length(1);
            expect(summary.added).to.eql([getRunFilePath(rerun)]);
            expect(getRunFilePath(rerun)).to.match(/^runs\/2026\/03\/01\//);
        });

        it('skips a truncated incoming file instead of losing the rest of the night', () => {
            const catalog = makeCatalog([{ key: 's', tests: [{ key: 't' }] }]);
            write(dataDir, `catalog/${catalog.hash}.json`, catalog);
            fs.mkdirSync(incomingDir, { recursive: true });
            fs.writeFileSync(path.join(incomingDir, 'broken.json'), '{"kind": "bsbench-run", "resu');
            writeRun(incomingDir, makeRun(catalog, '2026-03-01T07:00:00.000Z', [['s', 't']]));
            const summary = ingest({ dataDir, from: [incomingDir], log: () => { } });
            expect(summary.added).to.have.length(1);
            expect(summary.warnings[0]).to.include('broken.json');
        });
    });
});
