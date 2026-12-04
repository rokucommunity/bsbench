#!/usr/bin/env node
/**
 * Merge freshly produced results (from `npm run benchmark` / CI artifacts) into a data folder (the `data` branch checkout).
 *
 *   npm run data:ingest -- --data-dir ../data-branch --from ./results-artifacts [--policy always|changed]
 *
 * - Validates every incoming run and catalog with the same readers the website uses.
 * - Never overwrites an existing file.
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
    log?: (...args: any[]) => void;
}

export function ingest(options: IngestOptions) {
    const log = options.log ?? console.log;
    const store = new DataStore(options.dataDir).load();
    const summary = { added: [] as string[], skipped: [] as string[], catalogs: [] as string[], warnings: [] as string[] };

    for (const fromDir of options.from) {
        for (const file of walk(fromDir)) {
            const json = JSON.parse(fs.readFileSync(file).toString());
            if (json?.kind === 'bsbench-catalog') {
                const catalog = readCatalog(json);
                const dest = path.join(options.dataDir, 'catalog', `${catalog.hash}.json`);
                if (!fs.existsSync(dest)) {
                    writeFile(dest, fs.readFileSync(file).toString());
                    summary.catalogs.push(catalog.hash);
                    store.catalogs.set(catalog.hash, catalog);
                }
            } else if (json?.kind === 'bsbench-run') {
                const run = readRun(json);
                //made-up preview data (scripts/dev/make-synthetic-data.js) must never reach the real results
                if (run.trigger === 'synthetic' || (run.harness as any).synthetic) {
                    summary.skipped.push(`${path.basename(file)} (synthetic preview data, never stored)`);
                    continue;
                }
                const dest = path.join(options.dataDir, getRunFilePath(run));
                if (fs.existsSync(dest)) {
                    summary.skipped.push(`${path.basename(dest)} (already exists)`);
                    continue;
                }
                const duplicateOf = options.policy === 'changed' ? findEquivalentRun(store, run, options.heartbeatDays ?? 7) : undefined;
                if (duplicateOf) {
                    summary.skipped.push(`${path.basename(dest)} (nothing changed since ${duplicateOf})`);
                    continue;
                }
                writeFile(dest, fs.readFileSync(file).toString());
                summary.added.push(path.relative(options.dataDir, dest).replace(/\\/g, '/'));
                store.runs.push({ run, file: dest });
            }
        }
    }

    summary.warnings.push(...findOrphanedKeys(new DataStore(options.dataDir).load()));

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
 * Find suite/test keys that have stored results but no longer exist in the newest catalog and aren't aliased.
 * This is how an accidental rename shows up: the old key's history would be orphaned.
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
    for (const { run } of store.runs) {
        for (const result of run.results) {
            const suiteKey = store.canonicalSuiteKey(result.suite);
            const key = `${suiteKey}/${store.canonicalTestKey(suiteKey, result.test)}`;
            if (!liveTests.has(key)) {
                orphaned.add(key);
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
        .argv;
    ingest({
        dataDir: path.resolve(argv['data-dir']),
        from: (argv.from as string[]).map(x => path.resolve(x)),
        policy: argv.policy,
        heartbeatDays: argv['heartbeat-days']
    });
}
