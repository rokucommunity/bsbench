/**
 * Wraps every page. Shows a banner when the published data includes made-up preview runs (trigger "synthetic"), so fake
 * numbers can't be mistaken for real ones.
 */
import React from 'react';
import { useIndex } from '../components/results/data';

function SyntheticBanner() {
    const { data } = useIndex();
    if (!data?.syntheticRunCount) {
        return null;
    }
    return (
        <div className="synthetic-banner" role="status">
            Demo data: {data.syntheticRunCount} of {data.runCount} runs are made up for previewing the site. Don't draw conclusions from these numbers.
        </div>
    );
}

export default function Root({ children }) {
    return (
        <>
            <SyntheticBanner />
            {children}
        </>
    );
}
