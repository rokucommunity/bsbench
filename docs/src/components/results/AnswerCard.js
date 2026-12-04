/**
 * One benchmark as a card: its question (or title) and every approach ranked with bars. Links to the suite page.
 * Used on the home page ("The fastest way to…") and in the benchmark library
 */
import React from 'react';
import Link from '@docusaurus/Link';
import { CategoryBadge, RankingBars, rankingAgreement, Badge } from './ui';

export default function AnswerCard({ index, suite, showCategory = true, limit = 6 }) {
    const ranking = suite.ranking;
    return (
        <Link className="dash-answer" to={`/benchmarks/suite?key=${encodeURIComponent(suite.key)}`}>
            {(showCategory || suite.retired) && (
                <div className="dash-answer__top">
                    {showCategory && <CategoryBadge index={index} category={suite.category} asText />}
                    {suite.retired && <Badge kind="warn">retired</Badge>}
                </div>
            )}
            <div className="dash-answer__question">{suite.question ?? suite.title}</div>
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
