#!/usr/bin/env node
/**
 * Merge freshly produced results (from `npm run benchmark` / CI artifacts) into a data folder (the `data` branch checkout).
 *
 *   npm run data:ingest -- --data-dir ../data-branch --from ./results-artifacts [--policy always|changed]
 *
 * - Validates every incoming run and catalog with the same readers the website uses.
 * - Never overwrites an existing file.
 * - Keeps one run per hardware model, Roku OS build and day (see `getDuplicateKey`). Every device in the pool runs each
 *   night, but several units of one model on the same Roku OS build measure the same thing, so only the first is stored.
 * - Warns when benchmark keys disappear without an alias (likely an accidental rename that would orphan history).
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yargs from 'yargs';
import { DataStore } from './DataStore';
import { getRunFilePath, readCatalog, readRun, RunFile } from '../results/schema';

export interface IngestOptions {
    dataDir: string;
    from: string[];
    /**
     * always: store every run.
     * changed: skip a run when the same device already has a run with the same firmware, catalog, and harness
     * commit within the last `heartbeatDays` days.
     */
    policy?: 'always' | 'changed';
    heartbeatDays?: number;
    /** Store every run, even when one for the same model, Roku OS build and day is already stored */
    keepDuplicates?: boolean;
    log?: (...args: any[]) => void;
}

export function ingest(options: IngestOptions) {
    const log = options.log ?? console.log;
    //headers are enough for every check here, and keep memory flat however many runs are stored
    const store = new DataStore(options.dataDir).load({ headersOnly: true });
    const summary = { added: [] as string[], skipped: [] as string[], catalogs: [] as string[], warnings: [] as string[] };

    const incoming: Array<{ run: RunFile; source: string }> = [];
    for (const fromDir of options.from) {
        for (const file of walk(fromDir)) {
            let json: any;
            try {
                json = JSON.parse(fs.readFileSync(file).toString());
            } catch (e) {
                //one truncated file shouldn't stop the rest of the night's results from being stored
                summary.warnings.push(`${file} is not valid JSON, skipped: ${(e as Error).message}`);
                continue;
            }
            if (json?.kind === 'bsbench-catalog') {
                const catalog = readCatalog(json);
                const dest = path.join(options.dataDir, 'catalog', `${catalog.hash}.json`);
                if (!fs.existsSync(dest)) {
                    writeFile(dest, fs.readFileSync(file).toString());
                    summary.catalogs.push(catalog.hash);
                    store.catalogs.set(catalog.hash, catalog);
                }
            } else if (json?.kind === 'bsbench-run') {
                try {
                    incoming.push({ run: readRun(json), source: file });
                } catch (e) {
                    summary.warnings.push(`${file} is not a readable run, skipped: ${(e as Error).message}`);
                }
            }
        }
    }

    //when several units ran the same thing, the one stored is the best: complete over partial, then the first to finish
    incoming.sort((a, b) => {
        return (a.run.status === 'complete' ? 0 : 1) - (b.run.status === 'complete' ? 0 : 1) ||
            a.run.finishedAt.localeCompare(b.run.finishedAt);
    });
    const storedByKey = new Map(store.runs.map(x => [getDuplicateKey(x.run), x.file]));
    for (const { run, source } of incoming) {
        //made-up preview data (scripts/dev/make-synthetic-data.js) must never reach the real results
        if (run.trigger === 'synthetic' || (run.harness as any).synthetic) {
            summary.skipped.push(`${path.basename(source)} (synthetic preview data, never stored)`);
            continue;
        }
        const relative = getRunFilePath(run);
        const dest = path.join(options.dataDir, relative);
        if (fs.existsSync(dest)) {
            summary.skipped.push(`${relative} (already exists)`);
            continue;
        }
        const sameAs = options.keepDuplicates ? undefined : storedByKey.get(getDuplicateKey(run));
        if (sameAs) {
            summary.skipped.push(`${relative} (same model, Roku OS build and day as ${sameAs})`);
            continue;
        }
        const duplicateOf = options.policy === 'changed' ? findEquivalentRun(store, run, options.heartbeatDays ?? 7) : undefined;
        if (duplicateOf) {
            summary.skipped.push(`${relative} (nothing changed since ${duplicateOf})`);
            continue;
        }
        writeFile(dest, fs.readFileSync(source).toString());
        summary.added.push(relative);
        store.runs.push({ run: { ...run, results: [], benchmarks: [] }, file: relative, headerOnly: true });
        storedByKey.set(getDuplicateKey(run), relative);
    }

    summary.warnings.push(...findOrphanedKeys(store));

    log(`Added ${summary.added.length} run(s), ${summary.catalogs.length} catalog(s). Skipped ${summary.skipped.length}.`);
    for (const x of summary.added) {
        log(`  + ${x}`);
    }
    for (const x of summary.skipped) {
        log(`  - ${x}`);
    }
    for (const x of summary.warnings) {
        log(`WARNING: ${x}`);
    }
    return summary;
}

/**
 * Runs with the same key measured the same thing: the same hardware model on the same Roku OS build, the same day (UTC),
 * started the same way, with the same benchmark code and the same filters. Only the first one is stored. A different
 * Roku OS build is a different key, so when units of a model are split across builds, each build is kept
 */
export function getDuplicateKey(run: RunFile) {
    return [
        run.device.modelNumber ?? run.device.key,
        run.firmware.version,
        run.firmware.build,
        run.startedAt.substring(0, 10),
        run.trigger,
        run.catalogHash,
        JSON.stringify(run.harness.options ?? {})
    ].join('\u0000');
}

function findEquivalentRun(store: DataStore, run: RunFile, heartbeatDays: number) {
    const cutoff = new Date(run.startedAt).getTime() - heartbeatDays * 86_400_000;
    return store.runs.find(({ run: other }) => {
        return other.device.key === run.device.key &&
            other.status === 'complete' &&
            other.firmware.version === run.firmware.version &&
            other.firmware.build === run.firmware.build &&
            other.catalogHash === run.catalogHash &&
            other.harness.commit === run.harness.commit &&
            new Date(other.startedAt).getTime() >= cutoff;
    })?.file;
}

/**
 * Find suite/test keys that stored runs were built with but that no longer exist in the newest catalog and aren't
 * aliased. This is how an accidental rename shows up: the old key's history would be orphaned. Reads the catalogs the
 * stored runs reference rather than every run's results, so it's cheap however many runs there are
 */
export function findOrphanedKeys(store: DataStore) {
    const catalogs = store.getCatalogsInOrder().filter(c => store.runs.some(r => r.run.catalogHash === c.hash));
    const newest = catalogs[catalogs.length - 1];
    if (!newest) {
        return [];
    }
    const liveTests = new Set<string>();
    for (const suite of newest.suites) {
        for (const test of suite.tests) {
            liveTests.add(`${suite.key}/${test.key}`);
        }
    }
    const orphaned = new Set<string>();
    for (const catalog of catalogs) {
        for (const suite of catalog.suites) {
            const suiteKey = store.canonicalSuiteKey(suite.key);
            for (const test of suite.tests) {
                const key = `${suiteKey}/${store.canonicalTestKey(suiteKey, test.key)}`;
                if (!liveTests.has(key)) {
                    orphaned.add(key);
                }
            }
        }
    }
    return [...orphaned].sort().map(key => {
        return `"${key}" has stored results but is not in the current benchmarks. If it was renamed, add the old key to ` +
            `@suite({ aliases: [...] }) / @test({ aliases: [...] }) or to aliases.json. If it was deleted on purpose, ignore this.`;
    });
}

function writeFile(dest: string, contents: string) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, contents);
}

function walk(dir: string): string[] {
    if (!fs.existsSync(dir)) {
        return [];
    }
    if (fs.statSync(dir).isFile()) {
        return [dir];
    }
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return walk(fullPath);
        }
        return entry.name.endsWith('.json') ? [fullPath] : [];
    }).sort();
}

if (require.main === module) {
    const argv = yargs
        .option('data-dir', { type: 'string', demandOption: true, description: 'The data folder to merge into (a checkout of bsbench-results)' })
        .option('from', { type: 'array', string: true, demandOption: true, description: 'Folder(s) or file(s) containing new results' })
        .option('policy', { choices: ['always', 'changed'] as const, default: 'always' as const, description: 'Whether to store runs where nothing changed' })
        .option('heartbeat-days', { type: 'number', default: 7, description: 'With --policy changed, still store an unchanged run if the last one is older than this' })
        .option('keep-duplicates', { type: 'boolean', default: false, description: 'Store every run, even when one for the same model, Roku OS build and day is already stored' })
        .argv;
    ingest({
        dataDir: path.resolve(argv['data-dir']),
        from: (argv.from as string[]).map(x => path.resolve(x)),
        policy: argv.policy,
        heartbeatDays: argv['heartbeat-days'],
        keepDuplicates: argv['keep-duplicates']
    });
}
