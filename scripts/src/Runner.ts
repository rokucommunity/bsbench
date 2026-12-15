import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { TelnetMonitor } from './TelnetMonitor';
import { logger } from './logging';
import { writeOut } from './output';
import { rokuDeploy } from 'roku-deploy';
import { standardizePath as s } from 'brighterscript';
import { buildAppInChildProcess } from './buildApp';
import { withMachineLock } from './machineLock';
import type { BsBenchOptions } from './Plugin';
import { Catalog, computeMeasurementHash, CURRENT_RUN_SCHEMA_VERSION, getRunFilePath, hash, readCatalog, RunError, RunFile, RunResult, Sample, samplesToUsPerOp, toKey, toRunDate } from './results/schema';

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
    /**
     * When the device stops responding partway through, relaunch the app and continue with the suites that haven't
     * finished yet (skipping the one that hung), up to this many times. Default 2
     */
    retries?: number;
    /**
     * Relaunch the app between suites once it has been running this many minutes, continuing with the suites that
     * haven't run. Each relaunch presses Home and sideloads a fresh install, which keeps the screensaver from starting
     * during long runs and gives every chunk a fresh app. 0 turns it off. Default 15
     */
    relaunchMinutes?: number;
    /**
     * How often (in seconds) to ask the device (over ECP) whether the app is still running. If it's gone for two checks in a row,
     * the attempt ends right away (the suite it was in is skipped) instead of waiting out `idleTimeoutMinutes`.
     * 0 turns it off. Default 60
     */
    appCheckInterval?: number;
    /**
     * Use the app already built in `dist/` (and its catalog in `out/`) instead of building it. `only`, `threads` and
     * `microseconds` are compiled in, so they come from that build, not from these options
     */
    prebuilt?: boolean;
    /**
     * The day this run counts for (`YYYY-MM-DD`, see `RunFile.date`). In CI, the day the nightly was meant to run, so
     * a late start or a re-run of a failed device lands with the rest of its batch. Ignored (the actual day is used)
     * when it's in the future or more than `MAX_RUN_DATE_LAG_DAYS` ago. Defaults to the actual day
     */
    date?: string;
}

/** a re-run can count for its batch's day up to this many days later. After that it counts for the day it ran */
export const MAX_RUN_DATE_LAG_DAYS = 7;

/** print a progress line after every suite, and at least this often during a long one */
const PROGRESS_INTERVAL_MS = 5 * 60_000;

/**
 * `45s`, `18m`, `2h05m`
 */
export function formatDuration(ms: number) {
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    if (totalSeconds < 60) {
        return `${totalSeconds}s`;
    }
    const totalMinutes = Math.round(totalSeconds / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours > 0 ? `${hours}h${String(minutes).padStart(2, '0')}m` : `${minutes}m`;
}

type AttemptOutcome = 'done' | 'idle' | 'timeout' | 'interrupted' | 'relaunch';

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
                this.handleAppExitLine(line);
                if (!this.handleEventLine(line)) {
                    //never blocks, even when a flood of device output outpaces the console (see output.ts)
                    writeOut(line.replace(/\r$/, '') + '\n');
                }
            }
        });
    }

    private cwd: string;

    private telnetMonitor: TelnetMonitor;

    private runId = crypto.randomUUID();

    private startedAt = new Date();

    private lastOutputAt = Date.now();

    private catalog: Catalog;

    private deviceInfo: Record<string, any>;

    private results: RunResult[] = [];

    private errors: RunError[] = [];

    /** runId baked into the app for the current attempt. Output from any other runId is ignored */
    private attemptRunId: string;

    private attempts = 0;

    /** when the current attempt's app was sideloaded */
    private attemptStartedAt = Date.now();

    /** suite keys the first attempt planned to run (from the device's `start` event) */
    private plannedSuites: string[];

    private doneSuites = new Set<string>();

    /** suites that hung, and were skipped on the next attempt */
    private skippedSuites = new Set<string>();

    /** the suite the device is currently running (started, not done yet) */
    private currentSuite: string;

    private lastOutcome: AttemptOutcome;

    private finishAttempt: (outcome: AttemptOutcome) => void;

    /**
     * Run the benchmarks. Resolves with the path of the written results file (or undefined if nothing was saved)
     */
    public async run() {
        this.startedAt = new Date();
        logger.log(`Starting run ${this.runId}`);

        this.deviceInfo = await rokuDeploy.getDeviceInfo({ device: { host: this.options.host }, enhance: true }) as any;
        logger.log(`Device: ${this.deviceInfo.modelName} ${this.deviceInfo.modelNumber}, Roku OS ${this.deviceInfo.softwareVersion} build ${this.deviceInfo.softwareBuild}`);

        let interrupted = false;
        const onSigint = () => {
            logger.log('Interrupted. Saving partial results');
            interrupted = true;
            this.finishAttempt?.('interrupted');
        };
        process.once('SIGINT', onSigint);

        //one build serves every attempt: each one only changes the small settings file in the package (see writeRunConfig)
        if (this.options.prebuilt) {
            this.loadCatalog();
            //the build's filters, so a filtered run is still recorded as one
            const { only, threads, microseconds } = JSON.parse(fs.readFileSync(this.buildInfoPath).toString()) as BsBenchOptions;
            Object.assign(this.options, { only: only, threads: threads, microseconds: microseconds });
            logger.log('Using the app already built in dist/');
        } else {
            await this.buildApp();
        }

        await this.telnetMonitor.connect();

        const maxRetries = this.options.retries ?? 2;
        let retries = 0;
        //undefined runs every suite in the build
        let suiteKeys: string[] | undefined;
        while (true) {
            this.attempts++;
            this.attemptRunId = this.attempts === 1 ? this.runId : crypto.randomUUID();
            this.writeRunConfig(suiteKeys);
            this.lastOutcome = await this.runAttempt();
            if ((this.lastOutcome !== 'idle' && this.lastOutcome !== 'relaunch') || interrupted) {
                break;
            }
            if (this.lastOutcome === 'idle') {
                //the device stopped responding. Skip the suite it was in, and continue with the ones that haven't run yet
                const reason = this.stallReason ?? 'device stopped responding';
                if (this.currentSuite) {
                    this.skippedSuites.add(this.currentSuite);
                    this.errors.push({ suite: this.currentSuite, message: `${reason} during this suite (attempt ${this.attempts}); skipped the rest of it` });
                } else {
                    this.errors.push({ message: `${reason} (attempt ${this.attempts})` });
                }
            }
            const remaining = this.getRemainingSuites();
            if (this.plannedSuites && remaining.length === 0) {
                break;
            }
            if (this.lastOutcome === 'idle') {
                retries++;
                if (retries > maxRetries) {
                    logger.error(`Giving up after ${retries} failed attempts`);
                    break;
                }
            }
            //(if the device never reported its plan, retry the same selection)
            suiteKeys = this.plannedSuites ? remaining : suiteKeys;
            logger.log(this.lastOutcome === 'relaunch'
                ? `Relaunching the app to continue with the ${remaining.length} suite(s) that haven't run`
                : `Retrying (${retries} of ${maxRetries})${this.plannedSuites ? ` with the ${remaining.length} suite(s) that haven't finished` : ''}`);
        }
        process.off('SIGINT', onSigint);

        if (this.options.noSave) {
            return undefined;
        }
        return this.writeResults();
    }

    /**
     * Sideload the app and wait until it finishes, stops responding, or we run out of time
     */
    private async runAttempt() {
        this.currentSuite = undefined;
        this.lastOutputAt = Date.now();
        const outcome = new Promise<AttemptOutcome>((resolve) => {
            this.finishAttempt = resolve;
        });
        this.sideloaded = false;
        const stopWatchdog = this.startWatchdog();
        try {
            await this.sideload();
            this.attemptStartedAt = Date.now();
            this.sideloaded = true;
            return await outcome;
        } finally {
            stopWatchdog();
            this.sideloaded = false;
            this.finishAttempt = undefined;
        }
    }

    /**
     * Planned suites that haven't finished and weren't skipped
     */
    private getRemainingSuites() {
        return (this.plannedSuites ?? []).filter(x => !this.doneSuites.has(x) && !this.skippedSuites.has(x));
    }

    /**
     * After a suite finishes: if the app has been running long enough and suites are left, end this attempt so the
     * next one starts from a fresh install
     */
    private shouldRelaunch() {
        const relaunchMs = (this.options.relaunchMinutes ?? 15) * 60_000;
        return relaunchMs > 0 &&
            !!this.plannedSuites &&
            Date.now() - this.attemptStartedAt >= relaunchMs &&
            this.getRemainingSuites().length > 0;
    }

    /**
     * complete: every planned suite ran to the end. partial: something was skipped or we stopped early
     */
    private getStatus(): 'complete' | 'partial' {
        return this.lastOutcome === 'done' && this.skippedSuites.size === 0 ? 'complete' : 'partial';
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
        //ignore output from a previous run (or attempt) of the app that's still printing
        if (data.runId !== this.attemptRunId) {
            return true;
        }
        if (eventName === 'result') {
            const samples: Sample[] = (Array.isArray(data.samples) ? data.samples : []).map((x: Sample) => ({ iterations: Number(x?.iterations), elapsedMicroseconds: Number(x?.elapsedMicroseconds) }));
            //a result without real numbers is a harness bug (e.g. a misnamed key). Record it instead of storing nulls
            if (samples.length === 0 || samples.some(x => !Number.isFinite(x.iterations) || !Number.isFinite(x.elapsedMicroseconds))) {
                logger.error(`Result for ${data.suite}/${data.test} has missing or non-numeric samples:`, JSON.stringify(data.samples));
                this.errors.push({ suite: data.suite, test: data.test, variant: data.variant, thread: data.thread, message: `result had missing or non-numeric samples: ${JSON.stringify(data.samples)}` });
                return true;
            }
            this.results.push({
                suite: data.suite,
                test: data.test,
                variant: data.variant,
                thread: data.thread,
                runtime: data.runtime,
                usPerOp: samplesToUsPerOp(samples),
                samples: samples
            });
        } else if (eventName === 'error') {
            const { runId: _, ...error } = data;
            this.errors.push(error);
        } else if (eventName === 'start') {
            logger.log(`Device started run (${data.suites?.length ?? '?'} suites)`);
            //the first attempt's plan is the whole run. Retries only run what's left of it
            if (!this.plannedSuites && Array.isArray(data.suites)) {
                this.plannedSuites = data.suites;
                try {
                    this.expectedResults = this.countExpectedResults(data.suites);
                } catch (e) {
                    logger.warn(`Couldn't count the measurements this run should make: ${(e as Error)?.message}`);
                }
                this.logProgress();
            }
        } else if (eventName === 'suiteStart') {
            this.currentSuite = data.suite;
        } else if (eventName === 'suiteDone') {
            this.doneSuites.add(data.suite);
            this.currentSuite = undefined;
            this.logProgress();
            if (this.plannedSuites && this.getRemainingSuites().length === 0) {
                //that was the last suite. Don't wait for the `done` line: the debug console drops lines when it's
                //busy, and without it we'd sit out the idle timeout and then call a finished run a hang
                this.finishAttempt?.('done');
            } else if (this.shouldRelaunch()) {
                //ignore anything the old app prints from here on (it has already started the next suite, which the
                //next attempt runs again from the start)
                this.attemptRunId = undefined;
                this.finishAttempt?.('relaunch');
            }
        } else if (eventName === 'done') {
            this.finishAttempt?.('done');
        }
        return true;
    }

    /** how many results the whole run should produce (from the catalog), once the device has said what it will run */
    private expectedResults: number;

    private lastProgressAt = 0;

    /**
     * How many results these suites should produce: every test, on each of its threads, for every variant. Tests that
     * the device skips (a Roku OS range that excludes it) make this a slight overestimate
     */
    public countExpectedResults(suiteKeys: string[]) {
        const threadFilter = this.options.threads?.length ? this.options.threads : undefined;
        let total = 0;
        for (const key of suiteKeys) {
            const suite = this.catalog?.suites.find(x => x.key === key);
            if (!suite) {
                continue;
            }
            const allThreads = suite.threads ?? [];
            const suiteThreads = threadFilter ? allThreads.filter(t => threadFilter.includes(t)) : allThreads;
            for (const test of suite.tests ?? []) {
                const threads = test.threads ? suiteThreads.filter(t => test.threads.includes(t)) : suiteThreads;
                total += threads.length * Math.max(suite.variants?.length ?? 0, 1);
            }
        }
        return total;
    }

    /**
     * One line saying how far along the whole run is, e.g.
     * `Progress: 12 of 81 suites, 290 of ~2,334 measurements (12%), 18m in, about 2h10m left`
     */
    public formatProgress(now = Date.now()) {
        const done = this.results.length;
        const total = Math.max(this.expectedResults ?? 0, done);
        const elapsedMs = now - this.startedAt.getTime();
        const suitesDone = this.doneSuites.size + [...this.skippedSuites].filter(x => !this.doneSuites.has(x)).length;
        let line = `Progress: ${suitesDone} of ${this.plannedSuites?.length ?? '?'} suites, `;
        line += total > 0
            ? `${done.toLocaleString('en-US')} of ~${total.toLocaleString('en-US')} measurements (${Math.floor(done / total * 100)}%)`
            : `${done.toLocaleString('en-US')} measurements`;
        line += `, ${formatDuration(elapsedMs)} in`;
        if (done > 0 && total > done) {
            line += `, about ${formatDuration(elapsedMs / done * (total - done))} left`;
        }
        return line;
    }

    private logProgress() {
        this.lastProgressAt = Date.now();
        //it's only a status line, so it must never break a run
        try {
            logger.log(this.formatProgress());
        } catch (e) {
            logger.warn(`Couldn't work out the progress: ${(e as Error)?.message}`);
        }
    }

    /**
     * The device prints `UI: Exiting '<title>', id 'dev', EXIT_<REASON>` when the sideloaded app exits or is killed.
     * Ends the attempt right away instead of waiting for the app checks to notice
     */
    public handleAppExitLine(line: string) {
        const match = /Exiting '[^']*', id 'dev', (EXIT_\w+)/.exec(line);
        //before the sideload finishes, this is the previous app being closed
        if (!match || !this.sideloaded || !this.finishAttempt) {
            return;
        }
        const reason = match[1];
        logger.error(`The app exited on the device (${reason})${this.currentSuite ? ` during ${this.currentSuite}` : ''}`);
        this.stallReason = `the app exited (${reason})`;
        this.finishAttempt('idle');
    }

    /**
     * Ask the device (ECP) which app is in the foreground. The sideloaded app's id is `dev`
     */
    public async queryAppState(): Promise<'running' | 'screensaver' | 'gone' | 'unreachable'> {
        try {
            const response = await fetch(`http://${this.options.host}:8060/query/active-app`, { signal: AbortSignal.timeout(5_000) });
            const xml = await response.text();
            if (!/<app\b[^>]*\bid="dev"/.test(xml)) {
                return 'gone';
            }
            return /<screensaver\b/.test(xml) ? 'screensaver' : 'running';
        } catch {
            return 'unreachable';
        }
    }

    /**
     * "Is it still there?": run every `appCheckInterval` seconds while an attempt is running. Ends the attempt as soon as
     * the app has been gone for two checks in a row (it exited or crashed), instead of waiting out the idle timeout,
     * and says what's going on whenever the device has been quiet for a while
     */
    public async checkAppIsRunning() {
        if (!this.sideloaded || !this.finishAttempt) {
            return;
        }
        const state = await this.queryAppState();
        const quietMinutes = Math.floor((Date.now() - this.lastOutputAt) / 60_000);
        const during = this.currentSuite ? ` (during ${this.currentSuite})` : '';
        if (state === 'gone') {
            this.goneChecks++;
            if (this.goneChecks >= 2) {
                logger.error(`The app is no longer running on the device${during}. It exited or crashed`);
                this.stallReason = 'the app exited or crashed';
                this.finishAttempt?.('idle');
            }
            return;
        }
        this.goneChecks = 0;
        //the app keeps the screensaver away (bsbench.keepAwake). If it starts anyway, the app gets frozen or killed
        if (state === 'screensaver' && !this.screensaverReported) {
            this.screensaverReported = true;
            logger.warn(`The screensaver is on${during}. The device may freeze or kill the app`);
        }
        //every couple of quiet minutes, say so, so a long silence in the log is never a mystery
        if (quietMinutes >= 2 && quietMinutes !== this.lastQuietReport && quietMinutes % 2 === 0) {
            this.lastQuietReport = quietMinutes;
            logger.warn(state === 'unreachable'
                ? `No output from the device for ${quietMinutes} minutes${during}, and it isn't answering ECP requests`
                : `No output from the device for ${quietMinutes} minutes${during}, but the app is still running${state === 'screensaver' ? ' (behind the screensaver)' : ''}`);
        }
    }

    private goneChecks = 0;

    private lastQuietReport = 0;

    private screensaverReported = false;

    /** set once the current attempt's app is installed and launched */
    private sideloaded = false;

    /** why the current attempt stopped responding, for its error message */
    private stallReason: string;

    private startWatchdog() {
        const idleMs = (this.options.idleTimeoutMinutes ?? 10) * 60_000;
        const totalMs = (this.options.timeoutMinutes ?? 600) * 60_000;
        const tickMs = 15_000;
        let lastTick = Date.now();
        this.goneChecks = 0;
        this.lastQuietReport = 0;
        this.screensaverReported = false;
        this.stallReason = undefined;
        const appCheckMs = (this.options.appCheckInterval ?? 60) * 1000;
        let checking = false;
        const appCheckHandle = appCheckMs > 0 ? setInterval(() => {
            //never stack up requests if the device is slow to answer
            if (!checking) {
                checking = true;
                void this.checkAppIsRunning().finally(() => {
                    checking = false;
                });
            }
        }, appCheckMs) : undefined;
        const handle = setInterval(() => {
            const now = Date.now();
            //timers only run when the event loop is free. A late tick means the runner itself was stuck (e.g. writing
            //a flood of device output to a console that couldn't keep up), which would also delay these checks
            const late = now - lastTick - tickMs;
            lastTick = now;
            if (late > 30_000) {
                logger.warn(`The runner was blocked for ${Math.round(late / 1000)}s, so these checks were delayed`);
            }
            if (now - this.lastOutputAt > idleMs) {
                logger.error(`No output from the device for ${this.options.idleTimeoutMinutes ?? 10} minutes${this.currentSuite ? ` (during ${this.currentSuite})` : ''}. The app probably hung or crashed`);
                this.finishAttempt?.('idle');
            } else if (now - this.startedAt.getTime() > totalMs) {
                logger.error(`Run exceeded ${this.options.timeoutMinutes ?? 600} minutes. Saving partial results`);
                this.errors.push({ message: 'run aborted: total timeout exceeded' });
                this.finishAttempt?.('timeout');
            } else if (this.plannedSuites && now - this.lastProgressAt >= PROGRESS_INTERVAL_MS) {
                //a long suite would otherwise go a long time without one
                this.logProgress();
            }
        }, tickMs);
        return () => {
            clearInterval(handle);
            if (appCheckHandle) {
                clearInterval(appCheckHandle);
            }
        };
    }

    private get catalogPath() {
        return s`${this.cwd}/out/bsbench-catalog.json`;
    }

    /** the options the app in dist/ was built with */
    private get buildInfoPath() {
        return s`${this.cwd}/out/bsbench-build.json`;
    }

    public async buildApp() {
        logger.log('Building app');
        const bsbenchOptions: BsBenchOptions = {
            only: this.options.only,
            threads: this.options.threads,
            microseconds: this.options.microseconds,
            catalogPath: this.catalogPath
        };
        //one build at a time per machine (several device runners can share one), each in a process that exits so its
        //memory is released instead of being held for the rest of the run
        await withMachineLock('bsbench-build', async () => {
            await buildAppInChildProcess(s`${this.cwd}/bsconfig.json`, bsbenchOptions);
        }, {
            onWait: (pid) => logger.log(`Waiting for another bsbench build on this machine to finish${pid ? ` (pid ${pid})` : ''}`)
        });
        fs.writeFileSync(this.buildInfoPath, JSON.stringify({ only: this.options.only, threads: this.options.threads, microseconds: this.options.microseconds }));
        this.loadCatalog();
        logger.log('App finished building');
    }

    private loadCatalog() {
        if (![this.catalogPath, this.buildInfoPath, s`${this.cwd}/dist/manifest`].every(x => fs.existsSync(x))) {
            throw new Error('No built app found (expected dist/, out/bsbench-catalog.json and out/bsbench-build.json). Build it with --build-only first, or leave out --prebuilt');
        }
        this.catalog = readCatalog(JSON.parse(fs.readFileSync(this.catalogPath).toString()));
    }

    /**
     * Write this attempt's settings into the built app (the device reads them in bsbench.getRunConfig()): its runId,
     * and which suites to run (undefined = every suite in the build)
     */
    public writeRunConfig(suiteKeys: string[] | undefined) {
        const config = { runId: this.attemptRunId, ...(suiteKeys ? { suites: suiteKeys } : {}) };
        fs.writeFileSync(s`${this.cwd}/dist/bsbench-run.json`, JSON.stringify(config));
    }

    private async sideload() {
        //(a plain string would be looked up as a name in roku-deploy's device registry)
        const device = { host: this.options.host };
        const zipPath = './out/bsbench.zip';
        logger.log('Closing any existing channel');
        await rokuDeploy.closeChannel({ device: device });

        logger.log('Zipping app');
        await rokuDeploy.zip({ dir: './dist', out: zipPath, cwd: this.cwd });

        logger.log('Sideloading app');
        await rokuDeploy.sideload({ device: device, password: this.options.password, zip: zipPath, cwd: this.cwd });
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

    /**
     * The day this run counts for: `options.date` when it's plausible, otherwise the day it actually started
     */
    public getRunDate() {
        const actual = toRunDate(this.startedAt);
        const requested = this.options.date;
        if (!requested) {
            return actual;
        }
        const lagDays = (Date.parse(actual) - Date.parse(requested)) / 86_400_000;
        if (!(lagDays >= 0 && lagDays <= MAX_RUN_DATE_LAG_DAYS)) {
            logger.warn(`Recording this run for ${actual}, the day it ran, instead of ${requested}: that's ${lagDays < 0 ? 'in the future' : `more than ${MAX_RUN_DATE_LAG_DAYS} days ago`}`);
            return actual;
        }
        return requested;
    }

    private buildRunFile(): RunFile {
        const d = this.deviceInfo;
        const suitesInRun = new Set(this.results.map(x => x.suite));
        const run: RunFile = {
            kind: 'bsbench-run',
            schemaVersion: CURRENT_RUN_SCHEMA_VERSION,
            runId: this.runId,
            status: this.getStatus(),
            date: this.getRunDate(),
            startedAt: this.startedAt.toISOString(),
            finishedAt: new Date().toISOString(),
            trigger: this.options.trigger ?? 'manual',
            harness: {
                ...this.getGitInfo(),
                measurementHash: computeMeasurementHash(this.cwd),
                attempts: this.attempts,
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
