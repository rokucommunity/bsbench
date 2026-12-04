/**
 * One benchmark as a card: its question (or title), a line of code, and every approach ranked with bars. Links to the
 * suite page. Used on the home page ("Quick wins") and in the benchmark library.
 *
 * With `showWin`, the card leads with the suite's quick win: how much faster, and the common code vs. the fastest code as
 * a two-line diff. Otherwise it shows the fastest approach's code. Hovering an approach shows its full code; the suite's
 * code is only downloaded the first time someone hovers the card
 */
import React, { useState } from 'react';
import Link from '@docusaurus/Link';
import { useData } from './data';
import { CategoryBadge, RankingBars, rankingAgreement, Badge, describeFaster } from './ui';

export default function AnswerCard({ index, suite, showCategory = true, showWin = false, limit = 6 }) {
    const ranking = suite.ranking;
    const win = showWin ? suite.quickWin : undefined;
    const winner = ranking?.tests[0];
    //full code for the hover popovers, fetched on first hover
    const [wantCode, setWantCode] = useState(false);
    const summary = useData(wantCode && suite.file ? `suites/${suite.file}/summary.json` : undefined).data;
    const codeFor = summary ? (testKey) => {
        const test = summary.tests?.find(t => t.key === testKey);
        return test && { code: test.code, html: test.codeHtml };
    } : undefined;
    return (
        <Link className="dash-answer" to={`/benchmarks/suite?key=${encodeURIComponent(suite.key)}`} onMouseEnter={() => setWantCode(true)} onFocus={() => setWantCode(true)}>
            {(showCategory || suite.retired) && (
                <div className="dash-answer__top">
                    {showCategory && <CategoryBadge index={index} category={suite.category} asText />}
                    {suite.retired && <Badge kind="warn">retired</Badge>}
                </div>
            )}
            <div className="dash-answer__question">{suite.question ?? suite.title}</div>
            {win && (
                <div className="dash-win">
                    <div className="dash-win__gain">{describeFaster(win.ratio)}</div>
                    <div className="code-diff">
                        <CodeLine sign="−" item={win.common} />
                        <CodeLine sign="+" item={win.fastest} />
                    </div>
                </div>
            )}
            {!win && winner?.snippet && (
                <div className="code-diff">
                    <CodeLine sign="+" item={winner} />
                </div>
            )}
            {ranking?.tests.length
                ? <RankingBars ranking={ranking} limit={limit} codeFor={codeFor} />
                : <div className="results-muted results-small">Not run yet</div>}
            {ranking?.tests.length > 0 && (
                <div className="dash-answer__footer results-muted results-small">
                    {rankingAgreement(ranking)}
                    {ranking.thread !== 'main' && ` · ${ranking.thread} thread`}
                </div>
            )}
        </Link>
    );
}

/**
 * One line of code, diff-style: "−" for the slower common way, "+" for the fastest. Highlighted at build time
 * (snippetHtml, see docs/scripts/site.mjs); plain text if not
 */
function CodeLine({ sign, item }) {
    if (!item?.snippet) {
        return null;
    }
    return (
        <div className={`code-line ${sign === '+' ? 'code-line--plus' : 'code-line--minus'}`} title={item.name}>
            <span className="code-line__sign" aria-hidden="true">{sign}</span>
            {item.snippetHtml
                ? <span className="code-line__code" dangerouslySetInnerHTML={{ __html: item.snippetHtml }} />
                : <code className="code-line__code">{item.snippet}</code>}
        </div>
    );
}
