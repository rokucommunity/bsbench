/**
 * The dashboard (home page). Built around the question developers come with: "what's the fastest way to do X?"
 *
 * Every answer is platform-wide (across every Roku model we test), because apps ship to all of them at once. Roku OS
 * changes are secondary: shown only when an approach clearly got faster or slower everywhere.
 */
import React, { useMemo, useState } from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { useHistory } from '@docusaurus/router';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useIndex, useData, useMetricPreference, firmwareLabel, formatOpsPerSec, formatDuration } from '../components/results/data';
import { InlineMarkdown, formatChange, describeRatio } from '../components/results/ui';
import AnswerCard from '../components/results/AnswerCard';
import ChartCanvas from '../components/results/ChartCanvas';

const suiteUrl = (key) => `/benchmarks/suite?key=${encodeURIComponent(key)}`;
//how many quick wins the home page shows before sending people to the full list
const MAX_WINS = 6;
//"16.1.4" from "16.1.4.1210"
const shortFirmware = (fw) => (fw ?? '').split('.').slice(0, 3).join('.');

export default function Dashboard() {
    const { siteConfig } = useDocusaurusContext();
    const indexState = useIndex();
    const overviewState = useData('overview.json');
    const index = indexState.data;
    const overview = overviewState.data;
    const hasData = index?.runCount > 0;
    const suites = index?.suites.filter(s => !s.retired) ?? [];

    return (
        <Layout title="BrightScript benchmarks" description={siteConfig.tagline}>
            <header className="dash-hero">
                <div className="container">
                    <h1 className="dash-hero__title">Write faster BrightScript</h1>
                    <p className="dash-hero__tagline">
                        Side-by-side benchmarks of common BrightScript and SceneGraph code, run every night on real Roku devices.
                    </p>
                    {index && <SuiteSearch suites={suites} />}
                </div>
            </header>

            <main className="container margin-vert--lg dash">
                {indexState.loading && <p className="results-muted">Loading results…</p>}
                {!indexState.loading && !hasData && (
                    <section className="dash-section">
                        <p className="results-muted">No results have been published yet. Once the nightly runs start, this page shows which BrightScript patterns are fastest.</p>
                    </section>
                )}

                {hasData && <QuickWins index={index} suites={suites} />}
                {hasData && overview?.osTrend && <OsTrend trend={overview.osTrend} />}
                {hasData && overview?.osLatestChanges?.changes.length > 0 && <OsLatestChanges data={overview.osLatestChanges} />}
                {index && <Categories index={index} />}

                <section className="dash-section dash-contribute">
                    <h2>Missing a benchmark?</h2>
                    <p>
                        Wondering whether one way of writing something is faster than another? Add it. A benchmark is a short
                        BrighterScript file, and once it's merged it runs every night on every device here.
                    </p>
                    <div className="dash-contribute__buttons">
                        <Link className="button button--primary" to="/docs/writing-benchmarks">How to write a benchmark</Link>
                        <Link className="button button--secondary" href={`${siteConfig.customFields.repoUrl}/issues/new`}>Suggest one on GitHub</Link>
                    </div>
                </section>
            </main>
        </Layout>
    );
}

/**
 * "Find a benchmark" box: matches questions, titles and descriptions as you type
 */
function SuiteSearch({ suites }) {
    const [text, setText] = useState('');
    const history = useHistory();
    const libraryUrl = useBaseUrl('/benchmarks');
    const needle = text.trim().toLowerCase();
    const matches = needle
        ? suites.filter(s => [s.question, s.title, s.description, s.key, ...(s.ranking?.tests.map(t => t.name) ?? [])].some(x => x?.toLowerCase().includes(needle))).slice(0, 8)
        : [];
    return (
        <form className="dash-search" role="search" onSubmit={e => {
            e.preventDefault();
            history.push(`${libraryUrl}?q=${encodeURIComponent(text)}`);
        }}>
            <input type="search" value={text} onChange={e => setText(e.target.value)} aria-label="Search benchmarks"
                placeholder="Try “string”, “type check”, “array” or “node field”" />
            {needle && (
                <div className="dash-search__results">
                    {matches.length === 0 && <div className="dash-search__empty">No benchmarks match “{text}”.</div>}
                    {matches.map(s => {
                        const winner = s.ranking?.tests[0];
                        const runnerUp = s.ranking?.tests[1];
                        return (
                            <Link key={s.key} className="dash-search__result" to={suiteUrl(s.key)}>
                                <span className="dash-search__title">{s.question ?? s.title}</span>
                                {winner && runnerUp && (
                                    <span className="dash-search__answer">
                                        <strong>{winner.name}</strong> is {describeRatio(runnerUp.relative)} <strong>{runnerUp.name}</strong>
                                    </span>
                                )}
                            </Link>
                        );
                    })}
                </div>
            )}
        </form>
    );
}

/**
 * The featured questions (`@suite({ featured: true, question })`), each with every approach ranked
 */
/**
 * The biggest wins: suites where the way most people write it (`@test({ common: true })`) is much slower than the
 * fastest approach, biggest gain first
 */
function QuickWins({ index, suites }) {
    const wins = suites
        .filter(s => s.quickWin)
        .sort((a, b) => b.quickWin.ratio - a.quickWin.ratio)
        .slice(0, MAX_WINS);
    if (!wins.length) {
        return null;
    }
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>Quick wins</h2>
                <Link to="/benchmarks">All {suites.length} benchmarks →</Link>
            </div>
            <p className="results-muted results-small dash-section__lede">
                Common BrightScript code, and the faster way to write it, biggest gain first. Measured on every Roku model we test, on its latest Roku OS.
            </p>
            <div className="dash-answers">
                {wins.map(suite => <AnswerCard key={suite.key} index={index} suite={suite} showWin limit={4} />)}
            </div>
            <div className="dash-answers__more">
                <Link className="button button--primary button--lg" to="/benchmarks">See all {suites.length} benchmarks</Link>
            </div>
        </section>
    );
}

/**
 * The biggest changes from the previous Roku OS to the latest, faster or slower, as diverging bars: green to the right
 * for faster, red to the left for slower (see computeLatestOsChanges in scripts/src/site/rollup.ts)
 */
function OsLatestChanges({ data }) {
    const [metric] = useMetricPreference();
    //bars are scaled by log(change), so 2x faster and 2x slower are the same length
    const maxLog = Math.max(...data.changes.map(c => Math.abs(Math.log(c.change))));
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>Biggest changes in Roku OS {shortFirmware(data.to)}</h2>
                <span className="results-muted results-small">compared with Roku OS {shortFirmware(data.from)}</span>
            </div>
            <div className="results-panel dash-changes">
                {data.changes.map(c => {
                    const faster = c.change > 1;
                    const width = `${Math.max(4, (Math.abs(Math.log(c.change)) / maxLog) * 100)}%`;
                    return (
                        <Link key={`${c.suite}|${c.test}`} className="dash-change" to={suiteUrl(c.suite)}>
                            <div className="dash-change__what">
                                <div className="dash-change__test">{c.testName}{c.variantName ? ` · ${c.variantName}` : ''}</div>
                                <div className="results-muted results-small">{c.suiteTitle}</div>
                            </div>
                            <div className="dash-change__chart">
                                <div className="dash-change__bar" aria-hidden="true">
                                    <div className="dash-change__half dash-change__half--slower">
                                        {!faster && <div className="dash-change__fill is-slower" style={{ width }} />}
                                    </div>
                                    <div className="dash-change__half dash-change__half--faster">
                                        {faster && <div className="dash-change__fill is-faster" style={{ width }} />}
                                    </div>
                                </div>
                                <BeforeAfter fromUs={c.fromUs} toUs={c.toUs} metric={metric} />
                            </div>
                            <div className={`dash-change__pct ${faster ? 'is-faster' : 'is-slower'}`}>
                                {formatChange(c.change).replace(/^[+−]/, '')} {faster ? 'faster' : 'slower'}
                            </div>
                        </Link>
                    );
                })}
            </div>
            <p className="results-note">
                Each test compared with itself on the same device model, and counted only when every model that ran both versions moved the same way. One test per benchmark.
            </p>
        </section>
    );
}

/**
 * "310,480 → 418,571 ops/sec" / "3.22 → 2.39 µs/op": the unit once when both values share it
 */
function BeforeAfter({ fromUs, toUs, metric }) {
    const format = metric === 'ops' ? formatOpsPerSec : (us) => `${formatDuration(us)}/op`;
    const [fromValue, fromUnit] = splitUnit(format(fromUs));
    const [toValue, toUnit] = splitUnit(format(toUs));
    return (
        <div className={`dash-change__times ${metric === 'ops' ? 'metric-ops' : 'metric-time'}`}>
            {fromValue}{fromUnit !== toUnit && <span className="metric-unit">{fromUnit}</span>}
            <span className="dash-change__arrow">→</span>
            {toValue}<span className="metric-unit">{toUnit}</span>
        </div>
    );
}

function splitUnit(text) {
    const space = text.indexOf(' ');
    return space < 0 ? [text, ''] : [text.slice(0, space), text.slice(space + 1)];
}

/**
 * Is Roku OS getting faster? The latest version vs. the one before as one big number, and a small line across every
 * version. Each test is only compared with itself (see computeOsTrend in scripts/src/site/rollup.ts)
 */
function OsTrend({ trend }) {
    const versions = trend.versions;
    const latest = versions[versions.length - 1];
    const config = useMemo(() => ({
        type: 'line',
        data: {
            labels: versions.map(v => shortFirmware(v.fw)),
            datasets: [{
                label: 'Overall speed',
                data: versions.map(v => (v.index - 1) * 100),
                borderColor: '#9d69d6',
                backgroundColor: '#9d69d6',
                borderWidth: 2.5,
                pointRadius: 4,
                tension: 0.25,
                raw: versions
            }]
        },
        options: {
            interaction: { mode: 'index', intersect: false },
            scales: {
                x: { grid: { display: false } },
                //at least ±5%, so normal sub-1% drift looks as small as it is
                y: { suggestedMin: -5, suggestedMax: 5, ticks: { callback: (v) => `${v > 0 ? '+' : ''}${v}%` } }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        title: (items) => `Roku OS ${firmwareLabel(versions[items[0].dataIndex].fw)}`,
                        label: (item) => {
                            const v = versions[item.dataIndex];
                            const overall = `${formatChange(v.index)} vs. Roku OS ${shortFirmware(versions[0].fw)}`;
                            return v.change ? [overall, `${formatChange(v.change)} vs. ${shortFirmware(v.previous)} (${v.tests.toLocaleString()} tests, ${v.models} model${v.models === 1 ? '' : 's'})`] : overall;
                        }
                    }
                }
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [trend]);
    if (versions.length < 2 || !latest.change) {
        return null;
    }
    const pct = formatChange(latest.change);
    const same = pct === '±0%' || Math.abs(latest.change - 1) < 0.01;
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>Is Roku OS getting faster?</h2>
            </div>
            <div className="results-panel dash-os-trend">
                <div className="dash-os-trend__headline">
                    <div className={`dash-os-trend__number ${same ? '' : latest.change > 1 ? 'is-faster' : 'is-slower'}`}>
                        {same ? 'About the same' : `${pct.replace(/^[+−]/, '')} ${latest.change > 1 ? 'faster' : 'slower'}`}
                    </div>
                    <div className="dash-os-trend__label">
                        Roku OS {shortFirmware(latest.fw)} vs. {shortFirmware(latest.previous)}
                        <div className="results-muted results-small">across {latest.tests.toLocaleString()} tests on {latest.models} Roku model{latest.models === 1 ? '' : 's'}</div>
                    </div>
                </div>
                <div className="dash-os-trend__chart">
                    <ChartCanvas config={config} height={180} />
                </div>
            </div>
            <p className="results-note">
                Every test is compared with itself on the previous Roku OS version, on the same device model, then averaged. The line chains those changes from the oldest version.
            </p>
        </section>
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
