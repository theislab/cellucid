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
 * a reply asking for five builds one Plotly graph at a time, not five. A
 * plot's file (`plot-file.js`) is such a picture at its printed size.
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
import { PAPER_PLOT_CLASS } from './plot-paper.js';
import { imageOf, loadPlotly } from './plotly-loader.js';

/** What one mark of a plot can stand for. */
export const MARKS = Object.freeze(['cells', 'groups']);

/**
 * Every plot type's definition, their one list loaded first (`types/index.js`,
 * which registers each). A type a drawing names is loaded before it is drawn.
 *
 * @returns {Promise<ReadonlyArray<Object>>}
 */
export async function plotTypes() {
  const { PLOT_TYPES } = await loadAppCode(() => import('./types/index.js'));
  return PLOT_TYPES;
}

/**
 * A plot type's definition, its module loaded first.
 *
 * @param {string} plotType
 * @returns {Promise<Object>}
 */
export async function plotTypeOf(plotType) {
  await plotTypes();
  const definition = typeof plotType === 'string' ? PlotRegistry.get(plotType) : null;
  if (definition === null) throw Object.assign(new RangeError(`Unknown analysis plot type: ${String(plotType)}`), { code: 'analysis-plot-type-unknown' });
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
 * through this one payload. `withOptions` is the drawing's payload with
 * options over its own: those of the view a person made of the plot
 * (`plot-view.js`).
 *
 * @param {PlotDrawing} drawing
 * @param {Record<string, unknown>} [shown]
 */
export function payloadOf(drawing, shown = {}) {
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
  if (!definition) throw Object.assign(new RangeError(`Unknown analysis plot type: ${plotType}`), { code: 'analysis-plot-type-unknown' });
  const options = PlotRegistry.mergeOptions(plotType, { ...figure.options, ...shown });
  return {
    drawing: figure,
    withOptions: changed => payloadOf(figure, changed),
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
 * The picture of a drawing at `width` × `height` CSS px (module overview);
 * what is drawn in pixels, a PNG and the points of an SVG, at `scale` device
 * pixels a CSS px. On `paper` (a plot's file, `plot-file.js`) the plot type
 * leaves out what is the page's own (`plot-paper.js`); `finish` is given the
 * drawn plot before its image is taken, and answers whether to take it: null
 * is the picture of a plot it did not want.
 * Aborted (`signal`) before it is drawn, or between its steps, it rejects
 * with the signal's reason and leaves nothing behind.
 *
 * @param {FigureDrawing} drawing
 * @param {{width: number, height: number, format?: 'png'|'svg', scale?: number,
 *   paper?: boolean, finish?: ((plot: HTMLElement) => Promise<boolean>)|null, signal?: AbortSignal|null}} options
 * @returns {Promise<Blob|null>}
 */
export function pictureOfDrawing(drawing, { width, height, format = 'png', scale = 1, paper = false, finish = null, signal = null }) {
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
  const drawn = queue.then(() => drawPicture(drawing, { width, height, format, scale, paper, finish, signal }));
  queue = drawn.catch(() => {});
  return drawn;
}

async function drawPicture(drawing, { width, height, format, scale, paper, finish, signal }) {
  throwIfAborted(signal);
  await plotTypeOf(drawing.plotType);
  await loadPlotly();
  throwIfAborted(signal);
  const host = document.createElement('div');
  // Outside the view, at the picture's size, laid out on its own.
  host.style.cssText = `position: fixed; left: -100000px; top: 0; width: ${width}px; height: ${height}px; contain: strict;`;
  host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  const slot = new PlotlyRenderSlot(/** @type {any} */ ({ host, candidateClassName: paper ? `analysis-picture-plot ${PAPER_PLOT_CLASS}` : 'analysis-picture-plot' }));
  try {
    const candidate = await slot.render(payloadOf(drawing), { isCurrent: () => signal === null || !signal.aborted });
    throwIfAborted(signal);
    if (candidate === null) throw new Error('The picture\'s plot was not drawn');
    return await slot.withCommittedPlot(async committed => {
      if (finish !== null) {
        const wanted = await finish(committed);
        throwIfAborted(signal);
        if (!wanted) return null;
      }
      return imageOf(committed, { format, width, height, scale });
    });
  } finally {
    try {
      await slot.destroy();
    } finally {
      host.remove();
    }
  }
}
