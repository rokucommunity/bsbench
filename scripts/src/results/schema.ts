/**
 * The on-disk formats for bsbench results.
 *
 * Compatibility rules (see docs/results-format.md):
 *  - Raw run files and catalogs are append-only. Once written they are never rewritten.
 *  - Additive changes (new optional fields) do NOT bump `schemaVersion`. Readers must ignore unknown fields
 *    and tolerate missing optional ones.
 *  - Breaking changes bump `schemaVersion` and add an entry to `runMigrations`, which upgrades old files
 *    in memory when they are read. A frozen fixture of every historical version lives in `fixtures/` and is
 *    covered by tests, so an old file that stops parsing fails CI.
 */
import * as crypto from 'crypto';

export const CURRENT_RUN_SCHEMA_VERSION = 1;
export const CURRENT_CATALOG_SCHEMA_VERSION = 1;

/**
 * Bump this whenever a harness change makes new numbers incomparable with old ones
 * (e.g. a different timer, a different loop wrapper, a different calibration target).
 * The website draws a discontinuity marker wherever this changes.
 */
export const MEASUREMENT_VERSION = 1;

export type Runtime = 'brightscript' | 'hermes' | (string & {});

export interface RunFile {
    kind: 'bsbench-run';
    schemaVersion: number;
    runId: string;
    /**
     * complete: the device reported `bsbench:done`.
     * partial: we stopped early (timeout, crash, ctrl+c). Results that did arrive are still valid.
     */
    status: 'complete' | 'partial';
    startedAt: string;
    finishedAt: string;
    /** What started this run, e.g. `nightly`, `manual`, `pr` */
    trigger: string;
    harness: {
        /** git commit of bsbench that produced this run */
        commit?: string;
        /** true if the working tree had uncommitted changes */
        dirty?: boolean;
        measurementVersion: number;
        bsbenchVersion?: string;
        brighterscriptVersion?: string;
        nodeVersion?: string;
        /**
         * How many times the app was launched. Long runs are relaunched between suites on purpose (`--relaunch-minutes`);
         * a hang also relaunches, and is recorded in `errors`
         */
        attempts?: number;
        /** CLI filters used. A filtered run only contains some suites */
        options?: { only?: string[]; threads?: string[] };
    };
    device: DeviceInfo;
    firmware: FirmwareInfo;
    runtimes: {
        brightscript?: { debuggerVersion?: string };
        hermes?: { bytecodeVersion?: string };
        [runtime: string]: Record<string, any> | undefined;
    };
    /** Hash of the catalog (benchmark source code) this run was built from. See `catalog/<hash>.json` */
    catalogHash: string;
    /**
     * Snapshot of the benchmark names and code hashes for the suites in this run, so a run file is readable on
     * its own even if the catalog is missing. The full source code lives in the catalog.
     */
    benchmarks: Array<{
        suite: string;
        name: string;
        runtime?: Runtime;
        tests: Array<{ key: string; name: string; codeHash: string }>;
        variants: Array<{ key: string; name: string }>;
    }>;
    results: RunResult[];
    errors: RunError[];
}

export interface RunResult {
    /** suite key (stable, kebab-case) */
    suite: string;
    /** test key (stable, kebab-case, unique within the suite) */
    test: string;
    /** variant key, e.g. `value=1`. Empty string when the suite has no variants */
    variant: string;
    /** `main`, `render`, `task`, ... */
    thread: string;
    /** defaults to `brightscript` when absent */
    runtime?: Runtime;
    /** Mean of the per-sample µs/op. Derivable from `samples`, stored for convenience */
    usPerOp: number;
    /**
     * Raw samples as `[iterations, elapsedMicroseconds]`. This is the source of truth. More values may be appended to
     * each sample later, so readers must use the first two by position and ignore the rest
     */
    samples: Array<[number, number]>;
}

export interface RunError {
    suite?: string;
    test?: string;
    variant?: string;
    thread?: string;
    message: string;
}

export interface DeviceInfo {
    /**
     * Stable identifier for this device slot. In CI this is the runner's hardware label. Defaults to the
     * lowercased model number. Two physical devices of the same model need distinct keys.
     */
    key: string;
    modelNumber: string;
    modelName?: string;
    friendlyModelName?: string;
    isTv?: boolean;
    isStick?: boolean;
    uiResolution?: string;
    /**
     * Short one-way hash of the device's UDN, so physically different units can be told apart
     * without publishing serial numbers or device ids.
     */
    fingerprint?: string;
}

export interface FirmwareInfo {
    /** e.g. `16.1.4` */
    version: string;
    /** e.g. `1210` */
    build: string;
    /** e.g. `G6H.14E01210A` */
    buildNumber?: string;
    /** Only recorded when it differs from `version` */
    uiVersion?: string;
}

export interface Catalog {
    kind: 'bsbench-catalog';
    schemaVersion: number;
    /** content hash of everything except this field */
    hash: string;
    suites: CatalogSuite[];
}

export interface CatalogSuite {
    key: string;
    name: string;
    /** display title from `@suite({ title })`. Falls back to `name` */
    title?: string;
    /** one of the keys in categories.ts */
    category?: string;
    /** the developer question this suite answers, from `@suite({ question })` */
    question?: string;
    /** markdown from the comment block above the suite */
    article?: string;
    /** Former keys for this suite. Results stored under these keys are shown under this suite */
    aliases: string[];
    description?: string;
    runtime: Runtime;
    /** path of the source file, relative to the repo root */
    file: string;
    threads: string[];
    componentExtends?: string;
    depth?: number;
    setupCode?: string;
    teardownCode?: string;
    /** the suite's other functions (ones the tests call), in full. Part of every test's `codeHash` */
    helperCode?: string;
    variants: Array<{ key: string; name: string; values: Record<string, string> }>;
    tests: CatalogTest[];
}

export interface CatalogTest {
    key: string;
    name: string;
    aliases: string[];
    description?: string;
    /**
     * From `@test({ baseline: true })`: a reference point (e.g. the same work without a function call), not one of the
     * approaches being compared. The site shows it but leaves it out of the ranking
     */
    baseline?: boolean;
    /**
     * From `@test({ common: true })`: the way most people write this today. The site's "Quick wins" compare it with the
     * fastest approach in the suite
     */
    common?: boolean;
    /**
     * From `@test({ case, approach })`: the scenario held equal ("2 elements") and the way of doing it ("push").
     * Approaches are compared within each case, then scored across cases
     */
    case?: string;
    approach?: string;
    /**
     * From `@test({ snippet })`: the one line of code shown for this test on the website's cards. Defaults to the first
     * meaningful line of the test body
     */
    snippet?: string;
    /**
     * From `@test({ threads: [...] })`: the threads this test runs on, when it's limited to fewer than its suite's
     * (e.g. objects that can't be created on the render thread). Absent means every thread the suite runs on
     */
    threads?: string[];
    code: string;
    /**
     * Hash of everything that affects what is timed (setup + code + teardown + component config).
     * When this changes for a key, old and new numbers measure different code.
     */
    codeHash: string;
}

/**
 * Convert a display name into a stable, URL-safe key.
 * `IsNumber` -> `is-number`, `roUtils.isNumber (lazy m.roUtils)` -> `ro-utils-is-number-lazy-m-ro-utils`
 */
export function toKey(name: string): string {
    return (name ?? '')
        .trim()
        //split camelCase and PascalCase boundaries
        .replace(/([a-z])([A-Z])/g, '$1-$2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export function hash(text: string, length = 12) {
    return crypto.createHash('sha256').update(text).digest('hex').substring(0, length);
}

/**
 * Normalize source code so formatting-only edits (indentation, blank lines) don't register as code changes
 */
export function normalizeCode(code: string | undefined) {
    return (code ?? '')
        .split(/\r?\n/)
        .map(x => x.trim())
        .filter(x => x.length > 0)
        .join('\n');
}

export function computeCatalogHash(catalog: Omit<Catalog, 'hash'> & { hash?: string }) {
    const { hash: _ignored, ...rest } = catalog;
    return hash(JSON.stringify(rest), 16);
}

/**
 * Parse a firmware into its numeric parts for sorting. `16.1.4` build `1210` -> [16, 1, 4, 1210]
 */
export function parseFirmware(firmware: Pick<FirmwareInfo, 'version' | 'build'>) {
    const parts = (firmware?.version ?? '').split('.').map(x => parseInt(x, 10));
    const [major = 0, minor = 0, patch = 0] = parts.map(x => isNaN(x) ? 0 : x);
    const build = parseInt(firmware?.build ?? '', 10);
    return {
        major,
        minor,
        patch,
        build: isNaN(build) ? 0 : build,
        /** `16.1.4.1210` */
        full: `${firmware?.version ?? '0'}${firmware?.build ? '.' + firmware.build : ''}`
    };
}

export function compareFirmware(a: Pick<FirmwareInfo, 'version' | 'build'>, b: Pick<FirmwareInfo, 'version' | 'build'>) {
    const pa = parseFirmware(a);
    const pb = parseFirmware(b);
    return pa.major - pb.major || pa.minor - pb.minor || pa.patch - pb.patch || pa.build - pb.build;
}

/**
 * Upgrade functions keyed by the version they upgrade FROM. `runMigrations[1]` turns a v1 file into v2, etc.
 * Never edit an existing migration; add a new one.
 */
const runMigrations: Record<number, (run: any) => any> = {
    //example for the future:
    //1: (run) => ({ ...run, schemaVersion: 2, results: run.results.map(r => ({ ...r, newField: ... })) })
};

const catalogMigrations: Record<number, (catalog: any) => any> = {};

/**
 * Read a run file of any supported schema version and return it in the current shape.
 * Throws for files that are not bsbench runs or are from a NEWER schema than this code understands.
 */
export function readRun(json: any): RunFile {
    if (json?.kind !== 'bsbench-run') {
        throw new Error(`Not a bsbench run file (kind=${json?.kind})`);
    }
    let run = json;
    let version = run.schemaVersion;
    if (typeof version !== 'number' || version < 1) {
        throw new Error(`Invalid schemaVersion: ${version}`);
    }
    if (version > CURRENT_RUN_SCHEMA_VERSION) {
        throw new Error(`Run file uses schemaVersion ${version}, but this reader only understands up to ${CURRENT_RUN_SCHEMA_VERSION}. Update bsbench.`);
    }
    while (version < CURRENT_RUN_SCHEMA_VERSION) {
        run = runMigrations[version](run);
        version = run.schemaVersion;
    }
    //fill defaults for optional fields so consumers don't need to null-check
    return {
        ...run,
        status: run.status ?? 'complete',
        trigger: run.trigger ?? 'manual',
        harness: { measurementVersion: 1, ...run.harness },
        runtimes: run.runtimes ?? {},
        benchmarks: run.benchmarks ?? [],
        errors: run.errors ?? [],
        results: (run.results ?? []).map((r: RunResult) => ({
            ...r,
            variant: r.variant ?? '',
            runtime: r.runtime ?? 'brightscript'
        }))
    };
}

export function readCatalog(json: any): Catalog {
    if (json?.kind !== 'bsbench-catalog') {
        throw new Error(`Not a bsbench catalog file (kind=${json?.kind})`);
    }
    let catalog = json;
    let version = catalog.schemaVersion;
    if (version > CURRENT_CATALOG_SCHEMA_VERSION) {
        throw new Error(`Catalog uses schemaVersion ${version}, but this reader only understands up to ${CURRENT_CATALOG_SCHEMA_VERSION}. Update bsbench.`);
    }
    while (version < CURRENT_CATALOG_SCHEMA_VERSION) {
        catalog = catalogMigrations[version](catalog);
        version = catalog.schemaVersion;
    }
    return {
        ...catalog,
        suites: (catalog.suites ?? []).map((s: CatalogSuite) => ({
            ...s,
            aliases: s.aliases ?? [],
            runtime: s.runtime ?? 'brightscript',
            variants: s.variants ?? [],
            tests: (s.tests ?? []).map(t => ({ ...t, aliases: t.aliases ?? [] }))
        }))
    };
}

/**
 * Mean of the per-sample microseconds-per-operation
 */
export function samplesToUsPerOp(samples: Array<[number, number]>) {
    const values = samples.filter(([iterations]) => iterations > 0).map(([iterations, elapsed]) => elapsed / iterations);
    if (values.length === 0) {
        return 0;
    }
    return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Build a run file path: `runs/2026/12/03/4850x_1a2b3c4d.json`. One folder per day, so a night's runs from every
 * device sit together
 */
export function getRunFilePath(run: Pick<RunFile, 'startedAt' | 'device' | 'runId'>) {
    const [year, month, day] = run.startedAt.substring(0, 10).split('-');
    return `runs/${year}/${month}/${day}/${toKey(run.device.key)}_${run.runId.substring(0, 8)}.json`;
}
