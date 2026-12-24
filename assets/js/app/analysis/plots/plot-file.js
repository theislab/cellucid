/**
 * A plot as an image file for a page: a figure's panel, not a screenshot.
 *
 * `plotFileOf` draws a plot's drawing off the page (`plot-picture.js`) at its
 * printed size (`shared/plot-file-size.js`), so a plot that lays itself out
 * for its size does so for the file's, and nothing is stretched from the
 * size of a window. It is on paper (`PAPER_PLOT_THEME`: white, black text, a
 * figure's font) from its first draw, whatever the app's theme. A plot type says the least box in
 * which it writes no name over another (`leastSize`, of its data, the box asked
 * for and its options), its names no smaller than paper takes (`leastNameSize`,
 * `plot-paper.js`), and a plot whose legend found no room above it says the
 * height that has it (`legend-room.js`): a file asked for smaller is as large as
 * that, and says so. A PNG is drawn at its resolution and says it (`pHYs`), an
 * SVG says its millimetres and a PDF, made of the SVG
 * (`app/exports/figure/figure-pdf.js`), is a page of that size, so a layout
 * program places each at its size; all say their plot's title, and, of a result
 * another version of Cellucid computed, that it did
 * (`app/compute/other-version.js`), so a plot that left the page still says it.
 *
 * The plot panel's PNG, SVG and PDF buttons and an agent's export
 * (`analysis.export`) make their file here. A button hands the view a person
 * made of the plot shown, too (`plot-view.js`): the axis ranges zoomed to, the
 * groups switched off in its legend, the rows scrolled to.
 *
 * @module analysis/plots/plot-file
 */

import { pdfOfFigure } from '../../exports/figure/figure-pdf.js';
import { embedPngMetadata } from '../../exports/figure/png-metadata.js';
import { withIds } from '../../exports/figure/svg-ids.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { PLOT_FILE_PX_PER_INCH, mmOfPlotFilePx, plotFilePx, requirePlotFileSize } from '../shared/plot-file-size.js';
import { PlotRegistry } from '../shared/plot-registry-utils.js';
import { inPaperTheme } from '../shared/plot-theme.js';
import { heightForLegend } from './legend-room.js';
import { boxUnderTitle, withSubtitle } from './plot-names.js';
import { pictureOfDrawing, plotTypeOf } from './plot-picture.js';
import { showView } from './plot-view.js';

/** What a file says made it. */
const SOFTWARE = 'Cellucid (cellucid.com)';

/** The start of an SVG document as Plotly writes one: its root's tag, with its size in px. */
const SVG_ROOT = /^<svg\b[^>]*>/;

/** An SVG's side in millimetres, to a micrometre. */
const mm = px => `${Number(mmOfPlotFilePx(px).toFixed(3))}mm`;

/**
 * A plot's SVG at its printed size, naming its plot, with what is said of it, if anything is. Plotly makes the ids of
 * each drawing by chance: here they are numbers in their order, so one plot saved twice is one file.
 */
function svgForPaper(svg, { width, height }, title, description) {
  const root = SVG_ROOT.exec(svg)?.[0];
  if (root === undefined || !root.includes(` width="${width}"`) || !root.includes(` height="${height}"`) || !root.includes(' viewBox="')) {
    throw new TypeError('A plot\'s SVG says its size in px on its root');
  }
  const sized = root.replace(' style=""', '').replace(` width="${width}"`, ` width="${mm(width)}"`).replace(` height="${height}"`, ` height="${mm(height)}"`);
  const said = description === null ? '' : `<desc>${escapeHtml(description)}</desc>`;
  /** @type {Map<string, string>} */
  const ids = new Map();
  const drawn = withIds(svg.slice(root.length), id => {
    if (!ids.has(id)) ids.set(id, `i${ids.size + 1}`);
    return /** @type {string} */ (ids.get(id));
  });
  return `${sized}<title>${escapeHtml(title)}</title>${said}${drawn}`;
}

/**
 * The layout px of a file: as asked, or the least its plot needs under the title written on it.
 * @param {import('./plot-picture.js').FigureDrawing} drawing
 * @param {import('../shared/plot-file-size.js').PlotFileSize} size
 */
async function laidOutAt({ plotType, pageData, options }, size) {
  const asked = plotFilePx(size);
  const type = await plotTypeOf(plotType);
  if (type.leastSize === undefined) return { ...asked, larger: false };
  const drawnWith = inPaperTheme(() => withSubtitle(type, pageData, PlotRegistry.mergeOptions(plotType, options ?? {})));
  let { width, height } = asked;
  // A larger figure may take more of its title's lines: until the plot has its room under them.
  for (;;) {
    const box = inPaperTheme(() => boxUnderTitle({ width, height, onPaper: true }, drawnWith));
    const least = inPaperTheme(() => type.leastSize(pageData, box, drawnWith));
    if (least.width <= width && least.height <= box.height) return { width, height, larger: width > asked.width || height > asked.height };
    height += Math.max(0, Math.ceil(least.height) - box.height);
    width = Math.max(width, Math.ceil(least.width));
  }
}

/**
 * The image file of a plot's drawing (module overview).
 *
 * @param {import('./plot-picture.js').FigureDrawing} drawing
 * @param {{format: 'png'|'svg'|'pdf', size: import('../shared/plot-file-size.js').PlotFileSize, title: string,
 *   otherVersion: {words: string}|null, view?: import('./plot-view.js').PlotView|null, signal?: AbortSignal|null}} options
 * @returns {Promise<import('../shared/plot-file-size.js').PlotFile>}
 */
export async function plotFileOf(drawing, { format, size, title, otherVersion, view = null, signal = null }) {
  const { dpi } = requirePlotFileSize(size);
  let { larger, ...px } = await laidOutAt(drawing, size);
  const shown = view === null ? drawing : { ...drawing, options: { ...drawing.options, ...view.options } };
  /** @type {string|null} */
  let note = null;
  /** @type {Blob|null} */
  let drawn = null;
  while (drawn === null) drawn = await pictureOfDrawing(shown, {
    ...px, format: format === 'png' ? 'png' : 'svg', signal, scale: dpi / PLOT_FILE_PX_PER_INCH, paper: true,
    finish: async plot => {
      const height = heightForLegend(plot);
      if (height !== null && height > px.height) {
        larger = true;
        px = { ...px, height };
        return false;
      }
      note = /** @type {{layout?: {meta?: {cellucidNote?: string}}}} */ (plot).layout?.meta?.cellucidNote ?? null;
      if (view !== null) await showView(plot, view);
      // A trace is called by its place in the image, not by chance as Plotly calls one without a name.
      /** @type {any} */ (plot).data.forEach((trace, at) => { trace.uid = `t${at + 1}`; });
      return true;
    },
  });
  // In the file: what the plot leaves out, and that its result was made with another version (which whoever saves it says itself).
  const description = [note, otherVersion?.words ?? null].filter(words => words !== null).map(words => `${words}.`).join(' ') || null;
  const written = async () => {
    if (format === 'png') return embedPngMetadata(/** @type {Blob} */ (drawn), { text: { Title: title, Software: SOFTWARE, ...(description === null ? {} : { Description: description }) }, dpi });
    const svg = svgForPaper(await /** @type {Blob} */ (drawn).text(), px, title, description);
    return format === 'pdf' ? (await pdfOfFigure(svg, { signal })).file : new Blob([svg], { type: 'image/svg+xml' });
  };
  const image = await written();
  return { image, width: Math.round(mmOfPlotFilePx(px.width)), height: Math.round(mmOfPlotFilePx(px.height)), larger, note };
}
