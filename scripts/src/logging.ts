/**
 * Minimal console logger. We don't use the shared @rokucommunity/logger instance because brighterscript and
 * roku-deploy change its log level at runtime, which silently swallowed our own messages mid-run.
 */
function timestamp() {
    return new Date().toISOString().substring(11, 19);
}

export const logger = {
    logLevel: 'error' as 'error' | 'warn' | 'info' | 'log' | 'debug',
    log: (...args: any[]) => console.log(`[${timestamp()}][bsbench]`, ...args),
    warn: (...args: any[]) => console.warn(`[${timestamp()}][bsbench] WARN`, ...args),
    error: (...args: any[]) => console.error(`[${timestamp()}][bsbench] ERROR`, ...args)
};
