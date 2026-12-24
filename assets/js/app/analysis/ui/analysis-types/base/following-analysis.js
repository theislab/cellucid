/**
 * @fileoverview An analysis that follows its settings (Quick, Detailed): it
 * has no Run, and draws as it is opened, given pages or set.
 *
 * What it draws is of the cells the view shows while it hides any, as a run
 * is (`shared/cells-taken.js`), and it stays as drawn when a filter changes:
 * its line then says that it is of other cells than are shown, with the
 * button that draws it again. So a choice of what is drawn (its pages, a
 * page's cells, its variable, its fields, what they are grouped by) takes
 * the cells shown then, and how it looks (its plot, a color) and what the
 * data brings by itself (genes read for more cells) keep those of the
 * drawing. With none of its cells shown it draws nothing, says so, and draws
 * once some are.
 *
 * An analysis says which cells it asks for (`analysis-modes.js` `cells`),
 * which pages it is of (`_pagesDrawn`) and how it draws (`_drawNow`), takes
 * its cells as a drawing starts (`_takeCells`) and hands them back with what
 * it drew (`_drew`); the rest of it is here.
 *
 * @module analysis-types/base/following-analysis
 */

import { BaseAnalysisUI } from '../../base-analysis-ui.js';
import { createPagesNamed } from '../../../data/pages-named.js';
import { analysisModeNamed } from '../../../options/analysis-modes.js';
import { cellScopeParts } from '../../../shared/cell-scope.js';
import { cellsOfResult, cellsTaken, noCellWords, openCells, resultCellsApart, visibleCellsNow, visibleTaken } from '../../../shared/cells-taken.js';
import { holdCells } from '../../../shared/held-cells.js';
import { captureProvenance, describePages } from '../../../shared/result-provenance.js';
import { createVisibilityGatedRender } from '../../../../ui/core/visibility-gate.js';

/**
 * The cells of a drawing, taken as it starts, so that both its passes and
 * all that is said of it are of the same ones.
 *
 * @typedef {Object} DrawnCells
 * @property {unknown} asked - The choice of cells it was drawn with
 * @property {unknown} cells - What that stood for as it was drawn (`cellsTaken`)
 * @property {import('../../../shared/held-cells.js').HeldCells} held - Those cells, and the cells of its pages, as it started
 * @property {import('../../../shared/cells-taken.js').CellSet|null} set - Those of its part among them
 * @property {import('../../../shared/cells-taken.js').NamedCells|null|undefined} part - The part of the dataset it is of
 * @property {any} identity - The open cells
 * @property {Object} provenance - What it was computed on (`shared/result-provenance.js`), its pages and cells by their number
 */

export class FollowingAnalysisUI extends BaseAnalysisUI {
  constructor(options) {
    super(options);
    /** The cells of what is drawn; null while nothing is. @type {DrawnCells|null} */
    this._drawn = null;
    /** Whether the next drawing takes the cells shown as it starts, not those of what is drawn. */
    this._takesAnew = true;
    /** Why nothing is drawn: none of its cells is shown. @type {string|null} */
    this._noCells = null;
    this._cellsGate = null;
    this._pagesNamed = createPagesNamed(this.dataLayer);
  }

  /**
   * The analysis, as the actions name it.
   * @abstract
   * @returns {string}
   * @protected
   */
  _analysisName() {
    throw Object.assign(new Error(`${this.constructor.name} must implement _analysisName()`), { code: 'analysis-following-not-implemented' });
  }

  /**
   * The pages it is of: those it compares, or the one its choice of cells
   * names; none where it is of the whole dataset.
   * @abstract
   * @returns {string[]}
   * @protected
   */
  _pagesDrawn() {
    throw Object.assign(new Error(`${this.constructor.name} must implement _pagesDrawn()`), { code: 'analysis-following-not-implemented' });
  }

  /**
   * Draw with the settings as they are, at once.
   * @abstract
   * @returns {Promise<void>}
   * @protected
   */
  _drawNow() {
    throw Object.assign(new Error(`${this.constructor.name} must implement _drawNow()`), { code: 'analysis-following-not-implemented' });
  }

  /** Whether its settings are enough to draw with. @protected */
  _canDraw() {
    return this._pagesDrawn().length > 0;
  }

  /** @override */
  offersPages() {
    return true;
  }

  /** Whether the pages it is of are the ones it compares, not the one its Cells names (`analysis-modes.js` `pages`). @protected */
  _comparesPages() {
    return analysisModeNamed(this._analysisName()).pages(this._heldSettings().options);
  }

  /** @override */
  pagesCompared() {
    return this._comparesPages() ? this._pagesDrawn() : [];
  }

  /** The option that says which cells it is of, as its form names it, with its choice of every open cell; null without one. @protected */
  _cellsOption() {
    return null;
  }

  /** The expression values its genes are read in; null: it reads none. @protected */
  _valuesRead() {
    return null;
  }

  /** The open cells its genes are read for; null: every one. @returns {Promise<{cells: number, of: number}|null>} @protected */
  async _genesReadFor() {
    return this.dataLayer.state.getGeneSample?.() ?? null;
  }

  /** The choice of cells its settings make (`analysis-modes.js` `cells`). @private */
  _cellsAsked() {
    return analysisModeNamed(this._analysisName()).cells(this._heldSettings());
  }

  /** The part of the dataset it is of (`shared/cells-taken.js` `PartOf`). @private */
  _partNow() {
    const pageIds = this._pagesDrawn();
    return pageIds.length === 0 ? undefined : this._pagesNamed(pageIds);
  }

  /** The cells a drawing takes now, with nothing read: `anew`, the ones shown. @returns {Omit<DrawnCells, 'provenance'>} @protected */
  _cellsNow(anew = this._takesAnew) {
    const state = this.dataLayer.state;
    const identity = state.cellIdentity;
    const kept = anew || this._drawn?.identity !== identity ? null : this._drawn;
    const asked = kept?.asked ?? this._cellsAsked();
    const cells = kept?.cells ?? cellsTaken(asked, state);
    const visible = kept !== null ? kept.held.visible : cellScopeParts(cells).among === 'visible' ? visibleCellsNow(state) : null;
    const part = this._partNow();
    const held = holdCells(this.dataLayer, { pageIds: this._pagesDrawn(), visible });
    return { asked, cells, held, part, identity, set: visibleTaken(cells, state, () => part, () => visible) };
  }

  /**
   * The cells of a drawing that starts now: those of what is drawn while
   * only its looks change, else the ones its settings stand for.
   * @returns {Promise<DrawnCells>}
   * @protected
   */
  async _takeCells() {
    const taken = this._cellsNow();
    const values = this._valuesRead();
    const sample = values === null ? null : await this._genesReadFor();
    const provenance = await captureProvenance({
      analysis: this._analysisName(), arrays: [], matrixCode: '', options: {}, values,
      state: this.dataLayer.state,
      dataset: this.comparisonModule?.describeOpenDataset?.() ?? null,
      pages: describePages(this.dataLayer.state, this._pagesDrawn()),
      genesReadFor: sample === null ? null : { cells: sample.cells, of: sample.of },
      visible: taken.set,
    }, { digests: false });
    return { ...taken, provenance };
  }

  /** Why nothing is drawn of these cells: none of them is shown, and what to do; null while there are some, or the pages hold none. @protected */
  _noCellReason({ set, part }) {
    if (set === null || set.n > 0 || part?.cells.length === 0) return null;
    const option = this._cellsOption();
    return noCellWords(option?.label ?? null, option?.every ?? null, part === undefined || part === null ? null : { ...part, cells: part.cells.length });
  }

  /**
   * It has drawn what is of these cells: they are said, and a change of how
   * it looks draws them again. @param {DrawnCells} taken @protected
   */
  _drew(taken) {
    this._drawn = taken;
    this._takesAnew = false;
    this._noCells = null;
    this._showCellsOf(this.resultCells());
    this._showOtherCells(this.otherCells());
  }

  /** Nothing is drawn: `reason`, where that is for want of a cell that is shown. @protected */
  _drewNothing(reason = null) {
    this._drawn = null;
    this._takesAnew = true;
    this._noCells = reason;
    this._showCellsOf(null);
    this._showOtherCells(null);
  }

  /**
   * @override
   * @param {number} [delay]
   * @param {{sameCells?: boolean}} [how] - `sameCells`: only how it looks changed, or what the data brought by itself
   * @protected
   */
  _scheduleUpdate(delay, { sameCells = false } = {}) {
    if (!sameCells) this._takesAnew = true;
    super._scheduleUpdate(delay);
  }

  /**
   * The highlight changed: whether the pages of what is drawn hold the cells
   * they did, as when another page's changed, or only a name. @protected
   */
  _pagesAsDrawn() {
    const then = this._drawn?.part?.cells;
    const now = this._partNow()?.cells;
    if (then === undefined || now === undefined || then.length !== now.length) return false;
    if (then !== now) for (let i = 0; i < now.length; i++) if (then[i] !== now[i]) return false;
    return true;
  }

  /**
   * Draw it again of the cells its settings stand for now: the button beside
   * "of other cells than are shown", and a choice of what is drawn that is
   * drawn at once. `whenSettled` waits for it.
   * @returns {Promise<void>} Ended, whatever came of it
   */
  drawAgain() {
    this._takesAnew = true;
    // A failure is said by what tracks it.
    return this._trackInteractiveTask(this._drawNow(), this._getJobTitle()).catch(() => {});
  }

  /** @override */
  _standIn(container) {
    super._standIn(container);
    this._cellsGate?.destroy();
    this._cellsGate = createVisibilityGatedRender(container, () => this._cellsMoved());
  }

  /** A visibility pass ran (a filter, or a recolor): looked at while it is shown, else once it is. */
  onCellVisibilityChanged() {
    this._cellsGate?.request();
  }

  /** Shown again: what is said of its cells is as the view is now. */
  onShown() {
    this._cellsGate?.request();
  }

  /** The drawing stays; it is said to be of other cells, or drawn where it waited for one to be shown. @private */
  _cellsMoved() {
    if (this._isDestroyed) return;
    if (this._noCells !== null && this._noCellReason(this._cellsNow(true)) === null) {
      void this.drawAgain();
      return;
    }
    this._showOtherCells(this.otherCells());
  }

  /** @override */
  getLastResult() {
    return this._drawn;
  }

  /** What its drawing was computed on (null while nothing is drawn). */
  getResultProvenance() {
    return this._drawn?.provenance ?? null;
  }

  /** Which of the open cells these are (`cellsOfResult`); null for every one, or every one of the pages it compares. @private */
  _cellsSaid({ cells, set, part, identity }) {
    if (this._comparesPages() && set?.n === part?.cells.length) return null;
    return cellsOfResult(cells, {
      cells: { open: identity.n }, visible: set === null ? null : { cells: set.n },
      pages: part === undefined || part === null ? [] : [{ name: part.name, cells: part.cells.length }],
    }, { ofPages: this._comparesPages() });
  }

  /** Which of the open cells what is drawn is of; null where it leaves none out, or nothing is drawn. */
  resultCells() {
    return this._drawn === null ? null : this._cellsSaid(this._drawn);
  }

  /** Which cells what was chosen is drawn of: `of` as `resultCells`, or `none`, why nothing is drawn. @returns {import('../../../shared/cells-taken.js').DrawnOf} */
  cellsDrawn() {
    return { of: this.resultCells(), none: this._noCells };
  }

  /** `cellsDrawn` of a choice of what is drawn before it is: what its step says. @returns {import('../../../shared/cells-taken.js').DrawnOf} */
  cellsToDraw() {
    if (!this._canDraw()) return { of: null, none: null };
    const now = this._cellsNow(true);
    const none = this._noCellReason(now);
    return { of: none === null ? this._cellsSaid(now) : null, none };
  }

  /** What is said of the drawing where it would be of other cells drawn now (`resultCellsApart`); null where it would not. */
  otherCells() {
    if (this._drawn === null) return null;
    const { asked, cells, set, part, identity } = this._drawn;
    return resultCellsApart({ made: cells, asked, visible: set, every: openCells(identity), when: 'when it was drawn' }, this.dataLayer.state, () => part);
  }

  /** @override */
  _resultInfo() {
    return { tip: 'analysis-drawn' };
  }

  /** @override */
  runAgainWords() {
    return 'Draw it again';
  }

  /** @override */
  _lineAction() {
    return {
      label: 'Draw again',
      onClick: () => { void this.drawAgain(); },
    };
  }

  /** @override */
  destroy() {
    this._cellsGate?.destroy();
    this._cellsGate = null;
    return super.destroy();
  }
}
