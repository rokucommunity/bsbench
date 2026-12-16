/**
 * Roku OS compare: every test's change between two Roku OS versions (the latest and the one before by default, or any
 * pair from the pickers). Each test is compared only with itself, on device models that ran both versions; a change
 * counts when every such model moved the same way by more than the data's `threshold`. Data: os-compare.json
 * (computeOsCompareData in scripts/src/site/rollup.ts). The selection lives in the URL (?from=&to=&show=) so it can be
 * shared
 */
import React, { useMemo, useState } from 'react';
import { useData, useQuery, useMetricPreference, firmwareLabel, shortFirmware, modelLabel } from '../components/results/data';
import { ResultsLayout, Select, Segmented, DataState, formatChange } from '../components/results/ui';
import OsChangeRow from '../components/results/OsChangeRow';

const PAGE = 100;

const SHOW = [
    { value: 'changed', label: 'Changed' },
    { value: 'faster', label: 'Faster' },
    { value: 'slower', label: 'Slower' },
    { value: 'all', label: 'All tests' }
];

export default function RokuOsPage() {
    const state = useData(['os-compare.json', 'index.json']);
    const notReady = DataState({ state });
    if (notReady) {
        return <ResultsLayout title="Roku OS">{notReady}</ResultsLayout>;
    }
    return <Compare data={state.data[0]} index={state.data[1]} />;
}

function Compare({ data, index }) {
    const [query, setQuery] = useQuery();
    const [metric] = useMetricPreference();
    const [shown, setShown] = useState(PAGE);
    const versions = data.versions;
    const to = versions.includes(query.get('to')) ? query.get('to') : versions[versions.length - 1];
    const toIndex = versions.indexOf(to);
    const from = versions.includes(query.get('from')) && query.get('from') !== to ? query.get('from') : versions[Math.max(0, toIndex - 1)];
    const show = SHOW.some(s => s.value === query.get('show')) ? query.get('show') : 'changed';

    const { changes, comparedCount, overall, models } = useMemo(() => compare(data, from, to), [data, from, to]);
    const significant = changes.filter(c => c.significant);
    const faster = significant.filter(c => c.change > 1);
    const slower = significant.filter(c => c.change < 1);
    const list = show === 'all' ? changes : show === 'faster' ? faster : show === 'slower' ? slower : significant;

    const versionOptions = [...versions].reverse().map(v => ({ value: v, label: firmwareLabel(v) }));
    return (
        <ResultsLayout title={`Roku OS ${shortFirmware(from)} → ${shortFirmware(to)}`} description="Every BrightScript benchmark's change between two Roku OS versions">
            <h1 className="dash-changes__title os-compare__title">
                Roku OS
                <span className="dash-changes__versions">
                    <span className="dash-changes__from">{shortFirmware(from)}</span>
                    <span className="dash-changes__arrow" aria-label="to">→</span>
                    <span className="dash-changes__to">{shortFirmware(to)}</span>
                </span>
            </h1>

            <div className="results-controls os-compare__controls">
                <Select label="From" value={from} onChange={value => setQuery({ from: value })} options={versionOptions.filter(o => o.value !== to)} />
                <Select label="To" value={to} onChange={value => setQuery({ to: value, from: value === from ? '' : from })} options={versionOptions} />
                {comparedCount > 0 && (
                    <Segmented label="Show" value={show} onChange={value => { setShown(PAGE); setQuery({ show: value === 'changed' ? '' : value }); }}
                        options={SHOW.map(s => ({ ...s, label: `${s.label} ${s.value === 'all' ? changes.length : s.value === 'faster' ? faster.length : s.value === 'slower' ? slower.length : significant.length}` }))} />
                )}
            </div>

            {comparedCount === 0 ? (
                <NoOverlap data={data} index={index} from={from} to={to} />
            ) : (
                <>
                    <p className="os-compare__summary">
                        <span className={overall > 1.005 ? 'is-faster' : overall < 0.995 ? 'is-slower' : ''}>
                            <strong>{Math.abs(overall - 1) < 0.005 ? 'About the same' : `${formatChange(overall).replace(/^[+−]/, '')} ${overall > 1 ? 'faster' : 'slower'}`}</strong> overall
                        </span>
                        <span className="results-muted">
                            {' '}· {faster.length} faster, {slower.length} slower, {comparedCount - significant.length} unchanged · {comparedCount.toLocaleString()} tests on {models} device model{models === 1 ? '' : 's'}
                        </span>
                    </p>
                    {list.length === 0
                        ? <div className="results-panel results-empty">Nothing here.</div>
                        : (
                            <div className="os-changes__panel">
                                {list.slice(0, shown).map(c => <OsChangeRow key={c.id} change={c} metric={metric} />)}
                            </div>
                        )}
                    {list.length > shown && (
                        <div className="dash-answers__more">
                            <button type="button" className="button button--secondary" onClick={() => setShown(s => s + PAGE * 4)}>
                                Show more ({(list.length - shown).toLocaleString()} left)
                            </button>
                        </div>
                    )}
                </>
            )}
        </ResultsLayout>
    );
}

/**
 * Shown when no device model ran both versions: each test is only compared with itself on the same model, so say which
 * models ran each version and what would make the comparison possible
 */
function NoOverlap({ data, index, from, to }) {
    const fromModels = modelsOn(data, from);
    const toModels = modelsOn(data, to);
    const list = (models) => models.length
        ? models.map(m => modelLabel(index, data.models[m])).sort((a, b) => a.localeCompare(b)).join(', ')
        : 'no device models';
    return (
        <div className="results-panel">
            <p>
                Each test is compared only with itself on the same device model, so this page needs at least one model that
                has run both versions. None has yet.
            </p>
            <ul>
                <li><strong>{firmwareLabel(from)}</strong> ran on {list(fromModels)}</li>
                <li><strong>{firmwareLabel(to)}</strong> ran on {list(toModels)}</li>
            </ul>
            <p className="results-muted" style={{ marginBottom: 0 }}>
                Run the benchmarks on one of these models on the other version to see the comparison.
            </p>
        </div>
    );
}

/**
 * Indexes (into `data.models`) of every model with a result on `version`
 */
function modelsOn(data, version) {
    const versionIndex = data.versions.indexOf(version);
    const models = new Set();
    for (const [, , , , cells] of data.series) {
        for (let i = 0; i < cells.length; i += 3) {
            if (cells[i + 1] === versionIndex) {
                models.add(cells[i]);
            }
        }
    }
    return Array.from(models);
}

/**
 * Every series' change from one version to another: geometric mean over the models that ran both. `significant` when
 * every such model moved the same way by more than the data's threshold
 */
function compare(data, from, to) {
    const threshold = data.threshold;
    const fromIndex = data.versions.indexOf(from);
    const toIndex = data.versions.indexOf(to);
    const allLogs = [];
    const modelsUsed = new Set();
    //one entry per test, overall: its (model, variant, thread) results on both versions, combined
    const byTest = new Map();
    for (const [suiteIndex, testIndex, , , cells] of data.series) {
        const before = new Map();
        const after = new Map();
        for (let i = 0; i < cells.length; i += 3) {
            if (cells[i + 1] === fromIndex) {
                before.set(cells[i], cells[i + 2]);
            } else if (cells[i + 1] === toIndex) {
                after.set(cells[i], cells[i + 2]);
            }
        }
        const pairs = Array.from(after.keys()).filter(m => before.has(m)).map(m => ({ model: m, from: before.get(m), to: after.get(m) }));
        if (!pairs.length) {
            continue;
        }
        const id = `${suiteIndex}|${testIndex}`;
        const entry = byTest.get(id) ?? { suiteIndex, testIndex, pairs: [] };
        entry.pairs.push(...pairs);
        byTest.set(id, entry);
    }
    const geomean = (values) => Math.exp(values.reduce((a, v) => a + Math.log(v), 0) / values.length);
    const changes = Array.from(byTest.entries()).map(([id, { suiteIndex, testIndex, pairs }]) => {
        pairs.forEach(p => modelsUsed.add(p.model));
        const each = pairs.map(p => p.from / p.to);
        const change = geomean(each);
        allLogs.push(Math.log(change));
        const suite = data.suites[suiteIndex];
        return {
            id,
            suite: suite.key,
            suiteTitle: suite.title,
            testName: suite.tests[testIndex]?.name ?? '',
            change,
            //every model, thread and variant moved the same way
            significant: each.every(c => c >= 1 + threshold) || each.every(c => c <= 1 / (1 + threshold)),
            fromUs: geomean(pairs.map(p => p.from)),
            toUs: geomean(pairs.map(p => p.to))
        };
    });
    changes.sort((a, b) => Math.abs(Math.log(b.change)) - Math.abs(Math.log(a.change)));
    return {
        changes,
        comparedCount: changes.length,
        overall: allLogs.length ? Math.exp(allLogs.reduce((a, b) => a + b, 0) / allLogs.length) : 1,
        models: modelsUsed.size
    };
}
