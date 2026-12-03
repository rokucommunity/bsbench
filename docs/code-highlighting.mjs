/**
 * Syntax highlighting, done at build time with Shiki (https://shiki.style). Same setup as the brighterscript docs site.
 *
 * Shiki uses the same TextMate grammars and themes as VS Code, so BrightScript/BrighterScript code looks exactly like it does
 * in the vscode-brightscript-language extension. scripts/site.mjs downloads the latest grammar from that repo before every
 * build (falling back to the copy committed in grammars/).
 *
 * Used for:
 *  - code blocks in the docs pages and the landing page (`getRehypeCodeHighlighting`)
 *  - the benchmark code on the results pages, which comes from data files rather than markdown. scripts/site.mjs
 *    highlights it into the data files before building (`highlightCode`)
 *
 * Supported code block options (same syntax as docusaurus):
 *   ```brighterscript title="source/main.bs"     a title bar above the code
 *   ```brighterscript {2,4-6}                    highlight lines 2 and 4 through 6
 *   ```brighterscript showLineNumbers            line numbers
 *   print "hi" ' [!code highlight]               highlight a single line from a comment in the code
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import rehypeShiki from '@shikijs/rehype';
import { transformerMetaHighlight, transformerNotationHighlight } from '@shikijs/transformers';

const websiteDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Where scripts/site.mjs saves the downloaded brightscript grammar
 */
export const grammarPath = path.join(websiteDir, '.grammars', 'brightscript.tmLanguage.json');

/**
 * A committed copy of the grammar, for when the download fails
 */
export const fallbackGrammarPath = path.join(websiteDir, 'grammars', 'brightscript.tmLanguage.json');

//VS Code's default themes. Dark mode swaps to the `--shiki-dark` colors (see custom.css)
const themes = {
    light: 'light-plus',
    dark: 'dark-plus'
};

function getBrightscriptLang() {
    const file = fs.existsSync(grammarPath) ? grammarPath : fallbackGrammarPath;
    const grammar = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
        ...grammar,
        name: 'brightscript',
        //the docs use all sorts of names for brightscript code blocks (and shiki is case sensitive)
        aliases: ['brighterscript', 'BrightScript', 'BrighterScript', 'brs', 'bs', 'vb']
    };
}

function getLangs() {
    return [getBrightscriptLang(), 'typescript', 'javascript', 'json', 'jsonc', 'bash', 'shell', 'powershell', 'xml'];
}

/**
 * All the text in a hast node
 */
function toText(node) {
    if (node.type === 'text') {
        return node.value;
    }
    return (node.children ?? []).map(toText).join('');
}

/**
 * Docusaurus-style code block options that shiki doesn't handle on its own
 * @type {import('shiki').ShikiTransformer}
 */
const transformerDocusaurusMeta = {
    name: 'docusaurus-meta',
    pre(node) {
        //the code for the copy button: the rendered text, so it doesn't include `[!code ...]` comments (which shiki already removed)
        node.properties['data-code'] = toText(node);

        const meta = this.options.meta?.__raw ?? '';
        const title = /\btitle=(["'])(.*?)\1/.exec(meta)?.[2];
        if (title) {
            node.properties['data-title'] = title;
        }
        if (/\bshowLineNumbers\b/.test(meta)) {
            this.addClassToHast(node, 'line-numbers');
        }
    }
};

/**
 * The rehype plugin (and its options) that highlights every markdown code block
 * @returns {[typeof rehypeShiki, import('@shikijs/rehype').RehypeShikiOptions]}
 */
export function getRehypeCodeHighlighting() {
    return [rehypeShiki, {
        themes: themes,
        langs: getLangs(),
        fallbackLanguage: 'text',
        transformers: [
            transformerMetaHighlight(),
            transformerNotationHighlight({ matchAlgorithm: 'v3' }),
            transformerDocusaurusMeta
        ]
    }];
}

let highlighterPromise;

/**
 * Highlight a snippet of BrightScript into html (a `<pre class="shiki">`), with the same themes as the docs' code blocks
 */
export async function highlightCode(code, lang = 'brightscript') {
    const { createHighlighter } = await import('shiki');
    highlighterPromise ??= createHighlighter({ themes: Object.values(themes), langs: getLangs() });
    const highlighter = await highlighterPromise;
    return highlighter.codeToHtml(code, { lang: lang, themes: themes });
}
