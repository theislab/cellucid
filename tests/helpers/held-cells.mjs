/**
 * The cells an analysis is handed for a run (`analysis/shared/held-cells.js`), for a test that calls its parts without
 * a page: `heldCells` by its open cells, the highlight pages it names and what the view shows; `pagesCompared` as
 * Correlation is given the pages it compares (`analysis/data/page-groups.js`).
 */
import { pageGroupsOf } from '../../assets/js/app/analysis/data/page-groups.js';
import { HeldCells, inputsNow } from '../../assets/js/app/analysis/shared/held-cells.js';

/**
 * @param {number} pointCount
 * @param {{pages?: Record<string, ArrayLike<number>>, shown?: Uint8Array|null, layer?: any}} [of] - `pages`: each
 *   page's cells by its id, called "Page <id>"; `shown`: one byte a cell, null for an analysis not of the visible
 *   cells; `layer`: the data layer what is read of them comes from
 */
export function heldCells(pointCount, { pages = {}, shown = null, layer = null } = {}) {
  return new HeldCells({
    pointCount,
    visible: shown === null ? null : { cells: shown, n: shown.reduce((sum, cell) => sum + cell, 0), revision: 1, digest: null },
    inputs: inputsNow(layer),
    pages: new Map(Object.entries(pages).map(([pageId, cells]) => [pageId, { pageId, pageName: `Page ${pageId}`, cellIndices: Uint32Array.from(cells) }])),
  });
}

/** The first three cells as each of these pages. @param {...string} ids */
export const pagesCompared = (...ids) => pageGroupsOf(heldCells(3, { pages: Object.fromEntries(ids.map(id => [id, [0, 1, 2]])) }), ids);
