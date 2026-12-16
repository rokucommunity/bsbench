#!/usr/bin/env node
/**
 * Rolls raw run files up into the small files the website reads.
 *
 * Raw runs (cold storage, the bsbench-results repo) are big and permanent. The website only needs one number per result
 * per night, so this turns them into:
 *
 *   <cacheDir>/v<hash>/<year>/...       per-year cache for finished years (CI keeps it in the Actions cache)
 *   docs/static/data/...                what the website loads (see `publishSiteData`)
 *
 * The current year is always rebuilt from raw runs. Finished years come from the cache, so a nightly build only has to
 * read one year of raw data no matter how many years exist. `--all` rebuilds every cached year (run monthly, so aliases
 * added later also apply to old years, and any cache mistake heals itself). The cache is derived data: if it's lost,
 * the next build rebuilds it from raw runs. Runs are read one at a time, so memory doesn't grow with the years.
 *
 *   npm run data:rollup -- --data-dir ../bsbench-results [--cache-dir .rollup-cache] [--closed-years | --all | --year 2026]
 *   npm run site:data   -- --data-dir ../bsbench-results [--cache-dir .rollup-cache] [--out-dir docs/static/data]
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yargs from 'yargs';
import { DataStore } from '../data/DataStore';
import { compareFirmware, getRunDate, hashFiles, parseFirmware, toKey } from '../results/schema';

/**
 * The code that decides what a year cache contains. Paths are relative to the repo root
 */
const ROLLUP_CACHE_FILES = ['scripts/src/site/rollup.ts', 'scripts/src/data/DataStore.ts', 'scripts/src/results/schema.ts'];

/**
 * A hash of that code. Caches live under `v<hash>/`, so any change to it starts a fresh cache (rebuilt from raw runs)
 * and a cache written by other code is never read. Nobody has to remember to bump a version
 */
export const ROLLUP_CACHE_VERSION = hashFiles(path.resolve(__dirname, '../../..'), ROLLUP_CACHE_FILES);
export const SITE_DATA_SCHEMA_VERSION = 1;

/**
 * One point on a trend line: `[epochSeconds, usPerOp, cvPercent, firmwareIndex, codeHashIndex]`
 */
export type TrendPoint = [number, number, number, number, number];

/**
 * One line on a trend chart: a test on one hardware model and one Roku OS build. Units of the same model are merged, so
 * the line doesn't care which physical device produced a given night's run
 */
export interface TrendSeries {
    test: string;
    variant: string;
    thread: string;
    runtime: string;
    model: string;
    /** full Roku OS version, e.g. `16.0.4.853` */
    firmware: string;
    /** device units (CI runner labels) that contributed points */
    units: string[];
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
    /** the day the run counts for (see `RunFile.date`) */
    date: string;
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
    resultCount: number;
    errorCount: number;
}

export interface YearRollup {
    cacheVersion: string;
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
    return [...new Set(store.runs.map(x => yearOf(getRunDate(x.run))))].sort();
}

/**
 * Where year caches go when no cache dir is given: `<dataDir>/rollups`. CI keeps them in the Actions cache instead
 */
export function defaultCacheDir(dataDir: string) {
    return path.join(dataDir, 'rollups');
}

/**
 * Caches are kept per `ROLLUP_CACHE_VERSION`, so a cache written by other code is never read (that year is rebuilt)
 */
function versionDir(cacheDir: string) {
    return path.join(cacheDir, `v${ROLLUP_CACHE_VERSION}`);
}

/**
 * Years that have a rollup cache (for this version of the rollup code) in the cache dir
 */
export function getCachedYears(cacheDir: string) {
    const dir = versionDir(cacheDir);
    if (!fs.existsSync(dir)) {
        return [];
    }
    return fs.readdirSync(dir).filter(x => /^\d{4}$/.test(x) && fs.existsSync(path.join(dir, x, 'runs.json'))).map(x => parseInt(x, 10)).sort();
}

/**
 * Build one year's rollup from raw runs, with renames applied
 */
export function buildYear(store: DataStore, year: number): YearRollup {
    const rollup: YearRollup = { cacheVersion: ROLLUP_CACHE_VERSION, year: year, runs: [], suites: new Map() };
    const seriesIndex = new Map<string, TrendSeries>();

    for (const loaded of store.runs) {
        const date = getRunDate(loaded.run);
        if (yearOf(date) !== year) {
            continue;
        }
        //one run in memory at a time (the store may only hold headers)
        const run = store.readFull(loaded);
        const file = loaded.file;
        const firmwareFull = parseFirmware(run.firmware).full;
        const model = run.device.modelNumber;
        //charted on the day it counts for, so a late start or a re-run sits with the rest of its batch. Noon UTC is
        //the same calendar day in every US time zone the site might be viewed in
        const epoch = Math.round(Date.parse(`${date}T12:00:00Z`) / 1000);
        rollup.runs.push({
            id: run.runId,
            file: file,
            date: date,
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
            const id = [suiteKey, testKey, r.variant, r.thread, r.runtime, model, firmwareFull].join('\u0000');
            let series = seriesIndex.get(id);
            if (!series) {
                series = { test: testKey, variant: r.variant, thread: r.thread, runtime: r.runtime, model: model, firmware: firmwareFull, units: [], points: [] };
                seriesIndex.set(id, series);
                suite.series.push(series);
            }
            if (!series.units.includes(run.device.key)) {
                series.units.push(run.device.key);
            }
            const perSample = r.samples.filter(s => s.iterations > 0).map(s => s.elapsedMicroseconds / s.iterations);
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
            series.units.sort();
        }
    }
    rollup.runs.sort((a, b) => a.date.localeCompare(b.date) || a.startedAt.localeCompare(b.startedAt));
    return rollup;
}

export function writeYearCache(cacheDir: string, rollup: YearRollup) {
    //caches written by other versions of the rollup code are never read again, so don't keep carrying them around
    for (const entry of fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : []) {
        if (/^v/.test(entry) && entry !== path.basename(versionDir(cacheDir))) {
            fs.rmSync(path.join(cacheDir, entry), { recursive: true, force: true });
        }
    }
    const dir = path.join(versionDir(cacheDir), String(rollup.year));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'suites'), { recursive: true });
    for (const suite of rollup.suites.values()) {
        fs.writeFileSync(path.join(dir, 'suites', `${toKey(suite.key)}.json`), JSON.stringify(suite));
    }
    //written last: its presence marks the cache as complete
    fs.writeFileSync(path.join(dir, 'runs.json'), JSON.stringify({ cacheVersion: rollup.cacheVersion, year: rollup.year, runs: rollup.runs }, null, 1));
}

export function readYearCache(cacheDir: string, year: number): YearRollup {
    const dir = path.join(versionDir(cacheDir), String(year));
    const runsFile = JSON.parse(fs.readFileSync(path.join(dir, 'runs.json')).toString());
    const suites = new Map<string, SuiteYear>();
    const suitesDir = path.join(dir, 'suites');
    for (const file of fs.existsSync(suitesDir) ? fs.readdirSync(suitesDir) : []) {
        const suite = JSON.parse(fs.readFileSync(path.join(suitesDir, file)).toString()) as SuiteYear;
        suites.set(suite.key, suite);
    }
    return { cacheVersion: runsFile.cacheVersion, year: year, runs: runsFile.runs, suites: suites };
}

/**
 * Write rollup caches for finished years.
 * @param mode `missing`: only finished years without a cache. `all`: rebuild every finished year that has raw runs available
 */
export function updateYearCaches(store: DataStore, mode: 'missing' | 'all' | number, currentYear = new Date().getUTCFullYear(), cacheDir = defaultCacheDir(store.dataDir)) {
    const cached = new Set(getCachedYears(cacheDir));
    const written: number[] = [];
    for (const year of getRawYears(store)) {
        const shouldWrite = typeof mode === 'number'
            ? year === mode
            : year < currentYear && (mode === 'all' || !cached.has(year));
        if (shouldWrite) {
            writeYearCache(cacheDir, buildYear(store, year));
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
    /** where finished years' caches are. Defaults to `<dataDir>/rollups` */
    cacheDir?: string;
    currentYear?: number;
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
    const store = new DataStore(options.dataDir).load({ headersOnly: true });

    //each year from raw runs if we have them and it's current (or uncached), otherwise from the cache
    const cacheDir = options.cacheDir ?? defaultCacheDir(options.dataDir);
    const rawYears = new Set(getRawYears(store));
    const cachedYears = new Set(getCachedYears(cacheDir));
    const years = [...new Set([...rawYears, ...cachedYears])].sort();
    const rollups: YearRollup[] = years.map(year => {
        if (cachedYears.has(year) && (year < currentYear || !rawYears.has(year))) {
            return readYearCache(cacheDir, year);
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
    /** category key -> the name a suite gave it */
    const categoryLabels = new Map<string, string>();
    //every suite's medians, for the dashboard's comparisons across Roku OS versions
    const allGroups: Array<{ key: string; title: string; question?: string; tests: Array<{ key: string; name: string }>; variants: Array<{ key: string; name: string }>; groups: SummaryGroup[]; ranking?: Ranking }> = [];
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
                    for (const unit of s.units) {
                        group.units.add(unit);
                    }
                    group.lastAt = Math.max(group.lastAt, p[0]);
                    groups.set(id, group);
                }
            }
            //last year and this year are published day by day, older years as weekly medians
            const resolution = rollup.year < currentYear - 1 ? 'weekly' : 'daily';
            write(`suites/${fileKey}/trend-${rollup.year}.json`, {
                schemaVersion: SITE_DATA_SCHEMA_VERSION,
                year: rollup.year,
                resolution: resolution,
                firmwares: suiteYear.firmwares,
                codeHashes: suiteYear.codeHashes,
                series: resolution === 'weekly' ? suiteYear.series.map(s => ({ ...s, points: downsampleWeekly(s.points) })) : suiteYear.series
            });
        }
        const summaryGroups: SummaryGroup[] = [...groups.values()].map(g => {
            const sorted = [...g.values].sort((a, b) => a - b);
            return [g.s.test, g.s.variant, g.s.thread, g.s.runtime, g.s.model, g.fw, round(quantile(sorted, 0.5)), round(quantile(sorted, 0.25)), round(quantile(sorted, 0.75)), sorted.length, round(median(g.cvs), 3), g.lastAt, [...g.units].sort()];
        });
        const suite = definition?.suite;
        const title = suite?.title ?? suite?.name ?? key;
        //a suite names its category (`@suite({ category: "Strings" })`); the list of categories is whatever the suites use
        const category = suite?.category ? toKey(suite.category) : undefined;
        if (category && !categoryLabels.has(category)) {
            categoryLabels.set(category, suite.category);
        }
        const tests = (suite?.tests ?? []).map(t => ({ key: t.key, name: t.name, baseline: t.baseline, common: t.common, case: t.case, approach: t.approach, snippet: toSnippet(t.code, t.snippet) }));
        const variants = (suite?.variants ?? []).map(v => ({ key: v.key, name: v.name }));
        allGroups.push({ key, title, question: suite?.question, tests, variants, groups: summaryGroups });
        write(`suites/${fileKey}/summary.json`, {
            schemaVersion: SITE_DATA_SCHEMA_VERSION,
            key: key,
            name: suite?.name ?? key,
            title: title,
            question: suite?.question,
            category: category,
            description: suite?.description,
            article: suite?.article,
            file: suite?.file,
            aliases: suite?.aliases ?? [],
            retired: definition ? definition.retired : true,
            runtime: suite?.runtime ?? 'brightscript',
            threads: suite?.threads ?? [],
            componentExtends: suite?.componentExtends,
            depth: suite?.depth,
            setupCode: suite?.setupCode,
            teardownCode: suite?.teardownCode,
            tests: (suite?.tests ?? []).map(t => ({ key: t.key, name: t.name, description: t.description, baseline: t.baseline, common: t.common, case: t.case, approach: t.approach, code: t.code, aliases: t.aliases })),
            variants: (suite?.variants ?? []).map(v => ({ key: v.key, name: v.name })),
            years: yearsWithData.map(r => r.year),
            //[test, variant, thread, runtime, model, firmware, median, p25, p75, count, medianCv, lastAtEpoch, units]
            groups: summaryGroups,
            errors: errors.slice(-50)
        });
        const ranking = computeRanking(summaryGroups, tests, variants);
        allGroups[allGroups.length - 1].ranking = ranking;
        suiteIndex.push({
            key: key,
            file: fileKey,
            name: suite?.name ?? key,
            title: title,
            question: suite?.question,
            category: category,
            description: suite?.description,
            ranking: ranking,
            quickWin: computeQuickWin(ranking),
            retired: definition ? definition.retired : true
        });
    }
    suiteIndex.sort((a, b) => a.title.localeCompare(b.title));

    const modelList = [...models.values()].map(m => ({ ...m, firmwares: [...m.firmwares.values()].sort(compareFirmware) })).sort((a, b) => a.modelNumber.localeCompare(b.modelNumber));
    //nothing here ranks results from different suites against each other: osTrend compares each test only with its own
    //results on the previous Roku OS version, then averages those changes
    const osTrend = computeOsTrend(allGroups);
    write('overview.json', {
        schemaVersion: SITE_DATA_SCHEMA_VERSION,
        osLatestChanges: computeLatestOsChanges(allGroups, osTrend)
    });
    //for the Roku OS compare page (any version against any other)
    write('os-compare.json', computeOsCompareData(allGroups));

    const allRuns = rollups.flatMap(r => r.runs);
    write('index.json', {
        schemaVersion: SITE_DATA_SCHEMA_VERSION,
        years: years,
        runCount: allRuns.length,
        models: modelList,
        units: unitList,
        categories: [...categoryLabels.entries()]
            .map(([key, label]) => ({ key: key, label: label, suiteCount: suiteIndex.filter(x => x.category === key && !x.retired).length }))
            .sort((a, b) => a.label.localeCompare(b.label)),
        suites: suiteIndex
    });
    log(`Published site data for ${years.length} year(s), ${allRuns.length} run(s), ${suiteIndex.length} suite(s), ${unitList.length} unit(s) -> ${options.outDir}`);
    for (const problem of store.problems) {
        log(`WARNING: skipped ${problem.file}: ${problem.message}`);
    }
    return { years, runCount: allRuns.length };
}

/**
 * Compare full firmware strings like `16.1.4.1210` numerically, part by part
 */
function compareFirmwareFull(a: string, b: string) {
    const pa = a.split('.').map(x => parseInt(x, 10) || 0);
    const pb = b.split('.').map(x => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (diff) {
            return diff;
        }
    }
    return 0;
}

/**
 * `[test, variant, thread, runtime, model, firmware, median, p25, p75, count, medianCv, lastAtEpoch, units]`
 */
type SummaryGroup = [string, string, string, string, string, string, number, number, number, number, number, number, string[]];

function geomean(values: number[]) {
    return values.length ? Math.exp(values.reduce((sum, v) => sum + Math.log(v), 0) / values.length) : 0;
}

export interface RankedTest {
    test: string;
    name: string;
    /** time per op relative to the fastest test (1 = fastest), geometric mean across hardware models */
    relative: number;
    /** typical µs/op: geometric mean across models, each on its latest Roku OS */
    us: number;
    /** on how many of `modelCount` models this test was the fastest */
    fastestOn: number;
    /** `@test({ common: true })`: the way most people write it */
    common?: boolean;
    /** in a case suite: the test whose code represents this approach (its first case). Otherwise the test itself */
    codeTest?: string;
    /** in a case suite: how many cases this approach was measured in (`fastestOn` counts wins among those) */
    cases?: number;
    /** one line of code for cards (see toSnippet) */
    snippet?: string;
    /**
     * How this test changed on the most recent Roku OS update, across the platform: geometric mean of (previous / latest)
     * time per op over the models that have both. 1.2 means 20% faster. `consistent` is false when models disagree.
     * `noticeable`: consistent, and bigger than OS_CHANGE_THRESHOLD
     */
    osChange?: { change: number; models: number; consistent: boolean; noticeable: boolean };
}

/** one case of a case suite: each approach's time relative to the fastest approach in that case */
export interface CaseResult {
    case: string;
    tests: Array<{ approach: string; test: string; relative: number; us: number }>;
}

export interface Ranking {
    thread: string;
    variant: string;
    modelCount: number;
    /**
     * The approaches being compared, fastest first. In a case suite (`byCase`), one entry per approach: `test` is the
     * approach name, `relative` is its average across cases, `fastestOn` is how many cases it won, and `us` is 0
     */
    tests: RankedTest[];
    /**
     * `@test({ baseline: true })` tests: reference points, not approaches. Not ranked, and never the "fastest"; their
     * `relative` is against the fastest approach (0.5 = takes half the time of the fastest approach)
     */
    baselines: RankedTest[];
    /** `@test({ case, approach })` suites: approaches compared within each case, then scored across cases */
    byCase?: boolean;
    caseCount?: number;
    /** per case, in the order the suite declares them */
    cases?: CaseResult[];
}

type RankingTest = { key: string; name: string; baseline?: boolean; common?: boolean; case?: string; approach?: string; snippet?: string };

/** longest snippet shown on a card */
export const SNIPPET_MAX_LENGTH = 70;

/**
 * The one line of code a card shows for a test: `@test({ snippet })` if given, otherwise the first meaningful line of the
 * test body (blank lines and comments skipped, a leading `result = ` dropped since that's just the benchmark's sink).
 * Cut at SNIPPET_MAX_LENGTH with an ellipsis; a body longer than one line gets a trailing " …"
 */
export function toSnippet(code: string | undefined, override?: string) {
    if (override) {
        return override;
    }
    const lines = (code ?? '').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith(`'`) && !/^rem\b/i.test(line));
    if (!lines.length) {
        return undefined;
    }
    let line = lines[0].replace(/\s*'.*$/, '').replace(/^result\s*=\s*/i, '');
    const more = lines.length > 1;
    if (line.length > SNIPPET_MAX_LENGTH) {
        line = line.slice(0, SNIPPET_MAX_LENGTH - 1).trimEnd() + '…';
    } else if (more) {
        line += ' …';
    }
    return line;
}

/** the thread and variant a ranking uses: main (or the first thread), first variant */
function selectForRanking(groups: SummaryGroup[], variants: Array<{ key: string }>) {
    const bs = groups.filter(g => g[3] === 'brightscript' && g[6] > 0);
    if (bs.length === 0) {
        return undefined;
    }
    const threads = [...new Set(bs.map(g => g[2]))];
    const thread = threads.includes('main') ? 'main' : threads[0];
    const variant = variants.map(v => v.key).find(v => bs.some(g => g[1] === v && g[2] === thread)) ?? bs.find(g => g[2] === thread)[1];
    const selected = bs.filter(g => g[2] === thread && g[1] === variant);
    return { thread, variant, selected, models: [...new Set(selected.map(g => g[4]))].sort() };
}

function osChangeOf(changes: number[]) {
    if (!changes.length) {
        return undefined;
    }
    const change = geomean(changes);
    //every model moved the same way (or stayed flat)
    const consistent = changes.every(c => Math.abs(Math.log(c)) < Math.log(1 + OS_CHANGE_THRESHOLD) || Math.sign(Math.log(c)) === Math.sign(Math.log(change)));
    return {
        change: round(change, 4),
        models: changes.length,
        consistent: consistent,
        noticeable: consistent && Math.abs(Math.log(change)) >= Math.log(1 + OS_CHANGE_THRESHOLD)
    };
}

/**
 * Ranking for a suite whose tests are tagged `@test({ case, approach })`. Approaches are only ever compared within a case
 * ("4 elements: push" vs. "4 elements: append literal"), on each model's latest Roku OS. Each test's time relative to
 * the fastest approach in its case is averaged across models; an approach's overall score is the average of that across
 * every case with at least two approaches. Cases with a single approach have nothing to compare and are left out
 */
export function computeCaseRanking(groups: SummaryGroup[], tests: RankingTest[], variants: Array<{ key: string }>): Ranking | undefined {
    const selection = selectForRanking(groups, variants);
    if (!selection) {
        return undefined;
    }
    const { thread, variant, selected, models } = selection;
    const tagged = tests.filter(t => !t.baseline && t.case !== undefined && t.approach !== undefined);
    const tagOf = new Map(tagged.map(t => [t.key, t]));
    const caseOrder = [...new Set(tagged.map(t => t.case))];

    //per test: ratio to the fastest approach in its case, per model; plus raw µs and OS changes
    const perTest = new Map<string, { ratios: number[]; us: number[]; changes: number[] }>();
    for (const model of models) {
        const modelGroups = selected.filter(g => g[4] === model && tagOf.has(g[0]));
        const firmwares = [...new Set(modelGroups.map(g => g[5]))].sort(compareFirmwareFull);
        const latest = modelGroups.filter(g => g[5] === firmwares[firmwares.length - 1]);
        const previous = firmwares.length > 1 ? modelGroups.filter(g => g[5] === firmwares[firmwares.length - 2]) : [];
        for (const caseName of caseOrder) {
            const inCase = latest.filter(g => tagOf.get(g[0]).case === caseName);
            if (inCase.length < 2) {
                continue;
            }
            const fastest = Math.min(...inCase.map(g => g[6]));
            for (const g of inCase) {
                const entry = perTest.get(g[0]) ?? { ratios: [], us: [], changes: [] };
                entry.ratios.push(g[6] / fastest);
                entry.us.push(g[6]);
                const before = previous.find(p => p[0] === g[0]);
                if (before) {
                    entry.changes.push(before[6] / g[6]);
                }
                perTest.set(g[0], entry);
            }
        }
    }

    const cases: CaseResult[] = [];
    const perApproach = new Map<string, { relatives: number[]; wins: number; changes: number[]; codeTest: string; common: boolean }>();
    for (const caseName of caseOrder) {
        const inCase = tagged.filter(t => t.case === caseName && perTest.has(t.key));
        if (inCase.length < 2) {
            continue;
        }
        const relOf = (key: string) => geomean(perTest.get(key).ratios);
        //models can disagree on the winner: re-normalize so the case's best approach is exactly 1
        const best = Math.min(...inCase.map(t => relOf(t.key)));
        const caseTests = inCase
            .map(t => ({ approach: t.approach, test: t.key, relative: round(relOf(t.key) / best, 4), us: round(geomean(perTest.get(t.key).us), 4) }))
            .sort((a, b) => a.relative - b.relative);
        cases.push({ case: caseName, tests: caseTests });
        for (const ct of caseTests) {
            const test = tagOf.get(ct.test);
            const entry = perApproach.get(ct.approach) ?? { relatives: [], wins: 0, changes: [], codeTest: ct.test, common: false };
            entry.relatives.push(ct.relative);
            entry.wins += ct === caseTests[0] ? 1 : 0;
            entry.changes.push(...perTest.get(ct.test).changes);
            entry.common = entry.common || !!test.common;
            perApproach.set(ct.approach, entry);
        }
    }
    if (perApproach.size === 0) {
        return undefined;
    }
    const approaches: RankedTest[] = [...perApproach.entries()].map(([approach, e]) => ({
        test: approach,
        name: approach,
        relative: round(geomean(e.relatives), 4),
        us: 0,
        fastestOn: e.wins,
        cases: e.relatives.length,
        common: e.common || undefined,
        codeTest: e.codeTest,
        snippet: tagOf.get(e.codeTest)?.snippet,
        osChange: osChangeOf(e.changes)
    }));
    const best = Math.min(...approaches.map(t => t.relative));
    for (const t of approaches) {
        t.relative = round(t.relative / best, 4);
    }
    approaches.sort((a, b) => a.relative - b.relative);
    return { thread, variant, modelCount: models.length, tests: approaches, baselines: [], byCase: true, caseCount: cases.length, cases };
}

/** changes smaller than this are treated as noise */
export const OS_CHANGE_THRESHOLD = 0.05;

/**
 * The platform-wide answer to "which way is fastest": every approach in the suite, ranked across all hardware.
 *
 * App developers ship to every Roku device at once, so a single device's numbers aren't the answer. For each hardware model,
 * on its latest Roku OS, every test is compared to the fastest test on that model; a test's `relative` is the geometric mean
 * of that across models. Uses the main thread (or the suite's first thread) and the first variant.
 *
 * Baseline tests are measured against the fastest approach the same way, but kept out of the ranking.
 */
export function computeRanking(groups: SummaryGroup[], tests: RankingTest[], variants: Array<{ key: string }>): Ranking | undefined {
    //suites tagged with @test({ case, approach }) compare approaches within each case instead
    if (tests.some(t => !t.baseline && t.case !== undefined && t.approach !== undefined)) {
        return computeCaseRanking(groups, tests, variants);
    }
    const selection = selectForRanking(groups, variants);
    if (!selection) {
        return undefined;
    }
    const { thread, variant, selected, models } = selection;
    //a suite of nothing but baselines is ranked as usual
    const baselineKeys = new Set(tests.filter(t => t.baseline).map(t => t.key));
    if (selected.every(g => baselineKeys.has(g[0]))) {
        baselineKeys.clear();
    }

    const perTest = new Map<string, { ratios: number[]; us: number[]; fastestOn: number; changes: number[] }>();
    for (const model of models) {
        const modelGroups = selected.filter(g => g[4] === model);
        const firmwares = [...new Set(modelGroups.map(g => g[5]))].sort(compareFirmwareFull);
        const latest = modelGroups.filter(g => g[5] === firmwares[firmwares.length - 1]);
        const previous = firmwares.length > 1 ? modelGroups.filter(g => g[5] === firmwares[firmwares.length - 2]) : [];
        const approaches = latest.filter(g => !baselineKeys.has(g[0]));
        if (approaches.length === 0) {
            continue;
        }
        const fastest = Math.min(...approaches.map(g => g[6]));
        for (const g of latest) {
            const entry = perTest.get(g[0]) ?? { ratios: [], us: [], fastestOn: 0, changes: [] };
            entry.ratios.push(g[6] / fastest);
            entry.us.push(g[6]);
            if (g[6] === fastest && !baselineKeys.has(g[0])) {
                entry.fastestOn++;
            }
            const before = previous.find(p => p[0] === g[0]);
            if (before) {
                entry.changes.push(before[6] / g[6]);
            }
            perTest.set(g[0], entry);
        }
    }
    const name = (key: string) => tests.find(t => t.key === key)?.name ?? key;
    const ranked: RankedTest[] = [...perTest.entries()].map(([test, e]) => ({
        test,
        name: name(test),
        relative: round(geomean(e.ratios), 4),
        us: round(geomean(e.us), 4),
        fastestOn: e.fastestOn,
        common: tests.find(t => t.key === test)?.common || undefined,
        snippet: tests.find(t => t.key === test)?.snippet,
        osChange: osChangeOf(e.changes)
    }));
    const approaches = ranked.filter(t => !baselineKeys.has(t.test));
    const baselines = ranked.filter(t => baselineKeys.has(t.test));
    //models can disagree on the winner, so re-normalize so the best approach overall is exactly 1
    const best = Math.min(...approaches.map(t => t.relative));
    for (const t of ranked) {
        t.relative = round(t.relative / best, 4);
    }
    approaches.sort((a, b) => a.relative - b.relative);
    return { thread, variant, modelCount: models.length, tests: approaches, baselines };
}

/** a common approach must take at least this much longer than the fastest one to count as a quick win */
export const QUICK_WIN_MIN_RATIO = 1.1;

/**
 * The "quick win" for a suite: how much faster the fastest approach is than the way most people write it
 * (`@test({ common: true })`). With several common tests, the slowest one counts. Undefined when there's no common test,
 * or the common way is already (about) the fastest
 */
export function computeQuickWin(ranking: Ranking | undefined) {
    const common = ranking?.tests.filter(t => t.common).sort((a, b) => b.relative - a.relative)[0];
    const fastest = ranking?.tests[0];
    if (!common || !fastest || common === fastest || common.relative < QUICK_WIN_MIN_RATIO) {
        return undefined;
    }
    return {
        common: { test: common.test, name: common.name, us: common.us, ...(common.snippet ? { snippet: common.snippet } : {}) },
        fastest: { test: fastest.test, name: fastest.name, us: fastest.us, ...(fastest.snippet ? { snippet: fastest.snippet } : {}) },
        //time of the common way / time of the fastest way (platform-wide, see computeRanking)
        ratio: round(common.relative / fastest.relative, 4)
    };
}

/**
 * The biggest changes, faster or slower, from the previous Roku OS version to the latest one (the last two versions in
 * `computeOsTrend` with a comparison). Each test is compared only with itself, on models that ran both versions; it
 * counts only if every such model moved the same way by at least `minChange`. At most one test per suite, biggest
 * change (either direction) first
 */
export function computeLatestOsChanges(
    suites: Array<{ key: string; title: string; question?: string; tests: Array<{ key: string; name: string }>; variants: Array<{ key: string; name: string }>; groups: SummaryGroup[] }>,
    trend: { versions: OsTrendPoint[] },
    minChange = OS_CHANGE_THRESHOLD,
    limit = 5
) {
    const latest = [...trend.versions].reverse().find(v => v.change);
    if (!latest) {
        return undefined;
    }
    const from = latest.previous;
    const to = latest.fw;
    const changes = [];
    for (const suite of suites) {
        //overall per test: test -> (model, variant, thread, runtime) -> { from, to }
        const series = new Map<string, Map<string, { model: string; from?: number; to?: number }>>();
        for (const g of suite.groups) {
            if (!(g[6] > 0) || (g[5] !== from && g[5] !== to)) {
                continue;
            }
            const cells = series.get(g[0]) ?? new Map<string, { model: string; from?: number; to?: number }>();
            series.set(g[0], cells);
            const cellId = [g[4], g[1], g[2], g[3]].join('\u0000');
            const pair = cells.get(cellId) ?? { model: g[4] };
            pair[g[5] === from ? 'from' : 'to'] = g[6];
            cells.set(cellId, pair);
        }
        let best;
        for (const [test, cells] of series) {
            const pairs = [...cells.values()].filter(p => p.from && p.to);
            if (!pairs.length) {
                continue;
            }
            //counts only if every model, thread and variant moved the same way
            const each = pairs.map(p => p.from / p.to);
            const faster = each.every(c => c >= 1 + minChange);
            const slower = each.every(c => c <= 1 / (1 + minChange));
            if (!faster && !slower) {
                continue;
            }
            const change = geomean(each);
            if (!best || Math.abs(Math.log(change)) > Math.abs(Math.log(best.change))) {
                best = {
                    suite: suite.key,
                    suiteTitle: suite.question ?? suite.title,
                    test,
                    testName: suite.tests.find(t => t.key === test)?.name ?? test,
                    change: round(change, 4),
                    models: new Set(pairs.map(p => p.model)).size,
                    fromUs: round(geomean(pairs.map(p => p.from))),
                    toUs: round(geomean(pairs.map(p => p.to)))
                };
            }
        }
        if (best) {
            changes.push(best);
        }
    }
    changes.sort((a, b) => Math.abs(Math.log(b.change)) - Math.abs(Math.log(a.change)));
    //up to `limit` of each direction, so a release with lots of speedups still shows its regressions
    return {
        from,
        to,
        changes: [...changes.filter(c => c.change > 1).slice(0, limit), ...changes.filter(c => c.change < 1).slice(0, limit)]
            .sort((a, b) => Math.abs(Math.log(b.change)) - Math.abs(Math.log(a.change)))
    };
}

/**
 * Everything the Roku OS compare page needs to compare any two versions in the browser: each series' (suite, test,
 * variant, thread) median per model per Roku OS version, packed small.
 *
 *   threshold: 0.05                  changes smaller than this are noise
 *   versions: ["15.1.2.4120", ...]   oldest first
 *   models:   ["3941X", ...]
 *   suites:   [{ key, title, tests: [{ key, name }], variants: [{ key, name }] }]
 *   series:   [[suiteIndex, testIndex, variantIndex, thread, [modelIndex, versionIndex, µs, modelIndex, versionIndex, µs, ...]]]
 */
export function computeOsCompareData(suites: Array<{ key: string; title: string; question?: string; tests: Array<{ key: string; name: string }>; variants: Array<{ key: string; name: string }>; groups: SummaryGroup[] }>) {
    const versions = [...new Set(suites.flatMap(s => s.groups.map(g => g[5])))].sort(compareFirmwareFull);
    const models = [...new Set(suites.flatMap(s => s.groups.map(g => g[4])))].sort();
    const series = [];
    suites.forEach((suite, suiteIndex) => {
        const bySeries = new Map<string, number[]>();
        for (const g of suite.groups) {
            if (!(g[6] > 0) || g[3] !== 'brightscript') {
                continue;
            }
            const id = [g[0], g[1], g[2]].join('\u0000');
            const cells = bySeries.get(id) ?? [];
            cells.push(models.indexOf(g[4]), versions.indexOf(g[5]), round(g[6], 5));
            bySeries.set(id, cells);
        }
        for (const [id, cells] of bySeries) {
            const [test, variant, thread] = id.split('\u0000');
            series.push([suiteIndex, suite.tests.findIndex(t => t.key === test), suite.variants.findIndex(v => v.key === variant), thread, cells]);
        }
    });
    return {
        schemaVersion: SITE_DATA_SCHEMA_VERSION,
        //a change smaller than this is noise (the page compares any two versions, so it applies this itself)
        threshold: OS_CHANGE_THRESHOLD,
        versions,
        models,
        suites: suites.map(s => ({ key: s.key, title: s.question ?? s.title, tests: s.tests.map(t => ({ key: t.key, name: t.name })), variants: s.variants.map(v => ({ key: v.key, name: v.name })) })),
        series
    };
}

export interface OsTrendPoint {
    /** full firmware string, e.g. 16.1.4.1210 */
    fw: string;
    /** the version before this one, which `change` is measured against */
    previous?: string;
    /** previous time / this time, averaged (geometric mean) over every test on every model that ran both; 1.02 = 2% faster */
    change?: number;
    /** `change` chained from the oldest version: 1.05 = 5% faster than the oldest version */
    index: number;
    models: number;
    tests: number;
}

/**
 * Is Roku OS getting faster, platform-wide? One point per Roku OS version, oldest first.
 *
 * Each test (suite, test, variant, thread, runtime) is only ever compared with itself: its median on one model on version
 * N vs. on the same model on version N-1. Those per-test changes are averaged across every test and model, and chained
 * into an index. No suite or test is compared with another. A version that no model ran next to its predecessor gets no
 * change (the index carries over)
 */
export function computeOsTrend(suites: Array<{ key: string; groups: SummaryGroup[] }>): { versions: OsTrendPoint[] } {
    //model -> firmware -> test id -> median µs/op
    const byModel = new Map<string, Map<string, Map<string, number>>>();
    for (const suite of suites) {
        for (const g of suite.groups) {
            if (!(g[6] > 0)) {
                continue;
            }
            const firmwares = byModel.get(g[4]) ?? new Map<string, Map<string, number>>();
            byModel.set(g[4], firmwares);
            const tests = firmwares.get(g[5]) ?? new Map<string, number>();
            firmwares.set(g[5], tests);
            tests.set([suite.key, g[0], g[1], g[2], g[3]].join('\u0000'), g[6]);
        }
    }
    const versions = [...new Set([...byModel.values()].flatMap(firmwares => [...firmwares.keys()]))].sort(compareFirmwareFull);
    let index = 1;
    return {
        versions: versions.map((fw, i) => {
            const onThis = [...byModel.values()].filter(firmwares => firmwares.has(fw));
            if (i === 0) {
                return { fw, index: 1, models: onThis.length, tests: 0 };
            }
            const previous = versions[i - 1];
            const logs: number[] = [];
            let models = 0;
            for (const firmwares of onThis) {
                const before = firmwares.get(previous);
                if (!before) {
                    continue;
                }
                const count = logs.length;
                for (const [id, us] of firmwares.get(fw)) {
                    const prevUs = before.get(id);
                    if (prevUs) {
                        logs.push(Math.log(prevUs / us));
                    }
                }
                models += logs.length > count ? 1 : 0;
            }
            const change = logs.length ? Math.exp(logs.reduce((a, b) => a + b, 0) / logs.length) : undefined;
            if (change) {
                index *= change;
            }
            return { fw, previous, change: change && round(change, 5), index: round(index, 5), models, tests: logs.length };
        })
    };
}

//last in the file, so every module-level constant above is initialized before the CLI runs
if (require.main === module) {
    const [command] = process.argv.slice(2);
    const argv = yargs(process.argv.slice(3))
        .option('data-dir', { type: 'string', default: 'results', description: 'Folder with runs/ and catalog/ (a bsbench-results checkout, or your local ./results)' })
        .option('out-dir', { type: 'string', default: 'docs/static/data', description: '(publish) where the website data goes' })
        .option('closed-years', { type: 'boolean', description: '(cache) write caches for finished years that don\'t have one yet' })
        .option('all', { type: 'boolean', description: '(cache) rebuild every finished year\'s cache from raw runs' })
        .option('year', { type: 'number', description: '(cache) rebuild one year\'s cache' })
        .option('cache-dir', { type: 'string', description: 'Where finished years\' rollup caches are kept. Defaults to <data-dir>/rollups' })
        .argv as any;
    const dataDir = path.resolve(argv['data-dir']);
    const cacheDir = argv['cache-dir'] ? path.resolve(argv['cache-dir']) : defaultCacheDir(dataDir);
    if (command === 'cache') {
        const store = new DataStore(dataDir).load({ headersOnly: true });
        const written = updateYearCaches(store, argv.year ?? (argv.all ? 'all' : 'missing'), undefined, cacheDir);
        console.log(written.length ? `Wrote rollup cache for ${written.join(', ')}` : 'No rollup caches needed updating');
    } else if (command === 'years-needed') {
        //for CI's partial checkout: the raw years a build needs (the current year, plus finished years with no cache)
        const year = new Date().getUTCFullYear();
        const cached = new Set(getCachedYears(cacheDir));
        const years = (argv._ as Array<string | number>).map(Number).filter(y => y === year || (y < year && !cached.has(y)));
        console.log([...new Set([year, ...years])].sort().join(' '));
    } else if (command === 'publish') {
        publishSiteData({ dataDir: dataDir, outDir: path.resolve(argv['out-dir']), cacheDir: cacheDir });
    } else {
        console.error('Usage: rollup.ts <cache|publish|years-needed> [options]');
        process.exit(1);
    }
}
