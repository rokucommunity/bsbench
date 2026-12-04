// @ts-check
import { themes as prismThemes } from 'prism-react-renderer';
import { docsDir, strictLinks, siteUrl, baseUrl, editBranch, repoUrl, resultsRepoUrl } from './config.mjs';
import remarkGithubAlerts from './remark-github-alerts.mjs';
import { getRehypeCodeHighlighting } from './code-highlighting.mjs';

const title = 'bsbench';

/**
 * See scripts/site.mjs for how the site gets built and served.
 * @type {import('@docusaurus/types').Config}
 */
const config = {
    title: title,
    //Rspack + SWC + Lightning CSS (@docusaurus/faster) instead of webpack + Babel: much faster dev starts and builds
    future: {
        faster: true,
        //required by faster's SSG worker threads
        v4: {
            removeLegacyPostBuildHeadAttribute: true
        }
    },
    tagline: 'Benchmarks for BrightScript and SceneGraph on real Roku hardware',
    //the badge (purple square) reads better as a browser tab icon; the navbar uses the transparent logo.svg
    favicon: 'img/logo-badge.svg',
    url: siteUrl,
    baseUrl: baseUrl,
    trailingSlash: false,

    organizationName: 'rokucommunity',
    projectName: 'bsbench',

    onBrokenLinks: strictLinks ? 'throw' : 'warn',
    onBrokenAnchors: 'warn',

    markdown: {
        //treat .md files as plain CommonMark (not MDX) so regular README-style markdown just works
        format: 'detect',
        hooks: {
            onBrokenMarkdownLinks: strictLinks ? 'throw' : 'warn'
        }
    },

    plugins: [
        //dev server only: send ETags, so a reload gets a 304 for unchanged bundles instead of re-downloading (and
        //re-gzipping) the ~6 MB dev main.js every time
        () => ({
            name: 'dev-server-etags',
            configureWebpack: (_config, isServer) => (isServer ? {} : { devServer: { devMiddleware: { etag: 'weak' } } })
        })
    ],

    //values the results pages need at runtime
    customFields: {
        repoUrl: repoUrl,
        resultsRepoUrl: resultsRepoUrl
    },

    presets: [
        [
            'classic',
            /** @type {import('@docusaurus/preset-classic').Options} */
            ({
                docs: {
                    path: docsDir,
                    routeBasePath: '/docs',
                    //the docs folder is also the site tooling's folder, so skip everything that isn't a page
                    exclude: ['**/_*.{js,jsx,ts,tsx,md,mdx}', '**/_*/**', 'README.md', 'src/**', 'static/**', 'scripts/**', 'grammars/**', 'node_modules/**', 'build/**', '.docusaurus/**', '.grammars/**'],
                    sidebarPath: './sidebars.js',
                    //must run before docusaurus' own admonitions plugin, which turns the result into admonitions
                    beforeDefaultRemarkPlugins: [remarkGithubAlerts],
                    rehypePlugins: [getRehypeCodeHighlighting()],
                    editUrl: ({ docPath }) => `${repoUrl}/edit/${editBranch}/docs/${docPath}`
                },
                blog: false,
                //the landing page and the results pages (src/pages)
                pages: {
                    rehypePlugins: [getRehypeCodeHighlighting()]
                },
                theme: {
                    customCss: './src/css/custom.css'
                }
            })
        ]
    ],

    themeConfig:
        /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
        ({
            metadata: [
                { name: 'description', content: 'bsbench measures the speed of BrightScript and SceneGraph patterns nightly on real Roku devices, across Roku OS versions.' }
            ],
            colorMode: {
                defaultMode: 'light',
                respectPrefersColorScheme: true
            },
            docs: {
                sidebar: {
                    hideable: true
                }
            },
            navbar: {
                title: title,
                logo: { alt: title, src: 'img/logo.svg' },
                //white text on the purple bar in both color modes (the color itself is set in custom.css)
                style: 'dark',
                items: [
                    { to: '/', label: 'Home', position: 'left', activeBaseRegex: '^/bsbench/?$' },
                    { to: '/benchmarks', label: 'Benchmarks', position: 'left' },
                    { to: '/roku-os', label: 'Roku OS', position: 'left' },
                    { to: '/devices', label: 'Devices', position: 'left' },
                    { to: '/runs', label: 'Runs', position: 'left' },
                    { to: '/docs', label: 'Docs', position: 'left', activeBasePath: '/docs' },
                    //site-wide µs/op vs ops/sec preference (src/components/MetricToggle.js)
                    { type: 'custom-metricToggle', position: 'right' },
                    { href: repoUrl, label: 'GitHub', position: 'right' }
                ]
            },
            footer: {
                style: 'dark',
                links: [
                    {
                        title: 'bsbench',
                        items: [
                            { label: 'Home', to: '/' },
                            { label: 'All benchmarks', to: '/benchmarks' },
                            { label: 'Running benchmarks', to: '/docs/running' },
                            { label: 'Writing benchmarks', to: '/docs/writing-benchmarks' }
                        ]
                    },
                    {
                        title: 'Community',
                        items: [
                            { label: 'RokuCommunity', href: 'https://rokucommunity.github.io' },
                            { label: 'Issues', href: `${repoUrl}/issues` },
                            { label: 'Roku Developers Slack', href: 'https://join.slack.com/t/rokudevelopers/shared_invite/zt-4vw7rg6v-NH46oY7hTktpRIBM_zGvwA' }
                        ]
                    },
                    {
                        title: 'More',
                        items: [
                            { label: 'GitHub', href: repoUrl },
                            { label: 'Raw results', href: resultsRepoUrl },
                            { label: 'Edit these docs', href: `${repoUrl}/tree/${editBranch}/docs` }
                        ]
                    }
                ],
                copyright: `Copyright © ${new Date().getFullYear()} RokuCommunity. Built with Docusaurus.`
            },
            //code blocks are highlighted by shiki (see code-highlighting.mjs). Prism only handles code in React pages
            prism: {
                theme: prismThemes.vsLight,
                darkTheme: prismThemes.vsDark,
                //BrightScript is close enough to Visual Basic for highlighting
                additionalLanguages: ['visual-basic', 'powershell', 'bash', 'json']
            }
        })
};

export default config;
