/**
 * One benchmark as a card: its question (or title), a line of code, and every approach ranked with bars. Links to the
 * suite page. Used on the home page ("Quick wins") and in the benchmark library.
 *
 * With `showWin`, the card leads with the suite's quick win (how much faster). Every card shows one line of the fastest
 * approach's code. Hovering an approach shows its full code; the suite's code is only downloaded the first time someone
 * hovers the card
 */
import React, { useState } from 'react';
import Link from '@docusaurus/Link';
import { useData } from './data';
import { CategoryBadge, RankingBars, rankingAgreement, Badge, describeFaster } from './ui';

export default function AnswerCard({ index, suite, showCategory = true, showWin = false, limit = 6 }) {
    const ranking = suite.ranking;
    const win = showWin ? suite.quickWin : undefined;
    const winner = ranking?.tests[0];
    //only what isn't obvious: how many cases the winner won (case suites), and a non-main thread
    const footer = [rankingAgreement(ranking), ranking && ranking.thread !== 'main' ? `${ranking.thread} thread` : ''].filter(x => x).join(' · ');
    //full code for the hover popovers, fetched on first hover. (onPointerEnter below, not onMouseEnter: Docusaurus's Link
    //replaces onMouseEnter with its own preload handler)
    const [wantCode, setWantCode] = useState(false);
    const summary = useData(wantCode && suite.file ? `suites/${suite.file}/summary.json` : undefined).data;
    const codeFor = summary ? (testKey) => {
        const test = summary.tests?.find(t => t.key === testKey);
        return test && { code: test.code, html: test.codeHtml };
    } : undefined;
    return (
        <Link className="dash-answer" to={`/benchmarks/suite?key=${encodeURIComponent(suite.key)}`} onPointerEnter={() => setWantCode(true)} onFocus={() => setWantCode(true)}>
            <div className="dash-answer__head">
                {(showCategory || suite.retired) && (
                    <div className="dash-answer__top">
                        {showCategory && <CategoryBadge index={index} category={suite.category} asText />}
                        {suite.retired && <Badge kind="warn">retired</Badge>}
                    </div>
                )}
                <div className="dash-answer__heading">
                    <div className="dash-answer__question">{suite.question ?? suite.title}</div>
                    {win && <div className="dash-win__gain">{describeFaster(win.ratio)}</div>}
                </div>
                <CodeLine item={winner} />
            </div>
            <div className="dash-answer__results">
                {ranking?.tests.length
                    ? <RankingBars ranking={ranking} limit={limit} codeFor={codeFor} />
                    : <div className="results-muted results-small">Not run yet</div>}
                {footer && <div className="dash-answer__footer results-muted results-small">{footer}</div>}
            </div>
        </Link>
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
