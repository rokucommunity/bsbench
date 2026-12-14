import { expect } from 'chai';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { withMachineLock } from './machineLock';

describe('withMachineLock', () => {
    let lockDir: string;

    beforeEach(() => {
        lockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsbench-lock-'));
    });

    afterEach(() => {
        fs.rmSync(lockDir, { recursive: true, force: true });
    });

    it('runs one holder at a time', async () => {
        const events: string[] = [];
        const hold = (id: string) => withMachineLock('test', async () => {
            events.push(`start ${id}`);
            await new Promise(resolve => setTimeout(resolve, 30));
            events.push(`end ${id}`);
        }, { lockDir: lockDir, pollMs: 5 });
        await Promise.all([hold('a'), hold('b')]);
        expect(events).to.eql(['start a', 'end a', 'start b', 'end b']);
    });

    it('releases the lock when the work throws', async () => {
        let error: Error;
        try {
            await withMachineLock('test', () => Promise.reject(new Error('boom')), { lockDir: lockDir });
        } catch (e) {
            error = e as Error;
        }
        expect(error?.message).to.equal('boom');
        expect(fs.existsSync(path.join(lockDir, 'test.lock'))).to.be.false;
        expect(await withMachineLock('test', () => Promise.resolve(1), { lockDir: lockDir })).to.equal(1);
    });

    it('takes over a lock whose owner is gone', async () => {
        fs.mkdirSync(path.join(lockDir, 'test.lock'));
        //no process has this pid (pids are far below 2^30)
        fs.writeFileSync(path.join(lockDir, 'test.lock', 'pid'), String(2 ** 30));
        let waited = false;
        const result = await withMachineLock('test', () => Promise.resolve('ran'), { lockDir: lockDir, onWait: () => (waited = true) });
        expect(result).to.equal('ran');
        expect(waited).to.be.false;
    });

    it('waits for a lock whose owner is alive', async () => {
        fs.mkdirSync(path.join(lockDir, 'test.lock'));
        fs.writeFileSync(path.join(lockDir, 'test.lock', 'pid'), String(process.pid));
        let waitedFor: number;
        const promise = withMachineLock('test', () => Promise.resolve('ran'), { lockDir: lockDir, pollMs: 5, onWait: (pid) => (waitedFor = pid) });
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(waitedFor).to.equal(process.pid);
        fs.rmSync(path.join(lockDir, 'test.lock'), { recursive: true });
        expect(await promise).to.equal('ran');
    });
});
