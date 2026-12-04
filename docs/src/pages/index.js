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

            <main className="container margin-vert--lg dash">
                {indexState.loading && <p className="results-muted">Loading results…</p>}
                {!indexState.loading && !hasData && (
                    <section className="dash-section">
                        <p className="results-muted">No results have been published yet. Once the first run finishes, this page shows which BrightScript patterns are fastest.</p>
                    </section>
                )}

                {hasData && <QuickWins index={index} suites={suites} />}
                {hasData && <ItDepends index={index} suites={suites} />}
                {hasData && overview?.osLatestChanges?.changes.length > 0 && <OsLatestChanges data={overview.osLatestChanges} />}
                {index && <Categories index={index} />}

                <section className="dash-section dash-contribute">
                    <h2>Missing a benchmark?</h2>
                    <p>
                        bsbench is built by the Roku developer community. If there's a pattern you'd like to see measured, you can
                        add the benchmark yourself, or open a request and someone in the community can pick it up.
                    </p>
                    <div className="dash-contribute__buttons">
                        <Link className="button button--primary" to="/docs/writing-benchmarks">Write a benchmark</Link>
                        <Link className="button button--secondary" href={`${siteConfig.customFields.repoUrl}/issues/new`}>Request one</Link>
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
    //"58% faster" or "2.4x faster"
    const [mode, setMode] = useState('pct');
    const speedups = data.changes.filter(c => c.change > 1);
    const regressions = data.changes.filter(c => c.change < 1);
    const from = shortFirmware(data.from);
    const to = shortFirmware(data.to);
    const key = (c) => `${c.suite}|${c.test}|${c.variantName ?? ''}|${c.thread}`;
    const group = (kind, title, list) => list.length > 0 && (
        <div className={`os-changes__panel os-changes__panel--${kind}`}>
            <div className="os-changes__head">
                <span className="os-changes__label"><span className="os-changes__dot" aria-hidden="true" />{title}</span>
                <span className="os-changes__count">{list.length} benchmark{list.length === 1 ? '' : 's'}</span>
            </div>
            {list.map(c => <OsChangeRow key={key(c)} change={c} metric={metric} mode={mode} maxSpeedup={Math.max(...list.map(x => x.change))} />)}
            <div className="os-changes__foot">
                <span className="os-changes__legend"><span className="os-changes__swatch os-changes__swatch--before" />{from} baseline</span>
                <span className="os-changes__legend"><span className="os-changes__swatch os-changes__swatch--after" />{to} current</span>
                <span className="os-changes__sorted">Sorted by magnitude</span>
            </div>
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
                    <div className="os-changes__mode" role="group" aria-label="Show changes as">
                        <button type="button" className={mode === 'pct' ? 'is-active' : ''} onClick={() => setMode('pct')}>% delta</button>
                        <button type="button" className={mode === 'multiplier' ? 'is-active' : ''} onClick={() => setMode('multiplier')}>× multiplier</button>
                    </div>
                    <Link to={`/roku-os?from=${encodeURIComponent(data.from)}&to=${encodeURIComponent(data.to)}`}>See all changes →</Link>
                </div>
            </div>
            <div className="os-changes">
                {group('up', 'Biggest speedups', speedups)}
                {group('down', 'Biggest regressions', regressions)}
            </div>
        </section>
    );
}

//how many benchmarks each "It depends" panel lists
const MAX_DEPENDS = 5;
//a case's winner only changes when the new one beats the previous winner by more than this (otherwise it's a tie)
const FLIP_MARGIN = 1.05;
const APPROACH_COLORS = ['#34d399', '#a78bfa', '#fbbf24', '#38bdf8'];

/**
 * Benchmarks measured at several sizes (`@test({ case, approach })`) where the fastest approach changes with the size:
 * each case's winner, ties (within FLIP_MARGIN) going to the previous case's winner, grouped into runs
 */
function sizeFlips(suites) {
    return suites.flatMap(s => {
        const cases = s.ranking?.byCase ? s.ranking.cases : undefined;
        if (!cases?.length) {
            return [];
        }
        const runs = [];
        for (const c of cases) {
            const previous = runs[runs.length - 1]?.approach;
            const keep = previous && c.tests.find(t => t.approach === previous && t.relative < FLIP_MARGIN);
            const approach = keep ? previous : c.tests[0].approach;
            if (approach === previous) {
                runs[runs.length - 1].to = c.case;
                runs[runs.length - 1].count++;
            } else {
                runs.push({ approach, from: c.case, to: c.case, count: 1 });
            }
        }
        return runs.length > 1 ? [{ suite: s, runs, caseCount: cases.length }] : [];
    }).sort((a, b) => b.runs.length - a.runs.length || a.suite.title.localeCompare(b.suite.title)).slice(0, MAX_DEPENDS);
}

/**
 * When there's no single right answer: the fastest approach changes with the input size, or with the Roku model. Each
 * benchmark only ever compares its own approaches
 */
function ItDepends({ index, suites }) {
    const flips = sizeFlips(suites);
    const byDevice = suites.filter(s => s.ranking?.winnersByModel).slice(0, MAX_DEPENDS);
    if (!flips.length && !byDevice.length) {
        return null;
    }
    const modelName = (number) => {
        const m = index.models?.find(x => x.modelNumber === number);
        return m?.friendlyModelName ?? m?.modelName ?? number;
    };
    return (
        <section className="dash-section">
            <div className="dash-section__header">
                <h2>It depends</h2>
            </div>
            <p className="results-muted results-small dash-section__lede">
                Benchmarks where the fastest way isn't always the same: it changes with the input (its size or shape), or with the Roku it runs on.
            </p>
            <div className="os-changes">
                {flips.length > 0 && (
                    <div className="os-changes__panel depends__panel--size">
                        <div className="os-changes__head">
                            <span className="os-changes__label"><span className="os-changes__dot" aria-hidden="true" />Depends on the input</span>
                            <span className="os-changes__count">{flips.length} benchmark{flips.length === 1 ? '' : 's'}</span>
                        </div>
                        {flips.map(({ suite, runs, caseCount }) => {
                            const approaches = [...new Set(runs.map(r => r.approach))];
                            const color = (a) => APPROACH_COLORS[approaches.indexOf(a) % APPROACH_COLORS.length];
                            return (
                                <Link key={suite.key} className="depends__row" to={suiteUrl(suite.key)}>
                                    <div className="depends__title">{suite.question ?? suite.title}</div>
                                    <div className="depends__strip" aria-hidden="true">
                                        {runs.map((r, i) => (
                                            <div key={i} className="depends__segment" style={{ flexGrow: r.count, background: color(r.approach) }} title={`${r.approach}: ${r.from} – ${r.to}`} />
                                        ))}
                                    </div>
                                    <ul className="depends__runs">
                                        {runs.map((r, i) => (
                                            <li key={i}>
                                                <span className="depends__swatch" style={{ background: color(r.approach) }} />
                                                <span className="depends__approach">{r.approach}</span>
                                                <span className="depends__range">{r.from === r.to ? r.from : `${r.from} – ${r.to}`}</span>
                                            </li>
                                        ))}
                                    </ul>
                                    <span className="depends__note">{caseCount} cases</span>
                                </Link>
                            );
                        })}
                    </div>
                )}
                {byDevice.length > 0 && (
                    <div className="os-changes__panel depends__panel--device">
                        <div className="os-changes__head">
                            <span className="os-changes__label"><span className="os-changes__dot" aria-hidden="true" />Depends on the Roku</span>
                            <span className="os-changes__count">{byDevice.length} benchmark{byDevice.length === 1 ? '' : 's'}</span>
                        </div>
                        {byDevice.map(suite => {
                            const name = (test) => suite.ranking.tests.find(t => t.test === test)?.name ?? test;
                            const approaches = [...new Set(suite.ranking.winnersByModel.map(w => w.test))];
                            const color = (a) => APPROACH_COLORS[approaches.indexOf(a) % APPROACH_COLORS.length];
                            return (
                                <Link key={suite.key} className="depends__row" to={suiteUrl(suite.key)}>
                                    <div className="depends__title">{suite.question ?? suite.title}</div>
                                    <ul className="depends__runs">
                                        {suite.ranking.winnersByModel.map(w => (
                                            <li key={w.model}>
                                                <span className="depends__swatch" style={{ background: color(w.test) }} />
                                                <span className="depends__range">{modelName(w.model)}</span>
                                                <span className="depends__approach">{name(w.test)}</span>
                                                <span className="depends__range">by {formatMargin(w.margin)}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </Link>
                            );
                        })}
                    </div>
                )}
            </div>
        </section>
    );
}

/** how much the winner beats its runner-up: "12%" or "2.1x" */
const formatMargin = (ratio) => ratio < 2 ? `${Math.round((ratio - 1) * 100)}%` : `${ratio.toFixed(1)}x`;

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
