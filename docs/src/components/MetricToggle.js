/**
 * The navbar's "µs/op | ops/sec" switch: which speed metric the whole site shows. Remembered in browser storage.
 * Registered as the `custom-metricToggle` navbar item in src/theme/NavbarItem/ComponentTypes.js
 */
import React from 'react';
import { useMetricPreference } from './results/data';

const OPTIONS = [
    { value: 'us', label: 'µs/op', title: 'Show time per operation (what your app actually spends)' },
    { value: 'ops', label: 'ops/sec', title: 'Show operations per second' }
];

export default function MetricToggle({ mobile }) {
    const [metric, setMetric] = useMetricPreference();
    return (
        <div className={`metric-toggle ${mobile ? 'metric-toggle--mobile menu__list-item' : 'navbar__item'}`} role="group" aria-label="Speed metric">
            {mobile && <span className="metric-toggle__label">Show speeds as</span>}
            <div className="metric-toggle__buttons">
                {OPTIONS.map(o => (
                    <button key={o.value} type="button" title={o.title} aria-pressed={metric === o.value}
                        className={`metric-toggle__button metric-toggle__button--${o.value} ${metric === o.value ? 'is-active' : ''}`}
                        onClick={() => setMetric(o.value)}>
                        {o.label}
                    </button>
                ))}
            </div>
        </div>
    );
}
