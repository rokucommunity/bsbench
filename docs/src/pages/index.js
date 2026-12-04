/**
 * The dashboard (home page). Built around the question developers come with: "what's the fastest way to do X?"
 *
 * Every answer is platform-wide (across every Roku model we test), because apps ship to all of them at once. Roku OS
 * changes are secondary: shown only when an approach clearly got faster or slower everywhere.
 */
import React, { useState } from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { useHistory } from '@docusaurus/router';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useIndex, useData, useMetricPreference } from '../components/results/data';
import OsChangeRow from '../components/results/OsChangeRow';
import { InlineMarkdown, describeRatio } from '../components/results/ui';
import AnswerCard from '../components/results/AnswerCard';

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
                        Side-by-side benchmarks of common BrightScript and SceneGraph code.
                    </p>
                    {index && <SuiteSearch suites={suites} />}
                </div>
            </header>

            {/* each section is a full-width band; bands alternate background (see .dash-band) */}
            <main className="dash">
                {indexState.loading && <Band><p className="results-muted">Loading results…</p></Band>}
                {!indexState.loading && !hasData && (
                    <Band>
                        <p className="results-muted">No results have been published yet. Once the first run finishes, this page shows which BrightScript patterns are fastest.</p>
                    </Band>
                )}

                {hasData && <Band><QuickWins index={index} suites={suites} /></Band>}
                {hasData && overview?.osLatestChanges?.changes.length > 0 && <Band><OsLatestChanges data={overview.osLatestChanges} /></Band>}
                {index && <Band><Categories index={index} /></Band>}
            </main>

            {/* a full-width band, like the hero at the top */}
            <section className="dash-hero dash-cta">
                <div className="container dash-cta__inner">
                    <img className="dash-cta__mark" src={useBaseUrl('/img/logo.svg')} alt="" aria-hidden="true" />
                    <h2 className="dash-cta__title">Got a benchmark?</h2>
                    <p className="dash-cta__text">
                        If there's something you'd like measured, we'd love to hear about it. Open a GitHub issue or add a
                        benchmark yourself. There's always room for more!
                    </p>
                    <div className="dash-cta__buttons">
                        <Link className="button button--lg dash-cta__primary" to="/docs/writing-benchmarks">Add a benchmark</Link>
                        <Link className="button button--lg dash-hero__outline" href={`${siteConfig.customFields.repoUrl}/issues/new`}>Open a GitHub issue</Link>
                    </div>
                </div>
            </section>
        </Layout>
    );
}

/** a full-width band holding one home section */
function Band({ children }) {
    return (
        <div className="dash-band">
            <div className="container">{children}</div>
        </div>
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
                {wins.map(suite => <AnswerCard key={suite.key} index={index} suite={suite} />)}
            </div>
            <div className="dash-answers__more">
                <Link className="button button--primary button--lg" to="/benchmarks">See all {suites.length} benchmarks</Link>
            </div>
        </section>
    );
}

/**
 * The biggest changes from the previous Roku OS to the latest, faster or slower (see computeLatestOsChanges in
 * scripts/src/site/rollup.ts). Links to the Roku OS page for the full list
 */
function OsLatestChanges({ data }) {
    const [metric] = useMetricPreference();
    const speedups = data.changes.filter(c => c.change > 1);
    const regressions = data.changes.filter(c => c.change < 1);
    const from = shortFirmware(data.from);
    const to = shortFirmware(data.to);
    const key = (c) => `${c.suite}|${c.test}`;
    const group = (kind, title, list) => list.length > 0 && (
        <div className={`os-changes__panel os-changes__panel--${kind}`}>
            <div className="os-changes__head">
                <span className="os-changes__label"><span className="os-changes__dot" aria-hidden="true" />{title}</span>
                <span className="os-changes__count">{list.length} benchmark{list.length === 1 ? '' : 's'}</span>
            </div>
            {list.map(c => <OsChangeRow key={key(c)} change={c} metric={metric} />)}
            <div className="os-changes__foot">
                <span className="os-changes__legend"><span className="os-changes__swatch os-changes__swatch--before" />{from} baseline</span>
                <span className="os-changes__legend"><span className="os-changes__swatch os-changes__swatch--after" />{to} current</span>            </div>
        </div>
    );
    return (
        <section className="dash-section">
            <div className="dash-section__header os-changes__header">
                <h2 className="os-changes__title">
                    Biggest changes
                    <span className="os-changes__versions">
                        Roku OS {from} <span aria-label="to">→</span> <span className="os-changes__to">{to}</span>
                    </span>
                </h2>
                <div className="os-changes__actions">
                    <Link to={`/roku-os?from=${encodeURIComponent(data.from)}&to=${encodeURIComponent(data.to)}`}>See all changes →</Link>
                </div>
            </div>
            <p className="results-muted results-small dash-section__lede">
                Same code, new Roku OS. Roku OS {to} made these faster or slower without a single line changing, on every model we test.
            </p>
            <div className="os-changes">
                {group('up', 'Biggest speedups', speedups)}
                {group('down', 'Biggest regressions', regressions)}
            </div>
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
