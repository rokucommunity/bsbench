import { expect } from 'chai';
import { Runner } from './Runner';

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
        event(runner, 'result', { suite: 'a', test: 't', variant: '', thread: 'main', samples: [[100, 50]] });
        event(runner, 'suiteDone', { suite: 'a' });
        event(runner, 'suiteStart', { suite: 'b' });
        expect(runner.plannedSuites).to.eql(['a', 'b', 'c']);
        expect([...runner.doneSuites]).to.eql(['a']);
        expect(runner.currentSuite).to.equal('b');
        expect(runner.results).to.have.length(1);
        expect(runner.results[0].usPerOp).to.equal(0.5);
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
        expect(event(runner, 'result', { suite: 'a', test: 't', thread: 'main', samples: [[1, 1]] }, 'old-attempt')).to.equal(true);
        expect(runner.results).to.have.length(0);
        //non-event lines are passed through to the console
        expect(runner.handleEventLine('  multi type check (value: 1)')).to.equal(false);
    });

    it('builds an exact, escaped suite filter for retries', () => {
        const runner = createRunner();
        runner.catalog = { suites: [{ key: 'is-number', name: 'IsNumber' }, { key: 'weird', name: 'a.b(c)' }] };
        const pattern = runner.toExactPattern(['is-number', 'weird']);
        //the plugin matches `only` patterns case-insensitively against suite names
        const regex = new RegExp(pattern, 'i');
        expect(regex.test('IsNumber')).to.equal(true);
        expect(regex.test('a.b(c)')).to.equal(true);
        expect(regex.test('IsNumberExtra')).to.equal(false);
        expect(regex.test('aXb(c)')).to.equal(false);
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
