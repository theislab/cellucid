/**
 * @fileoverview The legend entry for the highlighted cells a figure draws.
 *
 * A figure draws the active highlight page's cells over the coloring in the
 * highlight's color (`HIGHLIGHT_COLOR`), as the screen does: a reader of the
 * figure who never saw the app cannot tell that color from the coloring's
 * (a cyan highlight over a gene's viridis reads as the cells of high
 * expression). So wherever the figure draws highlighted
 * cells its legend carries an entry for them: a swatch of the highlight's
 * color, the page's name and its highlighted cell count. The entry
 * follows the legend (Legend off, no entry) and the cells drawn: a panel that
 * draws none of them carries none.
 *
 * @module ui/modules/figure-export/utils/highlight-legend
 */

import { HIGHLIGHT_COLOR } from '../../../../../rendering/shaders/high-perf-shaders.js';
import { formatCountOf } from '../../../../../utils/format-units.js';
import { highlightedCellsDrawn } from '../../../../../rendering/highlighted-cells.js';
import {
  MIN_VISIBLE_ALPHA_BYTE,
  POINT_VISIBILITY_THRESHOLD,
} from '../../../../../rendering/alpha-visibility.js';
import { UNTICKED_GRAY_UINT8 } from '../../../../../rendering/neutral-gray.js';
import { SELECTION_MUTED_RGB } from './drawn-cells.js';

/** The highlight's color in 0–255 channels, as a figure writes it. */
export const HIGHLIGHT_RGB = Object.freeze(HIGHLIGHT_COLOR.map(channel => Math.round(channel * 255)));

/** The highlight's color as CSS, for the legend swatch. */
export const HIGHLIGHT_CSS = `rgb(${HIGHLIGHT_RGB.join(', ')})`;

/**
 * @typedef {object} HighlightLegendEntry
 * @property {string} label - "Highlighted: <page> (<N> cells)"
 * @property {string} color - CSS color of the swatch (`HIGHLIGHT_CSS`)
 */

/**
 * The legend entry for a highlight page's cells, or null when it has none.
 *
 * @param {object} options
 * @param {string|null} options.pageName - the active highlight page's name
 * @param {number} options.cellCount - the page's highlighted cells
 * @returns {HighlightLegendEntry|null}
 */
export function highlightLegendEntry({ pageName, cellCount }) {
  if (!Number.isSafeInteger(cellCount) || cellCount <= 0) return null;
  const name = String(pageName ?? '').trim();
  const cells = formatCountOf(cellCount, 'cell');
  return {
    label: name === '' ? `Highlighted (${cells})` : `Highlighted: ${name} (${cells})`,
    color: HIGHLIGHT_CSS,
  };
}

/**
 * @typedef {object} FigureHighlightLegend
 * @property {HighlightLegendEntry} entry
 * @property {boolean[]} panels - whether each panel draws highlighted cells, in `views` order
 */

/**
 * The highlight entry of an export payload's legends: the entry, and which
 * panels draw highlighted cells (`highlightedCellsDrawn`, the count the
 * selection badge gives: highlighted, shown by the view's filters, placed by
 * its embedding). Null when the figure draws none.
 *
 * @param {{ selection: { highlightArray: Uint8Array|null, totalCount: number, pageName: string|null },
 *   views: ReadonlyArray<{ data: { transparency: Uint8Array|null, positions: Float32Array }, scientificState: { dimensionLevel: number } }> }} payload
 * @returns {FigureHighlightLegend|null}
 */
export function figureHighlightLegend({ selection, views }) {
  const entry = highlightLegendEntry({ pageName: selection.pageName, cellCount: selection.totalCount });
  if (entry === null) return null;
  const panels = views.map(view => highlightedCellsDrawn({
    highlightArray: selection.highlightArray,
    transparency: view.data?.transparency ?? null,
    positions: view.data?.positions ?? null,
    dimension: view.scientificState.dimensionLevel,
  }).drawn > 0);
  return panels.some(Boolean) ? { entry, panels } : null;
}

/** The legend's name for the cells an emphasized figure draws in `SELECTION_MUTED_RGB` (`drawn-cells.js`). */
const MUTED_CELLS_LABEL = 'Other cells';

/**
 * The legend of a figure that emphasizes its highlighted cells ("Emphasize
 * selection"): it draws every other cell gray and each highlighted cell
 * under the highlight's disc, so its legend lists what it draws: "Other
 * cells" in that gray (the highlight's own entry follows,
 * `figureHighlightLegend`) and the field's colors only where they are still
 * seen. The disc covers a highlighted point in every look but the density
 * ink, whose haze keeps the colors of the cells it is summed from
 * (`highlightedColorsShown`): there a category legend keeps the categories
 * its drawn highlighted cells are colored in (a category's cells are told by
 * its color, the model's own; a category drawn nowhere is left out, as one
 * the filters empty is: `legendEntries`) and a color bar is kept. A view
 * colored by no field keeps its legend (null).
 *
 * @param {any} model - a legend model (`DataState.getLegendModel`), or null
 * @param {object} cells - the view's cells as the figure draws them
 * @param {Uint8Array} cells.colors - RGBA per cell
 * @param {ArrayLike<number>|null} cells.transparency - per cell, null when every cell is drawn
 * @param {Uint8Array} cells.highlightArray - the highlight's intensity per cell
 * @param {boolean} cells.highlightedColorsShown - whether the look shows the highlighted cells' colors
 * @returns {any} the model the figure's legend lists, null for none
 */
export function emphasizedLegendModel(model, { colors, transparency, highlightArray, highlightedColorsShown }) {
  if (model === null) return null;
  const categorical = model.kind === 'category';
  const categoryCount = categorical ? model.categories.length : 0;
  const byColor = new Map();
  const keyOf = (r, g, b) => (r << 16) | (g << 8) | b;
  const grayKey = keyOf(UNTICKED_GRAY_UINT8, UNTICKED_GRAY_UINT8, UNTICKED_GRAY_UINT8);
  for (let category = 0; category < categoryCount; category++) {
    // An unticked category's cells are drawn while its filter is off, in gray.
    const key = model.filterOn === false && model.visible?.[category] === 0
      ? grayKey
      : keyOf(model.colors[category * 3], model.colors[category * 3 + 1], model.colors[category * 3 + 2]);
    if (!byColor.has(key)) byColor.set(key, []);
    byColor.get(key).push(category);
  }
  const drawn = new Uint8Array(categoryCount);
  let muted = 0;
  for (let cell = 0; cell < highlightArray.length; cell++) {
    if (transparency !== null && transparency[cell] < POINT_VISIBILITY_THRESHOLD) continue;
    if (highlightArray[cell] < MIN_VISIBLE_ALPHA_BYTE) {
      muted++;
      continue;
    }
    if (!highlightedColorsShown || !categorical) continue;
    const key = keyOf(colors[cell * 4], colors[cell * 4 + 1], colors[cell * 4 + 2]);
    for (const category of byColor.get(key) ?? []) drawn[category] = 1;
  }
  if (!categorical && highlightedColorsShown) return model;
  const shownCategories = drawn.includes(1);
  if (muted === 0 && !shownCategories) return null;
  const mutedEntry = muted > 0 ? 1 : 0;
  const allColors = new Uint8Array((categoryCount + mutedEntry) * 3);
  if (categorical) allColors.set(model.colors.subarray(0, categoryCount * 3));
  if (muted > 0) allColors.fill(SELECTION_MUTED_RGB, categoryCount * 3);
  const visible = new Uint8Array(categoryCount + mutedEntry).fill(1);
  if (categorical && model.visible instanceof Uint8Array) visible.set(model.visible.subarray(0, categoryCount));
  const available = Array.from(drawn, (isDrawn, category) => (
    isDrawn === 1 ? (Array.isArray(model.counts?.available) ? model.counts.available[category] : 1) : 0
  ));
  return {
    kind: 'category',
    categories: [...(categorical ? model.categories : []), ...(muted > 0 ? [MUTED_CELLS_LABEL] : [])],
    order: [...(categorical ? model.order : []), ...(muted > 0 ? [categoryCount] : [])],
    colors: allColors,
    visible,
    filterOn: model.filterOn !== false,
    counts: { ...(categorical ? model.counts ?? {} : {}), available: [...available, ...(muted > 0 ? [muted] : [])] },
  };
}
