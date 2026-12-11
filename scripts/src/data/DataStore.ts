import * as fs from 'fs';
import * as path from 'path';
import { Catalog, CatalogSuite, readCatalog, readRun, RunFile } from '../results/schema';

/**
 * Hand-written renames, for cases the `aliases` annotation can't cover (e.g. a suite that was deleted and
 * re-added under a new name, or fixing a mistake after the fact). Lives at `<dataDir>/aliases.json`.
 * ```json
 * {
 *     "suites": { "old-suite-key": "new-suite-key" },
 *     "tests": { "new-suite-key/old-test-key": "new-test-key" }
 * }
 * ```
 */
export interface AliasFile {
    suites?: Record<string, string>;
    tests?: Record<string, string>;
}

export interface LoadedRun {
    /** With `headersOnly`, everything but `results` and `benchmarks` (which are empty). See `DataStore.readFull` */
    run: RunFile;
    /** path relative to the data dir, using forward slashes */
    file: string;
    /** true when `run` is only the header */
    headerOnly?: boolean;
}

export interface LoadOptions {
    /**
     * Keep only each run's header in memory (drop `results` and `benchmarks`), and re-read a file with `readFull` when
     * its results are needed. A year of raw runs is over a gigabyte of JSON, so anything that walks every run uses this
     */
    headersOnly?: boolean;
}

/**
 * Read-only view over a results folder (`runs/`, `catalog/`, `aliases.json`), with key canonicalization.
 * Raw files are never modified: renames are applied when reading.
 */
export class DataStore {
    public constructor(
        public dataDir: string
    ) { }

    public runs: LoadedRun[] = [];

    public catalogs = new Map<string, Catalog>();

    /** Files that failed to parse, with the reason. They are skipped, never deleted */
    public problems: Array<{ file: string; message: string }> = [];

    private suiteAliases = new Map<string, string>();

    private testAliases = new Map<string, string>();

    public load(options: LoadOptions = {}) {
        for (const file of walk(path.join(this.dataDir, 'catalog'))) {
            try {
                const catalog = readCatalog(JSON.parse(fs.readFileSync(file).toString()));
                this.catalogs.set(catalog.hash, catalog);
            } catch (e) {
                this.problems.push({ file: this.relative(file), message: (e as Error).message });
            }
        }
        for (const file of walk(path.join(this.dataDir, 'runs'))) {
            try {
                const run = readRun(JSON.parse(fs.readFileSync(file).toString()));
                this.runs.push(options.headersOnly
                    ? { run: { ...run, results: [], benchmarks: [] }, file: this.relative(file), headerOnly: true }
                    : { run: run, file: this.relative(file) });
            } catch (e) {
                this.problems.push({ file: this.relative(file), message: (e as Error).message });
            }
        }
        this.runs.sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt));
        this.buildAliases();
        return this;
    }

    /**
     * The whole run, results included. Re-reads the file when the store only kept its header
     */
    public readFull(loaded: LoadedRun): RunFile {
        if (!loaded.headerOnly) {
            return loaded.run;
        }
        return readRun(JSON.parse(fs.readFileSync(path.join(this.dataDir, loaded.file)).toString()));
    }

    private relative(file: string) {
        return path.relative(this.dataDir, file).replace(/\\/g, '/');
    }

    /**
     * Catalogs ordered by when they were first used (oldest first). Catalogs no run references (leftovers from runs that
     * were never stored) are ignored, unless no run references any catalog yet, in which case they're all used
     */
    public getCatalogsInOrder() {
        const firstUse = new Map<string, string>();
        for (const { run } of this.runs) {
            if (!firstUse.has(run.catalogHash)) {
                firstUse.set(run.catalogHash, run.startedAt);
            }
        }
        const referenced = [...this.catalogs.values()].filter(c => firstUse.has(c.hash));
        return (referenced.length > 0 ? referenced : [...this.catalogs.values()]).sort((a, b) => {
            return (firstUse.get(a.hash) ?? '9999').localeCompare(firstUse.get(b.hash) ?? '9999');
        });
    }

    private buildAliases() {
        //newer catalogs win, so apply oldest first
        for (const catalog of this.getCatalogsInOrder()) {
            for (const suite of catalog.suites) {
                for (const alias of suite.aliases) {
                    if (alias !== suite.key) {
                        this.suiteAliases.set(alias, suite.key);
                    }
                }
                //a key that is live again is no longer an alias
                this.suiteAliases.delete(suite.key);
                for (const test of suite.tests) {
                    for (const alias of test.aliases) {
                        if (alias !== test.key) {
                            this.testAliases.set(`${suite.key}/${alias}`, test.key);
                        }
                    }
                    this.testAliases.delete(`${suite.key}/${test.key}`);
                }
            }
        }
        const aliasFilePath = path.join(this.dataDir, 'aliases.json');
        if (fs.existsSync(aliasFilePath)) {
            const aliasFile = JSON.parse(fs.readFileSync(aliasFilePath).toString()) as AliasFile;
            for (const [from, to] of Object.entries(aliasFile.suites ?? {})) {
                this.suiteAliases.set(from, to);
            }
            for (const [from, to] of Object.entries(aliasFile.tests ?? {})) {
                this.testAliases.set(from, to);
            }
        }
    }

    /**
     * Follow suite renames to the current key
     */
    public canonicalSuiteKey(key: string) {
        const seen = new Set<string>();
        while (this.suiteAliases.has(key) && !seen.has(key)) {
            seen.add(key);
            key = this.suiteAliases.get(key);
        }
        return key;
    }

    /**
     * Follow test renames to the current key. `suiteKey` must already be canonical
     */
    public canonicalTestKey(suiteKey: string, testKey: string) {
        const seen = new Set<string>();
        while (this.testAliases.has(`${suiteKey}/${testKey}`) && !seen.has(testKey)) {
            seen.add(testKey);
            testKey = this.testAliases.get(`${suiteKey}/${testKey}`);
        }
        return testKey;
    }

    /**
     * Get the most recent definition of every suite ever seen, keyed by canonical suite key.
     * `retired` is true for suites that are not in the newest catalog.
     */
    public getSuiteDefinitions() {
        const catalogs = this.getCatalogsInOrder();
        const newest = catalogs[catalogs.length - 1];
        const newestKeys = new Set(newest?.suites.map(x => x.key));
        const result = new Map<string, { suite: CatalogSuite; retired: boolean }>();
        for (const catalog of catalogs) {
            for (const suite of catalog.suites) {
                const key = this.canonicalSuiteKey(suite.key);
                const existing = result.get(key);
                //keep every test ever seen (so retired tests still have names and code), newest definition wins
                const tests = new Map((existing?.suite.tests ?? []).map(t => [t.key, t]));
                for (const test of suite.tests) {
                    tests.set(this.canonicalTestKey(key, test.key), { ...test, key: this.canonicalTestKey(key, test.key) });
                }
                const variants = new Map((existing?.suite.variants ?? []).map(v => [v.key, v]));
                for (const variant of suite.variants) {
                    variants.set(variant.key, variant);
                }
                result.set(key, {
                    suite: { ...suite, key: key, tests: [...tests.values()], variants: [...variants.values()] },
                    retired: !newestKeys.has(suite.key) && !newestKeys.has(key)
                });
            }
        }
        return result;
    }
}

function walk(dir: string): string[] {
    if (!fs.existsSync(dir)) {
        return [];
    }
    const result: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            result.push(...walk(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.json')) {
            result.push(fullPath);
        }
    }
    return result.sort();
}
