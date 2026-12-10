/**
 * Every stored run, one year at a time. Raw run files live in the results repo; each row links to its file there.
 */
import React from 'react';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { useIndex, useData, useQuery, formatDate, firmwareLabel, modelLabel } from '../components/results/data';
import { ResultsLayout, Panel, Select, Badge, DataState } from '../components/results/ui';

export default function RunsPage() {
    const indexState = useIndex();
    const [query, setQuery] = useQuery();
    const { siteConfig } = useDocusaurusContext();
    const years = indexState.data?.years ?? [];
    const year = years.includes(parseInt(query.get('year'), 10)) ? parseInt(query.get('year'), 10) : years[years.length - 1];
    const runsState = useData(year ? `runs-${year}.json` : undefined);

    const notReady = DataState({ state: indexState }) ?? (year ? DataState({ state: runsState }) : undefined);
    if (notReady) {
        return <ResultsLayout title="Runs">{notReady}</ResultsLayout>;
    }
    const index = indexState.data;
    const runs = [...(runsState.data?.runs ?? [])].reverse();
    return (
        <ResultsLayout title="Runs" description="Every stored bsbench run">
            <h1>Runs</h1>
            <p className="results-muted">Every stored run, newest first. The raw files are the source of truth; everything else on this site is rolled up from them.</p>
            {years.length > 1 && (
                <div className="results-controls">
                    <Select label="Year" value={String(year)} onChange={value => setQuery({ year: value })} options={[...years].reverse().map(y => ({ value: String(y), label: String(y) }))} />
                </div>
            )}
            <Panel note={`${runs.length} run${runs.length === 1 ? '' : 's'} in ${year ?? '–'}`}>
                <div className="results-table-wrap">
                    <table className="results-table">
                        <thead>
                            <tr>
                                <th>Started</th>
                                <th>Hardware</th>
                                <th>Unit</th>
                                <th>Roku OS</th>
                                <th>Status</th>
                                <th className="num">Results</th>
                                <th className="num">Errors</th>
                                <th>Commit</th>
                                <th>Raw</th>
                            </tr>
                        </thead>
                        <tbody>
                            {runs.map(run => (
                                <tr key={run.id}>
                                    <td>{formatDate(run.startedAt, true)}{run.trigger !== 'nightly' && <span className="results-muted results-small"> · {run.trigger}</span>}</td>
                                    <td>{modelLabel(index, run.model)}</td>
                                    <td className="results-small">{run.unit}</td>
                                    <td>{firmwareLabel(run.firmware.full)}</td>
                                    <td>
                                        <Badge kind={run.status === 'complete' ? 'good' : 'warn'}>{run.status}</Badge>{' '}
                                        {run.filtered && <Badge>filtered</Badge>}
                                    </td>
                                    <td className="num">{run.resultCount}</td>
                                    <td className="num">{run.errorCount || ''}</td>
                                    <td>
                                        {run.commit && <a href={`${siteConfig.customFields.repoUrl}/commit/${run.commit}`} target="_blank" rel="noopener noreferrer">{run.commit.substring(0, 7)}</a>}
                                        {run.dirty && <span className="results-muted results-small"> (dirty)</span>}
                                    </td>
                                    <td><a href={`${siteConfig.customFields.resultsRepoUrl}/blob/${siteConfig.customFields.editBranch}/${run.file}`} target="_blank" rel="noopener noreferrer">json</a></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Panel>
        </ResultsLayout>
    );
}
