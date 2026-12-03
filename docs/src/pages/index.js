/**
 * The dashboard (home page): is BrightScript getting faster or slower across Roku OS updates, what changed in the latest
 * builds, the most striking findings, and a way into the benchmark library.
 */
import React, { useMemo } from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { useIndex, useData, formatDate, modelLabel, firmwareLabel, color, UNIT_DASHES, formatNumber } from '../components/results/data';
import { InlineMarkdown, describeRatio, formatChange, CategoryBadge } from '../components/results/ui';
import ChartCanvas from '../components/results/ChartCanvas';
//markdown, so its code block gets the same shiki highlighting as the docs. (It lives outside src/pages so only the docs
//plugin compiles it: the docs plugin's content folder is all of docs/, and two plugins compiling one file breaks it)
import LandingExample from '../components/LandingExample.md';

export default function Dashboard() {
    const { siteConfig } = useDocusaurusContext();
    const indexState = useIndex();
    const overviewState = useData('overview.json');
    const index = indexState.data;
    const overview = overviewState.data;
    const hasData = index?.runCount > 0;

    return (
        <Layout title="BrightScript benchmarks" description={siteConfig.tagline}>
            <header className="dash-hero">
                <div className="container">
                    <h1 className="dash-hero__title">How fast is BrightScript?</h1>
                    <p className="dash-hero__tagline">
                        Every night, bsbench times {index ? index.suites.reduce((a, s) => a + (s.retired ? 0 : s.testCount), 0) : 'hundreds of'} BrightScript
                        and SceneGraph patterns on real Roku devices, so you can see what's fast, what's slow, and what each Roku OS update changed.
                    </p>
                    <div className="dash-hero__buttons">
                        <Link className="button button--secondary button--lg" to="/benchmarks">Browse benchmarks</Link>
                        <Link className="button button--outline button--lg dash-hero__outline" to="/docs/running">Run it yourself</Link>
                    </div>
                    {hasData && (
                        <p className="dash-hero__stats">
                            {index.models.length} Roku model{index.models.length === 1 ? '' : 's'} · {index.runCount} runs · last run {formatDate(index.lastRunAt)}
                        </p>
                    )}
                </div>
            </header>

            <main className="container margin-vert--lg dash">
                {indexState.loading && <p className="results-muted">Loading results…</p>}
                {!indexState.loading && !hasData && (
                    <section className="dash-section">
                        <p className="results-muted">No results have been published yet. Once the nightly runs start, this page shows how BrightScript performance changes across Roku OS updates.</p>
                    </section>
                )}

                {hasData && overview && <SpeedIndex index={index} overview={overview} />}
                {hasData && overview && <OsChanges index={index} overview={overview} />}
                {hasData && <Findings index={index} />}
                {index && <Categories index={index} />}

                <section className="dash-section dash-example">
                    <div className="dash-section__header">
                        <h2>What a benchmark looks like</h2>
                        <Link to="/docs/writing-benchmarks">Writing benchmarks →</Link>
                    </div>
                    <p>A suite is a BrighterScript namespace. Each <code>@test</code> runs in a timed loop, and <code>setup()</code> runs outside the timer. The tests in a suite are compared against each other.</p>
                    <LandingExample />
                </section>
            </main>
        </Layout>
    );
}

/**
 * The headline chart: one line per device unit, showing how much faster or slower it is than on its first Roku OS build
 */
function SpeedIndex({ index, overview }) {
    const series = overview.speedIndex.filter(s => s.points.length > 0);
    const models = Array.from(new Set(series.map(s => s.model))).sort();
    const config = useMemo(() => {
        const markers = [];
        const datasets = series.map(s => {
            const modelIndex = models.indexOf(s.model);
            const unitIndex = series.filter(x => x.model === s.model).indexOf(s);
            for (let i = 1; i < s.points.length; i++) {
                if (s.points[i][2] !== s.points[i - 1][2]) {
                    markers.push({ x: s.points[i][0] * 1000, label: series.length === 1 ? `OS ${s.firmwares[s.points[i][2]]}` : '' });
                }
            }
            return {
                label: `${modelLabel(index, s.model)}${series.filter(x => x.model === s.model).length > 1 ? ` · ${s.unit}` : ''}`,
                borderColor: color(modelIndex),
                backgroundColor: color(modelIndex),
                borderDash: UNIT_DASHES[unitIndex % UNIT_DASHES.length],
                borderWidth: 2,
                pointRadius: s.points.length > 60 ? 0 : 2,
                tension: 0.2,
                data: s.points.map(p => ({ x: p[0] * 1000, y: (p[1] - 1) * 100, fw: s.firmwares[p[2]], base: s.baseFirmware, count: p[3] }))
            };
        });
        return {
            type: 'line',
            data: { datasets },
            options: {
                interaction: { mode: 'nearest', intersect: false },
                scales: {
                    x: { type: 'linear', ticks: { callback: (v) => formatDate(v), maxTicksLimit: 8 } },
                    //at least ±5%, so normal sub-1% drift between builds looks as small as it is instead of filling the chart
                    y: {
                        suggestedMin: -5,
                        suggestedMax: 5,
                        title: { display: true, text: '% faster than first Roku OS build' },
                        ticks: { callback: (v) => `${v > 0 ? '+' : ''}${Number.isInteger(v) ? v : v.toFixed(1)}%` }
                    }
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            title: (items) => formatDate(items[0].parsed.x),
                            label: (item) => `${item.dataset.label}: ${item.parsed.y >= 0 ? '+' : ''}${item.parsed.y.toFixed(1)}%`,
                            afterLabel: (item) => `Roku OS ${firmwareLabel(item.raw.fw)} vs. ${firmwareLabel(item.raw.base)} · ${item.raw.count} tests`
                        }
                    },
                    markers: { lines: markers }
                }
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [overview]);

    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>Is Roku OS getting faster?</h2>
                <span className="results-muted results-small">each line is one device, compared to its first Roku OS build · higher is faster</span>
            </div>
            <div className="results-panel">
                <ChartCanvas config={config} height={340} />
                <p className="results-note">
                    The speed index is the geometric mean of every test's speed relative to the same test on that device's first Roku OS build.
                    Dashed vertical lines mark Roku OS updates.
                </p>
            </div>
        </section>
    );
}

/**
 * Per hardware model: how its latest Roku OS build compares to the previous one, and the biggest winners and losers
 */
function OsChanges({ index, overview }) {
    if (!overview.osChanges.length) {
        return null;
    }
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>What changed in the latest Roku OS</h2>
            </div>
            <div className="dash-os-grid">
                {overview.osChanges.map(change => (
                    <div className="results-panel dash-os" key={change.model}>
                        <div className="dash-os__model">{modelLabel(index, change.model)}</div>
                        <div className="results-muted results-small">Roku OS {firmwareLabel(change.from)} → {firmwareLabel(change.to)}</div>
                        <div className={`dash-os__overall ${change.overall >= 1 ? 'is-faster' : 'is-slower'}`}>
                            {formatChange(change.overall)} <span>overall</span>
                        </div>
                        <div className="results-small results-muted">
                            {change.fasterCount} faster · {change.slowerCount} slower · {change.comparedCount - change.fasterCount - change.slowerCount} within 3%, across {change.comparedCount} tests
                        </div>
                        <MoverList title="Biggest speedups" items={change.faster.slice(0, 4)} />
                        <MoverList title="Biggest slowdowns" items={change.slower.slice(0, 4)} />
                    </div>
                ))}
            </div>
        </section>
    );
}

function MoverList({ title, items }) {
    if (!items.length) {
        return null;
    }
    return (
        <div className="dash-movers">
            <div className="dash-movers__title">{title}</div>
            <ul>
                {items.map((m, i) => (
                    <li key={i}>
                        <span className={`dash-movers__change ${m.change >= 1 ? 'is-faster' : 'is-slower'}`}>{formatChange(m.change)}</span>
                        <Link to={`/benchmarks/suite?key=${encodeURIComponent(m.suite)}`}>{m.suiteTitle}</Link>
                        <span className="results-muted">: {m.testName}{m.variantName ? ` ${m.variantName}` : ''}{m.thread !== 'main' ? ` [${m.thread}]` : ''}</span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * The suites with the biggest gap between their fastest and slowest approach: the "did you know" findings
 */
function Findings({ index }) {
    const featured = index.suites
        .filter(s => !s.retired && s.headline && s.headline.testCount >= 2 && s.headline.testCount <= 10 && s.key !== 'baseline')
        .sort((a, b) => b.headline.ratio - a.headline.ratio)
        .slice(0, 6);
    if (!featured.length) {
        return null;
    }
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>Biggest differences</h2>
                <Link to="/benchmarks">All {index.suites.filter(s => !s.retired).length} benchmarks →</Link>
            </div>
            <div className="dash-findings">
                {featured.map(suite => <FindingCard key={suite.key} index={index} suite={suite} />)}
            </div>
        </section>
    );
}

function FindingCard({ index, suite }) {
    const h = suite.headline;
    const fastestOps = 1_000_000 / h.fastest.us;
    const slowestOps = 1_000_000 / h.slowest.us;
    return (
        <Link className="dash-finding" to={`/benchmarks/suite?key=${encodeURIComponent(suite.key)}`}>
            <div className="dash-finding__top">
                <CategoryBadge index={index} category={suite.category} asText />
            </div>
            <div className="dash-finding__title">{suite.title}</div>
            <div className="dash-finding__text">
                <strong>{h.fastest.name}</strong> is {describeRatio(h.ratio)} <strong>{h.slowest.name}</strong>
            </div>
            <div className="dash-finding__bars" aria-hidden="true">
                <div className="dash-finding__bar dash-finding__bar--fast" style={{ width: '100%' }}><span>{formatNumber(fastestOps)}/s</span></div>
                <div className="dash-finding__bar dash-finding__bar--slow" style={{ width: `${Math.max(3, (slowestOps / fastestOps) * 100)}%` }} />
            </div>
            <div className="results-muted results-small">{modelLabel(index, h.model)} · Roku OS {h.fw.split('.').slice(0, 3).join('.')} · {h.thread} thread</div>
        </Link>
    );
}

function Categories({ index }) {
    const categories = index.categories.filter(c => c.suiteCount > 0);
    if (!categories.length) {
        return null;
    }
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>Browse by topic</h2>
            </div>
            <div className="dash-categories">
                {categories.map(c => (
                    <Link key={c.key} className="dash-category" to={`/benchmarks?category=${c.key}`}>
                        <div className="dash-category__label">{c.label}</div>
                        <div className="dash-category__description"><InlineMarkdown text={c.description} /></div>
                        <div className="results-small results-muted">{c.suiteCount} benchmark{c.suiteCount === 1 ? '' : 's'}</div>
                    </Link>
                ))}
            </div>
        </section>
    );
}
