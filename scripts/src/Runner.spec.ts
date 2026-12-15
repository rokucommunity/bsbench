import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';
import { formatDuration, Runner, stringifyRun } from './Runner';
import { readRun } from './results/schema';

describe('Runner', () => {
    function createRunner() {
        const runner = new Runner({ host: '127.0.0.1', password: 'x', noSave: true }) as any;
        runner.attemptRunId = 'attempt-1';
        return runner;
    }

    function event(runner: any, name: string, data: Record<string, any>, runId = runner.attemptRunId) {
        return runner.handleEventLine(`bsbench:${name} ${JSON.stringify({ ...data, runId })}`);
    }

    it('tracks the planned suites and which ones finished', () => {
        const runner = createRunner();
        event(runner, 'start', { suites: ['a', 'b', 'c'] });
        event(runner, 'suiteStart', { suite: 'a' });
        event(runner, 'result', { suite: 'a', test: 't', variant: '', thread: 'main', samples: [{ iterations: 100, elapsedMicroseconds: 50 }] });
        event(runner, 'suiteDone', { suite: 'a' });
        event(runner, 'suiteStart', { suite: 'b' });
        expect(runner.plannedSuites).to.eql(['a', 'b', 'c']);
        expect([...runner.doneSuites]).to.eql(['a']);
        expect(runner.currentSuite).to.equal('b');
        expect(runner.results).to.have.length(1);
        expect(runner.results[0].usPerOp).to.equal(0.5);
        expect(runner.results[0].samples).to.eql([{ iterations: 100, elapsedMicroseconds: 50 }]);
    });
    it('writes run files that read back unchanged', () => {
        const runner = createRunner();
        runner.deviceInfo = { modelNumber: '4850X', modelName: 'Ultra', softwareVersion: '16.1.4', softwareBuild: 1216, udn: 'abc' };
        runner.catalog = {
            kind: 'bsbench-catalog',
            schemaVersion: 1,
            hash: 'h',
            suites: [{ key: 'a', name: 'A', runtime: 'brightscript', aliases: [], tests: [{ key: 't', name: 't', codeHash: 'c', aliases: [] }], variants: [{ key: '', name: '' }] }]
        };
        event(runner, 'start', { suites: ['a'] });
        event(runner, 'result', { suite: 'a', test: 't', variant: '', thread: 'main', samples: [{ iterations: 100, elapsedMicroseconds: 50 }, { iterations: 100, elapsedMicroseconds: 70 }] });
        event(runner, 'error', { suite: 'a', test: 't', message: 'boom' });
        const written = runner.buildRunFile();

        const read = readRun(JSON.parse(stringifyRun(written)));

        expect(read).to.eql(JSON.parse(JSON.stringify(written)));
        expect(read.results[0].samples).to.eql([{ iterations: 100, elapsedMicroseconds: 50 }, { iterations: 100, elapsedMicroseconds: 70 }]);
        expect(read.device).to.include({ key: '4850x', modelNumber: '4850X' });
        expect(read.firmware).to.include({ version: '16.1.4', build: '1216' });
        expect(read.errors).to.eql([{ suite: 'a', test: 't', message: 'boom' }]);
    });

    it('keeps the first attempt\'s plan when a retry only runs what was left', () => {
        const runner = createRunner();
        event(runner, 'start', { suites: ['a', 'b', 'c'] });
        runner.attemptRunId = 'attempt-2';
        event(runner, 'start', { suites: ['c'] });
        expect(runner.plannedSuites).to.eql(['a', 'b', 'c']);
    });

    it('ignores output from other attempts', () => {
        const runner = createRunner();
        expect(event(runner, 'result', { suite: 'a', test: 't', thread: 'main', samples: [{ iterations: 1, elapsedMicroseconds: 1 }] }, 'old-attempt')).to.equal(true);
        expect(runner.results).to.have.length(0);
        //non-event lines are passed through to the console
        expect(runner.handleEventLine('  multi type check (value: 1)')).to.equal(false);
    });

    it('reads a result line exactly as the device prints it', () => {
        const runner = createRunner();
        //(FormatJson output from reportResult in bsbench.bs: keys set with bracket syntax keep their casing)
        runner.handleEventLine('bsbench:result {"runId":"attempt-1","samples":[{"elapsedMicroseconds":523,"iterations":1000}],"suite":"a","test":"t","thread":"main","variant":"","runtime":"brightscript"}');
        expect(runner.results[0].samples).to.eql([{ iterations: 1000, elapsedMicroseconds: 523 }]);
        expect(runner.errors).to.eql([]);
    });

    it('records an error instead of a result when samples are missing or not numbers', () => {
        const runner = createRunner();
        //an AA literal on the device lowercases the key, so elapsedMicroseconds goes missing
        runner.handleEventLine('bsbench:result {"runId":"attempt-1","samples":[{"elapsedmicroseconds":523,"iterations":1000}],"suite":"a","test":"t","thread":"main","variant":""}');
        event(runner, 'result', { suite: 'a', test: 'u', thread: 'main', variant: '' });
        expect(runner.results).to.eql([]);
        expect(runner.errors.map((x: any) => [x.suite, x.test, x.thread])).to.eql([['a', 't', 'main'], ['a', 'u', 'main']]);
    });

    it('relaunches between suites once the app has run long enough, ignoring the old app from then on', () => {
        const runner = new Runner({ host: '127.0.0.1', password: 'x', noSave: true, relaunchMinutes: 15 }) as any;
        runner.attemptRunId = 'attempt-1';
        let outcome: string;
        runner.finishAttempt = (x: string) => {
            outcome = x;
        };
        event(runner, 'start', { suites: ['a', 'b', 'c'] });
        runner.attemptStartedAt = Date.now();
        event(runner, 'suiteDone', { suite: 'a' });
        expect(outcome).to.equal(undefined);

        runner.attemptStartedAt = Date.now() - 16 * 60_000;
        event(runner, 'suiteDone', { suite: 'b' });
        expect(outcome).to.equal('relaunch');
        //the old app has started suite c; its output no longer counts
        expect(event(runner, 'result', { suite: 'c', test: 't', thread: 'main', samples: [{ iterations: 1, elapsedMicroseconds: 1 }] }, 'attempt-1')).to.equal(true);
        expect(runner.results).to.have.length(0);
        expect(runner.getRemainingSuites()).to.eql(['c']);
    });

    it('finishes once every planned suite is done, even if the device\'s done line never arrives', () => {
        const runner = createRunner();
        const outcomes: string[] = [];
        runner.finishAttempt = (x: string) => outcomes.push(x);
        event(runner, 'start', { suites: ['a', 'b'] });
        event(runner, 'suiteDone', { suite: 'a' });
        expect(outcomes).to.eql([]);
        event(runner, 'suiteDone', { suite: 'b' });
        expect(outcomes).to.eql(['done']);
    });

    it('does not relaunch after the last suite, or when turned off', () => {
        const runner = new Runner({ host: '127.0.0.1', password: 'x', noSave: true, relaunchMinutes: 0 }) as any;
        runner.attemptRunId = 'attempt-1';
        runner.plannedSuites = ['a', 'b'];
        runner.attemptStartedAt = Date.now() - 60 * 60_000;
        expect(runner.shouldRelaunch()).to.equal(false);
        runner.options.relaunchMinutes = 15;
        expect(runner.shouldRelaunch()).to.equal(true);
        runner.doneSuites.add('a');
        runner.doneSuites.add('b');
        expect(runner.shouldRelaunch()).to.equal(false);
    });

    describe('checking the app is still running', () => {
        function liveRunner(states: string[]) {
            const runner = createRunner();
            runner.sideloaded = true;
            runner.queryAppState = async () => states.shift();
            const outcomes: string[] = [];
            runner.finishAttempt = (x: string) => outcomes.push(x);
            return { runner, outcomes };
        }

        it('ends the attempt once the app has been gone for two checks in a row', async () => {
            const { runner, outcomes } = liveRunner(['gone', 'running', 'gone', 'gone']);
            runner.currentSuite = 'brightscript-object-creations';
            await runner.checkAppIsRunning();
            //a running check in between resets the count
            await runner.checkAppIsRunning();
            await runner.checkAppIsRunning();
            expect(outcomes).to.eql([]);
            await runner.checkAppIsRunning();
            expect(outcomes).to.eql(['idle']);
            expect(runner.stallReason).to.equal('the app exited or crashed');
        });

        it('never ends the attempt while the app is running or the device just doesn\'t answer', async () => {
            const { runner, outcomes } = liveRunner(['running', 'unreachable', 'unreachable', 'running']);
            runner.lastOutputAt = Date.now() - 4 * 60_000;
            for (let i = 0; i < 4; i++) {
                await runner.checkAppIsRunning();
            }
            expect(outcomes).to.eql([]);
            expect(runner.lastQuietReport).to.equal(4);
        });

        it('ends the attempt as soon as the device says the app exited', () => {
            const { runner, outcomes } = liveRunner([]);
            runner.handleAppExitLine('12-09 19:18:31.490 app  [bs.ndk.appcore.dev] app core captured for channel \'bsbench\' (dev) v1.1.1');
            expect(outcomes).to.eql([]);
            runner.handleAppExitLine('12-09 19:18:31.490 app  [scrpt.ctx.run.exit] UI: Exiting \'bsbench\', id \'dev\', EXIT_SYSTEM_KILL, thrd 3759');
            expect(outcomes).to.eql(['idle']);
            expect(runner.stallReason).to.equal('the app exited (EXIT_SYSTEM_KILL)');
        });

        it('ignores the previous app exiting while the new one is being installed', () => {
            const { runner, outcomes } = liveRunner([]);
            runner.sideloaded = false;
            runner.handleAppExitLine('UI: Exiting \'bsbench\', id \'dev\', EXIT_USER_NAV, thrd 3759');
            expect(outcomes).to.eql([]);
        });

        it('does nothing before the app is installed', async () => {
            const { runner, outcomes } = liveRunner(['gone', 'gone']);
            runner.sideloaded = false;
            await runner.checkAppIsRunning();
            await runner.checkAppIsRunning();
            expect(outcomes).to.eql([]);
        });
    });

    it('writes each attempt\'s runId and remaining suites into the built app', () => {
        const runner = createRunner();
        const tempDir = path.resolve(__dirname, '../../.tmp/runner-spec');
        fs.rmSync(tempDir, { recursive: true, force: true });
        fs.mkdirSync(`${tempDir}/dist`, { recursive: true });
        runner.cwd = tempDir;
        try {
            const read = () => JSON.parse(fs.readFileSync(`${tempDir}/dist/bsbench-run.json`).toString());
            runner.attemptRunId = 'attempt-1';
            runner.writeRunConfig(undefined);
            expect(read()).to.eql({ runId: 'attempt-1' });
            runner.attemptRunId = 'attempt-2';
            runner.writeRunConfig(['is-number', 'weird']);
            expect(read()).to.eql({ runId: 'attempt-2', suites: ['is-number', 'weird'] });
        } finally {
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it('counts for its batch\'s date, unless that\'s in the future or over a week ago', () => {
        const runner = createRunner();
        runner.startedAt = new Date('2026-12-18T15:00:00Z');
        expect(runner.getRunDate()).to.equal('2026-12-18');
        //a re-run three days after its batch
        runner.options.date = '2026-12-15';
        expect(runner.getRunDate()).to.equal('2026-12-15');
        runner.options.date = '2026-12-11';
        expect(runner.getRunDate()).to.equal('2026-12-11');
        runner.options.date = '2026-12-10';
        expect(runner.getRunDate()).to.equal('2026-12-18');
        runner.options.date = '2026-12-19';
        expect(runner.getRunDate()).to.equal('2026-12-18');
    });

    describe('progress', () => {
        function runnerWithCatalog(options: Record<string, any> = {}) {
            const runner = createRunner();
            Object.assign(runner.options, options);
            runner.catalog = {
                suites: [
                    //2 tests x 3 threads x 2 variants = 12, but one test only runs on main: 6 + 2 = 8
                    { key: 'a', threads: ['main', 'render', 'task'], variants: [{ key: 'x=1' }, { key: 'x=2' }], tests: [{ key: 't1' }, { key: 't2', threads: ['main'] }] },
                    //1 test x 1 thread x no variants = 1
                    { key: 'b', threads: ['main'], variants: [], tests: [{ key: 't1' }] }
                ]
            };
            return runner;
        }

        it('counts the results a run should produce', () => {
            expect(runnerWithCatalog().countExpectedResults(['a', 'b'])).to.equal(9);
            expect(runnerWithCatalog().countExpectedResults(['b', 'missing'])).to.equal(1);
            //--threads render: test t2 only runs on main, so only t1 is left
            expect(runnerWithCatalog({ threads: ['render'] }).countExpectedResults(['a', 'b'])).to.equal(2);
        });

        it('says how far along the run is and how long is left', () => {
            const runner = runnerWithCatalog();
            runner.startedAt = new Date(0);
            event(runner, 'start', { suites: ['a', 'b'] });
            expect(runner.formatProgress(60_000)).to.equal('Progress: 0 of 2 suites, 0 of ~9 measurements (0%), 1m in');
            for (let i = 0; i < 3; i++) {
                event(runner, 'result', { suite: 'a', test: 't1', variant: '', thread: 'main', samples: [{ iterations: 1, elapsedMicroseconds: 1 }] });
            }
            event(runner, 'suiteDone', { suite: 'a' });
            //3 of 9 in 10 minutes: 20 minutes left
            expect(runner.formatProgress(600_000)).to.equal('Progress: 1 of 2 suites, 3 of ~9 measurements (33%), 10m in, about 20m left');
        });

        it('formats durations', () => {
            expect(formatDuration(45_000)).to.equal('45s');
            expect(formatDuration(18 * 60_000)).to.equal('18m');
            expect(formatDuration(125 * 60_000)).to.equal('2h05m');
        });
    });

    it('is only complete when the last attempt finished and nothing was skipped', () => {
        const runner = createRunner();
        runner.lastOutcome = 'done';
        expect(runner.getStatus()).to.equal('complete');
        runner.skippedSuites.add('component-creation');
        expect(runner.getStatus()).to.equal('partial');
        runner.skippedSuites.clear();
        runner.lastOutcome = 'timeout';
        expect(runner.getStatus()).to.equal('partial');
    });
});
