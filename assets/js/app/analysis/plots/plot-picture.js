/**
 * A plot's picture, drawn off the page from its drawing.
 *
 * `pictureOfDrawing` draws a drawing (`{plotType, pageData, options}`, the
 * plot panel's `FigureDrawing`) into a host of its own, outside the page's
 * view and of the picture's size, through the same `PlotlyRenderSlot` and the
 * same plot type's `render` the plot panel draws with, waits for what the
 * draw finishes later (the point layer's images, `gd._promises`), takes the
 * image (`plotly-loader.js` `imageOf`) and purges. A picture of a drawing is
 * therefore the panel's plot at that size, whether or not any window shows
 * it: an open window, a closed one, a docked panel and a redraw from a
 * recipe all draw the one way. Pictures are drawn one at a time (`queue`):
 * a reply asking for five builds one Plotly graph at a time, not five.
 *
 * Each plot type says what one of its marks stands for (`marks` on its
 * definition, `marksOf`): `'cells'` when a mark is a single cell's value
 * (a point of a scatter, the whisker end of a box, an edge bar of a
 * histogram), `'groups'` when it is a summary of a group or a gene (a bar's
 * count, a dot's mean, a volcano's gene). The agents' data guard reads it:
 * a picture whose marks are cells is cell-level data.
 *
 * @module analysis/plots/plot-picture
 */

import { loadAppCode } from '../../app-code.js';
import { PlotRegistry } from '../shared/plot-registry-utils.js';
import { PlotlyRenderSlot } from '../shared/plotly-render-slot.js';
import { requireSignalOrNull, throwIfAborted } from '../../../utils/abort.js';
import { imageOf, loadPlotly } from './plotly-loader.js';

/** What one mark of a plot can stand for. */
export const MARKS = Object.freeze(['cells', 'groups']);

/**
 * The module of each registered plot type, loaded by its id (importing a
 * type registers it). A type a drawing names is loaded before it is drawn.
 */
export const PLOT_TYPE_MODULES = Object.freeze({
  barplot: () => import('./types/barplot.js'),
  boxplot: () => import('./types/boxplot.js'),
  'composition-bars': () => import('./types/composition-bars.js'),
  densityplot: () => import('./types/densityplot.js'),
  dotplot: () => import('./types/dotplot.js'),
  'gene-heatmap': () => import('./types/gene-heatmap.js'),
  heatmap: () => import('./types/heatmap.js'),
  histogram: () => import('./types/histogram.js'),
  pieplot: () => import('./types/pieplot.js'),
  scatterplot: () => import('./types/scatterplot.js'),
  violinplot: () => import('./types/violinplot.js'),
  volcanoplot: () => import('./types/volcanoplot.js'),
});

/**
 * A plot type's definition, its module loaded first.
 *
 * @param {string} plotType
 * @returns {Promise<Object>}
 */
export async function plotTypeOf(plotType) {
  if (typeof plotType !== 'string' || !Object.hasOwn(PLOT_TYPE_MODULES, plotType)) {
    throw new RangeError(`Unknown analysis plot type: ${String(plotType)}`);
  }
  await loadAppCode(PLOT_TYPE_MODULES[plotType]);
  const definition = PlotRegistry.get(plotType);
  if (!definition) throw new RangeError(`The plot type ${plotType} did not register`);
  return definition;
}

/**
 * What one mark of a plot type stands for (module overview).
 *
 * @param {string} plotType
 * @returns {Promise<'cells'|'groups'>}
 */
export async function marksOf(plotType) {
  const { marks } = await plotTypeOf(plotType);
  if (!MARKS.includes(marks)) throw new TypeError(`The plot type ${plotType} does not say what its marks stand for`);
  return marks;
}

/**
 * @typedef {{plotType: string, pageData: unknown, options?: Object, layoutEngine?: Object|null,
 *   run?: Object, onRendered?: Function, valueLabel?: string}} FigureDrawing
 * @typedef {{render: (candidate: HTMLElement) => unknown, onRendered?: Function}} OwnDrawing
 * @typedef {FigureDrawing|OwnDrawing} PlotDrawing
 */

/**
 * A drawing as a render slot's payload: a registered plot type rendered with
 * its options merged over the type's defaults, once Plotly is loaded; or an
 * owner's own render (an empty state). The plot panel and the pictures draw
 * through this one payload.
 *
 * @param {PlotDrawing} drawing
 */
export function payloadOf(drawing) {
  if (drawing === null || typeof drawing !== 'object' || Array.isArray(drawing)) {
    throw new TypeError('A plot drawing must be an object');
  }
  if ('render' in drawing && typeof drawing.render === 'function') {
    return { render: drawing.render, ...(drawing.onRendered === undefined ? {} : { onRendered: drawing.onRendered }) };
  }
  const figure = /** @type {FigureDrawing} */ (drawing);
  const { plotType } = figure;
  if (typeof plotType !== 'string' || plotType.length === 0) {
    throw new TypeError('A plot drawing names its plot type');
  }
  const definition = PlotRegistry.get(plotType);
  if (!definition) throw new RangeError(`Unknown analysis plot type: ${plotType}`);
  const options = PlotRegistry.mergeOptions(plotType, figure.options ?? {});
  return {
    pageData: figure.pageData,
    ...(figure.valueLabel === undefined ? {} : { valueLabel: figure.valueLabel }),
    ...(figure.onRendered === undefined ? {} : { onRendered: figure.onRendered }),
    render: async candidate => {
      await loadPlotly();
      return definition.render(figure.pageData, options, candidate, figure.layoutEngine ?? null, figure.run ?? {});
    }
  };
}

/** The pictures being drawn: each waits for the one before it (module overview). */
let queue = Promise.resolve();

/** A picture's side, in CSS px: positive and whole. */
function requireSide(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`A picture's ${name} must be a positive whole number of px`);
}

/**
 * The picture of a drawing at `width` × `height` CSS px (module overview).
 * Aborted (`signal`) before it is drawn, or between its steps, it rejects
 * with the signal's reason and leaves nothing behind.
 *
 * @param {FigureDrawing} drawing
 * @param {{width: number, height: number, format?: 'png'|'svg', signal?: AbortSignal|null}} size
 * @returns {Promise<Blob>}
 */
export function pictureOfDrawing(drawing, { width, height, format = 'png', signal = null }) {
  if (drawing === null || typeof drawing !== 'object' || typeof drawing.plotType !== 'string') {
    return Promise.reject(new TypeError('A picture is drawn from a plot drawing (its plot type, page data and options)'));
  }
  try {
    requireSide(width, 'width');
    requireSide(height, 'height');
    requireSignalOrNull(signal, 'A picture\'s signal');
  } catch (error) {
    return Promise.reject(error);
  }
  const drawn = queue.then(() => drawPicture(drawing, { width, height, format, signal }));
  queue = drawn.catch(() => {});
  return drawn;
}

async function drawPicture(drawing, { width, height, format, signal }) {
  throwIfAborted(signal);
  await plotTypeOf(drawing.plotType);
  await loadPlotly();
  throwIfAborted(signal);
  const host = document.createElement('div');
  // Outside the view, at the picture's size, laid out on its own.
  host.style.cssText = `position: fixed; left: -100000px; top: 0; width: ${width}px; height: ${height}px; contain: strict;`;
  host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  const slot = new PlotlyRenderSlot(/** @type {any} */ ({ host, candidateClassName: 'analysis-picture-plot' }));
  try {
    const candidate = await slot.render(payloadOf(drawing), { isCurrent: () => signal === null || !signal.aborted });
    throwIfAborted(signal);
    if (candidate === null) throw new Error('The picture\'s plot was not drawn');
    return await slot.withCommittedPlot(committed => imageOf(committed, { format, width, height }));
  } finally {
    try {
      await slot.destroy();
    } finally {
      host.remove();
    }
  }
}
