import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Run `work` while holding a lock shared by every process on this machine. Used so that only one bsbench build runs at a
 * time when several device runners share a machine (a build peaks at ~1.5GB).
 *
 * The lock is a folder (creating one is atomic) holding the owner's pid. A lock whose owner is gone is taken over.
 */
export async function withMachineLock<T>(name: string, work: () => Promise<T>, options?: { lockDir?: string; pollMs?: number; onWait?: (ownerPid: number) => void }): Promise<T> {
    const lockPath = path.join(options?.lockDir ?? os.tmpdir(), `${name}.lock`);
    const pidPath = path.join(lockPath, 'pid');
    let waiting = false;
    while (true) {
        try {
            fs.mkdirSync(lockPath);
            fs.writeFileSync(pidPath, String(process.pid));
            break;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
                throw error;
            }
        }
        const ownerPid = readPid(pidPath);
        //no pid yet normally means the owner is between creating the folder and writing its pid. If that lasts, the
        //owner died in between
        const stale = ownerPid === undefined ? ageMs(lockPath) > 30_000 : !isAlive(ownerPid);
        if (stale) {
            fs.rmSync(lockPath, { recursive: true, force: true });
            continue;
        }
        if (!waiting) {
            waiting = true;
            options?.onWait?.(ownerPid);
        }
        await new Promise(resolve => setTimeout(resolve, options?.pollMs ?? 2_000));
    }
    try {
        return await work();
    } finally {
        if (readPid(pidPath) === process.pid) {
            fs.rmSync(lockPath, { recursive: true, force: true });
        }
    }
}

function readPid(pidPath: string) {
    try {
        const pid = parseInt(fs.readFileSync(pidPath).toString());
        return isNaN(pid) ? undefined : pid;
    } catch {
        return undefined;
    }
}

function ageMs(lockPath: string) {
    try {
        return Date.now() - fs.statSync(lockPath).mtimeMs;
    } catch {
        return 0;
    }
}

function isAlive(pid: number) {
    try {
        //signal 0 only checks that the process exists
        process.kill(pid, 0);
        return true;
    } catch (error) {
        //EPERM: it exists, but belongs to another user
        return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
}
