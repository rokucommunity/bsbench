/**
 * One test's change between two Roku OS versions, as a condensed row: name and benchmark | a bar (green from the left
 * for faster, red from the right for slower, sized against `maxLog`) with before → after | the change. Used by the home
 * page's "Biggest changes" and the Roku OS compare page
 */
import React from 'react';
import Link from '@docusaurus/Link';
import { formatOpsPerSec, formatDuration } from './data';
import { formatChange } from './ui';

export default function OsChangeRow({ change: c, maxLog, metric }) {
    const faster = c.change > 1;
    const width = `${Math.max(6, (Math.abs(Math.log(c.change)) / (maxLog || 1)) * 100)}%`;
    const label = [c.testName, c.variantName, c.thread && c.thread !== 'main' ? `${c.thread} thread` : ''].filter(x => x).join(' · ');
    return (
        <Link className="dash-change" to={`/benchmarks/suite?key=${encodeURIComponent(c.suite)}`}>
            <div className="dash-change__what" title={`${c.suiteTitle}: ${label}`}>
                <div className="dash-change__test">{label}</div>
                <div className="results-muted results-small dash-change__suite">{c.suiteTitle}</div>
            </div>
            <div className="dash-change__chart">
                <div className={`dash-change__track ${faster ? '' : 'dash-change__track--slower'}`} aria-hidden="true">
                    <div className={`dash-change__fill ${faster ? 'is-faster' : 'is-slower'}`} style={{ width }} />
                </div>
                <BeforeAfter fromUs={c.fromUs} toUs={c.toUs} metric={metric} />
            </div>
            <div className={`dash-change__pct ${faster ? 'is-faster' : 'is-slower'}`}>
                {formatChange(c.change).replace(/^[+−]/, '')} {faster ? 'faster' : 'slower'}
            </div>
        </Link>
    );
}

/**
 * "310,480 → 418,571 ops/sec" / "3.22 → 2.39 µs/op": the unit once when both values share it
 */
function BeforeAfter({ fromUs, toUs, metric }) {
    const format = metric === 'ops' ? formatOpsPerSec : (us) => `${formatDuration(us)}/op`;
    const [fromValue, fromUnit] = splitUnit(format(fromUs));
    const [toValue, toUnit] = splitUnit(format(toUs));
    return (
        <div className={`dash-change__times ${metric === 'ops' ? 'metric-ops' : 'metric-time'}`}>
            {fromValue}{fromUnit !== toUnit && <span className="metric-unit">{fromUnit}</span>}
            <span className="dash-change__arrow">→</span>
            {toValue}<span className="metric-unit">{toUnit}</span>
        </div>
    );
}

function splitUnit(text) {
    const space = text.indexOf(' ');
    return space < 0 ? [text, ''] : [text.slice(0, space), text.slice(space + 1)];
}
