/**
 * The names beside the points of a plot of genes (a volcano, two comparisons
 * against each other), as Plotly's annotations: `nameAnnotations` places and
 * draws them (`utils/label-places.js` says where), `namesNote` says which
 * ones a plot leaves out.
 *
 * @module plots/gene-names
 */

import { formatCount } from '../../../utils/format-units.js';
import { placeLabels } from '../../../utils/label-places.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { textHeight, textWidth } from './text-measure.js';

/** The names' size, in px. */
const NAME_FONT_SIZE = 10;

/**
 * What a plot of genes leaves out of the names asked for, in the fullest words the room holds: which genes are not in the
 * plot, else how many.
 * @param {{named: number, asked: number, absent: string[]}} names
 * @param {{family: string, size: number}} font
 * @param {number} room - In px
 * @returns {string} '' when every name stands on the plot
 */
export function namesNote({ named, asked, absent }, font, room) {
  const count = `${formatCount(named)} of ${formatCount(asked)}`;
  const wordings = [
    [`${count} gene names fit`, `not in the plot: ${absent.join(', ')}`],
    [`${count} gene names fit`, `${formatCount(absent.length)} not in the plot`],
    [`${count} names`, `${formatCount(absent.length)} absent`],
  ].map(([fit, missing]) => [...(named < asked ? [fit] : []), ...(absent.length > 0 ? [missing] : [])].join(' · '));
  return wordings.find(text => textWidth(text, font) <= room) ?? wordings[wordings.length - 1];
}

/**
 * The names beside their points, as annotations that keep their distance in
 * px however the axes are zoomed; a line leads to a name that is not beside
 * its point.
 *
 * @param {{genes: string[], names: number[], x: ArrayLike<number>, y: ArrayLike<number>, muted: (index: number) => boolean, radius: number}} plotted -
 *   Every gene's name, the genes to name, every gene's place on the axes, and whether its name is drawn muted
 * @param {{xRange: [number, number], yRange: [number, number], width: number, height: number}} axes - The plot area in px
 * @returns {Object[]}
 */
export function nameAnnotations({ genes, names, x, y, muted, radius }, { xRange, yRange, width, height }) {
  const theme = getPlotTheme();
  const font = { family: theme.fontFamily, size: NAME_FONT_SIZE };
  const across = value => ((value - xRange[0]) / (xRange[1] - xRange[0])) * width;
  const down = value => (1 - (value - yRange[0]) / (yRange[1] - yRange[0])) * height;
  const marks = { x: Float32Array.from(x, across), y: Float32Array.from(y, down), radius };
  const nameHeight = Math.ceil(textHeight(1, NAME_FONT_SIZE));
  const places = placeLabels(names.map(index => ({
    x: marks.x[index],
    y: marks.y[index],
    width: Math.ceil(textWidth(genes[index], font)) + 4,
    height: nameHeight,
    // Away from the middle, where the genes are, and up.
    over: false,
    lean: { x: (x[index] < 0 ? -1 : 1) * Math.SQRT1_2, y: -Math.SQRT1_2 },
  })), marks, { left: 0, top: 0, right: width, bottom: height });
  return places.flatMap((place, at) => {
    if (place === null) return [];
    const index = names[at];
    return [{
      x: x[index],
      y: y[index],
      xref: 'x',
      yref: 'y',
      text: escapeHtml(genes[index]),
      showarrow: true,
      arrowhead: 0,
      arrowwidth: 0.75,
      standoff: radius,
      arrowcolor: place.line !== null ? theme.textMuted : 'rgba(0, 0, 0, 0)',
      ax: place.x - marks.x[index],
      ay: place.y - marks.y[index],
      font: { ...font, color: muted(index) ? theme.textMuted : theme.text },
      borderpad: 0,
    }];
  });
}
