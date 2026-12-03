/**
 * Landing page: what bsbench is, with links to the results and the docs
 */
import React from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import { useIndex, formatDate } from '../components/results/data';

function LiveStats() {
    const { data } = useIndex();
    if (!data) {
        return null;
    }
    const suites = data.suites.filter(s => !s.retired);
    return (
        <p className="landing-hero__stats">
            {suites.length} suites · {suites.reduce((a, s) => a + s.testCount, 0)} tests · {data.models.length} hardware model{data.models.length === 1 ? '' : 's'}
            {data.lastRunAt && <> · last run {formatDate(data.lastRunAt)}</>}
        </p>
    );
}

const features = [
    {
        title: 'Real hardware, every night',
        body: 'Every benchmark runs on each Roku in the device pool every night: the main thread, the render thread and a task thread.',
        to: '/results',
        cta: 'Browse results'
    },
    {
        title: 'Across Roku OS versions',
        body: 'Results are kept per hardware model and per Roku OS build, so you can see what an OS update changed on the same device.',
        to: '/results/devices',
        cta: 'See the device pool'
    },
    {
        title: 'Run it yourself',
        body: 'Sideload the suite onto your own Roku with one command, filter to the suites you care about, or add your own benchmark.',
        to: '/docs/running',
        cta: 'Read the CLI guide'
    }
];

export default function Home() {
    const { siteConfig } = useDocusaurusContext();
    return (
        <Layout title="BrightScript benchmarks" description={siteConfig.tagline}>
            <header className="landing-hero">
                <div className="container">
                    <h1 className="landing-hero__title">{siteConfig.title}</h1>
                    <p className="landing-hero__tagline">{siteConfig.tagline}</p>
                    <div className="landing-hero__buttons">
                        <Link className="button button--secondary button--lg" to="/results">View results</Link>
                        <Link className="button button--outline button--lg landing-hero__outline" to="/docs">Get started</Link>
                    </div>
                    <LiveStats />
                </div>
            </header>
            <main className="container margin-vert--xl">
                <div className="row">
                    {features.map(f => (
                        <div className="col col--4 margin-bottom--lg" key={f.title}>
                            <div className="landing-feature">
                                <h2>{f.title}</h2>
                                <p>{f.body}</p>
                                <Link to={f.to}>{f.cta} →</Link>
                            </div>
                        </div>
                    ))}
                </div>
                <div className="landing-example">
                    <h2>What a benchmark looks like</h2>
                    <p>A suite is a BrighterScript namespace. Each <code>@test</code> body runs in a timed loop; <code>setup()</code> runs outside the timer.</p>
                    <pre className="landing-example__code">{`@suite()
namespace StringConcatenation
    sub setup()
        name = "world"
    end sub

    @test("plus operator")
    sub _()
        result = "hello " + name
    end sub

    @test("template string")
    sub _()
        result = \`hello \${name}\`
    end sub
end namespace`}</pre>
                    <p><Link to="/docs/writing-benchmarks">Writing benchmarks →</Link></p>
                </div>
            </main>
        </Layout>
    );
}
