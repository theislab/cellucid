/**
 * Plotly Lazy Loader
 *
 * Implements lazy loading for Plotly.js to improve initial page load performance.
 * The library is only loaded when the Page Analysis module is first used.
 *
 * RENDERING POLICY:
 * - Every 2D Cartesian scatter trace uses Plotly's SVG `scatter` renderer,
 *   and every heatmap its SVG `heatmap`: no analysis plot draws with WebGL.
 * - A trace renderer is selected once before execution and is never changed to a
 *   different renderer after failure.
 *
 * Also provides hint management integration - see plotly-hints.js
 */

// =============================================================================
// TYPE DEFINITIONS
// =============================================================================

/**
 * @typedef {'scatter'|'heatmap'|'histogram'|'box'|'violin'|'bar'|'pie'} TraceType
 * Plotly trace types used by the analysis module.
 */

/**
 * @typedef {Object} PlotlyTrace
 * @property {TraceType} type - Trace type
 * @property {string} [name] - Trace name for legend
 * @property {number[]} [x] - X values
 * @property {number[]} [y] - Y values
 * @property {number[][]} [z] - Z matrix (for heatmaps)
 * @property {Object} [marker] - Marker configuration
 * @property {string} [marker.color] - Marker color
 * @property {number} [marker.size] - Marker size
 * @property {number} [marker.opacity] - Marker opacity
 * @property {Object} [line] - Line configuration
 * @property {string} [mode] - Trace mode ('markers', 'lines', 'markers+lines')
 * @property {string} [hovertemplate] - Hover text template
 * @property {Object} [hoverlabel] - Hover label styling
 * @property {boolean} [showlegend] - Whether to show in legend
 * @property {any[]} [customdata] - Custom data for hover callbacks
 * @property {string[]} [text] - Text labels
 */

/**
 * @typedef {Object} PlotlyLayout
 * @property {Object} [xaxis] - X axis configuration
 * @property {Object} [yaxis] - Y axis configuration
 * @property {Object} [margin] - Plot margins
 * @property {boolean} [showlegend] - Show legend
 * @property {Object} [legend] - Legend configuration
 * @property {Object[]} [annotations] - Annotations array
 * @property {Object[]} [shapes] - Shapes array
 * @property {string} [paper_bgcolor] - Paper background color
 * @property {string} [plot_bgcolor] - Plot background color
 * @property {Object} [font] - Font configuration
 */

/**
 * @typedef {Object} PlotlyConfig
 * @property {boolean} [displayModeBar] - Show mode bar
 * @property {boolean} [displaylogo] - Show Plotly logo
 * @property {boolean} [responsive] - Plotly's own window-resize handler
 * @property {typeof onPlot} [cellucidOnPlot] - The plot's order of calls, which Plotly's own calls go through
 * @property {typeof rectInView} [cellucidInView] - The part of the plot in view, which its labels at the pointer stay in
 * @property {string[]} [modeBarButtonsToRemove] - Buttons to remove
 */

/**
 * @typedef {Object} PlotPerformanceOptions
 * @property {number} densityPointThreshold - Points threshold for density mode
 * @property {number} maxRenderPoints - Maximum points to render
 * @property {number} sampleSize - Sample size when exceeding max
 */

import { attachPlotlyHints, hidePlotlyNativeHints } from './plotly-hints.js';
import { failedLoad } from '../../app-code.js';
import { pngOfSvg } from '../../exports/figure/svg-png.js';
import { isCancellation } from '../../../utils/abort.js';
import { versionedAssetUrl } from '../../asset-url.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';
import { onPlot } from './plot-calls.js';
import { rectInView } from '../../utils/dom-utils.js';
import { getPlotTheme } from '../shared/plot-theme.js';

/**
 * One finger that lands on a plot in a panel scrolls the panel: the plot is as
 * wide as the panel on a phone, so nothing beside it could be swiped. Plotly
 * takes every touch it hears as its own drag (a zoom) and cancels the scroll;
 * stopped here, before it, the touch is the browser's, whose tap still reaches
 * the plot as a click. The enlarged view, a dialog, is the plot's own room:
 * there a finger drags in it.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('touchstart', event => {
    const plot = /** @type {Element} */ (event.target).closest('.js-plotly-plot');
    if (plot !== null && event.touches.length === 1 && plot.closest('dialog[open]') === null) event.stopPropagation();
  }, { capture: true, passive: true });
}

let plotlyLoadPromise = null;
let plotlyLoaded = false;

/** The sole current Plotly renderer for every 2D Cartesian scatter trace. */
export const PLOTLY_2D_SCATTER_TRACE_TYPE = 'scatter';

/**
 * Check if Plotly is already loaded
 * @returns {boolean}
 */
function isPlotlyLoaded() {
  return plotlyLoaded || (typeof window !== 'undefined' && typeof window.Plotly !== 'undefined');
}

/**
 * Load Plotly.js library lazily
 * @returns {Promise<typeof Plotly>} Resolves with the Plotly object when loaded
 */
export function loadPlotly() {
  // Already loaded
  if (isPlotlyLoaded()) {
    plotlyLoaded = true;
    // Ensure Plotly notifications are routed through NotificationCenter even if
    // Plotly was loaded outside this lazy loader.
    hidePlotlyNativeHints();
    attachPlotlyHints();
    return Promise.resolve(window.Plotly);
  }

  // Loading in progress
  if (plotlyLoadPromise) {
    return plotlyLoadPromise;
  }

  // Start loading
  plotlyLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    // At the URL naming its bytes (index.html, CELLUCID_MODULE_VERSIONS).
    script.src = versionedAssetUrl('external/plotly.min.js');
    script.async = true;

    script.onload = () => {
      plotlyLoaded = true;
      // Initialize Plotly hint/notification interception once Plotly is available.
      // This ensures plots created via Plotly.newPlot directly (e.g. PlotFactory)
      // still get the same notification UX as plots created through our wrappers.
      hidePlotlyNativeHints();
      attachPlotlyHints();
      resolve(window.Plotly);
    };

    script.onerror = (err) => {
      plotlyLoadPromise = null;
      // A load the page's leaving cut off ends as a `page-left` cancellation, unsaid.
      void failedLoad(new Error('Failed to load Plotly.js library', { cause: err })).then(reason => {
        if (!isCancellation(reason)) console.error('[PlotlyLoader] Failed to load Plotly.js:', err);
        reject(reason);
      });
    };

    document.head.appendChild(script);
  });

  return plotlyLoadPromise;
}

/** Longest wait for an idle moment before a prefetch loads anyway (a scheduling choice). */
const PREFETCH_IDLE_TIMEOUT_MS = 2000;

let prefetchScheduled = false;

/**
 * Load Plotly ahead of the first plot, at the page's next idle moment.
 *
 * Evaluating the library is one long main-thread task (its bundle runs as
 * one script). An analysis opening is the sign a plot is coming: loading it
 * then, while the person sets the analysis up, keeps that task out of the
 * run that draws the first plot, which finds the library loaded (or the same
 * load under way, `loadPlotly`). A failed prefetch leaves nothing behind:
 * the plot's own load tries again and reports.
 */
export function prefetchPlotly() {
  if (isPlotlyLoaded() || plotlyLoadPromise !== null || prefetchScheduled) return;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  prefetchScheduled = true;
  const start = () => {
    prefetchScheduled = false;
    loadPlotly().catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(start, { timeout: PREFETCH_IDLE_TIMEOUT_MS });
  } else {
    // No idle callback (WebKit): after the frame that shows the opened
    // analysis has been drawn.
    window.requestAnimationFrame(() => setTimeout(start, 0));
  }
}

/**
 * Safe wrapper for Plotly.purge that handles missing Plotly
 * @param {HTMLElement} container
 */
export function purgePlot(container) {
  if (container === null || container === undefined) return;
  if (!isPlotlyLoaded()) return;
  if (typeof window.Plotly?.purge !== 'function') {
    throw new TypeError('Plotly.purge is required for plot cleanup');
  }
  window.Plotly.purge(container);
}

/**
 * A drawn plot as its image is copied from it: the plot itself, its traces
 * without what they say under the pointer (`hovertext`), which no image has.
 * Plotly copies every value it is given, so it would ask for all the words of
 * a heatmap that makes them as the pointer reaches them (`types/gene-heatmap.js`).
 *
 * @param {HTMLElement & {data?: Object[]}} container
 * @returns {HTMLElement}
 */
const withoutPointerWords = container => Object.create(container, {
  data: { value: container.data.map(({ hovertext: _, ...drawn }) => drawn) },
});

/** The image formats a plot is taken in, with the type of each one's file. */
const IMAGE_TYPES = Object.freeze({ png: 'image/png', svg: 'image/svg+xml;charset=utf-8' });

/**
 * A plot as an image file: `Plotly.toImage` lays the plot out again at
 * `width` × `height` CSS px on a copy of its own (the plot shown is left as it
 * is), waits for what it draws (the point layer's images, `gd._promises`),
 * and serializes it; what is an image in it (its points) is drawn at `scale`
 * device pixels per CSS px, and a PNG is that SVG rasterized at it
 * (`exports/figure/svg-png.js`). The drawing is the one Plotly's own download
 * writes (its `imageDataOnly` answer, as its file saver makes a file of it),
 * its lines as wide as the drawing says at any scale.
 *
 * @param {HTMLElement} container - A drawn plot (its graph div)
 * @param {{format: 'png'|'svg', width: number, height: number, scale?: number}} options
 * @returns {Promise<Blob>}
 */
export async function imageOf(container, { format, width, height, scale = 1 }) {
  const type = Object.hasOwn(IMAGE_TYPES, format) ? IMAGE_TYPES[format] : null;
  if (type === null) throw new RangeError(`A plot is taken as png or svg, not ${String(format)}`);
  for (const [name, value] of Object.entries({ width, height, scale })) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`A plot's image ${name} must be a positive number`);
  }
  const Plotly = await loadPlotly();
  // What is an image in the plot (its points, `point-layer.js`) is drawn at the file's resolution, an SVG's too.
  container._context.plotGlPixelRatio = scale;
  // The copy is a draw of its own: the thread is handed back first, so it is not one task with whatever came just
  // before (a picture's draw of the same plot). It is a call on the plot (`plot-calls.js`): it copies the plot as
  // the draw under way on it leaves it.
  await yieldToMacrotask();
  const drawn = await onPlot(container, () => Plotly.toImage(withoutPointerWords(container), { format: 'svg', width, height, imageDataOnly: true }));
  // Plotly gives the box inside a violin lines of the screen's width, which stay so where the drawing is scaled: thin in a PNG, thick in an SVG a browser opens.
  const svg = drawn.replaceAll('vector-effect: non-scaling-stroke', 'vector-effect: none');
  return format === 'svg' ? new Blob([svg], { type }) : pngOfSvg(svg, { width: Math.round(scale * width), height: Math.round(scale * height) });
}

/**
 * The Plotly config every plot is drawn with. The render slot lays a plot out
 * again at its host's size (`shared/plotly-render-slot.js`), so Plotly's own
 * window-resize handler is off (`responsive: false`); what a person does on
 * the plot (a drag, a wheel, the mode bar) calls Plotly in the plot's order of
 * calls (`cellucidOnPlot`, the bundle's patch `gui-calls.mjs`), and a label at
 * the pointer stays in the part of a larger plot that is scrolled into view
 * (`cellucidInView`, `labels-in-view.mjs`).
 * @returns {Object}
 */
export function getPlotlyConfig() {
  const theme = getPlotTheme();
  return {
    displayModeBar: true, // CSS handles hover visibility
    displaylogo: false,
    responsive: false,
    cellucidOnPlot: onPlot,
    cellucidInView: rectInView,
    modeBarBackgroundColor: 'transparent',
    modeBarColor: theme.modeBarColor,
    modeBarButtonsToRemove: [
      // A plot is saved one way, at its printed size (`plot-file.js`).
      'toImage',
      'sendDataToCloud',
      'lasso2d',
      'select2d',
      'autoScale2d',
      'hoverClosestCartesian',
      'hoverCompareCartesian',
      'toggleSpikelines'
    ],
    modeBarButtonsToAdd: []
  };
}

/**
 * Create minimal Plotly instance (lazy loads Plotly first)
 * Returns the Plotly object for direct use
 * @returns {Promise<typeof Plotly>}
 */
export async function createMinimalPlotly() {
  return await loadPlotly();
}
