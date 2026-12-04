/**
 * One test's change between two Roku OS versions:
 *
 *   test name [render thread]                 ▬▬▬▬▬▬▬           (before, grey)
 *   benchmark title                           ▬▬▬▬▬▬▬▬▬▬▬▬▬▬    (after, green or red)
 *                                             310,988 → 742,611 ops/s       [58% faster]
 *
 * Bars are speed (longer = faster) relative to the old version, on one scale per list (`maxSpeedup`, the biggest
 * speedup in it), so the bars differ row to row. `mode` is 'pct' ("58% faster") or 'multiplier'
 * ("2.4x faster"). Used by the home page's "Biggest changes" and the Roku OS compare page
 */
import React from 'react';
import Link from '@docusaurus/Link';
import { formatOpsPerSec, formatDuration } from './data';
import { formatChange, formatMultiple } from './ui';

export default function OsChangeRow({ change: c, metric, mode = 'pct', maxSpeedup = c.change }) {
    const faster = c.change > 1;
    //bars are speed relative to the old version, on one scale for the whole list: the old version's bar is 1/maxSpeedup
    //of the track, so the biggest speedup fills it and smaller ones visibly don't. A slowdown starts from a full bar
    //(its old version is the faster one) and the new bar shrinks by the change
    const before = faster ? 1 / Math.max(maxSpeedup, c.change) : 1;
    const after = before * c.change;
    const width = (share) => `${Math.max(3, share * 100)}%`;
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
                <div className="os-change__track"><div className="os-change__bar os-change__bar--before" style={{ width: width(before) }} /></div>
                <div className="os-change__track"><div className="os-change__bar os-change__bar--after" style={{ width: width(after) }} /></div>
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
