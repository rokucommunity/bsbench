import * as fs from 'fs';

/**
 * Console output that never blocks the event loop.
 *
 * On Linux, writes to a piped stdout (which is what a CI runner gives us) are synchronous: when the reader falls behind,
 * the write waits, and so does everything else in the process. During a burst of device output (thousands of lines a
 * second) that froze the runner for many minutes, including the timers that are supposed to notice a hung device.
 * Writing through an fs stream hands each write to a worker thread instead. Lines still go out immediately and in
 * order; nothing is held back or batched. If the reader is slow, pending lines wait in memory rather than freezing us.
 */
const stdout = fs.createWriteStream(null as any, { fd: 1, autoClose: false });
const stderr = fs.createWriteStream(null as any, { fd: 2, autoClose: false });

export function writeOut(text: string) {
    stdout.write(text);
}

export function writeErr(text: string) {
    stderr.write(text);
}

/**
 * Wait until everything written so far has reached the console (call before exiting)
 */
export function flushOutput() {
    return Promise.all([stdout, stderr].map(stream => new Promise<void>(resolve => {
        stream.write('', () => resolve());
    })));
}
