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
 * @property {boolean} [responsive] - Responsive sizing
 * @property {string[]} [modeBarButtonsToRemove] - Buttons to remove
 * @property {Object} [toImageButtonOptions] - Image export options
 */

/**
 * @typedef {Object} PlotPerformanceOptions
 * @property {number} densityPointThreshold - Points threshold for density mode
 * @property {number} maxRenderPoints - Maximum points to render
 * @property {number} sampleSize - Sample size when exceeding max
 */

import { attachPlotlyHints, hidePlotlyNativeHints } from './plotly-hints.js';
import { failedLoad } from '../../app-code.js';
import { isCancellation } from '../../../utils/abort.js';
import { versionedAssetUrl } from '../../asset-url.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';
import { applyThemeToAllPlots, getPlotTheme, invalidatePlotThemeCache } from '../shared/plot-theme.js';

// Keep Plotly charts in sync with the active CSS theme.
if (typeof window !== 'undefined') {
  window.addEventListener('cellucid:theme-change', () => {
    invalidatePlotThemeCache();
    void applyThemeToAllPlots();
  });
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
 * The size a plot's image file is drawn at, in CSS px: the plot panel's PNG
 * and SVG downloads and an agent's export of a plot (`analysis.export`), the
 * plot laid out again at it.
 */
export const IMAGE_FILE_SIZE = Object.freeze({ width: 1200, height: 800 });

/** The image formats a plot is taken in, with the type of each one's file. */
const IMAGE_TYPES = Object.freeze({ png: 'image/png', svg: 'image/svg+xml;charset=utf-8' });

/**
 * A plot's SVG made a PNG as Plotly's own `svgToImg` makes it (a canvas of
 * `scale` device pixels per CSS px, read back frequently, the SVG drawn over
 * it whole, encoded as a PNG by the canvas's own encoder), with the SVG
 * loaded from a data URL, the way Plotly loads it in Safari. Plotly loads it
 * from a Blob URL in other engines, and Firefox parses an SVG image from a
 * Blob URL on the page's thread, past a frame for a plot carrying a point
 * layer's PNG (developer doc 40, a plot's picture). One way, every engine. The PNG is taken as
 * a Blob (`toBlob`): the bytes Plotly's data URL holds, with no base64 text
 * made and read back, and encoded off the page's thread where the engine
 * can.
 *
 * @param {string} svg
 * @param {number} width - CSS px
 * @param {number} height - CSS px
 * @param {number} scale
 * @returns {Promise<Blob>} The PNG
 */
async function pngOfSvg(svg, width, height, scale) {
  const image = new Image();
  const loaded = new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('The plot\'s SVG did not load as an image'));
  });
  image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await loaded;
  const canvas = document.createElement('canvas');
  canvas.width = scale * width;
  canvas.height = scale * height;
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(png => (png === null ? reject(new Error('The plot\'s picture did not encode as a PNG')) : resolve(png)), 'image/png');
  });
}

/**
 * A plot as an image file: `Plotly.toImage` lays the plot out again at
 * `width` × `height` CSS px on a copy of its own (the plot shown is left as it
 * is), waits for what it draws (the point layer's images, `gd._promises`),
 * and serializes it; a PNG is that SVG rasterized at `scale` device pixels
 * per CSS px (`pngOfSvg`). The bytes are the ones Plotly's own download
 * writes (its `imageDataOnly` answer, as its file saver makes a file of it).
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
  // The copy is a draw of its own: the thread is handed back first, so it is not one task with whatever came just
  // before (a picture's draw of the same plot).
  await yieldToMacrotask();
  if (format === 'svg') {
    return new Blob([await Plotly.toImage(container, { format, width, height, scale, imageDataOnly: true })], { type });
  }
  const svg = await Plotly.toImage(container, { format: 'svg', width, height, imageDataOnly: true });
  return pngOfSvg(svg, width, height, scale);
}

/**
 * Get minimal Plotly config for clean, responsive charts
 * @returns {Object}
 */
export function getPlotlyConfig() {
  const theme = getPlotTheme();
  return {
    displayModeBar: true, // CSS handles hover visibility
    displaylogo: false,
    responsive: true,
    modeBarBackgroundColor: 'transparent',
    modeBarColor: theme.modeBarColor,
    modeBarButtonsToRemove: [
      'sendDataToCloud',
      'lasso2d',
      'select2d',
      'autoScale2d',
      'hoverClosestCartesian',
      'hoverCompareCartesian',
      'toggleSpikelines'
    ],
    modeBarButtonsToAdd: [],
    toImageButtonOptions: {
      format: 'png',
      filename: 'plot',
      height: 800,
      width: 1200,
      scale: 2
    }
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
