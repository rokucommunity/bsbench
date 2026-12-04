/**
 * One benchmark suite: results on a hardware model + Roku OS version, trends over time, comparisons across Roku OS
 * versions and across hardware, and the benchmark code.
 *
 * Everything is keyed off the URL (?key=...&model=...&fw=...) so any view can be shared.
 */
import React, { useMemo, useState } from 'react';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import {
    useIndex, useData, useQuery, useMetricPreference, median, toMetric, metricLabel, formatNumber, formatDate, compareFirmware,
    firmwareLabel, modelLabel, color, UNIT_DASHES, orderThreads
} from '../../components/results/data';
import { ResultsLayout, Panel, Select, Segmented, Badge, DataState, HighlightedCode, InlineMarkdown, describeRatio, RankingBars, rankingAgreement, describeVsFastest, formatChange, describeSlower, SpeedValue } from '../../components/results/ui';
import ChartCanvas from '../../components/results/ChartCanvas';

//summary.groups columns (see publishSiteData in scripts/src/site/rollup.ts)
const G = { test: 0, variant: 1, thread: 2, runtime: 3, model: 4, fw: 5, median: 6, p25: 7, p75: 8, count: 9, cv: 10, lastAt: 11, units: 12 };
//trend point columns
const T = { at: 0, us: 1, cv: 2, fw: 3, codeHash: 4 };

const RANGES = [
    { value: '90d', label: '90 days', days: 90 },
    { value: '1y', label: '1 year', days: 365 },
    { value: 'all', label: 'all time', days: Infinity }
];

export default function SuitePage() {
    const [query] = useQuery();
    const key = query.get('key');
    const indexState = useIndex();
    const summaryFile = indexState.data?.suites.find(s => s.key === key)?.file;
    const summaryState = useData(summaryFile ? `suites/${summaryFile}/summary.json` : undefined);

    const notReady = DataState({ state: indexState }) ?? (summaryFile ? DataState({ state: summaryState }) : undefined);
    if (notReady) {
        return <ResultsLayout title="Results">{notReady}</ResultsLayout>;
    }
    if (!summaryFile || !summaryState.data) {
        return (
            <ResultsLayout title="Not found">
                <h1>Not found</h1>
                <p>No benchmark suite with key "{key}". <Link to="/benchmarks">Browse all benchmarks</Link>.</p>
            </ResultsLayout>
        );
    }
    return <Suite index={indexState.data} summary={summaryState.data} file={summaryFile} />;
}

function Suite({ index, summary, file }) {
    const [query, setQuery] = useQuery();
    const { siteConfig } = useDocusaurusContext();
    const groups = summary.groups;

    // ----- selection (hardware model is the primary grouping: units of a model are merged) -----
    const lastAtByModel = {};
    for (const g of groups) {
        lastAtByModel[g[G.model]] = Math.max(lastAtByModel[g[G.model]] ?? 0, g[G.lastAt]);
    }
    const modelKeys = Object.keys(lastAtByModel).sort();
    //platform-wide ranking (every model), see computeRanking in scripts/src/site/rollup.ts
    const ranking = index.suites.find(s => s.key === summary.key)?.ranking;
    const newestModel = modelKeys.slice().sort((a, b) => lastAtByModel[b] - lastAtByModel[a])[0];
    const model = modelKeys.includes(query.get('model')) ? query.get('model') : newestModel;
    const modelGroups = groups.filter(g => g[G.model] === model);
    const firmwares = Array.from(new Set(modelGroups.map(g => g[G.fw]))).sort(compareFirmware);
    const latestFw = firmwares[firmwares.length - 1];
    const fw = firmwares.includes(query.get('fw')) ? query.get('fw') : latestFw;
    const unitsOn = (f) => Array.from(new Set(modelGroups.filter(g => g[G.fw] === f).flatMap(g => g[G.units]))).sort();
    const modelUnits = Array.from(new Set(modelGroups.flatMap(g => g[G.units]))).sort();

    const threads = orderThreads(Array.from(new Set(groups.map(g => g[G.thread]))), summary.threads);
    const runtimes = Array.from(new Set(groups.map(g => g[G.runtime]))).sort();
    const variants = summary.variants.filter(v => groups.some(g => g[G.variant] === v.key));
    const variantParam = query.get('variant');
    const variant = variantParam === '*' && variants.length > 1 ? '*' : (variants.find(v => v.key === variantParam)?.key ?? variants[0]?.key ?? '');
    const chartVariant = variant === '*' ? (variants[0]?.key ?? '') : variant;
    const thread = threads.includes(query.get('thread')) ? query.get('thread') : threads[0];
    //the viewer's site-wide choice (navbar switch), not part of the URL
    const [metric, setMetric] = useMetricPreference();
    const logScale = query.get('log') === '1';
    const range = RANGES.find(r => r.value === query.get('range')) ?? RANGES[0];

    const testName = (testKey) => summary.tests.find(t => t.key === testKey)?.name ?? testKey;
    //`@test({ baseline: true })`: shown for reference, never ranked or called the fastest
    const isBaseline = (testKey) => !!summary.tests.find(t => t.key === testKey)?.baseline;
    const variantName = (variantKey) => summary.variants.find(v => v.key === variantKey)?.name?.trim() || variantKey;
    const chartTests = summary.tests.filter(t => modelGroups.some(g => g[G.test] === t.key));

    const category = index.categories?.find(c => c.key === summary.category);
    const title = summary.title ?? summary.name;
    const header = (
        <div className="suite-header">
            <p className="suite-breadcrumb results-small">
                <Link to="/benchmarks">Benchmarks</Link>
                {category && <> / <Link to={`/benchmarks?category=${category.key}`}>{category.label}</Link></>}
            </p>
            <h1>{summary.question ?? title} {summary.retired && <Badge kind="warn">retired</Badge>}</h1>
            {summary.description && <p className="suite-description"><InlineMarkdown text={summary.description} /></p>}
            <p className="results-muted results-small">
                {summary.tests.length} test{summary.tests.length === 1 ? '' : 's'}
                {summary.variants.filter(v => v.key).length > 0 && ` · ${summary.variants.filter(v => v.key).length} variants`}
                {summary.file && <> · <a href={`${siteConfig.customFields.repoUrl}/blob/master/${summary.file}`} target="_blank" rel="noopener noreferrer">{summary.file}</a></>}
                {summary.aliases?.length > 0 && ` · formerly: ${summary.aliases.join(', ')}`}
            </p>
        </div>
    );
    const article = summary.articleHtml && (
        <Panel title="About this benchmark">
            <div className="markdown suite-article" dangerouslySetInnerHTML={{ __html: summary.articleHtml }} />
        </Panel>
    );

    if (groups.length === 0) {
        return (
            <ResultsLayout title={title}>
                {header}
                {article}
                <Panel><div className="results-empty">This suite has not been run yet.</div></Panel>
                <CodePanel summary={summary} />
            </ResultsLayout>
        );
    }

    const yAxis = {
        type: logScale ? 'logarithmic' : 'linear',
        metric,
        title: { display: true, text: metricLabel(metric) },
        ticks: { callback: (v) => formatNumber(v) },
        beginAtZero: !logScale
    };

    //the selection everything up top is about: one model + OS build + thread + variant
    const selected = modelGroups
        .filter(g => g[G.fw] === fw && g[G.thread] === thread && g[G.variant] === chartVariant && g[G.median] > 0)
        .sort((a, b) => a[G.median] - b[G.median]);

    return (
        <ResultsLayout title={title} description={summary.description}>
            {header}

            <PlatformAnswer ranking={ranking} variantName={variantName} summary={summary} />
            {ranking?.byCase && <CasesPanel ranking={ranking} metric={metric} yAxis={yAxis} />}

            <h2 className="suite-subhead">By device</h2>
            <KeyFinding {...{ selected: selected.filter(g => !isBaseline(g[G.test])), testName, index, model, fw, thread, chartVariant, variantName, runtimes }} />

            <div className="results-controls suite-toolbar">
                <Select label="Hardware" value={model} onChange={value => setQuery({ model: value, fw: '' })}
                    options={modelKeys.map(m => ({ value: m, label: modelLabel(index, m) }))} />
                <Select label="Roku OS" value={fw} onChange={value => setQuery({ fw: value === latestFw ? '' : value })}
                    options={groupByMajor(firmwares).map(group => ({
                        group: `Roku OS ${group.major}`,
                        options: group.items.map(f => ({
                            value: f,
                            label: firmwareLabel(f) + (f === latestFw ? ' (latest)' : '') + (modelUnits.length > 1 ? ` · ${unitsOn(f).join(', ')}` : '')
                        }))
                    }))} />
                {variants.length > 1 && (
                    <Select label="Variant" value={variant} onChange={value => setQuery({ variant: value })}
                        options={[...variants.map(v => ({ value: v.key, label: v.name.trim() || v.key })), { value: '*', label: 'All variants (table only)' }]} />
                )}
                {threads.length > 1 && <Segmented label="Thread" value={thread} onChange={value => setQuery({ thread: value })} options={threads.map(t => ({ value: t, label: t }))} />}
                <Segmented label="Metric" value={metric} onChange={setMetric} options={[{ value: 'us', label: 'µs/op' }, { value: 'ops', label: 'ops/sec' }]} />
                <Segmented label="Scale" value={logScale ? '1' : '0'} onChange={value => setQuery({ log: value === '1' ? '1' : '' })} options={[{ value: '0', label: 'linear' }, { value: '1', label: 'log' }]} />
            </div>

            <Panel title="Results" note={`${modelLabel(index, model)} · Roku OS ${firmwareLabel(fw)} · ${thread} thread${chartVariant ? ` · ${variantName(chartVariant)}` : ''} · ${metric === 'ops' ? 'longer is faster' : 'shorter is faster'}`}>
                <LatestBars {...{ selected, testName, isBaseline, metric, logScale, runtimes }} />
            </Panel>

            {article}

            <TrendPanel {...{ summary, file, model, modelUnits, chartTests, runtimes, chartVariant, thread, metric, yAxis, range, setQuery, index, variantName }} />

            {firmwares.length > 1 && (
                <Panel title={`Across Roku OS versions · ${thread} thread`} note={`${modelLabel(index, model)} · median per OS version · one line per test · ${metric === 'ops' ? 'higher' : 'lower'} is faster`}>
                    <OsVersionChart {...{ modelGroups, firmwares, chartTests, runtimes, chartVariant, thread, metric, yAxis }} />
                </Panel>
            )}

            {modelKeys.length > 1 && (
                <Panel title={`By hardware · ${thread} thread`} note="median on each model's latest Roku OS">
                    <HardwareChart {...{ groups, modelKeys, chartTests, runtimes, chartVariant, thread, metric, yAxis, index }} />
                </Panel>
            )}

            <ResultsTable {...{ summary, modelGroups, fw, threads, runtimes, variants, variant, metric, testName, variantName, model, index, unitsOn, modelUnits }} />

            <ErrorsPanel summary={summary} units={modelUnits} testName={testName} />
            <CodePanel summary={summary} />
        </ResultsLayout>
    );
}

/**
 * The answer across every Roku model: each approach ranked, with any clear change on the latest Roku OS update
 */
function PlatformAnswer({ ranking, variantName, summary }) {
    const [showCode, setShowCode] = useState(false);
    if (!ranking?.tests.length) {
        return null;
    }
    const codeFor = (testKey) => {
        const test = summary.tests.find(t => t.key === testKey);
        return test && { code: test.code, html: test.codeHtml };
    };
    const where = [
        rankingAgreement(ranking),
        `${ranking.thread} thread`,
        ranking.variant ? variantName(ranking.variant) : ''
    ].filter(x => x).join(' · ');
    return (
        <Panel title="Fastest to slowest, on every Roku device" note={where}>
            <div className="ranking-toolbar">
                <span role="button" tabIndex={0} aria-expanded={showCode} className="code-disclosure"
                    onClick={() => setShowCode(open => !open)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setShowCode(open => !open)}>
                    {showCode ? 'hide code ▴' : 'all code ▾'}
                </span>
            </div>
            <RankingBars ranking={ranking} codeFor={codeFor} onSelect={jumpToCode} showCode={showCode} />
            <p className="results-note">
                Hover an approach to see its code (or show it all inline), or click it to jump to the code below.
                On each Roku model (on its latest Roku OS), every approach is compared to the fastest one, then averaged across models.
                Speeds shown are typical across models (geometric mean); pick a device below for its exact numbers.
                Changes are flagged only when an approach got more than 5% faster or slower on the latest Roku OS update, on every model.
            </p>
        </Panel>
    );
}

/**
 * A case suite (`@test({ case, approach })`): each approach's speed in every case, as a line per approach (where the
 * lines cross is where the best choice changes) and a table with the winner of each case. Approaches are only compared
 * within a case
 */
function CasesPanel({ ranking, metric, yAxis }) {
    const approaches = ranking.tests.map(t => t.name);
    const config = useMemo(() => ({
        type: 'line',
        data: {
            labels: ranking.cases.map(c => c.case),
            datasets: approaches.map((approach, i) => ({
                label: approach,
                borderColor: color(i),
                backgroundColor: color(i),
                borderWidth: 2,
                pointRadius: 3,
                spanGaps: true,
                data: ranking.cases.map(c => toMetric(c.tests.find(t => t.approach === approach)?.us, metric) ?? null)
            }))
        },
        options: {
            interaction: { mode: 'index', intersect: false },
            scales: { x: { grid: { display: false }, ticks: { autoSkip: true, maxRotation: 50 } }, y: yAxis },
            plugins: {
                tooltip: {
                    callbacks: {
                        label: (item) => {
                            const c = ranking.cases[item.dataIndex].tests;
                            const t = c.find(x => x.approach === item.dataset.label);
                            const verdict = t === c[0] ? 'fastest' : describeSlower(t.relative);
                            return `${item.dataset.label}: ${formatNumber(item.parsed.y)} ${metricLabel(metric)} · ${verdict}`;
                        }
                    }
                }
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [ranking, metric, yAxis.type]);
    return (
        <Panel title={`By case · ${ranking.caseCount} cases`} note={`${ranking.modelCount} Roku model${ranking.modelCount === 1 ? '' : 's'}, each on its latest Roku OS · approaches are only compared within a case`}>
            <ChartCanvas config={config} />
            <div className="results-table-wrap">
                <table className="results-table cases-table">
                    <thead>
                        <tr>
                            <th>Case</th>
                            {approaches.map(a => <th key={a} className="num">{a}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {ranking.cases.map(c => (
                            <tr key={c.case}>
                                <td>{c.case}</td>
                                {approaches.map(a => {
                                    const t = c.tests.find(x => x.approach === a);
                                    if (!t) {
                                        return <td key={a} className="num results-muted">–</td>;
                                    }
                                    const winner = t === c.tests[0];
                                    return (
                                        <td key={a} className={`num ${winner ? 'cases-table__winner' : ''}`}>
                                            <button type="button" className="results-link-button" title="Show this test's code" onClick={() => jumpToCode(t.test)}>
                                                <SpeedValue us={t.us} metric={metric} chip />
                                            </button>
                                            <div className="results-small">{winner ? 'fastest' : describeSlower(t.relative)}</div>
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Panel>
    );
}

/**
 * The one-sentence takeaway for the current selection
 */
function KeyFinding({ selected, testName, index, model, fw, thread, chartVariant, variantName, runtimes }) {
    if (selected.length === 0) {
        return null;
    }
    const label = (g) => testName(g[G.test]) + (runtimes.length > 1 ? ` (${g[G.runtime]})` : '');
    const fastest = selected[0];
    const slowest = selected[selected.length - 1];
    const where = `${modelLabel(index, model)}, Roku OS ${fw.split('.').slice(0, 3).join('.')}, ${thread} thread${chartVariant ? `, ${variantName(chartVariant)}` : ''}`;
    if (selected.length === 1) {
        return (
            <div className="suite-finding">
                <strong>{label(fastest)}</strong> runs {formatNumber(1_000_000 / fastest[G.median])} times per second
                <div className="suite-finding__where">{where}</div>
            </div>
        );
    }
    const runnerUp = selected[1];
    return (
        <div className="suite-finding">
            <strong>{label(fastest)}</strong> is the fastest: {describeRatio(slowest[G.median] / fastest[G.median])} <strong>{label(slowest)}</strong>
            {selected.length > 2 && <>, and {describeRatio(runnerUp[G.median] / fastest[G.median])} the runner-up, <strong>{label(runnerUp)}</strong></>}.
            <div className="suite-finding__where">{where}</div>
        </div>
    );
}

/**
 * Horizontal bars for the current selection, fastest first
 */
function LatestBars({ selected, testName, isBaseline, metric, logScale, runtimes }) {
    const config = useMemo(() => {
        const winner = selected.find(g => !isBaseline(g[G.test])) ?? selected[0];
        const fastestUs = winner?.[G.median];
        const colorOf = (g) => isBaseline(g[G.test]) ? 'rgba(140, 140, 150, 0.55)' : g === winner ? '#1a9e5c' : 'rgba(108, 63, 197, 0.75)';
        return {
            type: 'bar',
            data: {
                labels: selected.map(g => testName(g[G.test]) + (isBaseline(g[G.test]) ? ' (baseline)' : '') + (runtimes.length > 1 ? ` (${g[G.runtime]})` : '')),
                datasets: [{
                    label: metricLabel(metric),
                    data: selected.map(g => toMetric(g[G.median], metric)),
                    backgroundColor: selected.map(colorOf),
                    borderRadius: 4,
                    barPercentage: 0.8,
                    categoryPercentage: 0.9,
                    raw: selected
                }]
            },
            options: {
                indexAxis: 'y',
                scales: {
                    x: { type: logScale ? 'logarithmic' : 'linear', metric, beginAtZero: !logScale, ticks: { callback: (v) => formatNumber(v) }, title: { display: true, text: metricLabel(metric) } },
                    y: { grid: { display: false }, ticks: { autoSkip: false } }
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            label: (item) => {
                                const g = selected[item.dataIndex];
                                const slower = g[G.median] / fastestUs;
                                const vs = isBaseline(g[G.test]) ? ` · baseline, ${slower.toFixed(2)}x the time of the fastest approach` : g === winner ? ' · fastest' : ` · ${slower.toFixed(2)}x the time of the fastest`;
                                return `${formatNumber(item.parsed.x)} ${metricLabel(metric)}${vs} · ${g[G.count]} run(s)`;
                            }
                        }
                    }
                }
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [JSON.stringify(selected.map(g => [g[G.test], g[G.runtime], g[G.median]])), metric, logScale]);
    return <ChartCanvas config={config} height={Math.max(120, 44 + selected.length * 30)} />;
}

function groupByMajor(firmwares) {
    const groups = new Map();
    for (const f of [...firmwares].reverse()) {
        const major = f.split('.')[0];
        if (!groups.has(major)) {
            groups.set(major, { major, items: [] });
        }
        groups.get(major).items.push(f);
    }
    return Array.from(groups.values());
}

function ResultsTable({ summary, modelGroups, fw, threads, runtimes, variants, variant, metric, testName, variantName, model, index, unitsOn, modelUnits }) {
    const fwGroups = modelGroups.filter(g => g[G.fw] === fw);
    const columns = [];
    for (const runtime of runtimes) {
        for (const t of threads) {
            if (fwGroups.some(g => g[G.runtime] === runtime && g[G.thread] === t)) {
                columns.push({ runtime, thread: t, label: runtimes.length > 1 ? `${runtime} · ${t}` : t });
            }
        }
    }
    const variantKeys = variant === '*' ? variants.map(v => v.key) : [variant];
    const rows = [];
    for (const test of summary.tests) {
        for (const v of variantKeys) {
            const cells = columns.map(col => fwGroups.find(g => g[G.test] === test.key && g[G.variant] === v && g[G.thread] === col.thread && g[G.runtime] === col.runtime));
            if (cells.some(c => c)) {
                const values = cells.filter(c => c).map(c => c[G.median]);
                rows.push({ test: test.key, variant: v, cells, avgUs: values.reduce((a, b) => a + b, 0) / values.length });
            }
        }
    }
    const isBaseline = (testKey) => !!summary.tests.find(t => t.key === testKey)?.baseline;
    const approachRows = rows.filter(r => !isBaseline(r.test));
    const fastest = Math.min(...(approachRows.length ? approachRows : rows).map(r => r.avgUs));
    const maxMetric = Math.max(...rows.flatMap(r => r.cells.map(c => toMetric(c?.[G.median], metric) ?? 0)));
    const runCount = Math.max(0, ...fwGroups.map(g => g[G.count]));
    const units = unitsOn(fw);
    //tests whose code is shown inline under their row
    const [openTests, setOpenTests] = useState(() => new Set());
    const allOpen = rows.length > 0 && rows.every(r => openTests.has(r.test));
    const toggle = (testKey) => setOpenTests(current => {
        const next = new Set(current);
        if (next.has(testKey)) {
            next.delete(testKey);
        } else {
            next.add(testKey);
        }
        return next;
    });
    const testOf = (testKey) => summary.tests.find(t => t.key === testKey);

    return (
        <Panel title={`All numbers · ${modelLabel(index, model)}, Roku OS ${firmwareLabel(fw)}`}
            note={`median of ${runCount} run${runCount === 1 ? '' : 's'}${modelUnits.length > 1 ? ` from ${units.join(', ')}` : ''} · ${metricLabel(metric)} · ${metric === 'ops' ? 'higher' : 'lower'} is better`}>
            <div className="results-table-wrap">
                <table className="results-table">
                    <thead>
                        <tr>
                            <th>
                                Test{' '}
                                <button type="button" className="results-link-button" onClick={() => setOpenTests(allOpen ? new Set() : new Set(rows.map(r => r.test)))}>
                                    {allOpen ? 'hide code' : 'show code'}
                                </button>
                            </th>
                            {columns.map(c => <th key={c.label} className="num">{c.label}</th>)}
                            <th className="num">vs fastest</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(row => {
                            const slower = Math.round((row.avgUs / fastest - 1) * 100);
                            const baseline = isBaseline(row.test);
                            const isOpen = openTests.has(row.test);
                            return (
                                <React.Fragment key={`${row.test}|${row.variant}`}>
                                <tr className={baseline ? 'results-baseline' : slower === 0 ? 'fastest' : ''}>
                                    <td>
                                        <button type="button" className="results-test-toggle" aria-expanded={isOpen} onClick={() => toggle(row.test)} title={isOpen ? 'Hide code' : 'Show code'}>
                                            <span className="results-test-toggle__chevron" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                                            {testName(row.test)}
                                        </button>
                                        {baseline && <> <Badge>baseline</Badge></>}
                                        {variant === '*' && row.variant && <span className="results-muted"> {variantName(row.variant)}</span>}
                                    </td>
                                    {row.cells.map((cell, i) => {
                                        const value = toMetric(cell?.[G.median], metric);
                                        const low = toMetric(cell?.[metric === 'ops' ? G.p75 : G.p25], metric);
                                        const high = toMetric(cell?.[metric === 'ops' ? G.p25 : G.p75], metric);
                                        return (
                                            <td key={i} className="num results-bar-cell"
                                                title={cell ? `${cell[G.count]} run(s) · middle 50%: ${formatNumber(low)} – ${formatNumber(high)} · sample spread ±${formatNumber(cell[G.cv])}%` : ''}>
                                                {value && <div className="results-bar" style={{ width: `${Math.max(2, (value / maxMetric) * 100)}%` }} />}
                                                <span className={metric === 'ops' ? 'metric-ops' : 'metric-time'}>{formatNumber(value)}</span>
                                            </td>
                                        );
                                    })}
                                    <td className="num">
                                        {baseline
                                            ? describeVsFastest(row.avgUs / fastest)
                                            : slower === 0 ? <Badge kind="good">fastest</Badge> : `${slower.toLocaleString()}% slower`}
                                    </td>
                                </tr>
                                {isOpen && (
                                    <tr className="results-code-row">
                                        <td colSpan={columns.length + 2}>
                                            <HighlightedCode code={testOf(row.test)?.code} html={testOf(row.test)?.codeHtml} />
                                        </td>
                                    </tr>
                                )}
                                </React.Fragment>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <div className="results-note">
                Click a test to see its code{summary.setupCode ? ' (setup runs outside the timer, see "Benchmark code" below)' : ''}. Bars compare within this table. "vs fastest" uses the average across threads{summary.tests.some(t => t.baseline) ? ' and compares baselines with the fastest approach' : ''}. Hover a cell for run count and spread.
            </div>
        </Panel>
    );
}

function TrendPanel({ summary, file, model, modelUnits, chartTests, runtimes, chartVariant, thread, metric, yAxis, range, setQuery, index, variantName }) {
    const now = Date.now();
    const start = isFinite(range.days) ? now - range.days * 86_400_000 : -Infinity;
    const startYear = isFinite(start) ? new Date(start).getUTCFullYear() : -Infinity;
    const years = summary.years.filter(y => y >= startYear);
    const trendState = useData(years.map(y => `suites/${file}/trend-${y}.json`));

    const config = useMemo(() => {
        if (!trendState.data) {
            return undefined;
        }
        //merge each series across years, resolving firmware / code hash indexes
        const merged = new Map();
        for (const trend of trendState.data) {
            for (const s of trend.series) {
                if (s.model !== model || s.variant !== chartVariant || s.thread !== thread) {
                    continue;
                }
                const id = [s.test, s.runtime, s.unit].join('|');
                const entry = merged.get(id) ?? { ...s, points: [], resolution: new Set() };
                entry.resolution.add(trend.resolution);
                for (const p of s.points) {
                    if (p[T.at] * 1000 >= start) {
                        entry.points.push({ at: p[T.at] * 1000, us: p[T.us], cv: p[T.cv], fw: trend.firmwares[p[T.fw]], codeHash: trend.codeHashes[p[T.codeHash]] });
                    }
                }
                merged.set(id, entry);
            }
        }
        const datasets = [];
        chartTests.forEach((test, testIndex) => {
            runtimes.forEach((runtime, runtimeIndex) => {
                modelUnits.forEach((unit, unitIndex) => {
                    const s = merged.get([test.key, runtime, unit].join('|'));
                    if (!s?.points.length) {
                        return;
                    }
                    s.points.sort((a, b) => a.at - b.at);
                    const label = (runtimes.length > 1 ? `${test.name} (${runtime})` : test.name) + (modelUnits.length > 1 ? ` · ${unit}` : '');
                    const codeChanged = (p, j) => j > 0 && p.codeHash && s.points[j - 1].codeHash && p.codeHash !== s.points[j - 1].codeHash;
                    datasets.push({
                        label,
                        unit,
                        borderColor: color(testIndex * runtimes.length + runtimeIndex),
                        backgroundColor: color(testIndex * runtimes.length + runtimeIndex),
                        borderDash: UNIT_DASHES[unitIndex % UNIT_DASHES.length],
                        borderWidth: 2,
                        tension: 0.2,
                        data: s.points.map(p => ({ x: p.at, y: toMetric(p.us, metric), point: p })),
                        pointStyle: s.points.map((p, j) => codeChanged(p, j) ? 'triangle' : 'circle'),
                        pointRadius: s.points.map((p, j) => codeChanged(p, j) ? 7 : s.points.length > 120 ? 0 : 2.5)
                    });
                });
            });
        });
        //a dashed line wherever a unit's Roku OS changes
        const markers = [];
        for (const unit of modelUnits) {
            const unitPoints = Array.from(merged.values()).filter(s => s.unit === unit).flatMap(s => s.points).sort((a, b) => a.at - b.at);
            for (let i = 1; i < unitPoints.length; i++) {
                if (unitPoints[i].fw !== unitPoints[i - 1].fw && !markers.some(m => m.unit === unit && m.fw === unitPoints[i].fw)) {
                    markers.push({ unit, fw: unitPoints[i].fw, x: unitPoints[i].at, label: `${modelUnits.length > 1 ? `${unit}: ` : ''}OS ${unitPoints[i].fw}` });
                }
            }
        }
        return {
            type: 'line',
            data: { datasets },
            options: {
                interaction: { mode: 'nearest', intersect: false },
                scales: {
                    x: { type: 'linear', ticks: { callback: (v) => formatDate(v), maxTicksLimit: 8 } },
                    y: yAxis
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            title: (items) => formatDate(items[0].parsed.x, true),
                            label: (item) => `${item.dataset.label}: ${formatNumber(item.parsed.y)} ${metricLabel(metric)}`,
                            afterLabel: (item) => `Roku OS ${firmwareLabel(item.raw.point.fw)} · ±${formatNumber(item.raw.point.cv)}%`
                        }
                    },
                    markers: { lines: markers }
                }
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [trendState.data, model, chartVariant, thread, metric, yAxis.type, range.value, modelUnits.join('|')]);

    const weekly = trendState.data?.some(t => t.resolution === 'weekly');
    return (
        <Panel title={`Over time · ${thread} thread${chartVariant ? ` · ${variantName(chartVariant)}` : ''}`}
            note={`${modelLabel(index, model)}${modelUnits.length > 1 ? ` · ${modelUnits.length} units, one line style each` : ''} · dashed lines mark Roku OS changes · ▲ marks a change to the benchmark code${weekly ? ' · older years shown as weekly medians' : ''}`}>
            <div className="results-controls results-controls--tight">
                <Segmented label="Range" value={range.value} onChange={value => setQuery({ range: value === '90d' ? '' : value })} options={RANGES.map(r => ({ value: r.value, label: r.label }))} />
            </div>
            {trendState.loading && <p className="results-muted">Loading…</p>}
            {trendState.error && <p className="results-muted">Couldn't load trend data: {String(trendState.error.message)}</p>}
            {config && (config.data.datasets.length
                ? <ChartCanvas config={config} />
                : <div className="results-empty">No runs in this range. Try a longer range.</div>)}
        </Panel>
    );
}

/**
 * One line per test across Roku OS versions (oldest to newest): its median speed on each version. Scales to any number
 * of OS versions; the tooltip also shows how much each test changed since the previous version
 */
function OsVersionChart({ modelGroups, firmwares, chartTests, runtimes, chartVariant, thread, metric, yAxis }) {
    const config = useMemo(() => {
        const datasets = chartTests.flatMap((test, i) => runtimes.map((runtime, r) => {
            const medians = firmwares.map(f => modelGroups.find(g => g[G.fw] === f && g[G.test] === test.key && g[G.variant] === chartVariant && g[G.thread] === thread && g[G.runtime] === runtime)?.[G.median]);
            return {
                label: runtimes.length > 1 ? `${test.name} (${runtime})` : test.name,
                borderColor: color(i * runtimes.length + r),
                backgroundColor: color(i * runtimes.length + r),
                borderWidth: 2,
                pointRadius: 3,
                spanGaps: true,
                data: medians.map(m => toMetric(m, metric) ?? null),
                medians
            };
        })).filter(ds => ds.data.some(v => v !== null));
        return {
            type: 'line',
            data: { labels: firmwares.map(f => firmwareLabel(f)), datasets },
            options: {
                interaction: { mode: 'index', intersect: false },
                scales: {
                    x: { grid: { display: false } },
                    y: yAxis
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: (item) => {
                                const medians = item.dataset.medians;
                                const us = medians[item.dataIndex];
                                const previous = medians.slice(0, item.dataIndex).reverse().find(m => m > 0);
                                const change = previous ? previous / us : undefined;
                                const formatted = change ? formatChange(change) : '';
                                const vsPrevious = !change ? '' : formatted === '±0%'
                                    ? ' · same as previous'
                                    : ` · ${formatted.replace(/^[+−]/, '')} ${change > 1 ? 'faster' : 'slower'} than previous`;
                                return `${item.dataset.label}: ${formatNumber(item.parsed.y)} ${metricLabel(metric)}${vsPrevious}`;
                            }
                        }
                    }
                }
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [JSON.stringify(firmwares), JSON.stringify(chartTests.map(t => t.key)), chartVariant, thread, modelGroups, metric, yAxis.type]);
    return <ChartCanvas config={config} />;
}

function BarChart({ labels, datasets, metric, yAxis }) {
    const config = useMemo(() => ({
        type: 'bar',
        data: { labels, datasets: datasets.filter(ds => ds.data.some(v => v !== null)) },
        options: {
            scales: { x: { grid: { display: false } }, y: yAxis },
            plugins: { tooltip: { callbacks: { label: (item) => `${item.dataset.label}: ${formatNumber(item.parsed.y)} ${metricLabel(metric)}` } } }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [JSON.stringify(labels), JSON.stringify(datasets.map(d => [d.label, d.data])), metric, yAxis.type]);
    return <ChartCanvas config={config} />;
}

function HardwareChart({ groups, modelKeys, chartTests, runtimes, chartVariant, thread, metric, yAxis, index }) {
    const latest = modelKeys.map(m => {
        const fws = Array.from(new Set(groups.filter(g => g[G.model] === m).map(g => g[G.fw]))).sort(compareFirmware);
        return { model: m, fw: fws[fws.length - 1] };
    });
    //one cluster per test, one bar per model inside it, so each approach's spread across hardware sits together
    const columns = chartTests.flatMap(test => runtimes.map(runtime => ({ test, runtime })));
    return (
        <BarChart metric={metric} yAxis={yAxis}
            labels={columns.map(c => runtimes.length > 1 ? `${c.test.name} (${c.runtime})` : c.test.name)}
            datasets={latest.map((x, i) => ({
                label: `${modelLabel(index, x.model)} · OS ${x.fw.split('.').slice(0, 2).join('.')}`,
                backgroundColor: color(i),
                data: columns.map(c => toMetric(groups.find(g => g[G.model] === x.model && g[G.fw] === x.fw && g[G.test] === c.test.key && g[G.variant] === chartVariant && g[G.thread] === thread && g[G.runtime] === c.runtime)?.[G.median], metric) ?? null)
            }))} />
    );
}

function ErrorsPanel({ summary, units, testName }) {
    const errors = (summary.errors ?? []).filter(e => units.includes(e.unit));
    if (!errors.length) {
        return null;
    }
    return (
        <Panel title={`Recent errors (${errors.length})`}>
            <ul>
                {errors.slice(-20).reverse().map((e, i) => (
                    <li key={i}>{formatDate(e.at)} · {e.unit} · {e.test ? testName(e.test) : 'suite'}{e.thread ? ` [${e.thread}]` : ''}: {e.message}</li>
                ))}
            </ul>
        </Panel>
    );
}

/**
 * Open the "Benchmark code" panel and scroll to one test's code, with a brief highlight
 */
function jumpToCode(testKey) {
    const details = document.getElementById('benchmark-code');
    if (details) {
        details.open = true;
    }
    const target = document.getElementById(`code-${testKey}`);
    if (!target) {
        return;
    }
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.remove('code-flash');
    //restart the animation if it's already playing
    void target.offsetWidth;
    target.classList.add('code-flash');
}

function CodePanel({ summary }) {
    return (
        <Panel>
            <details id="benchmark-code">
                <summary>Benchmark code</summary>
                <p className="results-muted results-small">Each test body runs inside a timed loop. Setup and teardown run once per sample, outside the timer.</p>
                {summary.setupCode && <><div className="results-muted results-small">setup (not timed)</div><HighlightedCode code={summary.setupCode} html={summary.setupHtml} /></>}
                {summary.tests.map(test => (
                    <div key={test.key} id={`code-${test.key}`}>
                        <div className="results-small"><strong>{test.name}</strong>{test.baseline && <> <Badge>baseline</Badge></>}{test.description && <span className="results-muted"> · {test.description}</span>}</div>
                        <HighlightedCode code={test.code} html={test.codeHtml} />
                    </div>
                ))}
                {summary.teardownCode && <><div className="results-muted results-small">teardown (not timed)</div><HighlightedCode code={summary.teardownCode} html={summary.teardownHtml} /></>}
                {summary.variants.some(v => v.key) && <><div className="results-muted results-small">variants</div><pre>{summary.variants.filter(v => v.key).map(v => v.key).join('\n')}</pre></>}
            </details>
        </Panel>
    );
}
