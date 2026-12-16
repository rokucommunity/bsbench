/**
 * One benchmark as a card, the same everywhere (home page "Quick wins" and the benchmark library). Change the defaults
 * here, not per page, so both stay identical:
 *
 *   title
 *   one line of the fastest approach's code
 *   ---------------------------------------
 *   every approach ranked, with bars and its speed (µs/op or ops/sec)
 *
 * Hovering an approach shows its full code; the suite's code is only downloaded the first time someone hovers the card
 */
import React, { useState } from 'react';
import Link from '@docusaurus/Link';
import { useData } from './data';
import { RankingBars, describeFaster, CodeEyeToggle, SAME_SPEED_RATIO } from './ui';

export default function AnswerCard({ suite, limit = 6, showSpeed = true, speedAsValue = true }) {
    const ranking = suite.ranking;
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
        </Link>
    );
}

/**
 * The pill next to the fastest approach: how much faster it is than the runner-up ("7.7x faster"), or nothing when
 * there's no runner-up or they're within 5%
 */
function runnerUpGain(ranking) {
    const runnerUp = ranking?.tests[1];
    return runnerUp?.relative >= SAME_SPEED_RATIO ? describeFaster(runnerUp.relative) : undefined;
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
