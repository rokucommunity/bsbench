/**
 * Small building blocks shared by the results pages
 */
import React from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';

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
 * "3.2x faster", "45% faster", "about the same"
 */
export function describeRatio(ratio) {
    if (!ratio || ratio < 1.05) {
        return 'about the same speed as';
    }
    if (ratio < 2) {
        return `${Math.round((ratio - 1) * 100)}% faster than`;
    }
    return `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}x faster than`;
}

/**
 * "+12%" / "−8%" for a speed change (1.12 = 12% faster)
 */
export function formatChange(change) {
    const pct = (change - 1) * 100;
    if (Math.abs(pct) < 0.5) {
        return '±0%';
    }
    return `${pct > 0 ? '+' : '−'}${Math.abs(pct) >= 10 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%`;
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
