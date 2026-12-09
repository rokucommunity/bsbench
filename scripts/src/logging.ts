/**
 * Minimal console logger. We don't use the shared @rokucommunity/logger instance because brighterscript and
 * roku-deploy change its log level at runtime, which silently swallowed our own messages mid-run.
 *
 * Writes go through `output.ts`, so logging never blocks the event loop (and stays in order with device output).
 */
import { format } from 'util';
import { writeErr, writeOut } from './output';

function timestamp() {
    return new Date().toISOString().substring(11, 19);
}

export const logger = {
    logLevel: 'error' as 'error' | 'warn' | 'info' | 'log' | 'debug',
    log: (...args: any[]) => writeOut(`[${timestamp()}][bsbench] ${format(...args)}\n`),
    warn: (...args: any[]) => writeErr(`[${timestamp()}][bsbench] WARN ${format(...args)}\n`),
    error: (...args: any[]) => writeErr(`[${timestamp()}][bsbench] ERROR ${format(...args)}\n`)
};
