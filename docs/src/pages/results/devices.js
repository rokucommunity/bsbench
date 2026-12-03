/**
 * Hardware models, the device units behind each one, and the Roku OS versions each unit has run
 */
import React from 'react';
import { useIndex, formatDate, firmwareLabel, modelLabel } from '../../components/results/data';
import { ResultsLayout, Panel, DataState } from '../../components/results/ui';

export default function DevicesPage() {
    const state = useIndex();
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
