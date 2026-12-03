/**
 * Results overview: every hardware model, and every benchmark suite
 */
import React from 'react';
import Link from '@docusaurus/Link';
import { useIndex, useQuery, formatDate, modelLabel } from '../../components/results/data';
import { ResultsLayout, Panel, Badge, Stat, DataState } from '../../components/results/ui';

export default function ResultsPage() {
    const state = useIndex();
    const [query, setQuery] = useQuery();
    const search = query.get('q') ?? '';
    const showRetired = query.get('retired') === '1';
    const index = state.data;

    const notReady = DataState({ state });
    if (notReady) {
        return <ResultsLayout title="Results">{notReady}</ResultsLayout>;
    }

    const activeSuites = index.suites.filter(s => !s.retired);
    const needle = search.toLowerCase();
    const suites = index.suites.filter(s => (showRetired || !s.retired) && (!needle || s.name.toLowerCase().includes(needle) || s.key.includes(needle) || s.description?.toLowerCase().includes(needle)));
    const retiredCount = index.suites.length - activeSuites.length;

    return (
        <ResultsLayout title="Results" description="BrightScript benchmark results across Roku hardware and Roku OS versions">
            <h1>Benchmark results</h1>
            <p className="results-muted">Speed of BrightScript and SceneGraph patterns, measured nightly on real Roku hardware across Roku OS versions.</p>

            <div className="results-stats">
                <Stat value={activeSuites.length} label="benchmark suites" />
                <Stat value={activeSuites.reduce((a, s) => a + s.testCount, 0)} label="tests" />
                <Stat value={index.models.length} label="hardware models" />
                <Stat value={index.runCount} label="runs" />
                <Stat value={formatDate(index.lastRunAt)} label="latest run" />
            </div>

            {index.models.length > 0 && (
                <Panel title="Hardware">
                    <div className="results-cards">
                        {index.models.map(model => {
                            const majors = Array.from(new Set(model.firmwares.map(f => f.version.split('.')[0])));
                            const units = model.units.map(key => index.units.find(u => u.key === key));
                            return (
                                <div className="results-card" key={model.modelNumber}>
                                    <div className="results-card__title">
                                        <Link to={`/results/devices#model-${model.modelNumber}`}>{modelLabel(index, model.modelNumber)}</Link>
                                    </div>
                                    <div className="results-muted results-small">Roku OS {majors.join(', ')} · {model.firmwares.length} build{model.firmwares.length === 1 ? '' : 's'}</div>
                                    <div className="results-muted results-small">{units.map(u => `${u.key} on ${u.firmwares[u.firmwares.length - 1].version}`).join(' · ')}</div>
                                </div>
                            );
                        })}
                    </div>
                </Panel>
            )}

            <Panel>
                <div className="results-panel__header">
                    <h2>Benchmarks</h2>
                    <div className="results-controls results-controls--inline">
                        <input type="search" placeholder="Filter benchmarks…" value={search} onChange={e => setQuery({ q: e.target.value }, true)} aria-label="Filter benchmarks" />
                        {retiredCount > 0 && (
                            <label className="results-checkbox">
                                <input type="checkbox" checked={showRetired} onChange={e => setQuery({ retired: e.target.checked ? '1' : '' }, true)} />
                                show {retiredCount} retired
                            </label>
                        )}
                    </div>
                </div>
                <div className="results-table-wrap">
                    <table className="results-table">
                        <thead>
                            <tr>
                                <th>Suite</th>
                                <th className="num">Tests</th>
                                <th className="num">Variants</th>
                                <th>Threads</th>
                                <th>Hardware</th>
                                <th className="num">Last run</th>
                            </tr>
                        </thead>
                        <tbody>
                            {suites.map(suite => (
                                <tr key={suite.key}>
                                    <td>
                                        <Link to={`/results/suite?key=${encodeURIComponent(suite.key)}`}>{suite.name}</Link>{' '}
                                        {suite.retired && <Badge kind="warn">retired</Badge>}
                                        {suite.runtime !== 'brightscript' && <Badge>{suite.runtime}</Badge>}
                                        {suite.description && <div className="results-muted results-small">{suite.description}</div>}
                                    </td>
                                    <td className="num">{suite.testCount}</td>
                                    <td className="num">{suite.variantCount || ''}</td>
                                    <td>{suite.threads.join(', ')}</td>
                                    <td className="results-small">{suite.models.join(', ')}</td>
                                    <td className="num">{suite.lastRunAt ? formatDate(suite.lastRunAt) : <span className="results-muted">never run</span>}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {suites.length === 0 && <div className="results-empty">No benchmarks match.</div>}
                </div>
            </Panel>

            {index.problems?.length > 0 && (
                <Panel title="Skipped files">
                    <ul>{index.problems.map(p => <li key={p.file}><code>{p.file}</code>: {p.message}</li>)}</ul>
                </Panel>
            )}
        </ResultsLayout>
    );
}
