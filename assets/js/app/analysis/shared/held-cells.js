/**
 * @fileoverview The cells of a run, and what it reads of them, held as they
 * are when it starts.
 *
 * What an analysis is of is asked of the page once, as Run is pressed: the
 * cells the view shows, and those of each highlight page it names. A run then
 * reads fields and genes for a while, and a person goes on: a filter changed
 * or a page given more cells meanwhile is not that run's, whose result says
 * the cells it was made of as it started (`result-provenance.js`). So an
 * analysis is handed these cells and reads no others: its two passes are of
 * the same ones, and the data layer has no answer to which cells the view
 * shows.
 *
 * What it reads of those cells is held with them (`inputs`, `DataLayer`
 * `holdInputs`): the fields by the names, groups and values they have at the
 * press, the expression values asked for, the highly variable genes it is
 * kept to. A run may wait minutes for the matrix before it reads any of
 * them, and two groups merged meanwhile are not what its result says.
 *
 * What a form says before Run (the groups it lists, why Run is refused) is
 * read through them too, held as they are then.
 *
 * @module analysis/shared/held-cells
 */

import { ContractError } from '../../../utils/errors.js';
import { selectablePageIdSet } from './page-derivation-utils.js';

/**
 * @typedef {{pageId: string, pageName: string, cellIndices: Uint32Array}} PageCells
 * @typedef {ReturnType<typeof import('./progressive-cells.js').createCellSample>} CellSample
 *
 * What a reading of the cells takes of the page: an obs field under a name (`DataLayer.ensureObsFieldLoaded`), the
 * fields there are, the expression transform (null: as it is when read), and the highly variable genes.
 * @typedef {Object} Inputs
 * @property {(key: string, how?: {signal?: AbortSignal|null}) => Promise<any>} field
 * @property {(type: string) => any[]} available
 * @property {{asked: import('../../../data/expression-transform.js').ExpressionTransform, shown: import('../../../data/expression-transform.js').ExpressionTransform}|null} transform
 * @property {() => Promise<string[]|null>} highlyVariable
 * @property {ReadonlyMap<string, any>} [described] - Of a run whose form has read its fields already: each as it read it
 * @property {ReadonlyArray<any>} [results] - Of a run that reads results the history holds: those (`compare/held-comparisons.js` `resultsIn`)
 */

/** What a reading takes of the page as it is when it reads. @param {any} dataLayer @returns {Inputs} */
export const inputsNow = dataLayer => ({
  field: (key, how) => dataLayer.ensureObsFieldLoaded(key, how),
  available: type => dataLayer.getAvailableVariables(type),
  transform: null,
  highlyVariable: () => dataLayer.state.varFieldLoader.highlyVariableGenes(),
});

export class HeldCells {
  /**
   * @param {{pointCount: number, visible: import('./cells-taken.js').VisibleCells|null, pages: ReadonlyMap<string, PageCells>, inputs: Inputs, sample?: CellSample|null}} held
   */
  constructor({ pointCount, visible, pages, inputs, sample = null }) {
    /** The open cells. */
    this.pointCount = pointCount;
    /** The cells the view shows, for an analysis of them; null for any other. */
    this.visible = visible;
    /** The cells of a first pass (`progressive-cells.js`), which narrows what it reads to them; null for every cell. */
    this.sample = sample;
    /** What is read of them. */
    this.inputs = inputs;
    this._pages = pages;
    Object.freeze(this);
  }

  /** These cells, of which a pass takes `sample`'s. @param {CellSample|null} sample */
  inPass(sample) {
    return new HeldCells({ pointCount: this.pointCount, visible: this.visible, pages: this._pages, inputs: this.inputs, sample });
  }

  /**
   * The cells the view showed, one byte a cell (0: hidden): a copy, which a
   * run may move to a worker.
   * @returns {Uint8Array}
   */
  getVisibleCellMask() {
    if (this.visible === null || this.visible.cells.length !== this.pointCount) {
      throw Object.assign(new Error('An analysis of the visible cells holds no visibility of every open cell'), { code: 'analysis-visibility-missing' });
    }
    return this.visible.cells.slice();
  }

  /** Whether it is of a page: one that is gone is not held. @param {string} pageId */
  holdsPage(pageId) {
    return this._pages.has(pageId);
  }

  /**
   * The cells of pages it names, each ascending and shared (read only).
   * @param {string[]} pageIds
   * @returns {PageCells[]}
   */
  getPageCells(pageIds) {
    return pageIds.map(pageId => {
      const page = this._pages.get(pageId);
      if (page === undefined) throw new ContractError('analysis-page-not-held', `An analysis reads the cells of a page it does not hold: ${pageId}`);
      return page;
    });
  }

  /** @param {string} pageId */
  getCellIndicesForPage(pageId) {
    return this.getPageCells([pageId])[0].cellIndices;
  }

  /** Whether `other` are the same cells: what is kept of the one is of the other. @param {HeldCells} other */
  isSame(other) {
    return this.pointCount === other.pointCount && this.visible === other.visible && this._pages.size === other._pages.size
      && [...this._pages].every(([id, { pageName, cellIndices }]) => {
        const page = other._pages.get(id);
        return page !== undefined && page.pageName === pageName && page.cellIndices === cellIndices;
      });
  }
}

/**
 * The cells an analysis is of, as the page has them now.
 *
 * @param {{state: {pointCount: number}, getPages: Function, getPageCells: (ids: string[]) => PageCells[]}} dataLayer
 * @param {{pageIds?: string[], visible?: import('./cells-taken.js').VisibleCells|null, inputs?: Inputs}} [of] - The highlight pages
 *   it names (one that is gone is not held), and the cells the view shows (`cells-taken.js` `visibleCellsNow`) where
 *   it is of them; `inputs`: what a run holds of what it reads of them (`DataLayer.holdInputs`)
 * @returns {HeldCells}
 */
export function holdCells(dataLayer, { pageIds = [], visible = null, inputs = inputsNow(dataLayer) } = {}) {
  const there = pageIds.length === 0 ? null : selectablePageIdSet(dataLayer.getPages());
  const pages = there === null ? [] : dataLayer.getPageCells([...new Set(pageIds)].filter(id => there.has(id)));
  return new HeldCells({ pointCount: dataLayer.state.pointCount, visible, inputs, pages: new Map(pages.map(page => [page.pageId, page])) });
}
