/**
 * One benchmark as a card, the same everywhere (home page "Quick wins" and the benchmark library):
 *
 *   title
 *   gain
 *   one line of the fastest approach's code
 *   ---------------------------------------
 *   every approach ranked, with bars
 *   ---------------------------------------
 *   3 approaches                   category      (the chin)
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
import { CategoryBadge, RankingBars, rankingAgreement, Badge, describeFaster } from './ui';

/**
 * How much faster this suite's best approach is: `{ ratio, label, title }`, or undefined when there's nothing to compare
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
    if (tests.length < 2 || !(slowest.relative >= 1.05)) {
        return undefined;
    }
    return {
        ratio: slowest.relative,
        label: `up to ${describeFaster(slowest.relative)}`,
        title: `${tests[0].name} vs. ${slowest.name}, the slowest approach`
    };
}

export default function AnswerCard({ index, suite, limit = 6 }) {
    const ranking = suite.ranking;
    const gain = cardGain(suite);
    const winner = ranking?.tests[0];
    //the chin's left side: how many approaches, how many cases the winner won (case suites), and a non-main thread
    const approaches = ranking?.tests.length ?? 0;
    const footer = [
        approaches ? `${approaches} approach${approaches === 1 ? '' : 'es'}` : '',
        rankingAgreement(ranking),
        ranking && ranking.thread !== 'main' ? `${ranking.thread} thread` : ''
    ].filter(x => x).join(' · ');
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
                <div className="dash-answer__question">{suite.question ?? suite.title}</div>
                {gain && <div className="dash-win__gain" title={gain.title}>{gain.label}</div>}
                <CodeLine item={winner} />
            </div>
            <div className="dash-answer__results">
                {ranking?.tests.length
                    ? <RankingBars ranking={ranking} limit={limit} codeFor={codeFor} />
                    : <div className="results-muted results-small">Not run yet</div>}
            </div>
            <div className="dash-answer__chin">
                <span className="dash-answer__chin-text">{footer}</span>
                <div className="dash-answer__badges">
                    {suite.retired && <Badge kind="warn">retired</Badge>}
                    <CategoryFilter index={index} category={suite.category} />
                </div>
            </div>
        </Link>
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
