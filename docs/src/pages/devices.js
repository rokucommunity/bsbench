/**
 * Hardware models, the device units behind each one, and the Roku OS versions each unit has run
 */
import React, { useMemo } from 'react';
import { useIndex, useData, formatDate, firmwareLabel, modelLabel, color, UNIT_DASHES } from '../components/results/data';
import { ResultsLayout, Panel, DataState } from '../components/results/ui';
import ChartCanvas from '../components/results/ChartCanvas';

export default function DevicesPage() {
    const state = useIndex();
    const overviewState = useData('overview.json');
    const notReady = DataState({ state });
    if (notReady) {
        return <ResultsLayout title="Devices">{notReady}</ResultsLayout>;
    }
    const index = state.data;
    return (
        <ResultsLayout title="Devices" description="Roku hardware and Roku OS versions in the bsbench device pool">
            <h1>Devices</h1>
            <p className="results-muted">
                Hardware models that have reported results, and the device units behind them. A unit is one physical device in the
                pool (a CI runner label), for example one unit locked to each Roku OS version. Serial numbers and device ids are never stored.
            </p>
            {index.models.length === 0 && <Panel><div className="results-empty">No runs yet.</div></Panel>}
            {overviewState.data?.speedIndex?.some(s => s.points.length > 1) && <SpeedIndex index={index} overview={overviewState.data} />}
            {index.models.map(model => (
                <Panel key={model.modelNumber} id={`model-${model.modelNumber}`} title={modelLabel(index, model.modelNumber)}
                    note={[model.isTv ? 'TV' : model.isStick ? 'stick' : 'box', `${model.units.length} unit${model.units.length === 1 ? '' : 's'}`, `${model.firmwares.length} Roku OS build${model.firmwares.length === 1 ? '' : 's'}`].join(' · ')}>
                    <div className="results-table-wrap">
                        <table className="results-table">
                            <thead>
                                <tr>
                                    <th>Unit</th>
                                    <th>Current Roku OS</th>
                                    <th>Roku OS history</th>
                                    <th className="num">Runs</th>
                                    <th className="num">Last run</th>
                                </tr>
                            </thead>
                            <tbody>
                                {model.units.map(key => {
                                    const unit = index.units.find(u => u.key === key);
                                    const current = unit.firmwares[unit.firmwares.length - 1];
                                    return (
                                        <tr key={key}>
                                            <td>{key}{unit.fingerprint && <div className="results-muted results-small">unit {unit.fingerprint}</div>}</td>
                                            <td>{firmwareLabel(current.full)}{current.buildNumber && <div className="results-muted results-small">{current.buildNumber}</div>}</td>
                                            <td className="results-small">
                                                {[...unit.firmwares].reverse().map(fw => (
                                                    <div key={fw.full}>
                                                        {firmwareLabel(fw.full)} <span className="results-muted">{formatDate(fw.firstSeen)} – {formatDate(fw.lastSeen)} · {fw.runCount} run{fw.runCount === 1 ? '' : 's'}</span>
                                                    </div>
                                                ))}
                                            </td>
                                            <td className="num">{unit.runCount}</td>
                                            <td className="num">{formatDate(unit.lastRun)}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </Panel>
            ))}
        </ResultsLayout>
    );
}

/**
 * One line per device unit: how much faster or slower everything runs than on that unit's first Roku OS build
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
        <Panel title="Overall speed over time" note="each line is one device, compared to its own first Roku OS build · higher is faster">
            <ChartCanvas config={config} height={300} />
            <p className="results-note">
                The geometric mean of every test's speed relative to the same test on that device's first Roku OS build. Dashed vertical lines mark Roku OS updates.
            </p>
        </Panel>
    );
}
