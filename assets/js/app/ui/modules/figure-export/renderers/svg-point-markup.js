/**
 * @fileoverview The point markup of a Full Vector or Optimized Vector SVG: its
 * cells with their highlights, and its centroids' discs.
 *
 * Both strategies write one sequence (`markSequence` in
 * `utils/drawn-cells.js`), Optimized Vector that of the cells it keeps, so a
 * cell, a highlight and a disc cover in either what they cover on screen.
 *
 * One `<circle>` per drawn point (and a dot and a ring per highlighted point) is the
 * bulk of a vector figure, so the markup of a large dataset is tens of
 * megabytes (measured: 36_decisions_figure_export.md). It is written in the
 * figure-export worker (`figure-export-worker.js`) and leaves as one Blob, so
 * the page's main thread never projects, shades or formats a point, and never
 * holds the markup as a string.
 *
 * Each circle is written into the Blob as it is drawn (`markup-sink.js`): the
 * markup never exists as a string, and the only strings are the short-lived
 * circles themselves.
 *
 * @module ui/modules/figure-export/renderers/svg-point-markup
 */

import { centroidDiscsOf, coverCentroidDiscs } from '../utils/centroid-discs.js';
import { forEachProjectedPoint } from '../utils/point-projector.js';
import { reducePointsByDensity } from '../utils/density-reducer.js';
import { HIGHLIGHT_RGB } from '../utils/highlight-legend.js';
import {
  HIGHLIGHT_RING_COLOR,
  HIGHLIGHT_STYLES_BY_QUALITY,
  highlightRingOpacityAt,
  highlightRingRadii,
  tintedChannel,
} from '../../../../../rendering/shaders/high-perf-shaders.js';
import { CENTROID_OUTLINE_SHARE } from '../../../../../rendering/shaders/centroid-shaders.js';
import { createPlotPlacement } from '../utils/plot-fit.js';
import {
  MIN_VISIBLE_ALPHA_BYTE,
  POINT_VISIBILITY_THRESHOLD,
  UNREAD_ALPHA_BYTE,
  colorLayersOf,
} from '../../../../../rendering/alpha-visibility.js';
import { SELECTION_MUTED_RGB, requireFigurePointLayers } from '../utils/drawn-cells.js';
import {
  applyFogAlpha,
  applyFogChannel,
  createFogEvaluator,
} from '../utils/fog.js';
import { fogOpacityAt } from '../../../../../rendering/shaders/fog-shaders.js';
import { createMarkupSink } from './markup-sink.js';

/**
 * A highlighted point is drawn as the screen's flat highlight draws it: a dot
 * of the highlight's color out to the ring's inner edge, inside a ring of the
 * ring's color (`highlightRingColorFor`: black around the light dot, so it
 * reads against any coloring), at the radii of the shader's flat circle
 * style (`highlightRingRadii`), as much of it as the screen draws around a dot
 * of that size (`highlightRingOpacityAt`).
 */
const HIGHLIGHT_RING_RADII = highlightRingRadii(HIGHLIGHT_STYLES_BY_QUALITY.light);
const HIGHLIGHT_FILL = `rgb(${HIGHLIGHT_RGB[0]},${HIGHLIGHT_RGB[1]},${HIGHLIGHT_RGB[2]})`;
const HIGHLIGHT_RING_STROKE = `rgb(${HIGHLIGHT_RING_COLOR.map(channel => Math.round(channel * 255)).join(',')})`;

/**
 * What the shader makes of a cell at its place: the color a vector circle must
 * carry to match it, and the opacity fog leaves the cell's highlight (its dot
 * and ring thin with fog in every quality, as HP_FS_HIGHLIGHT's do).
 *
 * Both transformations of a color happen on screen in this order: the export
 * mutes non-selected points (or the vertex shader tints every point toward the
 * paper while a highlight is shown, `tintedChannel`) before rasterization, and
 * the shader then fogs whatever color reached it. Reversing them would fog the
 * original color and mute the result, which is a different image.
 *
 * `colorOf` returns a reused 4-slot buffer, the color and alpha, so a
 * 200k-point figure allocates nothing.
 *
 * @param {object} options
 * @returns {{
 *   colorOf: (index: number, r: number, g: number, b: number, a: number) => Float64Array,
 *   highlightFogOf: (index: number) => number,
 * }}
 */
function createVectorPointShader({
  fog,
  positions,
  dimension,
  highlightArray,
  emphasizeSelection,
  selectionMutedOpacity,
  tint,
  paper,
}) {
  const shaded = new Float64Array(4);
  const transmittanceOf = (index) => {
    const base = index * dimension;
    return fog.transmittanceAt(
      positions[base],
      dimension > 1 ? positions[base + 1] : 0,
      dimension > 2 ? positions[base + 2] : 0
    );
  };
  return {
    colorOf(index, r, g, b, a) {
      let rr = r;
      let gg = g;
      let bb = b;
      let aa = a;
      if (
        emphasizeSelection &&
        highlightArray &&
        (highlightArray[index] ?? 0) < MIN_VISIBLE_ALPHA_BYTE
      ) {
        rr = SELECTION_MUTED_RGB;
        gg = SELECTION_MUTED_RGB;
        bb = SELECTION_MUTED_RGB;
        aa *= selectionMutedOpacity;
      } else if (tint > 0) {
        rr = tintedChannel(rr, paper[0], tint);
        gg = tintedChannel(gg, paper[1], tint);
        bb = tintedChannel(bb, paper[2], tint);
      }
      if (fog !== null) {
        const transmittance = transmittanceOf(index);
        if (fog.fadesAlpha) {
          aa = applyFogAlpha(transmittance, aa);
        } else {
          rr = applyFogChannel(fog.fogR, rr, transmittance);
          gg = applyFogChannel(fog.fogG, gg, transmittance);
          bb = applyFogChannel(fog.fogB, bb, transmittance);
        }
      }
      shaded[0] = rr;
      shaded[1] = gg;
      shaded[2] = bb;
      shaded[3] = aa;
      return shaded;
    },
    highlightFogOf: index => (fog === null ? 1 : fogOpacityAt(transmittanceOf(index))),
  };
}

function highlightValueToAlpha01(value) {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(
      'SVG highlight values must be exact Uint8 intensities.'
    );
  }
  return value / 255;
}

/** Write one cell's dot; one its fog or its muting left invisible is not written. */
function writeDot(sink, x, y, radius, color) {
  const a = color[3];
  if (a < POINT_VISIBILITY_THRESHOLD) return;
  const opacity = a >= 0.999 ? '' : ` fill-opacity="${a.toFixed(3)}"`;
  sink.write(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${radius.toFixed(2)}" fill="rgb(${color[0]},${color[1]},${color[2]})"${opacity}/>`);
}

/**
 * Write the highlight of a cell whose dot has `radius`: its dot and its ring
 * at the shader's alphas, the intensity (thinned by fog) `alpha`, and 0.95 of
 * it. `cssPx` is plot units per CSS pixel of the screen.
 */
function writeHighlight(sink, x, y, radius, cssPx, alpha) {
  if (alpha < POINT_VISIBILITY_THRESHOLD) return;
  const dotR = radius * HIGHLIGHT_RING_RADII.inner;
  const ringR = radius * (HIGHLIGHT_RING_RADII.inner + HIGHLIGHT_RING_RADII.outer) / 2;
  const ringWidth = radius * (HIGHLIGHT_RING_RADII.outer - HIGHLIGHT_RING_RADII.inner);
  const dotOpacity = alpha >= 0.999 ? '' : ` fill-opacity="${alpha.toFixed(3)}"`;
  sink.write(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${dotR.toFixed(2)}" fill="${HIGHLIGHT_FILL}"${dotOpacity}/>`);
  const ringOpacity = 0.95 * alpha * highlightRingOpacityAt((2 * radius) / cssPx);
  if (ringOpacity < POINT_VISIBILITY_THRESHOLD) return;
  sink.write(
    `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${ringR.toFixed(2)}" ` +
    `fill="none" stroke="${HIGHLIGHT_RING_STROKE}" ` +
    `stroke-width="${ringWidth.toFixed(2)}" stroke-opacity="${ringOpacity.toFixed(3)}"/>`
  );
}

/**
 * Write the centroids' discs, each with its outline inside it, as the screen
 * draws it, and cut where a nearer cell's dot lies over it: a mask that shows
 * the disc's box except those dots.
 *
 * @param {ReturnType<typeof createMarkupSink>} sink
 * @param {ReadonlyArray<import('../utils/centroid-discs.js').CentroidDisc>} discs
 * @param {{outline: string, idPrefix: string}} style - `idPrefix`: names the masks, unique in the figure
 */
function writeCentroidDiscs(sink, discs, { outline, idPrefix }) {
  discs.forEach(({ x, y, radius, rgb, opacity, covers }, at) => {
    let mask = '';
    if (covers.length > 0) {
      const id = `${idPrefix}_${at}`;
      const box = `x="${(x - radius).toFixed(2)}" y="${(y - radius).toFixed(2)}" width="${(2 * radius).toFixed(2)}" height="${(2 * radius).toFixed(2)}"`;
      sink.write(`<mask id="${id}" maskUnits="userSpaceOnUse" ${box}><rect ${box} fill="#fff"/>`);
      for (let k = 0; k < covers.length; k += 3) {
        sink.write(`<circle cx="${covers[k].toFixed(2)}" cy="${covers[k + 1].toFixed(2)}" r="${covers[k + 2].toFixed(2)}"/>`);
      }
      sink.write('</mask>');
      mask = ` mask="url(#${id})"`;
    }
    const outlineWidth = radius * CENTROID_OUTLINE_SHARE;
    const faded = opacity >= 0.999 ? '' : ` opacity="${opacity.toFixed(3)}"`;
    sink.write(
      `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(radius - outlineWidth / 2).toFixed(2)}" fill="rgb(${rgb.join(',')})" ` +
      `stroke="${outline}" stroke-width="${outlineWidth.toFixed(2)}"${faded}${mask}/>`
    );
  });
}

/**
 * The cells Optimized Vector keeps (0 or 1 a cell): exactly `targetCount`,
 * chosen by density (`reducePointsByDensity`), or every one shown. While some
 * cells are not read, the read cells are what the figure is for: every one
 * shown is kept (up to the target), and the cells not read fill the rest of
 * it, as the pane draws them beneath.
 *
 * @param {object} options
 * @returns {Uint8Array}
 */
function keptCells({ positions, dimension, colors, transparency, highlightArray, renderState, targetCount, seed, crop }) {
  const n = positions.length / dimension;
  const kept = new Uint8Array(n);
  /** Keep up to `count` cells of `mask`. @returns {number} how many */
  const keep = (mask, count) => {
    const { index } = reducePointsByDensity({
      positions, dimension, transparency: mask, highlightArray, renderState, targetCount: count, seed, crop,
    });
    for (const cell of index) kept[cell] = 1;
    return index.length;
  };
  if (colorLayersOf(colors).unread === 0) {
    keep(transparency, targetCount);
    return kept;
  }
  const read = new Uint8Array(n);
  const unread = new Uint8Array(n);
  for (let cell = 0; cell < n; cell++) {
    if (transparency !== null && transparency[cell] === 0) continue;
    if (colors[cell * 4 + 3] === UNREAD_ALPHA_BYTE) unread[cell] = 1;
    else read[cell] = 1;
  }
  const rest = targetCount - keep(read, targetCount);
  if (rest > 0) keep(unread, rest);
  return kept;
}

/**
 * The point markup of one panel: its cells with their highlights as one Blob,
 * and its centroids' discs, which stand over the layers between, as another.
 *
 * @param {object} options
 * @param {'full-vector'|'optimized-vector'} options.strategy
 * @param {Float32Array} options.positions
 * @param {1|2|3} options.dimension
 * @param {Uint8Array} options.colors
 * @param {Uint8Array|null} options.transparency
 * @param {Uint32Array|null} options.drawOrder
 * @param {object} options.renderState - the panel's presented render state
 * @param {object} options.fogRenderState - the render state whose fog the
 *   circles carry: a sculpted point fogs toward the figure's paper
 * @param {Uint8Array|null} options.highlightArray
 * @param {boolean} options.emphasizeSelection
 * @param {number} options.selectionMutedOpacity
 * @param {{x: number, y: number, width: number, height: number}} options.plotRect
 * @param {object|null} options.crop
 * @param {number} options.pointDiameterViewportPx - the points' `u_pointSize`
 *   (the pane's point size): each circle is the sprite the viewer draws at its depth (`createViewportPointDiameter`)
 * @param {boolean} [options.sortByDepth] - draw back to front (the cells not read under all others)
 * @param {number} [options.targetCount] - Optimized Vector: the exact point count
 * @param {number} [options.seed] - Optimized Vector: the reduction's seed
 * @param {import('../utils/drawn-cells.js').FigurePointLayers|null} [options.pointLayers] -
 *   While some cells are not read: their color, and how much larger the cells
 *   read are drawn (`readScale`)
 * @param {{positions: Float32Array, colors: Uint8Array, pointDiameterViewportPx: number, outline: string, idPrefix: string}|null} [options.centroids] -
 *   The centroids drawn as discs (`centroidDiscsOf`), the color of their
 *   outline, and the prefix of the ids their masks take
 * @returns {{cells: Blob, centroids: Blob}}
 */
export function writeSvgPointMarkup({
  strategy,
  positions,
  dimension,
  colors,
  transparency,
  drawOrder,
  renderState,
  fogRenderState,
  highlightArray,
  emphasizeSelection,
  selectionMutedOpacity,
  plotRect,
  crop,
  pointDiameterViewportPx,
  sortByDepth,
  targetCount,
  seed,
  pointLayers = null,
  centroids = null,
}) {
  if (strategy !== 'full-vector' && strategy !== 'optimized-vector') {
    throw new TypeError(
      'SVG point markup requires strategy "full-vector" or "optimized-vector".'
    );
  }
  // Vector circles carry no shader, so the depth cue the viewer paints with
  // fog has to be reproduced here or the figure loses its depth axis.
  const { colorOf, highlightFogOf } = createVectorPointShader({
    fog: createFogEvaluator(fogRenderState),
    positions,
    dimension,
    highlightArray,
    emphasizeSelection,
    selectionMutedOpacity,
    // The pane's tint while a highlight is shown in it, toward the paper; an
    // emphasized selection mutes the other cells instead.
    tint: emphasizeSelection ? 0 : renderState.highlightTint,
    paper: fogRenderState.bgColor,
  });
  const cssPx = createPlotPlacement({ renderState, plotRect, crop }).scale * renderState.pixelRatio;
  const discs = centroids === null ? [] : centroidDiscsOf({
    positions: centroids.positions,
    colors: centroids.colors,
    renderState,
    plotRect,
    pointDiameterViewportPx: centroids.pointDiameterViewportPx,
    crop,
  });
  const sink = createMarkupSink();
  forEachProjectedPoint({
    positions,
    dimension,
    colors,
    // The cells' colors: the alpha byte is their layer.
    colorAlpha: 'layer',
    transparency: strategy === 'full-vector' ? transparency : keptCells({
      positions, dimension, colors, transparency, highlightArray, renderState, targetCount, seed, crop,
    }),
    drawOrder,
    renderState,
    plotRect,
    pointDiameterViewportPx,
    crop,
    sortByDepth,
    pointLayers: requireFigurePointLayers(pointLayers, 'SVG point layers'),
    highlightArray,
    onPoint: (x, y, r, g, b, a, radius, index, depth) => {
      const color = colorOf(index, r, g, b, a);
      writeDot(sink, x, y, radius, color);
      // The cells not read, and one that is not drawn, write no depth.
      if (sortByDepth && color[3] >= POINT_VISIBILITY_THRESHOLD && colors[index * 4 + 3] !== UNREAD_ALPHA_BYTE) {
        coverCentroidDiscs(discs, x, y, radius, depth);
      }
    },
    onHighlight: (x, y, radius, index) => {
      writeHighlight(sink, x, y, radius, cssPx, highlightValueToAlpha01(highlightArray[index]) * highlightFogOf(index));
    },
  });
  const discSink = createMarkupSink();
  if (centroids !== null) writeCentroidDiscs(discSink, discs, centroids);
  return { cells: sink.finish(), centroids: discSink.finish() };
}
