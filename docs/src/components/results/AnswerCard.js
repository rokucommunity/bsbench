/**
 * One benchmark as a card: its question (or title) and every approach ranked with bars. Links to the suite page.
 * Used on the home page ("Quick wins") and in the benchmark library.
 *
 * With `showWin`, the card leads with the suite's quick win: the common way vs. the fastest way and how much faster it is
 */
import React from 'react';
import Link from '@docusaurus/Link';
import { CategoryBadge, RankingBars, rankingAgreement, Badge, describeFaster } from './ui';

export default function AnswerCard({ index, suite, showCategory = true, showWin = false, limit = 6 }) {
    const ranking = suite.ranking;
    const win = showWin ? suite.quickWin : undefined;
    return (
        <Link className="dash-answer" to={`/benchmarks/suite?key=${encodeURIComponent(suite.key)}`}>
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
                    <div className="dash-win__swap">
                        <span className="dash-win__from" title="The way most code does this today">{win.common.name}</span>
                        <span className="dash-win__arrow" aria-label="switch to">→</span>
                        <span className="dash-win__to">{win.fastest.name}</span>
                    </div>
                </div>
            )}
            {ranking?.tests.length
                ? <RankingBars ranking={ranking} limit={limit} />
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
