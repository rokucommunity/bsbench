/**
 * A Chart.js chart. Chart.js is loaded in the browser only (it needs a canvas), and the chart is recreated whenever
 * `config` changes. Colors for axes and gridlines follow the site's light/dark mode.
 */
import React, { useEffect, useRef } from 'react';
import { useColorMode } from '@docusaurus/theme-common';
import { METRIC_COLORS } from './data';

let chartModule;

//draws vertical dashed lines (Roku OS changes) on time charts. Pass `options.plugins.markers.lines = [{ x, label }]`
const markerPlugin = {
    id: 'markers',
    afterDatasetsDraw(chart, _args, options) {
        const { ctx, chartArea, scales } = chart;
        if (!options?.lines?.length || !scales.x) {
            return;
        }
        ctx.save();
        ctx.strokeStyle = options.color;
        ctx.fillStyle = options.color;
        ctx.setLineDash([4, 4]);
        ctx.font = '11px system-ui, sans-serif';
        for (const line of options.lines) {
            const x = scales.x.getPixelForValue(line.x);
            if (x < chartArea.left || x > chartArea.right) {
                continue;
            }
            ctx.beginPath();
            ctx.moveTo(x, chartArea.top);
            ctx.lineTo(x, chartArea.bottom);
            ctx.stroke();
            ctx.fillText(line.label, x + 4, chartArea.top + 12);
        }
        ctx.restore();
    }
};

export default function ChartCanvas({ config, height = 360 }) {
    const canvasRef = useRef(null);
    const { colorMode } = useColorMode();

    useEffect(() => {
        let chart;
        let cancelled = false;
        (async () => {
            chartModule ??= (await import('chart.js/auto')).default;
            if (cancelled || !canvasRef.current) {
                return;
            }
            const textColor = colorMode === 'dark' ? '#a8a8b3' : '#5f5f6b';
            const gridColor = colorMode === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)';
            const options = config.options ?? {};
            //an axis with `metric: 'ops' | 'us'` gets that metric's site-wide color on its title and tick labels
            const metricColor = (scale) => METRIC_COLORS[scale.metric]?.[colorMode === 'dark' ? 'dark' : 'light'];
            const scales = Object.fromEntries(Object.entries(options.scales ?? {}).map(([key, scale]) => [key, {
                ...scale,
                ticks: { color: metricColor(scale) ?? textColor, ...scale.ticks },
                grid: { color: gridColor, ...scale.grid },
                title: scale.title ? { color: metricColor(scale) ?? textColor, ...scale.title } : undefined
            }]));
            chart = new chartModule(canvasRef.current, {
                ...config,
                options: {
                    maintainAspectRatio: false,
                    animation: false,
                    ...options,
                    scales,
                    plugins: {
                        ...options.plugins,
                        legend: { labels: { color: textColor, boxWidth: 24 }, ...options.plugins?.legend },
                        markers: { color: textColor, ...options.plugins?.markers }
                    }
                },
                plugins: [markerPlugin]
            });
        })();
        return () => {
            cancelled = true;
            chart?.destroy();
        };
    }, [config, colorMode]);

    return (
        <div style={{ position: 'relative', height }}>
            <canvas ref={canvasRef} />
        </div>
    );
}
