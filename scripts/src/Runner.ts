import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { TelnetMonitor } from './TelnetMonitor';
import { logger } from './logging';
import { rokuDeploy } from 'roku-deploy';
import { ProgramBuilder, standardizePath as s } from 'brighterscript';
import type { BsBenchOptions } from './Plugin';
import { Catalog, CURRENT_RUN_SCHEMA_VERSION, getRunFilePath, hash, MEASUREMENT_VERSION, readCatalog, RunError, RunFile, RunResult, samplesToUsPerOp, toKey } from './results/schema';

export interface RunnerOptions {
    host: string;
    password: string;
    only?: string[];
    threads?: string[];
    microseconds?: boolean;
    /**
     * Folder to write results into. Uses the same layout as the bsbench-results repo (`runs/` and `catalog/`).
     * Defaults to `./results`
     */
    outDir?: string;
    /** Identifier for this device slot (in CI: the runner's hardware label). Defaults to the model number */
    deviceKey?: string;
    /** What started this run (`nightly`, `manual`, ...). Defaults to `manual` */
    trigger?: string;
    /** Give up if the device prints nothing for this many minutes. Default 10 */
    idleTimeoutMinutes?: number;
    /** Give up after this many minutes total. Default 600 */
    timeoutMinutes?: number;
    /** Don't write a results file */
    noSave?: boolean;
}

export class Runner {
    public constructor(
        public options: RunnerOptions
    ) {
        this.cwd = s`${__dirname}/../../`;
        this.options.outDir = path.resolve(this.cwd, this.options.outDir ?? 'results');

        this.telnetMonitor = new TelnetMonitor({ host: options.host });
        this.telnetMonitor.on('lines', (event) => {
            for (const line of event.lines) {
                this.lastOutputAt = Date.now();
                if (!this.handleEventLine(line)) {
                    process.stdout.write(line.replace(/\r$/, '') + '\n');
                }
            }
        });
    }

    private cwd: string;

    private telnetMonitor: TelnetMonitor;

    private runId = crypto.randomUUID();

    private startedAt: Date;

    private lastOutputAt = Date.now();

    private catalog: Catalog;

    private deviceInfo: Record<string, any>;

    private results: RunResult[] = [];

    private errors: RunError[] = [];

    private isDone = false;

    private finished: () => void;

    /**
     * Run the benchmarks. Resolves with the path of the written results file (or undefined if nothing was saved)
     */
    public async run() {
        this.startedAt = new Date();
        logger.log(`Starting run ${this.runId}`);

        this.deviceInfo = await rokuDeploy.getDeviceInfo({ host: this.options.host, enhance: true }) as any;
        logger.log(`Device: ${this.deviceInfo.modelName} ${this.deviceInfo.modelNumber}, Roku OS ${this.deviceInfo.softwareVersion} build ${this.deviceInfo.softwareBuild}`);

        await this.buildApp();

        await this.telnetMonitor.connect();

        const donePromise = new Promise<void>((resolve) => {
            this.finished = resolve;
        });
        const stopWatchdog = this.startWatchdog();
        const onSigint = () => {
            logger.log('Interrupted. Saving partial results');
            this.finished();
        };
        process.once('SIGINT', onSigint);

        await this.sideload();

        await donePromise;
        stopWatchdog();
        process.off('SIGINT', onSigint);

        if (this.options.noSave) {
            return undefined;
        }
        return this.writeResults();
    }

    /**
     * Parse a `bsbench:<event> <json>` line. Returns true if the line was a bsbench event (and should be hidden from the console)
     */
    private handleEventLine(line: string) {
        const match = /^\s*bsbench:(\w+)\s+(\{.*\})\s*$/.exec(line);
        if (!match) {
            return false;
        }
        const [, eventName, json] = match;
        let data: any;
        try {
            data = JSON.parse(json);
        } catch (e) {
            logger.error(`Failed to parse bsbench:${eventName} line. It may have been truncated:`, line);
            return true;
        }
        //ignore output from a previous run of the app that's still printing
        if (data.runId !== this.runId) {
            return true;
        }
        if (eventName === 'result') {
            const samples = (data.samples ?? []).map((x: number[]) => [Number(x[0]), Number(x[1])] as [number, number]);
            this.results.push({
                suite: data.suite,
                test: data.test,
                variant: data.variant ?? '',
                thread: data.thread,
                runtime: 'brightscript',
                usPerOp: samplesToUsPerOp(samples),
                samples: samples
            });
        } else if (eventName === 'error') {
            const { runId: _, ...error } = data;
            this.errors.push(error);
        } else if (eventName === 'start') {
            logger.log(`Device started run (${data.suiteCount} suites)`);
        } else if (eventName === 'done') {
            this.isDone = true;
            this.finished?.();
        }
        return true;
    }

    private startWatchdog() {
        const idleMs = (this.options.idleTimeoutMinutes ?? 10) * 60_000;
        const totalMs = (this.options.timeoutMinutes ?? 600) * 60_000;
        const handle = setInterval(() => {
            const now = Date.now();
            if (now - this.lastOutputAt > idleMs) {
                logger.error(`No output from the device for ${this.options.idleTimeoutMinutes ?? 10} minutes. The app probably crashed. Saving partial results`);
                this.errors.push({ message: 'run aborted: device stopped producing output' });
                this.finished();
            } else if (now - this.startedAt.getTime() > totalMs) {
                logger.error(`Run exceeded ${this.options.timeoutMinutes ?? 600} minutes. Saving partial results`);
                this.errors.push({ message: 'run aborted: total timeout exceeded' });
                this.finished();
            }
        }, 15_000);
        return () => clearInterval(handle);
    }

    private async buildApp() {
        logger.log('Building app');
        const catalogPath = s`${this.cwd}/out/bsbench-catalog.json`;
        const bsbenchOptions: BsBenchOptions = {
            only: this.options.only,
            threads: this.options.threads,
            microseconds: this.options.microseconds,
            runId: this.runId,
            catalogPath: catalogPath
        };
        const builder = new ProgramBuilder();
        await builder.run({
            project: s`${this.cwd}/bsconfig.json`,
            bsbenchOptions: bsbenchOptions
        } as any);
        const errors = builder.program.diagnostics.getDiagnostics().filter(x => x.severity === 1);
        if (errors.length > 0) {
            throw new Error(`Build failed with ${errors.length} error(s)`);
        }
        this.catalog = readCatalog(JSON.parse(fs.readFileSync(catalogPath).toString()));
        logger.log('App finished building');
    }

    private async sideload() {
        const options = {
            host: this.options.host,
            stagingDir: './dist',
            outDir: './out',
            outFile: 'bsbench.zip',
            cwd: this.cwd,
            password: this.options.password,
            logLevel: logger.logLevel
        };
        logger.log('Closing any existing channel');
        await rokuDeploy.closeChannel(options);

        logger.log('Zipping app');
        await rokuDeploy.zip(options);

        logger.log('Sideloading app');
        await rokuDeploy.sideload(options);
    }

    private getGitInfo() {
        try {
            const commit = execSync('git rev-parse HEAD', { cwd: this.cwd }).toString().trim();
            const dirty = execSync('git status --porcelain', { cwd: this.cwd }).toString().trim().length > 0;
            return { commit, dirty };
        } catch {
            return {};
        }
    }

    private getPackageVersion(name: string) {
        try {
            return JSON.parse(fs.readFileSync(require.resolve(`${name}/package.json`, { paths: [this.cwd] })).toString()).version;
        } catch {
            return undefined;
        }
    }

    private buildRunFile(): RunFile {
        const d = this.deviceInfo;
        const suitesInRun = new Set(this.results.map(x => x.suite));
        const run: RunFile = {
            kind: 'bsbench-run',
            schemaVersion: CURRENT_RUN_SCHEMA_VERSION,
            runId: this.runId,
            status: this.isDone ? 'complete' : 'partial',
            startedAt: this.startedAt.toISOString(),
            finishedAt: new Date().toISOString(),
            trigger: this.options.trigger ?? 'manual',
            harness: {
                ...this.getGitInfo(),
                measurementVersion: MEASUREMENT_VERSION,
                bsbenchVersion: JSON.parse(fs.readFileSync(s`${this.cwd}/package.json`).toString()).version,
                brighterscriptVersion: this.getPackageVersion('brighterscript'),
                nodeVersion: process.version,
                options: {
                    ...(this.options.only?.length ? { only: this.options.only } : {}),
                    ...(this.options.threads?.length ? { threads: this.options.threads } : {})
                }
            },
            device: {
                key: toKey(this.options.deviceKey ?? d.modelNumber ?? 'unknown'),
                modelNumber: d.modelNumber,
                modelName: d.modelName,
                friendlyModelName: d.friendlyModelName,
                isTv: d.isTv,
                isStick: d.isStick,
                uiResolution: d.uiResolution,
                //one-way hash so we can tell physical units apart without publishing identifiers
                fingerprint: d.udn ? hash(`bsbench:${d.udn}`, 10) : undefined
            },
            firmware: {
                version: d.softwareVersion,
                build: d.softwareBuild?.toString(),
                buildNumber: d.buildNumber,
                ...(d.uiSoftwareVersion && d.uiSoftwareVersion !== d.softwareVersion ? { uiVersion: d.uiSoftwareVersion } : {})
            },
            runtimes: {
                brightscript: { debuggerVersion: d.brightscriptDebuggerVersion?.toString() },
                ...(d.hermesBytecodeVersion !== undefined ? { hermes: { bytecodeVersion: d.hermesBytecodeVersion?.toString() } } : {})
            },
            catalogHash: this.catalog.hash,
            benchmarks: this.catalog.suites.filter(x => suitesInRun.has(x.key)).map(suite => ({
                suite: suite.key,
                name: suite.name,
                runtime: suite.runtime,
                tests: suite.tests.map(t => ({ key: t.key, name: t.name, codeHash: t.codeHash })),
                variants: suite.variants.map(v => ({ key: v.key, name: v.name }))
            })),
            results: this.results,
            errors: this.errors
        };
        return run;
    }

    private writeResults() {
        const run = this.buildRunFile();
        const runPath = path.join(this.options.outDir, getRunFilePath(run));
        fs.mkdirSync(path.dirname(runPath), { recursive: true });
        fs.writeFileSync(runPath, stringifyRun(run));

        //catalogs are content-addressed, so identical code across nights is only stored once
        const catalogPath = path.join(this.options.outDir, 'catalog', `${this.catalog.hash}.json`);
        if (!fs.existsSync(catalogPath)) {
            fs.mkdirSync(path.dirname(catalogPath), { recursive: true });
            fs.writeFileSync(catalogPath, JSON.stringify(this.catalog, null, 4));
        }
        logger.log(`Run ${run.status}: ${run.results.length} results, ${run.errors.length} errors`);
        logger.log(`Wrote ${runPath}`);
        return { run, runPath };
    }

    public dispose() {
        this.telnetMonitor.dispose();
    }
}

/**
 * Pretty-print a run, but keep each result on a single line so files stay diff-friendly and compact
 */
export function stringifyRun(run: RunFile) {
    const { results, errors, ...rest } = run;
    const head = JSON.stringify(rest, null, 4);
    const lines = [
        head.substring(0, head.length - 2) + ',',
        '    "results": [',
        results.map(r => '        ' + JSON.stringify(r)).join(',\n'),
        '    ],',
        '    "errors": [',
        errors.map(r => '        ' + JSON.stringify(r)).join(',\n'),
        '    ]',
        '}',
        ''
    ];
    return lines.join('\n');
}
