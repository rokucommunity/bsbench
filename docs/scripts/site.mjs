/**
 * Builds and runs the website (docs + results).
 *
 *   node scripts/site.mjs start   dev server with live reload
 *   node scripts/site.mjs build   the full site, into docs/build
 *   node scripts/site.mjs serve   serve that build locally, like production
 *
 * The results pages read rolled-up data from docs/static/data, which `npm run site:data` (in the repo root) generates
 * from a results folder. Without it, the results pages say there's no data yet.
 *
 * Before building, this downloads the latest BrightScript grammar and highlights the benchmark code in that data (see
 * code-highlighting.mjs), so it looks the same as the code blocks in the docs.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { websiteDir, siteDataDir, repoDir } from '../config.mjs';
import { grammarPath, fallbackGrammarPath, highlightCode } from '../code-highlighting.mjs';

const buildDir = path.join(websiteDir, 'build');
const docusaurusBin = path.join(websiteDir, 'node_modules', '@docusaurus', 'core', 'bin', 'docusaurus.mjs');

/**
 * Run docusaurus, streaming its output, and throw if it fails
 */
function docusaurus(args, env = {}) {
    const result = spawnSync(process.execPath, [docusaurusBin, ...args], { cwd: websiteDir, stdio: 'inherit', env: { ...process.env, ...env } });
    if (result.status !== 0) {
        throw new Error(`docusaurus ${args[0]} exited with code ${result.status}`);
    }
}

/**
 * Download the latest BrightScript TextMate grammar from the vscode extension, so code is highlighted exactly like VS Code does.
 * Falls back to the copy committed in grammars/ if the download fails (same as the brighterscript docs site)
 */
async function downloadGrammar() {
    const url = 'https://raw.githubusercontent.com/rokucommunity/vscode-brightscript-language/master/syntaxes/brightscript.tmLanguage.json';
    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const grammar = await response.text();
        //make sure we actually got a grammar before overwriting the last good copy
        JSON.parse(grammar);
        fs.mkdirSync(path.dirname(grammarPath), { recursive: true });
        fs.writeFileSync(grammarPath, grammar);
        console.log(`[site] downloaded brightscript grammar from ${url}`);
    } catch (e) {
        console.warn(`[site] WARNING: failed to download the brightscript grammar (${e.message}). Using the committed copy in ${path.relative(repoDir, fallbackGrammarPath)}`);
        fs.mkdirSync(path.dirname(grammarPath), { recursive: true });
        fs.copyFileSync(fallbackGrammarPath, grammarPath);
    }
}

/**
 * Render a suite article (markdown from the comment block above `@suite`) to html, highlighting its code blocks
 */
async function renderArticle(markdown) {
    const { Marked } = await import('marked');
    const blocks = [];
    const marked = new Marked({
        renderer: {
            //leave a placeholder, since marked's renderer is synchronous and shiki isn't
            code({ text, lang }) {
                blocks.push({ text, lang: lang || 'brightscript' });
                return `<!--code:${blocks.length - 1}-->`;
            }
        }
    });
    let html = await marked.parse(markdown);
    for (let i = 0; i < blocks.length; i++) {
        let code;
        try {
            code = await highlightCode(blocks[i].text, blocks[i].lang);
        } catch {
            //(a language shiki doesn't know)
            code = await highlightCode(blocks[i].text, 'text');
        }
        html = html.replace(`<!--code:${i}-->`, `<div class="shiki-code-block"><div class="shiki-code-block__body">${code}</div></div>`);
    }
    return html;
}

/**
 * Add highlighted html for the benchmark code in each suite's summary.json (setupHtml, teardownHtml, tests[].codeHtml).
 * Done here rather than in the browser so visitors don't have to download shiki
 */
async function highlightSiteData() {
    const suitesDir = path.join(siteDataDir, 'suites');
    if (!fs.existsSync(suitesDir)) {
        return;
    }
    let count = 0;
    for (const key of fs.readdirSync(suitesDir)) {
        const file = path.join(suitesDir, key, 'summary.json');
        if (!fs.existsSync(file)) {
            continue;
        }
        const summary = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (summary.highlighted) {
            continue;
        }
        if (summary.setupCode) {
            summary.setupHtml = await highlightCode(summary.setupCode);
        }
        if (summary.teardownCode) {
            summary.teardownHtml = await highlightCode(summary.teardownCode);
        }
        //the suite's write-up (the comment block above @suite) is markdown. Code blocks in it get the same highlighting
        if (summary.article) {
            summary.articleHtml = await renderArticle(summary.article);
        }
        for (const test of summary.tests ?? []) {
            if (test.code) {
                test.codeHtml = await highlightCode(test.code);
            }
        }
        summary.highlighted = true;
        fs.writeFileSync(file, JSON.stringify(summary));
        count++;
    }
    if (count) {
        console.log(`[site] highlighted the benchmark code for ${count} suite(s)`);
    }

    //the one-line snippets on the cards (index.json: each ranked approach, and each quick win's two sides)
    const indexFile = path.join(siteDataDir, 'index.json');
    if (fs.existsSync(indexFile)) {
        const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
        if (!index.highlighted) {
            const cache = new Map();
            const highlight = async (item) => {
                if (item?.snippet) {
                    if (!cache.has(item.snippet)) {
                        cache.set(item.snippet, await highlightCode(item.snippet));
                    }
                    item.snippetHtml = cache.get(item.snippet);
                }
            };
            for (const suite of index.suites ?? []) {
                for (const t of [...(suite.ranking?.tests ?? []), ...(suite.ranking?.baselines ?? [])]) {
                    await highlight(t);
                }
                await highlight(suite.quickWin?.common);
                await highlight(suite.quickWin?.fastest);
            }
            index.highlighted = true;
            fs.writeFileSync(indexFile, JSON.stringify(index));
            console.log(`[site] highlighted ${cache.size} card snippet(s)`);
        }
    }
}

function warnIfNoData() {
    if (!fs.existsSync(path.join(siteDataDir, 'index.json'))) {
        console.warn(`[site] WARNING: no results data in ${siteDataDir}. The results pages will be empty. Run \`npm run site:data\` in the repo root first.`);
    }
}

const [command, ...args] = process.argv.slice(2);
//`--root`: serve the site at / instead of /bsbench/ (handy for a dev server opened from another machine)
const atRoot = args.includes('--root');
const rest = args.filter(x => x !== '--root');
const env = atRoot ? { DOCS_BASE_URL: '/' } : {};
try {
    if (command === 'start' || command === 'build') {
        await downloadGrammar();
        await highlightSiteData();
    }
    if (command === 'start') {
        warnIfNoData();
        docusaurus(['start', ...rest], env);
    } else if (command === 'build') {
        warnIfNoData();
        fs.rmSync(buildDir, { recursive: true, force: true });
        docusaurus(['build', '--out-dir', buildDir, ...rest], env);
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
