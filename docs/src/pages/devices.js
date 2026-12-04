/**
 * The device pool: one card per hardware model, with each unit's current Roku OS, run counts, and a timeline of the Roku
 * OS builds it has run
 */
import React from 'react';
import { useIndex, formatDate, firmwareLabel } from '../components/results/data';
import { ResultsLayout, Panel, DataState } from '../components/results/ui';

const DAY = 86_400_000;

export default function DevicesPage() {
    const state = useIndex();
    const notReady = DataState({ state });
    if (notReady) {
        return <ResultsLayout title="Devices">{notReady}</ResultsLayout>;
    }
    const index = state.data;
    const totalRuns = index.units.reduce((sum, u) => sum + u.runCount, 0);
    return (
        <ResultsLayout title="Devices" description="Roku hardware and Roku OS versions in the bsbench device pool">
            <div className="devices-intro">
                <h1>Devices</h1>
                <p>
                    Every benchmark runs nightly on each of these Roku devices. Some models have more than one unit, for example one
                    kept on each major Roku OS version. Serial numbers and device ids are never stored.
                </p>
                {index.models.length > 0 && (
                    <div className="devices-stats">
                        <div><strong>{index.models.length}</strong> models</div>
                        <div><strong>{index.units.length}</strong> devices</div>
                        <div><strong>{totalRuns.toLocaleString()}</strong> runs</div>
                    </div>
                )}
            </div>
            {index.models.length === 0 && <Panel><div className="results-empty">No runs yet.</div></Panel>}
            <div className="devices-grid">
                {index.models.map(model => <ModelCard key={model.modelNumber} index={index} model={model} />)}
            </div>
        </ResultsLayout>
    );
}

function ModelCard({ index, model }) {
    const name = model.friendlyModelName || model.modelName || model.modelNumber;
    const kind = model.isTv ? 'Roku TV' : model.isStick ? 'Streaming stick' : 'Streaming player';
    return (
        <section className="device-card" id={`model-${model.modelNumber}`}>
            <header className="device-card__header">
                <div>
                    <div className="device-card__kind">{kind}</div>
                    <h2 className="device-card__name">{name}</h2>
                </div>
                <span className="device-card__model">{model.modelNumber}</span>
            </header>
            <div className="device-card__units">
                {model.units.map(key => <UnitRow key={key} unit={index.units.find(u => u.key === key)} showKey={model.units.length > 1} />)}
            </div>
        </section>
    );
}

function UnitRow({ unit, showKey }) {
    const current = unit.firmwares[unit.firmwares.length - 1];
    const start = Date.parse(unit.firstRun);
    const end = Math.max(Date.parse(unit.lastRun), start + DAY);
    return (
        <div className="device-unit">
            {showKey && <div className="device-unit__key">{unit.key}</div>}
            <div className="device-unit__top">
                <div>
                    <div className="device-unit__label">Roku OS</div>
                    <div className="device-unit__os">{firmwareLabel(current.full)}</div>
                </div>
                <div className="device-unit__stat">
                    <div className="device-unit__label">Runs</div>
                    <div>{unit.runCount.toLocaleString()}</div>
                </div>
                <div className="device-unit__stat">
                    <div className="device-unit__label">Last run</div>
                    <div>{formatDate(unit.lastRun)}</div>
                </div>
            </div>
            {unit.firmwares.length > 0 && (
                <div className="device-timeline">
                    <div className="device-timeline__bar">
                        {unit.firmwares.map((fw, i) => {
                            const from = Date.parse(fw.firstSeen);
                            //each build runs until the next one starts (or the last run)
                            const to = i < unit.firmwares.length - 1 ? Date.parse(unit.firmwares[i + 1].firstSeen) : end;
                            const width = Math.max(4, ((to - from) / (end - start)) * 100);
                            return (
                                <div key={fw.full} className={`device-timeline__segment device-timeline__segment--${i % 4} ${fw === current ? 'is-current' : ''}`}
                                    style={{ flexBasis: `${width}%` }}
                                    title={`Roku OS ${firmwareLabel(fw.full)}: ${formatDate(fw.firstSeen)} – ${formatDate(fw.lastSeen)}, ${fw.runCount} run${fw.runCount === 1 ? '' : 's'}`}>
                                    <span>{fw.full.split('.').slice(0, 3).join('.')}</span>
                                </div>
                            );
                        })}
                    </div>
                    <div className="device-timeline__dates">
                        <span>{formatDate(unit.firstRun)}</span>
                        <span>{formatDate(unit.lastRun)}</span>
                    </div>
                </div>
            )}
        </div>
    );
}
