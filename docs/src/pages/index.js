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
import { useIndex, useData, formatDate } from '../components/results/data';
import { InlineMarkdown, formatChange, CategoryBadge, RankingBars, rankingAgreement, describeRatio } from '../components/results/ui';
//markdown, so its code block gets the same shiki highlighting as the docs. (It lives outside src/pages so only the docs
//plugin compiles it: the docs plugin's content folder is all of docs/, and two plugins compiling one file breaks it)
import LandingExample from '../components/LandingExample.md';

const suiteUrl = (key) => `/benchmarks/suite?key=${encodeURIComponent(key)}`;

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
                        <p className="results-muted">No results have been published yet. Once the nightly runs start, this page shows which BrightScript patterns are fastest.</p>
                    </section>
                )}

                {hasData && <QuickAnswers index={index} suites={suites} />}
                {hasData && overview?.platformOsChanges && <PlatformOsChanges changes={overview.platformOsChanges} />}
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
function QuickAnswers({ index, suites }) {
    let featured = suites.filter(s => s.featured && s.ranking?.tests.length >= 2);
    //before any suite is featured, fall back to the ones with the biggest spread between approaches
    if (featured.length === 0) {
        featured = suites
            .filter(s => s.ranking?.tests.length >= 2 && s.ranking.tests.length <= 8 && s.key !== 'baseline')
            .sort((a, b) => b.ranking.tests[b.ranking.tests.length - 1].relative - a.ranking.tests[a.ranking.tests.length - 1].relative)
            .slice(0, 9);
    }
    //in category order, so related questions sit together
    const order = index.categories.map(c => c.key);
    featured = [...featured].sort((a, b) => (order.indexOf(a.category) - order.indexOf(b.category)) || a.title.localeCompare(b.title));
    if (!featured.length) {
        return null;
    }
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>The fastest way to…</h2>
                <Link to="/benchmarks">All {suites.length} benchmarks →</Link>
            </div>
            <p className="results-muted results-small dash-section__lede">
                Each approach is compared to the fastest one on every Roku model we test, on its latest Roku OS, and averaged. Longer bar is faster.
            </p>
            <div className="dash-answers">
                {featured.map(suite => (
                    <Link key={suite.key} className="dash-answer" to={suiteUrl(suite.key)}>
                        <div className="dash-answer__top">
                            <CategoryBadge index={index} category={suite.category} asText />
                        </div>
                        <div className="dash-answer__question">{suite.question ?? suite.title}</div>
                        <RankingBars ranking={suite.ranking} limit={6} />
                        <div className="dash-answer__footer results-muted results-small">
                            {rankingAgreement(suite.ranking)}
                            {suite.ranking.thread !== 'main' && ` · ${suite.ranking.thread} thread`}
                        </div>
                    </Link>
                ))}
            </div>
        </section>
    );
}

/**
 * Platform-wide: the approaches that got clearly faster or slower on the latest Roku OS update, on every model with data
 */
function PlatformOsChanges({ changes }) {
    if (!changes.comparedCount) {
        return null;
    }
    const items = [...changes.faster.slice(0, 4), ...changes.slower.slice(0, 4)];
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>Latest Roku OS update</h2>
            </div>
            <p className="dash-os-summary">
                {changes.changedCount === 0
                    ? <>No approach changed speed by more than 5% on the latest Roku OS update. Your code runs the same as before.</>
                    : <><strong>{changes.changedCount}</strong> of {changes.comparedCount} approaches changed speed by more than 5%, the same way on every device. Everything else stayed the same.</>}
            </p>
            {items.length > 0 && (
                <ul className="dash-os-list">
                    {items.map(c => (
                        <li key={`${c.suite}|${c.test}`}>
                            <span className={`dash-os-list__change ${c.change > 1 ? 'is-faster' : 'is-slower'}`}>
                                {formatChange(c.change).replace(/^[+−]/, '')} {c.change > 1 ? 'faster' : 'slower'}
                            </span>
                            <Link to={suiteUrl(c.suite)}>{c.suiteTitle}</Link>
                            <span className="results-muted">: {c.testName}</span>
                        </li>
                    ))}
                </ul>
            )}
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
