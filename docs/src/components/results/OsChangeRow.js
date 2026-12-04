/**
 * One test's change between two Roku OS versions:
 *
 *   test name [render thread]                 ▬▬▬▬▬▬▬           (before, grey)
 *   benchmark title                           ▬▬▬▬▬▬▬▬▬▬▬▬▬▬    (after, green or red)
 *                                             310,988 → 742,611 ops/s       [58% faster]
 *
 * Bars are speed (longer = faster), scaled to the faster of the two. `mode` is 'pct' ("58% faster") or 'multiplier'
 * ("2.4x faster"). Used by the home page's "Biggest changes" and the Roku OS compare page
 */
import React from 'react';
import Link from '@docusaurus/Link';
import { formatOpsPerSec, formatDuration } from './data';
import { formatChange, formatMultiple } from './ui';

export default function OsChangeRow({ change: c, metric, mode = 'pct' }) {
    const faster = c.change > 1;
    //speed is 1/time: the faster side gets the full bar
    const fromSpeed = 1 / c.fromUs;
    const toSpeed = 1 / c.toUs;
    const max = Math.max(fromSpeed, toSpeed);
    const width = (speed) => `${Math.max(3, (speed / max) * 100)}%`;
    const name = [c.testName, c.variantName].filter(x => x).join(' · ');
    const verdict = mode === 'multiplier'
        ? `${formatMultiple(faster ? c.change : 1 / c.change)} ${faster ? 'faster' : 'slower'}`
        : `${formatChange(c.change).replace(/^[+−]/, '')} ${faster ? 'faster' : 'slower'}`;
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
                <div className="os-change__track"><div className="os-change__bar os-change__bar--before" style={{ width: width(fromSpeed) }} /></div>
                <div className="os-change__track"><div className="os-change__bar os-change__bar--after" style={{ width: width(toSpeed) }} /></div>
                <BeforeAfter fromUs={c.fromUs} toUs={c.toUs} metric={metric} />
            </div>
            <div className="os-change__pill">{verdict}</div>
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
