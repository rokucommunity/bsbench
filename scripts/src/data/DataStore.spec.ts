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
        harness: { commit: 'abc', measurementVersion: 1 },
        device: { key: 'ultra', modelNumber: '4850X' },
        firmware: { version: '16.1.4', build: '1210' },
        runtimes: {},
        catalogHash: catalog.hash,
        benchmarks: [],
        results: results.map(([suite, test]) => ({ suite, test, variant: '', thread: 'main', runtime: 'brightscript', usPerOp: 1, samples: [[100, 100]] as [number, number][] })),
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

        it('with policy "changed", skips runs where nothing changed, but keeps a weekly heartbeat', () => {
            const catalog = makeCatalog([{ key: 's', tests: [{ key: 't' }] }]);
            write(dataDir, `catalog/${catalog.hash}.json`, catalog);
            writeRun(dataDir, makeRun(catalog, '2026-01-01T00:00:00.000Z', [['s', 't']]));

            //same everything, next day -> skipped
            writeRun(incomingDir, makeRun(catalog, '2026-01-02T00:00:00.000Z', [['s', 't']]));
            //new firmware -> stored
            writeRun(incomingDir, makeRun(catalog, '2026-01-03T00:00:00.000Z', [['s', 't']], { firmware: { version: '16.2.0', build: '1' } }));
            //same as the first run, but 10 days later -> stored as a heartbeat
            writeRun(incomingDir, makeRun(catalog, '2026-01-11T00:00:00.000Z', [['s', 't']]));

            const summary = ingest({ dataDir, from: [incomingDir], policy: 'changed', heartbeatDays: 7, log: () => { } });
            expect(summary.added.map(x => x.substring(13, 23))).to.eql(['2026-01-03', '2026-01-11']);
            expect(summary.skipped).to.have.length(1);
        });
    });
});
