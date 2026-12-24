/**
 * @fileoverview The markup of a view's connectivity edges in a Full Vector or
 * Optimized Vector SVG, written in the figure-export worker
 * (`figure-export-worker.js`) as the cells' circles are
 * (`svg-point-markup.js`): a graph has more edges than cells, so its markup
 * is hundreds of megabytes for a million of them and leaves as one Blob
 * (`markup-sink.js`).
 *
 * One `<g class="cellucid-edges">` of a `<line>` an edge, in the order the
 * pane draws them. An edge whose ends differ in opacity (fog in a 3-D view)
 * strokes a two-stop gradient along itself, defined ahead of the lines.
 *
 * @module ui/modules/figure-export/renderers/svg-edge-markup
 */

import { planConnectivityFigure } from '../components/connectivity-figure.js';
import { createMarkupSink } from './markup-sink.js';

/** A number as an SVG attribute: at most 3 decimals for a coordinate, 4 for an opacity. */
const coordinate = value => String(Math.round(value * 1000) / 1000);
const opacity = value => String(Math.round(value * 10000) / 10000);

/**
 * @param {Parameters<typeof planConnectivityFigure>[0] & {idPrefix: string}} options - `idPrefix` names the
 *   gradients, unique in the figure
 * @returns {Blob} empty when no edge is drawn
 */
export function writeSvgEdgeMarkup({ idPrefix, ...pane }) {
  const plan = planConnectivityFigure(pane);
  const [r, g, b] = plan.color;
  const color = `rgb(${r},${g},${b})`;
  const gradients = createMarkupSink();
  const lines = createMarkupSink();
  let drawn = 0;
  let faded = 0;
  plan.forEachEdge((x1, y1, x2, y2, a1, a2) => {
    const ends = `x1="${coordinate(x1)}" y1="${coordinate(y1)}" x2="${coordinate(x2)}" y2="${coordinate(y2)}"`;
    const from = opacity(a1);
    const to = opacity(a2);
    if (from === to) {
      lines.write(`<line ${ends} stroke-opacity="${from}"/>`);
    } else {
      const id = `${idPrefix}_${drawn}`;
      gradients.write(
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${ends}>`
        + `<stop offset="0" stop-color="${color}" stop-opacity="${from}"/>`
        + `<stop offset="1" stop-color="${color}" stop-opacity="${to}"/></linearGradient>`
      );
      lines.write(`<line ${ends} stroke="url(#${id})"/>`);
      faded++;
    }
    drawn++;
  });
  if (drawn === 0) return new Blob([]);
  return new Blob([
    `<g class="cellucid-edges" fill="none" stroke="${color}" stroke-width="${coordinate(plan.width)}" stroke-linecap="butt">`,
    ...(faded === 0 ? [] : ['<defs>', gradients.finish(), '</defs>']),
    lines.finish(),
    '</g>',
  ]);
}
