/**
 * The benchmark library: every suite as a card, grouped by category, with search and category filters
 */
import React from 'react';
import Link from '@docusaurus/Link';
import { useIndex, useQuery } from '../../components/results/data';
import { ResultsLayout, Badge, DataState, InlineMarkdown, describeSlower } from '../../components/results/ui';

export default function BenchmarksPage() {
    const state = useIndex();
    const [query, setQuery] = useQuery();
    const notReady = DataState({ state });
    if (notReady) {
        return <ResultsLayout title="Benchmarks">{notReady}</ResultsLayout>;
    }
    const index = state.data;
    const search = query.get('q') ?? '';
    const category = index.categories.some(c => c.key === query.get('category')) ? query.get('category') : '';
    const showRetired = query.get('retired') === '1';

    const needle = search.toLowerCase();
    const matches = index.suites.filter(s => (showRetired || !s.retired) &&
        (!category || s.category === category) &&
        (!needle || [s.question, s.title, s.name, s.key, s.description, ...(s.ranking?.tests.map(t => t.name) ?? [])].some(x => x?.toLowerCase().includes(needle))));
    const retiredCount = index.suites.filter(s => s.retired).length;

    //group by category, in the catalog's category order; anything uncategorized goes last
    const groups = [...index.categories, { key: undefined, label: 'Other', description: '' }]
        .map(c => ({ ...c, suites: matches.filter(s => (s.category ?? undefined) === c.key || (c.key === undefined && !index.categories.some(x => x.key === s.category))) }))
        .filter(g => g.suites.length > 0);

    return (
        <ResultsLayout title="Benchmarks" description="Every BrightScript and SceneGraph benchmark in bsbench, by topic">
            <h1>Benchmarks</h1>
            <p className="results-muted">{index.suites.filter(s => !s.retired).length} benchmarks. Each one compares a few ways of doing the same thing, measured nightly on real Roku hardware.</p>

            <div className="library-filters">
                <input type="search" placeholder="Search benchmarks…" value={search} onChange={e => setQuery({ q: e.target.value }, true)} aria-label="Search benchmarks" />
                <div className="library-chips" role="group" aria-label="Category">
                    <button type="button" className={!category ? 'active' : ''} onClick={() => setQuery({ category: '' }, true)}>All</button>
                    {index.categories.filter(c => c.suiteCount > 0).map(c => (
                        <button key={c.key} type="button" className={category === c.key ? 'active' : ''} onClick={() => setQuery({ category: c.key }, true)}>
                            {c.label} <span>{c.suiteCount}</span>
                        </button>
                    ))}
                </div>
                {retiredCount > 0 && (
                    <label className="results-checkbox">
                        <input type="checkbox" checked={showRetired} onChange={e => setQuery({ retired: e.target.checked ? '1' : '' }, true)} />
                        show {retiredCount} retired
                    </label>
                )}
            </div>

            {groups.length === 0 && <div className="results-empty">No benchmarks match.</div>}
            {groups.map(group => (
                <section key={group.key ?? 'other'} className="library-group">
                    <h2>{group.label}</h2>
                    {group.description && <p className="results-muted"><InlineMarkdown text={group.description} /></p>}
                    <div className="library-cards">
                        {group.suites.map(suite => <SuiteCard key={suite.key} suite={suite} />)}
                    </div>
                </section>
            ))}
        </ResultsLayout>
    );
}

function SuiteCard({ suite }) {
    const tests = suite.ranking?.tests ?? [];
    const winner = tests[0];
    const runnerUp = tests[1];
    const slowest = tests[tests.length - 1];
    return (
        <Link className="library-card" to={`/benchmarks/suite?key=${encodeURIComponent(suite.key)}`}>
            <div className="library-card__title">
                {suite.question ?? suite.title}
                {suite.retired && <> <Badge kind="warn">retired</Badge></>}
            </div>
            {suite.description && <div className="library-card__description"><InlineMarkdown text={suite.description} /></div>}
            {winner && runnerUp && (
                <div className="library-card__finding">
                    Fastest: <strong>{winner.name}</strong>
                    <span className="results-muted">
                        {' '}· next best {describeSlower(runnerUp.relative)}
                        {tests.length > 2 && `, slowest ${describeSlower(slowest.relative)}`}
                    </span>
                </div>
            )}
            {!winner && <div className="library-card__finding results-muted">Not run yet</div>}
            <div className="library-card__meta results-muted results-small">
                {suite.testCount} test{suite.testCount === 1 ? '' : 's'}
                {suite.variantCount > 0 && ` · ${suite.variantCount} variants`}
                {suite.hasArticle && ' · write-up'}
            </div>
        </Link>
    );
}
