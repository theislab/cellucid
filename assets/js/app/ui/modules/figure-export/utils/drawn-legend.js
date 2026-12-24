/**
 * @fileoverview The legend model of what a figure draws: the field's own
 * (`DataState.getLegendModel`), with what the figure changes in the drawing
 * and what the cells it draws add.
 *
 * - Emphasizing the highlighted cells mutes every other one
 *   (`emphasizedLegendModel`).
 * - A cell without a value is drawn in a gray no category and no place of the
 *   color bar has, so while a figure draws one its legend has the entry
 *   "Missing", the page's word for them (`MISSING_LABEL`), in that gray.
 *
 * @module ui/modules/figure-export/utils/drawn-legend
 */

import { missingCategoryCode } from '../../../../../data/categorical-storage-contract.js';
import { isColumnForm } from '../../../../../data/column-forms.js';
import { BENEATH_ALPHA_BYTE, POINT_VISIBILITY_THRESHOLD, MIN_VISIBLE_ALPHA_BYTE } from '../../../../../rendering/alpha-visibility.js';
import { cellLayerColors } from '../../../../../rendering/read-cell-layer.js';
import { MISSING_LABEL } from '../../../../actions/targets/names.js';
import { emphasizedLegendModel } from './highlight-legend.js';

/**
 * The cells of a view as a figure draws them.
 *
 * @typedef {object} FigureLegendCells
 * @property {Uint8Array} colors - RGBA per cell, the alpha byte its layer
 * @property {Uint8Array} transparency - 0 or 1 per cell
 * @property {Uint8Array|null} emphasized - the highlight's intensity per cell where the figure emphasizes the highlighted cells, else null
 * @property {boolean} highlightedColorsShown - whether the look shows the highlighted cells' own colors under their highlight
 */

/** Which cells of a field have no value: asked of one cell. @returns {(cell: number) => boolean} */
function withoutValue(field) {
  if (field.kind === 'category') {
    const { codes } = field;
    const missing = missingCategoryCode(codes);
    return cell => codes[cell] === missing;
  }
  const { values } = field;
  if (!isColumnForm(values)) return cell => Number.isNaN(values[cell]);
  const cells = new Set(values.indices.filter((_, at) => Number.isNaN(values.values[at])));
  return cell => cells.has(cell);
}

/**
 * Whether the figure draws a cell of `field` that has no value, in its gray:
 * a cell not read has none yet and is drawn as such, and one that is muted or
 * lies under its highlight is drawn as the others there are.
 *
 * @param {any} field
 * @param {FigureLegendCells} cells
 * @returns {boolean}
 */
export function drawsMissing(field, { colors, transparency, emphasized, highlightedColorsShown }) {
  if (emphasized !== null && !highlightedColorsShown) return false;
  const isMissing = withoutValue(field);
  for (let cell = 0; cell < transparency.length; cell++) {
    if (colors[cell * 4 + 3] !== BENEATH_ALPHA_BYTE || transparency[cell] < POINT_VISIBILITY_THRESHOLD) continue;
    if (emphasized !== null && emphasized[cell] < MIN_VISIBLE_ALPHA_BYTE) continue;
    if (isMissing(cell)) return true;
  }
  return false;
}

/**
 * @param {any} model - the field's legend model (`DataState.getLegendModel`)
 * @param {FigureLegendCells} cells
 * @param {{missing: boolean, ground: ArrayLike<number>}} drawn - `missing`: `drawsMissing` of the field and the
 *   cells; `ground`: what the cells lie on in the figure, which their grays are made from (`groundUnderCells` of its
 *   paper, `figurePaperRenderState`), channels 0..1
 * @returns {any} the model the figure's legend lists; null where it lists nothing of the field
 */
export function drawnLegendModel(model, { colors, transparency, emphasized, highlightedColorsShown }, { missing, ground }) {
  const listed = emphasized === null
    ? model
    : emphasizedLegendModel(model, { colors, transparency, highlightArray: emphasized, highlightedColorsShown });
  if (listed === null || !missing) return listed;
  return { ...listed, missing: { label: MISSING_LABEL, color: `rgb(${cellLayerColors(ground).zero.join(', ')})` } };
}
