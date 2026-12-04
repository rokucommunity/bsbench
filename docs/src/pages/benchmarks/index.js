/**
 * The benchmark library: every suite as a card, A to Z, with search and category filters
 */
import React from 'react';
import { useIndex, useQuery } from '../../components/results/data';
import { ResultsLayout, DataState } from '../../components/results/ui';
import AnswerCard from '../../components/results/AnswerCard';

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
    //one list, A to Z by what each card shows as its heading; the category chips above do the grouping
    const sorted = [...matches].sort((a, b) => (a.question ?? a.title).localeCompare(b.question ?? b.title, undefined, { sensitivity: 'base' }));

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

            {sorted.length === 0 && <div className="results-empty">No benchmarks match.</div>}
            <div className="dash-answers">
                {sorted.map(suite => <AnswerCard key={suite.key} index={index} suite={suite} showChin={false} speedAsValue />)}
            </div>
        </ResultsLayout>
    );
}
