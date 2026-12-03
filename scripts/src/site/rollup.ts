#!/usr/bin/env node
/**
 * Rolls raw run files up into the small files the website reads.
 *
 * Raw runs (cold storage, the bsbench-results repo) are big and permanent. The website only needs one number per result
 * per night, so this turns them into:
 *
 *   <dataDir>/rollups/<year>/...        per-year cache, committed to the results repo once a year is over
 *   docs/static/data/...                what the website loads (see `publishSiteData`)
 *
 * The current year is always rebuilt from raw runs. Finished years come from the cache, so a nightly build only has to
 * read one year of raw data no matter how many years exist. `--all` rebuilds every cached year (run monthly, so aliases
 * added later also apply to old years, and any cache mistake heals itself).
 *
 *   npm run data:rollup -- --data-dir ../bsbench-results [--closed-years | --all | --year 2026]
 *   npm run site:data   -- --data-dir ../bsbench-results [--out-dir docs/static/data]
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yargs from 'yargs';
import { DataStore } from '../data/DataStore';
import { compareFirmware, parseFirmware, toKey } from '../results/schema';

export const ROLLUP_SCHEMA_VERSION = 1;
export const SITE_DATA_SCHEMA_VERSION = 1;

/**
 * One point on a trend line: `[epochSeconds, usPerOp, cvPercent, firmwareIndex, codeHashIndex]`
 */
export type TrendPoint = [number, number, number, number, number];

export interface TrendSeries {
    test: string;
    variant: string;
    thread: string;
    runtime: string;
    /** device unit (CI runner label) */
    unit: string;
    model: string;
    points: TrendPoint[];
}

export interface SuiteYear {
    key: string;
    /** `firmwares[i]` is the full firmware string a point's firmwareIndex refers to */
    firmwares: string[];
    codeHashes: string[];
    series: TrendSeries[];
    errors: Array<{ at: string; unit: string; test?: string; variant?: string; thread?: string; message: string }>;
}

export interface RunSummary {
    id: string;
    /** path of the raw file within the results repo */
    file: string;
    startedAt: string;
    status: string;
    trigger: string;
    unit: string;
    model: string;
    device: { modelName?: string; friendlyModelName?: string; isTv?: boolean; isStick?: boolean; uiResolution?: string; fingerprint?: string };
    firmware: { version: string; build: string; buildNumber?: string; full: string };
    commit?: string;
    dirty?: boolean;
    filtered: boolean;
    measurementVersion: number;
    resultCount: number;
    errorCount: number;
}

export interface YearRollup {
    schemaVersion: number;
    year: number;
    runs: RunSummary[];
    suites: Map<string, SuiteYear>;
}

function yearOf(iso: string) {
    return parseInt(iso.substring(0, 4), 10);
}

function round(value: number, significant = 6) {
    return value ? Number(value.toPrecision(significant)) : 0;
}

function coefficientOfVariation(values: number[]) {
    if (values.length < 2) {
        return 0;
    }
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    if (!mean) {
        return 0;
    }
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1);
    return Math.sqrt(variance) / mean;
}

function median(values: number[]) {
    if (values.length === 0) {
        return 0;
    }
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quantile(sorted: number[], q: number) {
    if (sorted.length === 0) {
        return 0;
    }
    const pos = (sorted.length - 1) * q;
    const lower = Math.floor(pos);
    const upper = Math.ceil(pos);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (pos - lower);
}

/**
 * Get (or add) the index of a value in a lookup table
 */
function indexOf(table: string[], value: string) {
    let index = table.indexOf(value);
    if (index < 0) {
        index = table.push(value) - 1;
    }
    return index;
}

/**
 * Years that have raw runs in the store
 */
export function getRawYears(store: DataStore) {
    return [...new Set(store.runs.map(x => yearOf(x.run.startedAt)))].sort();
}

/**
 * Years that have a rollup cache in the data dir
 */
export function getCachedYears(dataDir: string) {
    const dir = path.join(dataDir, 'rollups');
    if (!fs.existsSync(dir)) {
        return [];
    }
    return fs.readdirSync(dir).filter(x => /^\d{4}$/.test(x) && fs.existsSync(path.join(dir, x, 'runs.json'))).map(x => parseInt(x, 10)).sort();
}

/**
 * Build one year's rollup from raw runs, with renames applied
 */
export function buildYear(store: DataStore, year: number): YearRollup {
    const rollup: YearRollup = { schemaVersion: ROLLUP_SCHEMA_VERSION, year: year, runs: [], suites: new Map() };
    const seriesIndex = new Map<string, TrendSeries>();

    for (const { run, file } of store.runs) {
        if (yearOf(run.startedAt) !== year) {
            continue;
        }
        const firmwareFull = parseFirmware(run.firmware).full;
        const model = run.device.modelNumber ?? run.device.key;
        const epoch = Math.round(Date.parse(run.startedAt) / 1000);
        rollup.runs.push({
            id: run.runId,
            file: file,
            startedAt: run.startedAt,
            status: run.status,
            trigger: run.trigger,
            unit: run.device.key,
            model: model,
            device: {
                modelName: run.device.modelName,
                friendlyModelName: run.device.friendlyModelName,
                isTv: run.device.isTv,
                isStick: run.device.isStick,
                uiResolution: run.device.uiResolution,
                fingerprint: run.device.fingerprint
            },
            firmware: { version: run.firmware.version, build: run.firmware.build, buildNumber: run.firmware.buildNumber, full: firmwareFull },
            commit: run.harness.commit,
            dirty: run.harness.dirty,
            filtered: !!(run.harness.options?.only?.length || run.harness.options?.threads?.length),
            measurementVersion: run.harness.measurementVersion,
            resultCount: run.results.length,
            errorCount: run.errors.length
        });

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
            let suite = rollup.suites.get(suiteKey);
            if (!suite) {
                suite = { key: suiteKey, firmwares: [], codeHashes: [], series: [], errors: [] };
                rollup.suites.set(suiteKey, suite);
            }
            const id = [suiteKey, testKey, r.variant, r.thread, r.runtime, run.device.key].join('\u0000');
            let series = seriesIndex.get(id);
            if (!series) {
                series = { test: testKey, variant: r.variant, thread: r.thread, runtime: r.runtime, unit: run.device.key, model: model, points: [] };
                seriesIndex.set(id, series);
                suite.series.push(series);
            }
            const perSample = r.samples.filter(s => s[0] > 0).map(([iterations, elapsed]) => elapsed / iterations);
            series.points.push([
                epoch,
                round(r.usPerOp),
                round(coefficientOfVariation(perSample) * 100, 3),
                indexOf(suite.firmwares, firmwareFull),
                indexOf(suite.codeHashes, codeHashes.get(`${suiteKey}/${testKey}`) ?? '')
            ]);
        }

        for (const e of run.errors) {
            if (!e.suite) {
                continue;
            }
            const suiteKey = store.canonicalSuiteKey(e.suite);
            let suite = rollup.suites.get(suiteKey);
            if (!suite) {
                suite = { key: suiteKey, firmwares: [], codeHashes: [], series: [], errors: [] };
                rollup.suites.set(suiteKey, suite);
            }
            suite.errors.push({ at: run.startedAt, unit: run.device.key, test: e.test ? store.canonicalTestKey(suiteKey, e.test) : undefined, variant: e.variant, thread: e.thread, message: e.message });
        }
    }
    for (const suite of rollup.suites.values()) {
        for (const series of suite.series) {
            series.points.sort((a, b) => a[0] - b[0]);
        }
    }
    rollup.runs.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    return rollup;
}

export function writeYearCache(dataDir: string, rollup: YearRollup) {
    const dir = path.join(dataDir, 'rollups', String(rollup.year));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'suites'), { recursive: true });
    for (const suite of rollup.suites.values()) {
        fs.writeFileSync(path.join(dir, 'suites', `${toKey(suite.key)}.json`), JSON.stringify(suite));
    }
    //written last: its presence marks the cache as complete
    fs.writeFileSync(path.join(dir, 'runs.json'), JSON.stringify({ schemaVersion: rollup.schemaVersion, year: rollup.year, runs: rollup.runs }, null, 1));
}

export function readYearCache(dataDir: string, year: number): YearRollup {
    const dir = path.join(dataDir, 'rollups', String(year));
    const runsFile = JSON.parse(fs.readFileSync(path.join(dir, 'runs.json')).toString());
    if (runsFile.schemaVersion > ROLLUP_SCHEMA_VERSION) {
        throw new Error(`rollups/${year} uses schemaVersion ${runsFile.schemaVersion}, newer than this code understands (${ROLLUP_SCHEMA_VERSION}). Update bsbench.`);
    }
    const suites = new Map<string, SuiteYear>();
    const suitesDir = path.join(dir, 'suites');
    for (const file of fs.existsSync(suitesDir) ? fs.readdirSync(suitesDir) : []) {
        const suite = JSON.parse(fs.readFileSync(path.join(suitesDir, file)).toString()) as SuiteYear;
        suites.set(suite.key, suite);
    }
    return { schemaVersion: runsFile.schemaVersion, year: year, runs: runsFile.runs, suites: suites };
}

/**
 * Write rollup caches for finished years.
 * @param mode `missing`: only finished years without a cache. `all`: rebuild every finished year that has raw runs available
 */
export function updateYearCaches(store: DataStore, mode: 'missing' | 'all' | number, currentYear = new Date().getUTCFullYear()) {
    const cached = new Set(getCachedYears(store.dataDir));
    const written: number[] = [];
    for (const year of getRawYears(store)) {
        const shouldWrite = typeof mode === 'number'
            ? year === mode
            : year < currentYear && (mode === 'all' || !cached.has(year));
        if (shouldWrite) {
            writeYearCache(store.dataDir, buildYear(store, year));
            written.push(year);
        }
    }
    return written;
}

/**
 * Collapse a series to one point per week (median value, last firmware/code hash). Used for old years on the website
 */
export function downsampleWeekly(points: TrendPoint[]): TrendPoint[] {
    const weeks = new Map<number, TrendPoint[]>();
    for (const p of points) {
        const date = new Date(p[0] * 1000);
        //monday 00:00 UTC of that week
        const day = (date.getUTCDay() + 6) % 7;
        const weekStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day) / 1000;
        const bucket = weeks.get(weekStart) ?? [];
        bucket.push(p);
        weeks.set(weekStart, bucket);
    }
    return [...weeks.entries()].sort((a, b) => a[0] - b[0]).map(([weekStart, bucket]) => {
        const last = bucket[bucket.length - 1];
        return [weekStart, round(median(bucket.map(x => x[1]))), round(median(bucket.map(x => x[2])), 3), last[3], last[4]];
    });
}

export interface PublishOptions {
    dataDir: string;
    outDir: string;
    currentYear?: number;
    /** years older than this many years before the current one are published at weekly resolution. Default 1 */
    dailyYears?: number;
    log?: (...args: any[]) => void;
}

/**
 * Write everything the website needs into `outDir`:
 *   index.json                          models, units, suites, years
 *   suites/<key>/summary.json           names, code, and per (test, variant, thread, runtime, model, firmware) medians
 *   suites/<key>/trend-<year>.json      trend points (daily for recent years, weekly before that)
 *   runs-<year>.json                    every run in that year
 */
export function publishSiteData(options: PublishOptions) {
    const log = options.log ?? console.log;
    const currentYear = options.currentYear ?? new Date().getUTCFullYear();
    const dailyYears = options.dailyYears ?? 1;
    const store = new DataStore(options.dataDir).load();

    //each year from raw runs if we have them and it's current (or uncached), otherwise from the cache
    const rawYears = new Set(getRawYears(store));
    const cachedYears = new Set(getCachedYears(options.dataDir));
    const years = [...new Set([...rawYears, ...cachedYears])].sort();
    const rollups: YearRollup[] = years.map(year => {
        if (cachedYears.has(year) && (year < currentYear || !rawYears.has(year))) {
            return readYearCache(options.dataDir, year);
        }
        return buildYear(store, year);
    });

    fs.rmSync(options.outDir, { recursive: true, force: true });
    fs.mkdirSync(options.outDir, { recursive: true });
    const write = (file: string, data: any) => {
        const full = path.join(options.outDir, file);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, JSON.stringify(data));
    };

    //runs, units, models
    const units = new Map<string, any>();
    for (const rollup of rollups) {
        write(`runs-${rollup.year}.json`, { schemaVersion: SITE_DATA_SCHEMA_VERSION, year: rollup.year, runs: rollup.runs });
        for (const run of rollup.runs) {
            const unit = units.get(run.unit) ?? { key: run.unit, model: run.model, runCount: 0, firstRun: run.startedAt, firmwares: new Map() };
            Object.assign(unit, run.device, { model: run.model, lastRun: run.startedAt, runCount: unit.runCount + 1 });
            const fw = unit.firmwares.get(run.firmware.full) ?? { ...run.firmware, firstSeen: run.startedAt, runCount: 0 };
            fw.lastSeen = run.startedAt;
            fw.runCount++;
            unit.firmwares.set(run.firmware.full, fw);
            units.set(run.unit, unit);
        }
    }
    const unitList = [...units.values()].map(u => ({ ...u, firmwares: [...u.firmwares.values()].sort(compareFirmware) })).sort((a, b) => a.key.localeCompare(b.key));
    const models = new Map<string, any>();
    for (const unit of unitList) {
        const model = models.get(unit.model) ?? { modelNumber: unit.model, modelName: unit.modelName, friendlyModelName: unit.friendlyModelName, isTv: unit.isTv, isStick: unit.isStick, units: [], firmwares: new Map() };
        model.units.push(unit.key);
        for (const fw of unit.firmwares) {
            const existing = model.firmwares.get(fw.full);
            model.firmwares.set(fw.full, existing ? {
                ...existing,
                firstSeen: [existing.firstSeen, fw.firstSeen].sort()[0],
                lastSeen: [existing.lastSeen, fw.lastSeen].sort()[1],
                runCount: existing.runCount + fw.runCount,
                units: [...existing.units, unit.key]
            } : { ...fw, units: [unit.key] });
        }
        models.set(unit.model, model);
    }

    //suites
    const definitions = store.getSuiteDefinitions();
    const suiteKeys = new Set([...definitions.keys(), ...rollups.flatMap(r => [...r.suites.keys()])]);
    const suiteIndex = [];
    for (const key of suiteKeys) {
        const definition = definitions.get(key);
        const yearsWithData = rollups.filter(r => r.suites.has(key));
        const fileKey = toKey(key);

        //medians per (test, variant, thread, runtime, model, firmware), across every year
        const groups = new Map<string, { values: number[]; cvs: number[]; units: Set<string>; lastAt: number; fw: string; s: TrendSeries }>();
        const errors = [];
        for (const rollup of yearsWithData) {
            const suiteYear = rollup.suites.get(key);
            errors.push(...suiteYear.errors);
            for (const s of suiteYear.series) {
                for (const p of s.points) {
                    const fw = suiteYear.firmwares[p[3]];
                    const id = [s.test, s.variant, s.thread, s.runtime, s.model, fw].join('\u0000');
                    const group = groups.get(id) ?? { values: [], cvs: [], units: new Set(), lastAt: 0, fw: fw, s: s };
                    group.values.push(p[1]);
                    group.cvs.push(p[2]);
                    group.units.add(s.unit);
                    group.lastAt = Math.max(group.lastAt, p[0]);
                    groups.set(id, group);
                }
            }
            const resolution = rollup.year < currentYear - dailyYears ? 'weekly' : 'daily';
            write(`suites/${fileKey}/trend-${rollup.year}.json`, {
                schemaVersion: SITE_DATA_SCHEMA_VERSION,
                year: rollup.year,
                resolution: resolution,
                firmwares: suiteYear.firmwares,
                codeHashes: suiteYear.codeHashes,
                series: resolution === 'weekly' ? suiteYear.series.map(s => ({ ...s, points: downsampleWeekly(s.points) })) : suiteYear.series
            });
        }
        const summaryGroups = [...groups.values()].map(g => {
            const sorted = [...g.values].sort((a, b) => a - b);
            return [g.s.test, g.s.variant, g.s.thread, g.s.runtime, g.s.model, g.fw, round(quantile(sorted, 0.5)), round(quantile(sorted, 0.25)), round(quantile(sorted, 0.75)), sorted.length, round(median(g.cvs), 3), g.lastAt, [...g.units].sort()];
        });
        const suite = definition?.suite;
        write(`suites/${fileKey}/summary.json`, {
            schemaVersion: SITE_DATA_SCHEMA_VERSION,
            key: key,
            name: suite?.name ?? key,
            description: suite?.description,
            file: suite?.file,
            aliases: suite?.aliases ?? [],
            retired: definition ? definition.retired : true,
            runtime: suite?.runtime ?? 'brightscript',
            threads: suite?.threads ?? [],
            componentExtends: suite?.componentExtends,
            depth: suite?.depth,
            setupCode: suite?.setupCode,
            teardownCode: suite?.teardownCode,
            tests: (suite?.tests ?? []).map(t => ({ key: t.key, name: t.name, description: t.description, code: t.code, aliases: t.aliases })),
            variants: (suite?.variants ?? []).map(v => ({ key: v.key, name: v.name })),
            years: yearsWithData.map(r => r.year),
            //[test, variant, thread, runtime, model, firmware, median, p25, p75, count, medianCv, lastAtEpoch, units]
            groups: summaryGroups,
            errors: errors.slice(-50)
        });
        const lastAt = Math.max(0, ...summaryGroups.map(g => g[11] as number));
        suiteIndex.push({
            key: key,
            file: fileKey,
            name: suite?.name ?? key,
            description: suite?.description,
            runtime: suite?.runtime ?? 'brightscript',
            retired: definition ? definition.retired : true,
            testCount: suite?.tests.length ?? 0,
            variantCount: (suite?.variants ?? []).filter(v => v.key).length,
            threads: suite?.threads ?? [],
            models: [...new Set(summaryGroups.map(g => g[4] as string))].sort(),
            years: yearsWithData.map(r => r.year),
            lastRunAt: lastAt ? new Date(lastAt * 1000).toISOString() : undefined
        });
    }
    suiteIndex.sort((a, b) => a.name.localeCompare(b.name));

    const allRuns = rollups.flatMap(r => r.runs);
    write('index.json', {
        schemaVersion: SITE_DATA_SCHEMA_VERSION,
        generatedAt: new Date().toISOString(),
        years: years,
        runCount: allRuns.length,
        lastRunAt: allRuns.length ? allRuns[allRuns.length - 1].startedAt : undefined,
        models: [...models.values()].map(m => ({ ...m, firmwares: [...m.firmwares.values()].sort(compareFirmware) })).sort((a, b) => a.modelNumber.localeCompare(b.modelNumber)),
        units: unitList,
        suites: suiteIndex,
        problems: store.problems
    });
    log(`Published site data for ${years.length} year(s), ${allRuns.length} run(s), ${suiteIndex.length} suite(s), ${unitList.length} unit(s) -> ${options.outDir}`);
    for (const problem of store.problems) {
        log(`WARNING: skipped ${problem.file}: ${problem.message}`);
    }
    return { years, runCount: allRuns.length };
}

if (require.main === module) {
    const [command] = process.argv.slice(2);
    const argv = yargs(process.argv.slice(3))
        .option('data-dir', { type: 'string', default: 'results', description: 'Folder with runs/ and catalog/ (a bsbench-results checkout, or your local ./results)' })
        .option('out-dir', { type: 'string', default: 'docs/static/data', description: '(publish) where the website data goes' })
        .option('closed-years', { type: 'boolean', description: '(cache) write caches for finished years that don\'t have one yet' })
        .option('all', { type: 'boolean', description: '(cache) rebuild every finished year\'s cache from raw runs' })
        .option('year', { type: 'number', description: '(cache) rebuild one year\'s cache' })
        .argv as any;
    const dataDir = path.resolve(argv['data-dir']);
    if (command === 'cache') {
        const store = new DataStore(dataDir).load();
        const written = updateYearCaches(store, argv.year ?? (argv.all ? 'all' : 'missing'));
        console.log(written.length ? `Wrote rollup cache for ${written.join(', ')}` : 'No rollup caches needed updating');
    } else if (command === 'publish') {
        publishSiteData({ dataDir: dataDir, outDir: path.resolve(argv['out-dir']) });
    } else {
        console.error('Usage: rollup.ts <cache|publish> [options]');
        process.exit(1);
    }
}
