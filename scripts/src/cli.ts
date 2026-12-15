#!/usr/bin/env node
import * as yargs from 'yargs';
import * as prompts from 'prompts';
import * as fs from 'fs';
import * as path from 'path';
import { Runner } from './Runner';
import { flushOutput } from './output';

let argv = yargs
    .usage('$0', 'bsbench, a benchmarking tool for Roku\'s BrightScript language')
    .help('help', 'View help information about this tool.')
    .option('host', { type: 'string', description: 'The hostname for the roku to test against. Defaults to the ROKU_HOST env variable' })
    .option('password', { type: 'string', description: 'The password for the roku to test against. Defaults to the ROKU_PASSWORD env variable' })
    .option('only', { type: 'array', alias: ['grep'], string: true, description: 'Run only suites whose names match one of the given patterns (regex)' })
    .option('threads', { type: 'array', string: true, description: 'Run only the specified thread(s): main, render, task' })
    .option('microseconds', { type: 'boolean', alias: 'microsecond', description: 'Display results in microseconds per operation (µs) instead of ops/sec' })
    .option('out-dir', { type: 'string', description: 'Folder to write the results file into (same layout as the bsbench-results repo)', default: 'results' })
    .option('device-key', { type: 'string', description: 'Stable id for this device slot (in CI: the runner hardware label). Defaults to the model number. Env: BSBENCH_DEVICE_KEY' })
    .option('trigger', { type: 'string', description: 'What started this run (nightly, manual, ...)', default: 'manual' })
    .option('idle-timeout', { type: 'number', description: 'Abort (saving partial results) if the device prints nothing for this many minutes', default: 10 })
    .option('timeout', { type: 'number', description: 'Abort (saving partial results) after this many minutes', default: 600 })
    .option('retries', { type: 'number', description: 'If the device stops responding, relaunch and continue with the remaining suites up to this many times', default: 2 })
    .option('relaunch-minutes', { type: 'number', description: 'Relaunch the app between suites after it has run this many minutes, so each chunk of a long run gets a fresh app. 0 = never', default: 15 })
    .option('app-check-interval', { type: 'number', description: 'Every this many seconds, ask the device whether the app is still running, and move on right away if it crashed. 0 = never', default: 60 })
    .option('save', { type: 'boolean', description: 'Write a results file. Use --no-save to skip', default: true })
    .option('build-only', { type: 'boolean', description: 'Build the app (into dist/, with --only, --threads and --microseconds compiled in) and exit. No device needed' })
    .option('prebuilt', { type: 'boolean', description: 'Run the app already built in dist/ (by --build-only) instead of building it' })
    .option('date', { type: 'string', description: 'The day (YYYY-MM-DD) this run counts for. In CI, the day the nightly was meant to run. Defaults to today' })
    .check((args) => {
        args.host ??= process.env.ROKU_HOST;
        args.password ??= process.env.ROKU_PASSWORD;
        if (args.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(args.date)) {
            throw new Error(`--date must be YYYY-MM-DD (got "${args.date}")`);
        }
        if (args['build-only'] && args.prebuilt) {
            throw new Error('--build-only and --prebuilt can\'t be used together');
        }
        if (args.prebuilt && (args.only || args.threads || args.microseconds)) {
            throw new Error('--only, --threads and --microseconds are compiled into the app, so pass them to --build-only instead of --prebuilt');
        }
        if (!args['build-only'] && (!args.host || !args.password)) {
            throw new Error('--host and --password are required (or set ROKU_HOST and ROKU_PASSWORD)');
        }
        return true;
    })
    .argv;

async function main() {
    let only = argv.only as string[] | undefined;

    if (Array.isArray(only) && only.length === 0) {
        const suiteNames = discoverSuiteNames();
        const response = await prompts({
            type: 'autocompleteMultiselect',
            name: 'suites',
            message: 'Which suites do you want to run? (type to filter, space to select)',
            choices: suiteNames.map(name => ({ title: name, value: name })),
            min: 0,
            instructions: false,
            hint: '- Space to select. Return to submit. Leave empty to run all.'
        });

        if (response.suites === undefined) {
            // user cancelled (ctrl+c)
            process.exit(0);
        }

        const selected = response.suites as string[];
        only = selected.length ? [`^(${selected.join('|')})$`] : undefined;
    }

    const runner = new Runner({
        host: argv.host,
        password: argv.password,
        only: only?.length ? only : undefined,
        threads: argv.threads as string[],
        microseconds: argv.microseconds,
        outDir: argv['out-dir'],
        deviceKey: argv['device-key'] ?? process.env.BSBENCH_DEVICE_KEY,
        trigger: argv.trigger,
        idleTimeoutMinutes: argv['idle-timeout'],
        timeoutMinutes: argv.timeout,
        noSave: argv.save === false,
        retries: argv.retries,
        relaunchMinutes: argv['relaunch-minutes'],
        appCheckInterval: argv['app-check-interval'],
        prebuilt: argv.prebuilt,
        date: argv.date
    });
    try {
        if (argv['build-only']) {
            await runner.buildApp();
            return;
        }
        const result = await runner.run();
        //exit code 2 means the run did not finish (results were still saved)
        process.exitCode = result && result.run.status !== 'complete' ? 2 : 0;
    } catch (e) {
        console.error(e);
        process.exitCode = 1;
    } finally {
        runner.dispose();
        //output is written asynchronously (see output.ts), so let it all reach the console before exiting
        await flushOutput();
        //the telnet socket and promise timers can keep node alive
        setTimeout(() => process.exit(), 100);
    }
}

function discoverSuiteNames(): string[] {
    const srcDir = path.resolve(__dirname, '../../src');
    const names: string[] = [];

    function walk(dir: string) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(fullPath);
            } else if (entry.isFile() && entry.name.endsWith('.bs')) {
                const content = fs.readFileSync(fullPath, 'utf8');
                const match = content.match(/@suite\s*\(.*?\)\s*\n\s*namespace\s+(\S+)/);
                if (match) {
                    names.push(match[1]);
                }
            }
        }
    }

    walk(srcDir);
    return names.sort((a, b) => a.localeCompare(b));
}

main();
