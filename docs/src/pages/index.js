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
import { useIndex, useData, useMetricPreference, firmwareLabel, modelLabel } from '../components/results/data';
import { InlineMarkdown, formatChange, describeRatio, describeFaster, SpeedValue } from '../components/results/ui';
import AnswerCard from '../components/results/AnswerCard';
import ChartCanvas from '../components/results/ChartCanvas';
//markdown, so its code block gets the same shiki highlighting as the docs. (It lives outside src/pages so only the docs
//plugin compiles it: the docs plugin's content folder is all of docs/, and two plugins compiling one file breaks it)
import LandingExample from '../components/LandingExample.md';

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
                    <h1 className="dash-hero__title">What's the fastest way to do it in BrightScript?</h1>
                    <p className="dash-hero__tagline">
                        {suites.length || 'Dozens of'} benchmarks compare the different ways to write common BrightScript and SceneGraph code,
                        measured every night on real Roku devices.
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
                {hasData && overview?.osSpeedups?.length > 0 && <OsSpeedups index={index} speedups={overview.osSpeedups} />}
                {index && <Categories index={index} />}

                <section className="dash-section dash-example">
                    <div className="dash-section__header">
                        <h2>What a benchmark looks like</h2>
                        <Link to="/docs/writing-benchmarks">Writing benchmarks →</Link>
                    </div>
                    <p>A suite is a BrighterScript namespace. Each <code>@test</code> is one way of doing the same thing, run in a timed loop. <code>setup()</code> runs outside the timer.</p>
                    <LandingExample />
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
 * The approaches Roku OS releases sped up the most: the same test before and after, on the same device model
 * (see computeOsSpeedups in scripts/src/site/rollup.ts)
 */
function OsSpeedups({ index, speedups }) {
    const [metric] = useMetricPreference();
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>Biggest Roku OS speedups</h2>
            </div>
            <div className="results-panel dash-speedups">
                {speedups.map(s => (
                    <Link key={`${s.suite}|${s.test}`} className="dash-speedup" to={suiteUrl(s.suite)}>
                        <div className="dash-speedup__what">
                            <div className="dash-speedup__test">{s.testName}{s.variantName ? ` · ${s.variantName}` : ''}</div>
                            <div className="results-muted results-small">{s.suiteTitle}</div>
                        </div>
                        <div className="dash-speedup__numbers">
                            <SpeedValue us={s.example.fromUs} metric={metric} chip />
                            <span className="dash-speedup__arrow" aria-label="became">→</span>
                            <SpeedValue us={s.example.toUs} metric={metric} chip />
                            <div className="results-muted results-small">
                                Roku OS {shortFirmware(s.example.fromFw)} → {shortFirmware(s.example.toFw)} on {modelLabel(index, s.example.model)}
                            </div>
                        </div>
                        <div className="dash-speedup__gain">{describeFaster(s.change)}</div>
                    </Link>
                ))}
            </div>
            <p className="results-note">
                Each test compared with itself on the same device model, oldest Roku OS vs. newest. Only tests that got faster on every model count; the gain is the average across models.
            </p>
        </section>
    );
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
