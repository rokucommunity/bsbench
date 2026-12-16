/**
 * Adds the site's custom navbar items to the theme's built-in ones (wrapped, not replaced)
 */
import ComponentTypes from '@theme-original/NavbarItem/ComponentTypes';
import MetricToggle from '@site/src/components/MetricToggle';

export default {
    ...ComponentTypes,
    'custom-metricToggle': MetricToggle
};
