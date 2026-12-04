/**
 * Small building blocks shared by the results pages
 */
import React from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import { formatOpsPerSec, formatDuration, useMetricPreference } from './data';

export function ResultsLayout({ title, description, children }) {
    return (
        <Layout title={title} description={description}>
            <main className="container margin-vert--lg results">
                {children}
            </main>
        </Layout>
    );
}

export function Panel({ title, note, children, id }) {
    return (
        <section className="results-panel" id={id}>
            {(title || note) && (
                <div className="results-panel__header">
                    {title && <h2>{title}</h2>}
                    {note && <span className="results-muted results-small">{note}</span>}
                </div>
            )}
            {children}
        </section>
    );
}

export function Select({ label, value, options, onChange }) {
    return (
        <label className="results-control">
            {label}
            <select value={value} onChange={e => onChange(e.target.value)}>
                {options.map(option => option.group
                    ? <optgroup key={option.group} label={option.group}>
                        {option.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </optgroup>
                    : <option key={option.value} value={option.value}>{option.label}</option>
                )}
            </select>
        </label>
    );
}

export function Segmented({ label, value, options, onChange }) {
    return (
        <div className="results-control">
            {label}
            <div className="results-segmented" role="group" aria-label={label}>
                {options.map(o => (
                    <button key={o.value} type="button" className={o.value === value ? 'active' : ''} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
                        {o.label}
                    </button>
                ))}
            </div>
        </div>
    );
}

/**
 * Benchmark code. `html` is shiki output added to the data files at build time (see highlightSiteData in
 * scripts/site.mjs), so it matches the docs' code blocks. Falls back to plain text when it's missing.
 */
export function HighlightedCode({ code, html }) {
    if (html) {
        return (
            <div className="shiki-code-block">
                <div className="shiki-code-block__body" dangerouslySetInnerHTML={{ __html: html }} />
            </div>
        );
    }
    return <pre>{code ?? '(code not available)'}</pre>;
}

/**
 * Text with `inline code` (descriptions in @suite annotations use backticks for code)
 */
export function InlineMarkdown({ text }) {
    if (!text) {
        return null;
    }
    return String(text).split(/(`[^`]+`)/g).map((part, i) => part.startsWith('`') && part.endsWith('`') && part.length > 2
        ? <code key={i}>{part.slice(1, -1)}</code>
        : <React.Fragment key={i}>{part}</React.Fragment>);
}

/**
 * Every "faster" / "slower" on the site is about time, which is what an app actually spends (ops/sec is just
 * iterations divided by time). `timeRatio` is the slower time divided by the faster time (≥ 1):
 *  - faster: the share of time saved. 0.6 µs vs 1 µs is "40% faster"; 2x or more is "3.2x faster"
 *  - slower: the extra time. 1.4 µs vs 1 µs is "40% slower"; 2x or more is "3.2x slower"
 */
export function formatMultiple(timeRatio) {
    return `${timeRatio >= 10 ? Math.round(timeRatio) : timeRatio.toFixed(1)}x`;
}

export function describeFaster(timeRatio) {
    return timeRatio < 2 ? `${Math.round((1 - 1 / timeRatio) * 100)}% faster` : `${formatMultiple(timeRatio)} faster`;
}

function describeSlowerBy(timeRatio) {
    return timeRatio < 2 ? `${Math.round((timeRatio - 1) * 100)}% slower` : `${formatMultiple(timeRatio)} slower`;
}

/**
 * "3.2x faster than", "45% faster than", "about the same speed as". `ratio` = slower time / faster time
 */
export function describeRatio(ratio) {
    if (!ratio || ratio < 1.05) {
        return 'about the same speed as';
    }
    return `${describeFaster(ratio)} than`;
}

/**
 * "fastest", "about the same", "45% slower", "3.2x slower" for a time ratio against the fastest approach
 */
export function describeSlower(relative) {
    if (relative <= 1) {
        return 'fastest';
    }
    if (relative < 1.05) {
        return 'about the same';
    }
    return describeSlowerBy(relative);
}

/** changes smaller than this are noise (matches OS_CHANGE_THRESHOLD in scripts/src/site/rollup.ts) */
const OS_CHANGE_THRESHOLD = 0.05;

/**
 * A short note when an approach got clearly faster or slower on the latest Roku OS update, on every device that has data
 */
export function OsChangeNote({ osChange }) {
    if (!osChange?.consistent || Math.abs(Math.log(osChange.change)) < Math.log(1 + OS_CHANGE_THRESHOLD)) {
        return null;
    }
    const faster = osChange.change > 1;
    return (
        <span className={`ranking__os ${faster ? 'is-faster' : 'is-slower'}`} title={`Change on the latest Roku OS update, across ${osChange.models} device model${osChange.models === 1 ? '' : 's'}`}>
            {faster ? '▲' : '▼'} {formatChange(osChange.change).replace(/^[+−]/, '')} {faster ? 'faster' : 'slower'} in latest Roku OS
        </span>
    );
}

/**
 * Every approach in a suite, fastest first, platform-wide (see computeRanking in scripts/src/site/rollup.ts).
 * Bar length is speed relative to the fastest
 */
/** at this many times slower than the fastest, a bar is fully red */
const SLOWEST_COLOR_AT = 8;

/**
 * A ranking bar's color from how much slower it is than the fastest (`relative`, time ratio): green at 1, through
 * yellow and orange, to red at SLOWEST_COLOR_AT and beyond. Log scale, so 2x slower is already well on its way
 */
export function slownessColor(relative) {
    const t = Math.min(1, Math.max(0, Math.log(relative) / Math.log(SLOWEST_COLOR_AT)));
    //the fastest keeps its full green; slower ones are muted (lower saturation): tinted, not grey, not loud
    if (relative <= 1) {
        return 'hsl(152, 62%, 52%)';
    }
    //hue 152 (green) down to 0 (red)
    return `hsl(${Math.round(152 * (1 - t))}, 34%, 46%)`;
}

export function RankingBars({ ranking, limit, showOsChanges = true, showSpeed = true, speedAsValue = false, winnerBadge, codeFor, onSelect, showCode = false }) {
    const [metric] = useMetricPreference();
    if (!ranking?.tests.length) {
        return <div className="results-muted results-small">Not run yet</div>;
    }
    //with `codeFor(testKey) => { code, html }`, hovering (or focusing) a row shows its code; clicking calls `onSelect(testKey)`
    //in a case suite a row is an approach; its code is the approach's first case
    const codeKey = (t) => t.codeTest ?? t.test;
    //without onSelect (cards, which are links already) a row only shows its code on hover; clicks go to the card's link
    const interactive = (t) => !codeFor || !onSelect ? {} : {
        role: 'button',
        tabIndex: 0,
        'aria-label': `${t.name}: show its code`,
        onClick: () => onSelect?.(codeKey(t)),
        onKeyDown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect?.(codeKey(t));
            }
        }
    };
    //with `showCode`, every row's code sits right under it instead of in a hover popover
    const popover = (t) => {
        const code = codeFor?.(codeKey(t));
        if (showCode) {
            return (
                <div className="ranking__code">
                    {code?.code || code?.html
                        ? <HighlightedCode code={code.code} html={code.html} />
                        : <span className="results-muted results-small">Loading code…</span>}
                </div>
            );
        }
        if (!code?.code && !code?.html) {
            return null;
        }
        return (
            <div className="ranking__popover" role="tooltip">
                <HighlightedCode code={code.code} html={code.html} />
            </div>
        );
    };
    const rowClass = (extra) => `ranking__row ${extra}${codeFor && !showCode ? ' ranking__row--has-code' : ''}${showCode ? ' ranking__row--code-open' : ''}`;
    //every row's speed in one unit, picked from the fastest (a ranking compares them side by side)
    const refUs = ranking.tests.find(t => t.us > 0)?.us;
    const shown = limit ? ranking.tests.slice(0, limit) : ranking.tests;
    const hidden = ranking.tests.length - shown.length;
    //typical speed (geometric mean across models) as one badge, in the metric picked in the navbar
    //(approaches in a case suite have no single speed: it depends on the case)
    const stats = (t) => !showSpeed || speedAsValue || !t.us ? null : (
        <div className="ranking__speed" title="Typical speed: geometric mean across Roku models, each on its latest Roku OS">
            <SpeedValue us={t.us} metric={metric} chip refUs={refUs} />
        </div>
    );
    //with `speedAsValue`, the right-hand column is the speed itself instead of "4.7x slower" (falling back to that when
    //there's no single speed)
    const value = (t, relativeText) => speedAsValue && t.us
        ? <SpeedValue us={t.us} metric={metric} refUs={refUs} />
        : relativeText;
    return (
        <div className="ranking">
            {shown.map((t, i) => (
                <div key={t.test} className={rowClass(i === 0 ? 'ranking__row--winner' : '')} {...interactive(t)}>
                    <div className="ranking__label">
                        <span className="ranking__name">{t.name}</span>
                        {i === 0 && winnerBadge && <span className="ranking__gain">{winnerBadge}</span>}
                        {ranking.byCase && t.cases < ranking.caseCount && (
                            <span className="ranking__coverage" title="Only measured in some cases, so its score covers just those">in {t.cases} of {ranking.caseCount} cases</span>
                        )}
                        {showOsChanges && <OsChangeNote osChange={t.osChange} />}
                    </div>
                    {stats(t)}
                    <div className="ranking__track">
                        <div className="ranking__bar" style={{ width: `${Math.max(2, 100 / t.relative)}%`, background: slownessColor(t.relative) }} />
                    </div>
                    <div className="ranking__value">{value(t, i === 0 ? 'fastest' : describeSlower(t.relative))}</div>
                    {popover(t)}
                </div>
            ))}
            {hidden > 0 && <div className="ranking__more results-muted results-small">+{hidden} more</div>}
            {ranking.baselines?.map(t => (
                <div key={t.test} className={rowClass('ranking__row--baseline')} title={codeFor ? undefined : 'A reference point, not one of the approaches: left out of the ranking'} {...interactive(t)}>
                    <div className="ranking__label">
                        <span className="ranking__name">{t.name}</span>
                        <Badge>baseline</Badge>
                    </div>
                    {stats(t)}
                    <div className="ranking__track">
                        <div className="ranking__bar" style={{ width: `${Math.min(100, Math.max(2, 100 / t.relative))}%` }} />
                    </div>
                    <div className="ranking__value">{value(t, describeVsFastest(t.relative))}</div>
                    {popover(t)}
                </div>
            ))}
        </div>
    );
}

/**
 * A formatted value like "29,481 ops/sec" as the number plus a quieter unit
 */
function ValueWithUnit({ text, className }) {
    const space = text.indexOf(' ');
    return space < 0
        ? <span className={className}>{text}</span>
        : <span className={className}>{text.slice(0, space)}<span className="metric-unit">{text.slice(space + 1)}</span></span>;
}

/**
 * ops/sec, always in the ops color. `chip` draws it as a small pill
 */
export function OpsValue({ us, chip, refUs }) {
    return <ValueWithUnit className={`metric-ops${chip ? ' metric-chip' : ''}`} text={formatOpsPerSec(us, refUs)} />;
}

/**
 * Time per op ("830 ns/op", "1.24 µs/op", "3.4 ms/op"), always in the time color. `chip` draws it as a small pill
 */
export function TimeValue({ us, chip, refUs }) {
    const text = formatDuration(us, refUs);
    return <ValueWithUnit className={`metric-time${chip ? ' metric-chip' : ''}`} text={text === '–' ? text : `${text}/op`} />;
}

/**
 * A speed in the given metric ('us' or 'ops'; see useMetricPreference). Pass the same `refUs` to every value in a group
 * that's compared side by side, so they all share one unit
 */
export function SpeedValue({ us, metric, chip, refUs }) {
    return metric === 'ops' ? <OpsValue us={us} chip={chip} refUs={refUs} /> : <TimeValue us={us} chip={chip} refUs={refUs} />;
}

/**
 * The "show every approach's code" toggle: a chevron that points down, and flips up while the code is showing. A span
 * acting as a button, so it also works inside cards, which are links
 */
export function CodeEyeToggle({ open, onToggle }) {
    const toggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
    };
    const label = open ? 'Hide code' : 'Show all code';
    return (
        <span role="button" tabIndex={0} aria-pressed={open} aria-label={label} title={label}
            className={`code-eye ${open ? 'is-open' : ''}`}
            onClick={toggle} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && toggle(e)}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
            </svg>
        </span>
    );
}

/**
 * A baseline's speed against the fastest approach: "4x faster", "about the same", "45% slower"
 */
export function describeVsFastest(relative) {
    if (relative < 1 / 1.05) {
        return describeFaster(1 / relative);
    }
    return relative < 1.05 ? 'about the same' : describeSlower(relative);
}

/**
 * For case suites: how many cases the winner won ("fastest in 17 of 22 cases"). Empty otherwise: the ranking is already
 * averaged across every device, so how many devices agree isn't worth a line
 */
export function rankingAgreement(ranking) {
    const winner = ranking?.tests[0];
    if (!winner || !ranking.byCase) {
        return '';
    }
    //wins are counted among the cases the approach was actually measured in
    const cases = winner.cases ?? ranking.caseCount;
    if (winner.fastestOn === cases && cases === 2 && cases === ranking.caseCount) {
        return 'fastest in both cases';
    }
    const where = cases === ranking.caseCount ? `${cases} cases` : `the ${cases} cases it's in`;
    return `fastest in ${winner.fastestOn === cases ? 'all' : winner.fastestOn + ' of'} ${where}`;
}

/**
 * "+12%" (faster) / "−8%" (slower) for a speed change, by time: `change` is previous time / new time, so 1.25 means
 * the new time is 20% lower ("+20%") and 0.8 means it's 25% higher ("−25%")
 */
export function formatChange(change) {
    const pct = change >= 1 ? (1 - 1 / change) * 100 : (1 / change - 1) * 100;
    if (Math.abs(pct) < 0.5) {
        return '±0%';
    }
    return `${change > 1 ? '+' : '−'}${pct >= 10 ? Math.round(pct) : pct.toFixed(1)}%`;
}

/**
 * A category label that links to the library filtered to that category. Pass `asText` inside other links
 */
export function CategoryBadge({ index, category, asText }) {
    const label = index?.categories?.find(c => c.key === category)?.label;
    if (!label) {
        return null;
    }
    if (asText) {
        return <span className={`results-category results-category--${category}`}>{label}</span>;
    }
    return <Link className={`results-category results-category--${category}`} to={`/benchmarks?category=${category}`}>{label}</Link>;
}

export function Badge({ kind, children }) {
    return <span className={`results-badge ${kind ? `results-badge--${kind}` : ''}`}>{children}</span>;
}

export function Stat({ value, label }) {
    return (
        <div className="results-stat">
            <div className="results-stat__value">{value}</div>
            <div className="results-stat__label">{label}</div>
        </div>
    );
}

/**
 * Loading / error / no-data states. Returns undefined when the data is ready
 */
export function DataState({ state }) {
    if (state.loading) {
        return <p className="results-muted">Loading…</p>;
    }
    if (state.error) {
        return (
            <Panel title="No results yet">
                <p>The results data couldn't be loaded. If you're running the site locally, generate it first:</p>
                <pre>npm run site:data -- --data-dir results</pre>
                <p className="results-muted results-small">{String(state.error.message ?? state.error)}</p>
                <p>Or read <Link to="/docs/running">how to run the benchmarks</Link>.</p>
            </Panel>
        );
    }
    return undefined;
}
