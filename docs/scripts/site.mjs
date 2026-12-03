/**
 * Builds and runs the website (docs + results).
 *
 *   node scripts/site.mjs start   dev server with live reload
 *   node scripts/site.mjs build   the full site, into docs/build
 *   node scripts/site.mjs serve   serve that build locally, like production
 *
 * The results pages read rolled-up data from docs/static/data, which `npm run site:data` (in the repo root) generates
 * from a results folder. Without it, the results pages say there's no data yet.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { websiteDir, siteDataDir } from '../config.mjs';

const buildDir = path.join(websiteDir, 'build');
const docusaurusBin = path.join(websiteDir, 'node_modules', '@docusaurus', 'core', 'bin', 'docusaurus.mjs');

/**
 * Run docusaurus, streaming its output, and throw if it fails
 */
function docusaurus(args) {
    const result = spawnSync(process.execPath, [docusaurusBin, ...args], { cwd: websiteDir, stdio: 'inherit' });
    if (result.status !== 0) {
        throw new Error(`docusaurus ${args[0]} exited with code ${result.status}`);
    }
}

function warnIfNoData() {
    if (!fs.existsSync(path.join(siteDataDir, 'index.json'))) {
        console.warn(`[site] WARNING: no results data in ${siteDataDir}. The results pages will be empty. Run \`npm run site:data\` in the repo root first.`);
    }
}

const [command, ...rest] = process.argv.slice(2);
try {
    if (command === 'start') {
        warnIfNoData();
        docusaurus(['start', ...rest]);
    } else if (command === 'build') {
        warnIfNoData();
        fs.rmSync(buildDir, { recursive: true, force: true });
        docusaurus(['build', '--out-dir', buildDir, ...rest]);
        console.log(`\n[site] built the site into ${buildDir}`);
    } else if (command === 'serve') {
        docusaurus(['serve', '--dir', buildDir, ...rest]);
    } else {
        throw new Error(`Unknown command "${command}". Expected "start", "build" or "serve"`);
    }
} catch (e) {
    console.error(`\n[site] ERROR: ${e.message}`);
    process.exit(1);
}
