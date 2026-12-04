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
import { CATEGORIES } from '../results/categories';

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
    synthetic?: boolean;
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
            //made-up preview data (see the synthetic data generator). The site shows a banner when there is any
            synthetic: run.trigger === 'synthetic' || (run.harness as any).synthetic === true || undefined,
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
    //every suite's medians, for the dashboard's comparisons across Roku OS versions
    const allGroups: Array<{ key: string; title: string; tests: Array<{ key: string; name: string }>; variants: Array<{ key: string; name: string }>; groups: SummaryGroup[]; ranking?: Ranking }> = [];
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
        const summaryGroups: SummaryGroup[] = [...groups.values()].map(g => {
            const sorted = [...g.values].sort((a, b) => a - b);
            return [g.s.test, g.s.variant, g.s.thread, g.s.runtime, g.s.model, g.fw, round(quantile(sorted, 0.5)), round(quantile(sorted, 0.25)), round(quantile(sorted, 0.75)), sorted.length, round(median(g.cvs), 3), g.lastAt, [...g.units].sort()];
        });
        const suite = definition?.suite;
        const title = suite?.title ?? suite?.name ?? key;
        const tests = (suite?.tests ?? []).map(t => ({ key: t.key, name: t.name }));
        const variants = (suite?.variants ?? []).map(v => ({ key: v.key, name: v.name }));
        allGroups.push({ key, title, tests, variants, groups: summaryGroups });
        write(`suites/${fileKey}/summary.json`, {
            schemaVersion: SITE_DATA_SCHEMA_VERSION,
            key: key,
            name: suite?.name ?? key,
            title: title,
            question: suite?.question,
            category: suite?.category,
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
            tests: (suite?.tests ?? []).map(t => ({ key: t.key, name: t.name, description: t.description, code: t.code, aliases: t.aliases })),
            variants: (suite?.variants ?? []).map(v => ({ key: v.key, name: v.name })),
            years: yearsWithData.map(r => r.year),
            //[test, variant, thread, runtime, model, firmware, median, p25, p75, count, medianCv, lastAtEpoch, units]
            groups: summaryGroups,
            errors: errors.slice(-50)
        });
        const lastAt = Math.max(0, ...summaryGroups.map(g => g[11] as number));
        const ranking = computeRanking(summaryGroups, tests, variants);
        allGroups[allGroups.length - 1].ranking = ranking;
        suiteIndex.push({
            key: key,
            file: fileKey,
            name: suite?.name ?? key,
            title: title,
            question: suite?.question,
            featured: suite?.featured,
            category: suite?.category,
            description: suite?.description,
            hasArticle: !!suite?.article,
            ranking: ranking,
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
    suiteIndex.sort((a, b) => a.title.localeCompare(b.title));

    const modelList = [...models.values()].map(m => ({ ...m, firmwares: [...m.firmwares.values()].sort(compareFirmware) })).sort((a, b) => a.modelNumber.localeCompare(b.modelNumber));
    write('overview.json', {
        schemaVersion: SITE_DATA_SCHEMA_VERSION,
        //per device, for the devices page
        speedIndex: computeSpeedIndex(rollups, currentYear, dailyYears),
        osChanges: computeOsChanges(allGroups, modelList),
        //platform-wide, for the dashboard
        platformOsChanges: computePlatformOsChanges(allGroups)
    });

    const allRuns = rollups.flatMap(r => r.runs);
    write('index.json', {
        schemaVersion: SITE_DATA_SCHEMA_VERSION,
        generatedAt: new Date().toISOString(),
        years: years,
        runCount: allRuns.length,
        syntheticRunCount: allRuns.filter(r => r.synthetic).length,
        lastRunAt: allRuns.length ? allRuns[allRuns.length - 1].startedAt : undefined,
        models: modelList,
        units: unitList,
        categories: CATEGORIES.map(c => ({ ...c, suiteCount: suiteIndex.filter(x => x.category === c.key && !x.retired).length })),
        suites: suiteIndex,
        problems: store.problems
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
    /**
     * How this test changed on the most recent Roku OS update, across the platform: geometric mean of (previous / latest)
     * time per op over the models that have both. 1.2 means 20% faster. `consistent` is false when models disagree
     */
    osChange?: { change: number; models: number; consistent: boolean };
}

export interface Ranking {
    thread: string;
    variant: string;
    modelCount: number;
    tests: RankedTest[];
}

/** changes smaller than this are treated as noise */
export const OS_CHANGE_THRESHOLD = 0.05;

/**
 * The platform-wide answer to "which way is fastest": every approach in the suite, ranked across all hardware.
 *
 * App developers ship to every Roku device at once, so a single device's numbers aren't the answer. For each hardware model,
 * on its latest Roku OS, every test is compared to the fastest test on that model; a test's `relative` is the geometric mean
 * of that across models. Uses the main thread (or the suite's first thread) and the first variant.
 */
export function computeRanking(groups: SummaryGroup[], tests: Array<{ key: string; name: string }>, variants: Array<{ key: string }>): Ranking | undefined {
    const bs = groups.filter(g => g[3] === 'brightscript' && g[6] > 0);
    if (bs.length === 0) {
        return undefined;
    }
    const threads = [...new Set(bs.map(g => g[2]))];
    const thread = threads.includes('main') ? 'main' : threads[0];
    const variant = variants.map(v => v.key).find(v => bs.some(g => g[1] === v && g[2] === thread)) ?? bs.find(g => g[2] === thread)[1];
    const selected = bs.filter(g => g[2] === thread && g[1] === variant);
    const models = [...new Set(selected.map(g => g[4]))].sort();

    const perTest = new Map<string, { ratios: number[]; us: number[]; fastestOn: number; changes: number[] }>();
    for (const model of models) {
        const modelGroups = selected.filter(g => g[4] === model);
        const firmwares = [...new Set(modelGroups.map(g => g[5]))].sort(compareFirmwareFull);
        const latest = modelGroups.filter(g => g[5] === firmwares[firmwares.length - 1]);
        const previous = firmwares.length > 1 ? modelGroups.filter(g => g[5] === firmwares[firmwares.length - 2]) : [];
        const fastest = Math.min(...latest.map(g => g[6]));
        for (const g of latest) {
            const entry = perTest.get(g[0]) ?? { ratios: [], us: [], fastestOn: 0, changes: [] };
            entry.ratios.push(g[6] / fastest);
            entry.us.push(g[6]);
            if (g[6] === fastest) {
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
    const ranked: RankedTest[] = [...perTest.entries()].map(([test, e]) => {
        const change = geomean(e.changes);
        return {
            test,
            name: name(test),
            relative: round(geomean(e.ratios), 4),
            us: round(geomean(e.us), 4),
            fastestOn: e.fastestOn,
            osChange: e.changes.length ? {
                change: round(change, 4),
                models: e.changes.length,
                //every model moved the same way (or stayed flat)
                consistent: e.changes.every(c => Math.abs(Math.log(c)) < Math.log(1 + OS_CHANGE_THRESHOLD) || Math.sign(Math.log(c)) === Math.sign(Math.log(change)))
            } : undefined
        };
    });
    //models can disagree on the winner, so re-normalize so the best overall is exactly 1
    const best = Math.min(...ranked.map(t => t.relative));
    for (const t of ranked) {
        t.relative = round(t.relative / best, 4);
    }
    ranked.sort((a, b) => a.relative - b.relative);
    return { thread, variant, modelCount: models.length, tests: ranked };
}

/**
 * The tests that changed the most on the latest Roku OS update, platform-wide: same direction on every model that has
 * before-and-after data, by more than `minChange`
 */
export function computePlatformOsChanges(suites: Array<{ key: string; title: string; ranking?: Ranking }>, minChange = OS_CHANGE_THRESHOLD, limit = 6) {
    const changes = [];
    for (const suite of suites) {
        for (const t of suite.ranking?.tests ?? []) {
            if (t.osChange?.consistent && Math.abs(Math.log(t.osChange.change)) >= Math.log(1 + minChange)) {
                changes.push({ suite: suite.key, suiteTitle: suite.title, test: t.test, testName: t.name, change: t.osChange.change, models: t.osChange.models });
            }
        }
    }
    const comparedCount = suites.reduce((sum, s) => sum + (s.ranking?.tests.filter(t => t.osChange).length ?? 0), 0);
    return {
        comparedCount,
        changedCount: changes.length,
        faster: changes.filter(c => c.change > 1).sort((a, b) => b.change - a.change).slice(0, limit),
        slower: changes.filter(c => c.change < 1).sort((a, b) => a.change - b.change).slice(0, limit)
    };
}

/**
 * A single "how fast is BrightScript on this device" number per run, for the dashboard's headline chart.
 *
 * For each device unit, every series (test, variant, thread) is compared to its own median on the unit's first Roku OS
 * build. A run's index is the geometric mean of those ratios across everything it ran: 1.05 means 5% faster than the
 * unit's first OS build, on average. Older years are reduced to weekly medians, like the trend files.
 */
export function computeSpeedIndex(rollups: YearRollup[], currentYear: number, dailyYears: number) {
    interface Obs { at: number; us: number; fw: string; year: number }
    const seriesByUnit = new Map<string, Map<string, Obs[]>>();
    const modelByUnit = new Map<string, string>();
    for (const rollup of rollups) {
        for (const suite of rollup.suites.values()) {
            for (const s of suite.series) {
                modelByUnit.set(s.unit, s.model);
                const unitSeries = seriesByUnit.get(s.unit) ?? new Map<string, Obs[]>();
                const id = [suite.key, s.test, s.variant, s.thread, s.runtime].join('\u0000');
                const list = unitSeries.get(id) ?? [];
                for (const p of s.points) {
                    if (p[1] > 0) {
                        list.push({ at: p[0], us: p[1], fw: suite.firmwares[p[3]], year: rollup.year });
                    }
                }
                unitSeries.set(id, list);
                seriesByUnit.set(s.unit, unitSeries);
            }
        }
    }
    const result = [];
    for (const [unit, seriesMap] of seriesByUnit) {
        const allFirmwares = [...new Set([...seriesMap.values()].flatMap(list => list.map(o => o.fw)))].sort(compareFirmwareFull);
        const baseFw = allFirmwares[0];
        //per run: sum of log(reference / value), and how many series it covered
        const runs = new Map<number, { logSum: number; count: number; fw: string; year: number }>();
        for (const list of seriesMap.values()) {
            const baseline = median(list.filter(o => o.fw === baseFw).map(o => o.us));
            if (!baseline) {
                continue;
            }
            for (const o of list) {
                const run = runs.get(o.at) ?? { logSum: 0, count: 0, fw: o.fw, year: o.year };
                run.logSum += Math.log(baseline / o.us);
                run.count++;
                runs.set(o.at, run);
            }
        }
        const firmwares: string[] = [];
        const daily = [...runs.entries()].sort((a, b) => a[0] - b[0]).map(([at, r]) => ({ at, value: Math.exp(r.logSum / r.count), fw: r.fw, year: r.year, count: r.count }));
        const points: Array<[number, number, number, number]> = [];
        //older years: one point per week (median), like the trend files
        const weekly = new Map<number, typeof daily>();
        for (const d of daily) {
            if (d.year < currentYear - dailyYears) {
                const date = new Date(d.at * 1000);
                const weekStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - ((date.getUTCDay() + 6) % 7)) / 1000;
                weekly.set(weekStart, [...(weekly.get(weekStart) ?? []), d]);
            } else {
                points.push([d.at, round(d.value, 5), indexOf(firmwares, d.fw), d.count]);
            }
        }
        const weeklyPoints = [...weekly.entries()].map(([at, list]) => [at, round(median(list.map(x => x.value)), 5), indexOf(firmwares, list[list.length - 1].fw), Math.round(median(list.map(x => x.count)))] as [number, number, number, number]);
        result.push({
            unit,
            model: modelByUnit.get(unit),
            baseFirmware: baseFw,
            firmwares,
            //[epochSeconds, index, firmwareIndex, seriesCount]
            points: [...weeklyPoints, ...points].sort((a, b) => a[0] - b[0])
        });
    }
    return result.sort((a, b) => a.unit.localeCompare(b.unit));
}

/**
 * For each hardware model with more than one Roku OS build: how its latest build compares to the one before, overall
 * and per test. `change` is previous / latest time per op, so 1.2 means 20% faster on the latest build
 */
export function computeOsChanges(
    suites: Array<{ key: string; title: string; tests: Array<{ key: string; name: string }>; variants: Array<{ key: string; name: string }>; groups: SummaryGroup[] }>,
    models: Array<{ modelNumber: string; firmwares: Array<{ full: string }> }>,
    minChange = 0.03,
    limit = 8
) {
    const result = [];
    for (const model of models) {
        if (model.firmwares.length < 2) {
            continue;
        }
        const to = model.firmwares[model.firmwares.length - 1].full;
        const from = model.firmwares[model.firmwares.length - 2].full;
        const changes = [];
        for (const suite of suites) {
            const byId = new Map<string, { from?: SummaryGroup; to?: SummaryGroup }>();
            for (const g of suite.groups) {
                if (g[4] !== model.modelNumber || (g[5] !== from && g[5] !== to)) {
                    continue;
                }
                const id = [g[0], g[1], g[2], g[3]].join('\u0000');
                const pair = byId.get(id) ?? {};
                pair[g[5] === from ? 'from' : 'to'] = g;
                byId.set(id, pair);
            }
            for (const pair of byId.values()) {
                if (pair.from?.[6] > 0 && pair.to?.[6] > 0) {
                    const g = pair.to;
                    changes.push({
                        suite: suite.key,
                        suiteTitle: suite.title,
                        test: g[0],
                        testName: suite.tests.find(t => t.key === g[0])?.name ?? g[0],
                        variant: g[1],
                        variantName: suite.variants.find(v => v.key === g[1])?.name?.trim() || undefined,
                        thread: g[2],
                        runtime: g[3],
                        change: round(pair.from[6] / pair.to[6], 4),
                        us: g[6]
                    });
                }
            }
        }
        if (changes.length === 0) {
            continue;
        }
        const overall = Math.exp(changes.reduce((sum, c) => sum + Math.log(c.change), 0) / changes.length);
        //one row per test in the lists: the same test on three threads usually moves together
        const unique = (list: typeof changes) => {
            const seen = new Set<string>();
            return list.filter(c => {
                const id = [c.suite, c.test, c.variant, c.runtime].join(' ');
                return !seen.has(id) && !!seen.add(id);
            });
        };
        const sorted = [...changes].sort((a, b) => b.change - a.change);
        result.push({
            model: model.modelNumber,
            from,
            to,
            comparedCount: changes.length,
            overall: round(overall, 4),
            fasterCount: changes.filter(c => c.change >= 1 + minChange).length,
            slowerCount: changes.filter(c => c.change <= 1 / (1 + minChange)).length,
            faster: unique(sorted.filter(c => c.change >= 1 + minChange)).slice(0, limit),
            slower: unique([...sorted].reverse().filter(c => c.change <= 1 / (1 + minChange))).slice(0, limit)
        });
    }
    return result;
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
