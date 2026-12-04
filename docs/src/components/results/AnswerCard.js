/**
 * One benchmark as a card, the same everywhere (home page "Quick wins" and the benchmark library). Change the defaults
 * here, not per page, so both stay identical:
 *
 *   title
 *   one line of the fastest approach's code
 *   ---------------------------------------
 *   every approach ranked, with bars and its speed (µs/op or ops/sec)
 *   ---------------------------------------
 *   gain                           category      (the chin: off by default, `showChin`)
 *
 * The gain is the suite's quick win when it has one (the fastest approach vs. the way most code does it, see
 * computeQuickWin), otherwise the fastest approach vs. the slowest ("up to 23x faster"). Hovering an approach shows its
 * full code; the suite's code is only downloaded the first time someone hovers the card
 */
import React, { useState } from 'react';
import Link from '@docusaurus/Link';
import { useHistory } from '@docusaurus/router';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { useData } from './data';
import { CategoryBadge, RankingBars, Badge, describeFaster, CodeEyeToggle } from './ui';

/**
 * How much faster this suite's best approach is: `{ ratio, label, title, neutral }`. Always returns something
 * ("All about the same", "One approach", "Not run yet" are `neutral`), so every card's chin is filled
 */
export function cardGain(suite) {
    if (suite.quickWin) {
        return {
            ratio: suite.quickWin.ratio,
            label: describeFaster(suite.quickWin.ratio),
            title: `${suite.quickWin.fastest.name} vs. ${suite.quickWin.common.name}, the way most code does it`
        };
    }
    const tests = suite.ranking?.tests ?? [];
    const slowest = tests[tests.length - 1];
    //every card's chin says something, so they all line up
    if (tests.length === 0) {
        return { label: 'Not run yet', neutral: true };
    }
    if (tests.length === 1) {
        return { label: 'One approach', neutral: true };
    }
    if (!(slowest.relative >= 1.05)) {
        return { ratio: slowest.relative, label: 'All about the same', neutral: true, title: 'Every approach is within 5% of the fastest' };
    }
    return {
        ratio: slowest.relative,
        label: `up to ${describeFaster(slowest.relative)}`,
        title: `${tests[0].name} vs. ${slowest.name}, the slowest approach`
    };
}

export default function AnswerCard({ index, suite, limit = 6, showSpeed = true, showCategory = true, showChin = false, speedAsValue = true }) {
    const ranking = suite.ranking;
    const gain = cardGain(suite);
    const winner = ranking?.tests[0];
    //full code for the hover popovers, fetched on first hover. (onPointerEnter below, not onMouseEnter: Docusaurus's Link
    //replaces onMouseEnter with its own preload handler)
    const [wantCode, setWantCode] = useState(false);
    //the chin's Code toggle: every approach's code inline, under its row
    const [showCode, setShowCode] = useState(false);
    const toggleCode = () => {
        setWantCode(true);
        setShowCode(open => !open);
    };
    const summary = useData(wantCode && suite.file ? `suites/${suite.file}/summary.json` : undefined).data;
    const codeFor = summary ? (testKey) => {
        const test = summary.tests?.find(t => t.key === testKey);
        return test && { code: test.code, html: test.codeHtml };
    } : undefined;
    return (
        <Link className="dash-answer" to={`/benchmarks/suite?key=${encodeURIComponent(suite.key)}`} onPointerEnter={() => setWantCode(true)} onFocus={() => setWantCode(true)}>
            <div className="dash-answer__head">
                <div className="dash-answer__question">{suite.question ?? suite.title}</div>
                <div className="dash-answer__codebar">
                    {winner?.snippet && (
                        <div className="dash-answer__code">
                            <CodeLine item={winner} />
                            <CopyCode text={codeFor?.(winner.codeTest ?? winner.test)?.code ?? winner.snippet} />
                        </div>
                    )}
                    {ranking?.tests.length > 0 && <CodeEyeToggle open={showCode} onToggle={toggleCode} />}
                </div>
            </div>
            <div className="dash-answer__results">
                {ranking?.tests.length
                    ? <RankingBars ranking={ranking} limit={limit} codeFor={codeFor} showCode={showCode} showSpeed={showSpeed} speedAsValue={speedAsValue} winnerBadge={runnerUpGain(ranking)} />
                    : <div className="results-muted results-small">Not run yet</div>}
            </div>
            {showChin && <div className="dash-answer__chin">
                <span className={`dash-win__gain ${gain.neutral ? 'dash-win__gain--neutral' : ''}`} title={gain.title}>{gain.label}</span>
                <div className="dash-answer__badges">
                    {suite.retired && <Badge kind="warn">retired</Badge>}
                    {showCategory && <CategoryFilter index={index} category={suite.category} />}
                </div>
            </div>}
        </Link>
    );
}

/**
 * The pill next to the fastest approach: how much faster it is than the runner-up ("7.7x faster"), or nothing when
 * there's no runner-up or they're within 5%
 */
function runnerUpGain(ranking) {
    const runnerUp = ranking?.tests[1];
    return runnerUp?.relative >= 1.05 ? describeFaster(runnerUp.relative) : undefined;
}

/**
 * Copies the fastest approach's code (the full code once it's loaded, else the snippet). A span acting as a button:
 * the whole card is a link
 */
function CopyCode({ text }) {
    const [copied, setCopied] = useState(false);
    const copy = (e) => {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
        }, () => {});
    };
    return (
        <span role="button" tabIndex={0} className={`dash-answer__copy${copied ? ' is-copied' : ''}`} title={copied ? 'Copied' : 'Copy code'} aria-label="Copy code"
            onClick={copy} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && copy(e)}>
            {copied
                ? <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
                : <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>}
        </span>
    );
}

/**
 * The category badge, which filters the benchmark library to that category instead of opening the card's benchmark.
 * (A span acting as a button: the whole card is already a link, and links can't nest)
 */
function CategoryFilter({ index, category }) {
    const history = useHistory();
    const libraryUrl = useBaseUrl('/benchmarks');
    if (!index?.categories?.some(c => c.key === category)) {
        return null;
    }
    const go = (e) => {
        e.preventDefault();
        e.stopPropagation();
        history.push(`${libraryUrl}?category=${encodeURIComponent(category)}`);
    };
    return (
        <span role="button" tabIndex={0} className="dash-answer__category" title="Show all benchmarks in this category"
            onClick={go} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && go(e)}>
            <CategoryBadge index={index} category={category} asText />
        </span>
    );
}

/**
 * The fastest approach's code, as one inline line. Highlighted at build time (snippetHtml, see docs/scripts/site.mjs);
 * plain text if not
 */
function CodeLine({ item }) {
    if (!item?.snippet) {
        return null;
    }
    return item.snippetHtml
        ? <div className="code-line" title={item.snippet} dangerouslySetInnerHTML={{ __html: item.snippetHtml }} />
        : <code className="code-line" title={item.snippet}>{item.snippet}</code>;
}
