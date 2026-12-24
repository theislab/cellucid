/**
 * @fileoverview The part of the dataset some highlight pages are, for what
 * is said of a run or a drawing of their cells (`shared/cells-taken.js`
 * `NamedCells`): one page's cells with its name, or those of several
 * together, each cell once.
 *
 * @module analysis/data/pages-named
 */

import { unionOfCells } from '../shared/run-cells.js';

/**
 * @param {{getPageInfo: Function, getCellIndicesForPage: Function, state: {pointCount: number}}} dataLayer
 * @returns {(pageIds: string[]) => import('../shared/cells-taken.js').NamedCells|null} Null while a page is not there, and
 *   of none. The cells are the same list while the pages' are
 */
export function createPagesNamed(dataLayer) {
  /** @type {{lists: ArrayLike<number>[], cells: ArrayLike<number>}|null} The union made last. */
  let together = null;
  return pageIds => {
    const pages = pageIds.map(id => dataLayer.getPageInfo(id) ?? null);
    if (pages.length === 0 || pages.includes(null)) return null;
    const lists = pageIds.map(id => dataLayer.getCellIndicesForPage(id));
    if (lists.length === 1) return { cells: lists[0], kind: 'page', name: pages[0].name };
    if (together === null || together.lists.length !== lists.length || lists.some((list, at) => list !== together.lists[at])) {
      together = { lists, cells: unionOfCells(lists, dataLayer.state.pointCount).cells };
    }
    return { cells: together.cells, kind: 'pages', name: null };
  };
}
