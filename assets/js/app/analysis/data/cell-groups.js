/**
 * The cells of a field's categories, split by a second field's, as the
 * groups an analysis that follows its settings compares (Detailed's Group
 * by and Split by): each category with a cell, listed, named and colored as
 * the field's legend shows it.
 *
 * Its cells are listed once for the same codes, cells and first pass
 * (`key`), so a plot drawn again for another option reads the same values
 * (`DataLayer.getDataForPages` `cellGroups`) and its boxes, densities and
 * tests, kept by them, are not computed again. Names and colors are read
 * each time.
 *
 * @module analysis/data/cell-groups
 */

import { categoryDisplayName } from '../../actions/targets/names.js';
import { pageNamedBy } from '../shared/cell-scope.js';
import { categoryOptionId, cellScope, cellsByCategory, codesChosen, pairedCodes } from '../shared/run-cells.js';
import { runRefusal } from '../shared/run-refusals.js';

/** Lists made so far, over every analysis: each list's `key` is its own. */
let listsMade = 0;

/**
 * @typedef {Object} CellGroup
 * @property {string} id
 * @property {string} name - The category, as the page names it
 * @property {string} color - Its color; of a split group, its split category's
 * @property {string} [series] - The split category
 * @property {Uint32Array} cellIndices - Ascending
 */

/**
 * @param {{ensureObsFieldLoaded: Function}} dataLayer
 */
export function createCellGroups(dataLayer) {
  /** @type {{inputs: unknown[], key: string, cellsOf: Uint32Array[]}|null} The lists made last. */
  let made = null;

  return {
    /**
     * @param {{groupBy: string, splitBy: string, groups: object, cells: string}} options - `cells` as they are taken
     *   (`shared/cells-taken.js` `cellsTaken`)
     * @param {import('../shared/held-cells.js').HeldCells} held - The cells it draws, those of a pass
     * @param {{signal?: AbortSignal|null}} [how]
     * @returns {Promise<{key: string, groups: CellGroup[]}>} Empty when no cell is in any
     */
    async read({ groupBy, splitBy, groups, cells }, held, { signal = null } = {}) {
      const [first, second] = await Promise.all([groupBy, splitBy].map(key => (key === '' ? null : dataLayer.ensureObsFieldLoaded(key, { signal }))));
      for (const [key, field] of [[groupBy, first], [splitBy, second]]) {
        if (field !== null && field.kind !== 'category') throw runRefusal('analysis-not-categorical', { field: key });
      }
      const splits = second === null ? 1 : second.categories.length;
      const chosen = codesChosen(first.categories, groups.mode === 'subset' ? new Set(groups.ids) : null);
      const pageIds = [pageNamedBy(cells)].filter(page => page !== null);
      const inputs = [first.codes, first.categories.length, second?.codes ?? null, splits, held.getPageCells(pageIds)[0]?.cellIndices ?? null, held.visible, held.sample?.prefix ?? null];
      if (made === null || inputs.some((input, at) => input !== made.inputs[at])) {
        const codes = second === null ? first.codes : pairedCodes(first.codes, second.codes, splits);
        const lists = cellsByCategory(codes, first.categories.length * splits, cellScope(cells, held, first.codes.length));
        made = { inputs, key: `groups#${++listsMade}`, cellsOf: held.sample === null ? lists : lists.map(list => held.sample.cells(list)) };
      }
      const { cellsOf, key } = made;
      const has = (code, split) => cellsOf[code * splits + split].length > 0;
      const shownCodes = first.order.filter(code => chosen[code] === 1 && cellsOf.slice(code * splits, (code + 1) * splits).some(list => list.length > 0));
      const shownSplits = (second?.order ?? [0]).filter(split => shownCodes.some(code => has(code, split)));
      return {
        // The values read are of the groups shown: another choice of them is another read.
        key: `${key}.${shownCodes.join('.')}`,
        groups: shownCodes.flatMap(code => shownSplits.map(split => ({
          id: `category:${JSON.stringify(second === null ? [categoryOptionId(first.categories[code])] : [categoryOptionId(first.categories[code]), categoryOptionId(second.categories[split])])}`,
          name: categoryDisplayName(first.categories[code]),
          color: second === null ? first.categoryCss(code) : second.categoryCss(split),
          ...(second === null ? {} : { series: categoryDisplayName(second.categories[split]) }),
          cellIndices: cellsOf[code * splits + split],
        }))),
      };
    },
  };
}

/**
 * What the tests of pages or groups compare, by name, each with its cells:
 * the pages or groups themselves, or, of groups split by a second field,
 * what they are split into (each group's parts are tested against each
 * other), over all the groups.
 *
 * @param {Array<{pageName: string, series?: string, cellIndices: ArrayLike<number>}>} pageData
 * @returns {{names: string[], cells: ArrayLike<number>[]}}
 */
export function groupsCompared(pageData) {
  if (pageData[0]?.series === undefined) return { names: pageData.map(page => page.pageName), cells: pageData.map(page => page.cellIndices) };
  const names = [...new Set(pageData.map(page => page.series))];
  const cells = names.map(name => {
    const lists = pageData.filter(page => page.series === name).map(page => page.cellIndices);
    const all = new Uint32Array(lists.reduce((sum, list) => sum + list.length, 0));
    let at = 0;
    for (const list of lists) {
      all.set(list, at);
      at += list.length;
    }
    return all;
  });
  return { names, cells };
}
