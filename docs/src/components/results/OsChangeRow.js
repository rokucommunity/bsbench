/**
 * One test's change between two Roku OS versions:
 *
 *   test name [render thread]                 ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬
 *   benchmark title                           310,988 → 742,611 ops/s       58% faster
 *
 * The bar is one split capsule: grey is the old version, green or red the new one, each its share of the two together
 * in the metric shown (ops/sec: 2x faster is a 1:2 split; time per op: 2:1). `mode` is 'pct' ("58% faster") or 'multiplier' ("2.4x faster"). Used by the
 * home page's "Biggest changes" and the Roku OS compare page
 */
import React from 'react';
import Link from '@docusaurus/Link';
import { formatOpsPerSec, formatDuration } from './data';
import { formatChange, formatMultiple } from './ui';

export default function OsChangeRow({ change: c, metric, mode = 'pct' }) {
    const faster = c.change > 1;
    //the capsule split follows the metric being shown: ops/sec (bigger is better, so a speedup's new part is the bigger
    //one) or time per op (smaller is better, so a speedup's new part is the smaller one)
    const beforeShare = metric === 'ops' ? c.toUs / (c.fromUs + c.toUs) : c.fromUs / (c.fromUs + c.toUs);
    const name = [c.testName, c.variantName].filter(x => x).join(' · ');
    const amount = mode === 'multiplier'
        ? formatMultiple(faster ? c.change : 1 / c.change)
        : formatChange(c.change).replace(/^[+−]/, '');
    return (
        <Link className={`os-change ${faster ? 'is-up' : 'is-down'}`} to={`/benchmarks/suite?key=${encodeURIComponent(c.suite)}`}>
            <div className="os-change__what" title={`${c.suiteTitle}: ${name}`}>
                <div className="os-change__name">
                    <span className="os-change__test">{name}</span>
                    {c.thread && <span className="os-change__thread">{c.thread} thread</span>}
                </div>
                <div className="os-change__suite">{c.suiteTitle}</div>
            </div>
            <div className="os-change__chart" aria-hidden="true">
                <div className="os-change__capsule">
                    <div className="os-change__bar os-change__bar--before" style={{ flexGrow: beforeShare }} />
                    <div className="os-change__bar os-change__bar--after" style={{ flexGrow: 1 - beforeShare }} />
                </div>
                <BeforeAfter fromUs={c.fromUs} toUs={c.toUs} metric={metric} />
            </div>
            <div className="os-change__verdict"><strong>{amount}</strong> {faster ? 'faster' : 'slower'}</div>
        </Link>
    );
}

/**
 * "310,988 → 742,611 ops/s" / "3.22 → 2.39 µs/op": both in one unit (the newer value's), shown once
 */
function BeforeAfter({ fromUs, toUs, metric }) {
    const [fromValue] = splitUnit(metric === 'ops' ? formatOpsPerSec(fromUs, toUs) : formatDuration(fromUs, toUs));
    const [toValue, unit] = splitUnit(metric === 'ops' ? formatOpsPerSec(toUs, toUs) : formatDuration(toUs, toUs));
    return (
        <div className="os-change__values">
            <span className="os-change__from">{fromValue}</span>
            <span className="os-change__unit">{metric === 'ops' ? 'ops/s' : `${unit}/op`}</span>
            <span className="os-change__arrow">→</span>
            <span className="os-change__to">{toValue}</span>
            <span className="os-change__unit">{metric === 'ops' ? 'ops/s' : `${unit}/op`}</span>
        </div>
    );
}

function splitUnit(text) {
    const space = text.indexOf(' ');
    return space < 0 ? [text, ''] : [text.slice(0, space), text.slice(space + 1)];
}
