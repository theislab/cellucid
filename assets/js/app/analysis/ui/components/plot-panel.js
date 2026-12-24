/**
 * One plot shown twice: as a preview where its owner puts it, and, on Expand,
 * in the expanded view (`ui/components/modal.js`) with its PNG, SVG, PDF and CSV.
 *
 * The panel owns the machinery every owner draws through, and nothing of what
 * is drawn: the `PlotlyRenderSlot` of the preview and of the expanded view,
 * the expanded view itself (made on Expand, closed and torn down here), the
 * Expand button, Plotly loaded on the first draw only, the image files
 * (`plots/plot-file.js`: the plot committed in the open view, else the
 * preview, drawn from its drawing at its printed size, in the view the
 * person made of it), the CSV of the owner's table, the words that answer a
 * press of the view (`press-answer.js`), and the teardown order: a closing view waits for
 * its running draw before its plot is purged, and `destroy` waits for every
 * close still running. Once a fill has drawn the view, whichever drew it, a
 * pane with nothing in it is not offered (`modal.js` `offerPanes`): no
 * options column beside the plot that holds no option, no statistics band
 * that says nothing. The analyses (`FormBasedAnalysisUI`,
 * `DetailedAnalysisUI`) and Compute's diagnostics draw through it; it knows
 * neither.
 *
 * A drawing is one of:
 * - `{plotType, pageData, options, layoutEngine?, run?, onRendered?, valueLabel?}`:
 *   a `PlotRegistry` type drawn from its page data, with the options merged
 *   over the type's defaults; `run` is the type's fourth render argument (a
 *   histogram's `{signal}`), `valueLabel` travels with the committed plot (a
 *   per-cell CSV reads it back, `withCommittedPlot`);
 * - `{render(candidate), onRendered?}`: anything else drawn into the slot's
 *   candidate (an owner's empty state).
 *
 * @module analysis/ui/components/plot-panel
 */

import { createAnalysisModal, openModal, closeModal, createExpandButton, offerPanes } from './index.js';
import { createPlotRoom } from './plot-room.js';
import { loadPlotly } from '../../plots/plotly-loader.js';
import { plotFileOf } from '../../plots/plot-file.js';
import { payloadOf } from '../../plots/plot-picture.js';
import { viewOf } from '../../plots/plot-view.js';
import { plotFileSize } from '../../shared/plot-file-size.js';
import { downloadCSV } from '../../shared/analysis-utils.js';
import { answerForFile, mapColored, notDone, sayInCard, underWay } from './press-answer.js';
import { PlotlyRenderSlot } from '../../shared/plotly-render-slot.js';
import { ActionRefused } from '../../../actions/dispatcher.js';
import { GeneUnavailableError } from '../../../utils/gene-lookup.js';
import { ContractError, combineErrors, failureDetails, sayFailure } from '../../../../utils/errors.js';
import { downloadBlob } from '../../../utils/download.js';


/**
 * @typedef {import('../../plots/plot-picture.js').FigureDrawing} FigureDrawing
 * @typedef {import('../../plots/plot-picture.js').OwnDrawing} OwnDrawing
 * @typedef {import('../../plots/plot-picture.js').PlotDrawing} PlotDrawing
 * @typedef {HTMLElement & {_plotContainer: HTMLElement, _body: HTMLElement, _title: HTMLElement,
 *   _optionsContent: HTMLElement, _statsContent: HTMLElement, _annotationsContent: HTMLElement, _status: HTMLElement,
 *   _answers: import('./press-answer.js').PressLine|null}} ExpandedView
 */

/**
 * @typedef {Object} PlotPanelOptions
 * @property {import('../../../../utils/notices.js').NoticeCards} notifications - Where its notices are published
 * @property {string|(() => string)} fileName - The PNG, SVG and PDF file's name, without extension; `table` names the CSV's
 * @property {() => string} [title] - The expanded view's title
 * @property {(target: {view: 'preview'|'expanded', host: HTMLElement, modal: HTMLElement|null}) =>
 *   PlotDrawing|null|Promise<PlotDrawing|null>} [draw] - What to draw; null draws nothing now
 * @property {(modal: HTMLElement) => void} [controls] - The expanded view's options, drawn before its plot
 * @property {(modal: HTMLElement) => unknown} [side] - What the expanded view shows beside its plot, drawn once it commits
 * @property {(modal: HTMLElement) => Promise<boolean>} [fill] - Draws the whole expanded view instead
 *   of `title`, `controls`, `draw` and `side` (busy state included); false when it drew nothing
 * @property {() => ({name: string, csv: string|Blob}|null|Promise<{name: string, csv: string|Blob}|null>)} [table]
 *   - The CSV; without it the expanded view offers none
 * @property {(how: {onFailure: (sentence: string, error: unknown) => void}) => Promise<{outcome: {letter: string|null, title: string}}|null>} [toFigure]
 *   - Adds the plot to the figure page (`figure.panel.add`); null when it did not, `onFailure` told why where that is to
 *   be said; without it the expanded view offers none
 * @property {() => boolean} [isCurrent] - The owner still shows this plot
 * @property {(region: HTMLElement, run: () => Promise<unknown>) => Promise<unknown>} [whileBusy]
 *   - Holds the owner's busy state on `region` for `run`
 * @property {(task: Promise<unknown>, context: string, how?: {sent: boolean}) => Promise<unknown>} [track] - The owner's
 *   tracker of a person's tasks (it reports their failures); `sent`, one that ends with an action the owner does not wait for
 * @property {(format: string) => Promise<import('./press-answer.js').PressAnswer|null>} [whyNotSaved] - Why no file of
 *   the plot is written now, as the answer of the press; null when one is
 * @property {() => ({words: string, reason: string}|null)} [otherVersion] - What is said of a plot
 *   another version of Cellucid computed (`app/compute/other-version.js`): its files say it where
 *   their format has a place for it, and the press that wrote one does; null for one of this version
 * @property {(modal: HTMLElement) => void} [onOpen] - The expanded view opened
 * @property {(modal: HTMLElement) => void} [onClose] - The expanded view closed
 * @property {(error: Error) => void} [onResizeError] - A committed plot failed to follow its host's size
 */

/** `aria-busy` held on a region while any claim on it runs. */
const busyClaims = new WeakMap();

async function holdBusy(region, run) {
  busyClaims.set(region, (busyClaims.get(region) ?? 0) + 1);
  region.setAttribute('aria-busy', 'true');
  try {
    return await run();
  } finally {
    const left = (busyClaims.get(region) ?? 1) - 1;
    if (left > 0) busyClaims.set(region, left);
    else {
      busyClaims.delete(region);
      region.removeAttribute('aria-busy');
    }
  }
}

/** A preview size: a positive number of px, or null for none. */
function requireSize(value, label) {
  if (value !== null && (!Number.isFinite(value) || value <= 0)) {
    throw Object.assign(new RangeError(`Plot preview ${label} must be positive`), { code: 'plot-preview-size' });
  }
}

class PlotPanel {
  /** @param {PlotPanelOptions} options */
  constructor(options) {
    const {
      notifications, fileName, title = null, draw = null, controls = null, side = null, fill = null,
      table = null, toFigure = null, isCurrent = () => true, whileBusy = holdBusy, track = task => task,
      whyNotSaved = async () => null, otherVersion = () => null, onOpen = null, onClose = null, onResizeError = null
    } = options ?? {};
    if (!notifications || typeof notifications.error !== 'function' || typeof notifications.success !== 'function') {
      throw new ContractError('plot-panel-notifications', 'A plot panel reports through a notification center');
    }
    if (typeof fileName !== 'string' && typeof fileName !== 'function') {
      throw new ContractError('plot-panel-file-name', 'A plot panel names its exported files');
    }
    for (const [name, value] of Object.entries({ title, draw, controls, side, fill, table, toFigure, onOpen, onClose, onResizeError })) {
      if (value !== null && typeof value !== 'function') throw new ContractError('plot-panel-callback', `A plot panel's ${name} must be a function`);
    }
    for (const [name, value] of Object.entries({ isCurrent, whileBusy, track, whyNotSaved, otherVersion })) {
      if (typeof value !== 'function') throw new ContractError('plot-panel-callback', `A plot panel's ${name} must be a function`);
    }
    this._notifications = notifications;
    this._fileName = fileName;
    this._title = title;
    this._draw = draw;
    this._controls = controls;
    this._side = side;
    this._fill = fill;
    this._table = table;
    this._toFigure = toFigure;
    this._isCurrent = isCurrent;
    this._whileBusy = whileBusy;
    this._track = track;
    this._whyNotSaved = whyNotSaved;
    this._otherVersion = otherVersion;
    this._onOpen = onOpen;
    this._onClose = onClose;
    this._onResizeError = onResizeError ?? (error => {
      this._notifications.error(
        `Plot resize failed: ${sayFailure(error)}`,
        { ...failureDetails(error), category: 'analysis', title: 'Analysis error' }
      );
    });
    /** @type {PlotlyRenderSlot|null} */
    this._previewSlot = null;
    /** @type {HTMLElement|null} */
    this._previewHost = null;
    /** The height the host has of its own (CSS), where a plot asks for none. */
    this._previewHeight = '';
    /** @type {ExpandedView|null} The open expanded view. */
    this._modal = null;
    /** @type {PlotlyRenderSlot|null} The open view's slot, made on its first draw. */
    this._expandedSlot = null;
    /** Holds the open view's plot at the least its type is drawn at, as wide as the view is. */
    this._expandedRoom = createPlotRoom({ expanded: true });
    /** @type {WeakSet<ExpandedView>} Views whose close has begun (`_release`). */
    this._released = new WeakSet();
    /** Closes and slot retirements still running: `destroy` waits for them. */
    this._pending = new Set();
    this._destroyed = false;
    this._destroyPromise = null;
  }

  /** The open expanded view, or null. */
  get modal() {
    return this._modal;
  }

  /** Whether a preview slot exists (a preview was drawn and not cleared). */
  get hasPreview() {
    return this._previewSlot !== null;
  }

  _slot(host, candidateClassName) {
    return new PlotlyRenderSlot(/** @type {any} */ ({
      host,
      candidateClassName,
      onResizeError: error => this._onResizeError(error instanceof Error
        ? error
        : new ContractError('plot-resize-failed', 'Plot resize failed with a non-Error value'))
    }));
  }

  _requireLive() {
    if (this._destroyed) throw Object.assign(new Error('The plot panel has been destroyed'), { code: 'plot-panel-destroyed' });
  }

  _hold(task) {
    const owned = Promise.resolve(task);
    this._pending.add(owned);
    const release = () => this._pending.delete(owned);
    owned.then(release, release);
    return owned;
  }

  /** The name its PNG, SVG and PDF files are written under, without extension, as it is now. */
  fileName() {
    return typeof this._fileName === 'function' ? this._fileName() : this._fileName;
  }

  /**
   * Draw the preview in `host`, sized to `height` and `minWidth` (px; a
   * narrower host scrolls it across; without a `height`, the host's own, not
   * the last plot's), keeping the plot shown until the new one commits. A host other than the last one's takes a new slot, and the
   * last one's is destroyed first.
   *
   * @param {{host?: HTMLElement, height?: number|null, minWidth?: number|null,
   *   isCurrent?: () => boolean, onWaiting?: () => void, drawing?: PlotDrawing|null}} [request] -
   *   `drawing` defaults to `draw({view: 'preview'})`; `onWaiting` is told when the plot begins to wait for
   *   `host` to have a place on the page (`shared/plot-render-slot.js`)
   * @returns {Promise<HTMLElement|null>} The committed candidate; null when superseded, destroyed or nothing to draw
   */
  async render({ host = this._previewHost, height = null, minWidth = null, isCurrent = () => true, onWaiting, drawing } = {}) {
    if (this._destroyed) return null;
    if (!(host instanceof HTMLElement)) throw new ContractError('plot-preview-element', 'A plot preview is drawn in an element');
    requireSize(height, 'height');
    requireSize(minWidth, 'minimum width');
    const current = () => !this._destroyed && this._isCurrent() && isCurrent();
    if (this._previewSlot !== null && this._previewHost !== host) {
      await this.dropPreview();
      if (!current()) return null;
    }
    if (this._previewSlot === null) {
      this._previewSlot = this._slot(host, 'analysis-preview-plot');
      this._previewHost = host;
      this._previewHeight = host.style.height;
    }
    host.style.height = height === null ? this._previewHeight : `${height}px`;
    host.style.minWidth = minWidth === null ? '' : `${minWidth}px`;
    const next = drawing === undefined
      ? await this._draw?.({ view: 'preview', host, modal: null }) ?? null
      : drawing;
    if (next === null || !current()) return null;
    return this._previewSlot.render(payloadOf(next), { isCurrent: current, onWaiting });
  }

  /**
   * Draw `drawing` again into a view already drawn: the preview, whose size
   * stays, or the open expanded view (its slot made on the first draw), which
   * gives the plot no less than its type is drawn at (`leastSize`).
   *
   * @param {'preview'|'expanded'} view
   * @param {PlotDrawing} drawing
   * @param {{isCurrent?: () => boolean}} [options]
   * @returns {Promise<HTMLElement|null>} The committed candidate; null when superseded or destroyed
   */
  async paint(view, drawing, { isCurrent = () => true } = {}) {
    if (this._destroyed) return null;
    const slot = this.slotOf(view);
    const modal = this._modal;
    const current = () => (
      !this._destroyed && this._isCurrent() && isCurrent() && (view === 'preview' || this._modal === modal)
    );
    const payload = payloadOf(drawing);
    if (view === 'preview') return slot.render(payload, { isCurrent: current });
    this._expandedRoom.stand(modal._plotContainer, drawing);
    return slot.render(payload, { isCurrent: current });
  }

  /**
   * The slot of a view, for an owner that draws into it itself: the
   * preview's (drawn once), or the open expanded view's (made now when it
   * has none).
   *
   * @param {'preview'|'expanded'} view
   * @returns {PlotlyRenderSlot}
   */
  slotOf(view) {
    this._requireLive();
    if (view === 'preview') {
      if (this._previewSlot === null) throw Object.assign(new Error('The plot preview has not been drawn'), { code: 'plot-preview-not-drawn' });
      return this._previewSlot;
    }
    if (view !== 'expanded') throw Object.assign(new RangeError(`A plot panel has no view "${view}"`), { code: 'plot-panel-view-unknown' });
    const modal = this._modal;
    if (modal === null) throw Object.assign(new Error('The expanded view is not open'), { code: 'plot-panel-view-not-open' });
    if (!(modal._plotContainer instanceof HTMLElement)) {
      throw new ContractError('analysis-modal-element', 'Analysis modal must provide the _plotContainer element');
    }
    this._expandedSlot ??= this._slot(modal._plotContainer, 'analysis-modal-plot-candidate');
    return this._expandedSlot;
  }

  /**
   * The Expand button: keyboard-reachable, opening the expanded view
   * through `open` (the owner's way of opening it, `expand` by default),
   * which it names as the view's opener.
   *
   * @param {(opener: HTMLButtonElement) => Promise<unknown>} [open]
   * @returns {HTMLButtonElement}
   */
  expandButton(open = opener => this.expand({ opener })) {
    const button = createExpandButton(() => {
      void this._track(open(button), 'Expanded analysis view');
    });
    return button;
  }

  /**
   * Open the expanded view and draw it: `fill`, else the panel's own fill
   * (title, controls, the plot of `draw({view: 'expanded'})`, then `side`).
   * A view closed while it opens draws nothing. A failure closes the view
   * and rejects with it (and with the close's failure, if that fails too).
   *
   * @param {{fill?: (modal: HTMLElement) => Promise<boolean>, opener?: HTMLElement|null}} [request] -
   *   `opener`: the control that opens it (`openModal`)
   * @returns {Promise<boolean>} False when nothing was drawn
   */
  async expand({ fill = this._fill, opener = null } = {}) {
    this._requireLive();
    if (this._modal !== null) await this.closeExpanded();
    /** @type {ExpandedView|null} */
    let modal = null;
    modal = /** @type {ExpandedView} */ (createAnalysisModal(/** @type {any} */ ({
      beforeClose: () => this._retireExpanded(modal),
      onClose: () => this._release(modal),
      onCloseError: error => {
        const exact = error instanceof Error ? error : new ContractError('analysis-modal-close-failed', 'Analysis modal close failed with a non-Error value');
        this._notifications.error(
          `Expanded view cleanup failed: ${sayFailure(exact)}`,
          { ...failureDetails(exact), category: 'analysis', title: 'Analysis cleanup error' }
        );
      },
      onExportPNG: () => this._track(this.exportPNG(), 'PNG export'),
      onExportSVG: () => this._track(this.exportSVG(), 'SVG export'),
      onExportPDF: () => this._track(this.exportPDF(), 'PDF export'),
      ...(this._table === null ? {} : { onExportCSV: () => this._track(this.exportCSV(), 'CSV export') }),
      ...(this._toFigure === null ? {} : { onAddToFigure: () => this._track(this.addToFigure(), 'Add to figure', { sent: true }) })
    })));
    this._modal = modal;
    this._onOpen?.(modal);
    try {
      for (const field of ['_annotationsContent', '_body', '_optionsContent', '_plotContainer', '_statsContent', '_title']) {
        if (!(modal[field] instanceof HTMLElement)) throw new ContractError('analysis-modal-element', `Analysis modal must provide the ${field} element`);
      }
      // Closed while it opened: its close has begun and took its plot owner.
      if (!openModal(modal, { opener })) return false;
      return await this._fillView(modal, fill);
    } catch (error) {
      this._release(modal);
      try {
        await closeModal(modal);
      } catch (closeError) {
        throw new AggregateError([error, closeError], 'The expanded view failed and its teardown also failed');
      }
      throw error;
    }
  }

  /**
   * Draw the open expanded view again (its owner's result changed): `fill`,
   * else the panel's own. Rejects with a failure, the view left open: its
   * owner decides whether a view that could not follow closes.
   *
   * @param {{fill?: (modal: HTMLElement) => Promise<boolean>}} [request]
   * @returns {Promise<boolean>} False when no view is open or nothing was drawn
   */
  async redrawExpanded({ fill = this._fill } = {}) {
    this._requireLive();
    const modal = this._modal;
    if (modal === null) return false;
    return this._fillView(modal, fill);
  }

  async _fillView(modal, fill) {
    const drawn = fill !== null ? await fill(modal) : await this._whileBusy(modal._body, () => this._defaultFill(modal));
    // A view drawn offers the panes that hold something; one superseded or closed is left to what supersedes it.
    if (drawn && this._modal === modal) offerPanes(modal);
    return drawn;
  }

  async _defaultFill(modal) {
    const current = () => !this._destroyed && this._modal === modal && this._isCurrent();
    if (this._title !== null) modal._title.textContent = this._title();
    this._controls?.(modal._optionsContent);
    // The options column stands or goes before the plot is laid out in the room it leaves.
    offerPanes(modal, ['options']);
    await loadPlotly();
    // Closed while Plotly loaded: no slot is made for a view nothing purges.
    if (!current()) return false;
    const drawing = await this._draw?.({ view: 'expanded', host: modal._plotContainer, modal }) ?? null;
    if (drawing === null || !current()) return false;
    const committed = await this.paint('expanded', drawing);
    if (committed === null || !current()) return false;
    await this._side?.(modal);
    return current();
  }

  /**
   * A closing view is no longer the open one, from the moment its close
   * begins: a draw still running for it is superseded. Its owner hears it
   * once (`onClose`).
   */
  _release(modal) {
    if (this._released.has(modal)) return;
    this._released.add(modal);
    if (this._modal === modal) {
      this._modal = null;
      this._expandedRoom.stop();
    }
    this._onClose?.(modal);
  }

  /** The open view's plot is purged; a close waits for it (`beforeClose`). */
  _retireExpanded(modal) {
    this._release(modal);
    const slot = this._expandedSlot;
    this._expandedSlot = null;
    if (slot === null) return Promise.resolve();
    return this._hold(slot.destroy());
  }

  /** Close the expanded view, if one is open. */
  closeExpanded() {
    const modal = this._modal;
    if (modal === null) return Promise.resolve();
    return this._hold(closeModal(modal));
  }

  /**
   * Take the preview down, its plot with it: its owner shows something else
   * in its place, so there is none to draw again or to export.
   * @returns {Promise<void>} Settles once the plot is gone
   */
  dropPreview() {
    const slot = this._previewSlot;
    this._previewSlot = null;
    this._previewHost = null;
    return slot === null ? Promise.resolve() : this._hold(slot.destroy());
  }

  /**
   * Drop the drawn plots, keeping the slots for the next draw: both views,
   * or the one named.
   * @param {'preview'|'expanded'|null} [view]
   */
  async invalidate(view = null) {
    const slots = [
      view !== 'expanded' ? this._previewSlot : null,
      view !== 'preview' ? this._expandedSlot : null
    ].filter(slot => slot !== null);
    const outcomes = await Promise.allSettled(slots.map(slot => slot.invalidate()));
    const failure = combineErrors(
      outcomes.filter(outcome => outcome.status === 'rejected').map(outcome => outcome.reason),
      'Plot cleanup failed'
    );
    if (failure) throw failure;
  }

  /** The slot exports read: the open view's committed plot, else the preview's. */
  _exportSlot() {
    const expanded = this._modal !== null ? this._expandedSlot : null;
    if (expanded?.hasCommittedPlot()) return expanded;
    if (this._previewSlot?.hasCommittedPlot()) return this._previewSlot;
    return null;
  }

  /**
   * Run `operation(candidate, renderResult)` on the plot exports read, with
   * its slot holding it until the operation settles.
   * @template T
   * @param {(candidate: HTMLElement, renderResult: Object) => T|Promise<T>} operation
   * @returns {Promise<T>}
   */
  withCommittedPlot(operation) {
    const slot = this._exportSlot();
    if (slot === null) return Promise.reject(Object.assign(new Error('There is no drawn plot'), { code: 'plot-not-drawn' }));
    return slot.withCommittedPlot(operation);
  }

  /** The plot as a PNG file, at the plot file size (`shared/plot-file-size.js`). */
  exportPNG() {
    return this._exportImage('png');
  }

  /** The plot as an SVG file, at the plot file size. */
  exportSVG() {
    return this._exportImage('svg');
  }

  /** The plot as a PDF file, at the plot file size. */
  exportPDF() {
    return this._exportImage('pdf');
  }

  async _exportImage(format) {
    const label = format.toUpperCase();
    // The file is of the plot shown now, under its name now: what is drawn meanwhile changes neither.
    const shown = this.withCommittedPlot((candidate, { payload }) => ({ drawing: payload.drawing, view: viewOf(candidate) }));
    shown.catch(() => {});
    const name = this.fileName();
    const title = this._modal?._title?.textContent || (this._title?.() ?? name);
    const size = plotFileSize();
    const otherVersion = this._otherVersion();
    await this._answerForFile(label, async () => {
      const { drawing, view } = await shown;
      if (drawing === undefined) throw Object.assign(new Error('There is no plot to save'), { code: 'plot-not-drawn' });
      const file = await plotFileOf(drawing, { format, size, title, otherVersion, view });
      downloadBlob(file.image, `${name}.${format}`);
      return [...(file.larger ? [`It is ${file.width} × ${file.height} mm: what is written on it needs the room.`] : []), ...(file.note === null ? [] : [`${file.note}.`])];
    });
  }

  /** The plot as a panel of the figure page, whose window opens behind this view: the answer leads there. */
  async addToFigure() {
    const line = this._modal?._answers ?? null;
    line?.say(underWay('Adding'));
    /** @type {import('./press-answer.js').PressAnswer|null} */
    let answer = null;
    const added = await /** @type {NonNullable<PlotPanelOptions['toFigure']>} */ (this._toFigure)({
      onFailure: (why, error) => { answer = notDone('Not added', why, { refused: error instanceof ActionRefused, error }); },
    });
    if (added !== null) {
      const { letter, title } = added.outcome;
      answer = {
        line: letter === null ? 'Added' : `Now panel ${letter}`, rest: null, tone: 'success',
        open: { title: 'Close this view: the figure page stands behind it', run: () => { void this._track(this.closeExpanded(), 'Closing the expanded view'); } },
      };
      if (!this._isOpenAt(line)) answer = { line: `${title} is ${letter === null ? 'on' : `panel ${letter} of`} the figure page`, rest: null, tone: 'success' };
    }
    this.sayAt(line, answer);
  }

  /** The owner's table as a CSV file. */
  async exportCSV() {
    const table = this._table;
    if (table === null) throw Object.assign(new Error('This plot has no table to export'), { code: 'plot-no-table' });
    await this._answerForFile('CSV', async () => {
      const file = await table();
      if (file === null) return null;
      downloadCSV(file.csv, file.name);
      return [];
    });
  }

  /** Write a file of the plot and answer for it at the exports of the open view. @private */
  async _answerForFile(format, write) {
    const line = this._modal?._answers ?? null;
    line?.say(underWay('Saving'));
    this.sayAt(line, await answerForFile(format, write, { refusal: this._whyNotSaved, otherVersion: this._otherVersion }));
  }

  /**
   * Color the cells by a name pressed, and say so in the open view, which
   * hides them. Of a press in the panel nothing is said: the cells stand
   * beside it, and a failure has its card.
   *
   * @param {Element} pressed - What was pressed: a name of a table, or the plot
   * @param {string} name - What the cells are colored by, as it was pressed
   * @param {(how: {onFailure?: (why: string, error: unknown) => void}) => Promise<unknown>} color - Null when they were not
   *   colored, `onFailure` told why where that is to be said
   * @param {import('./press-answer.js').PressLine|null} [line] - That of the files of the table it stands in; the exports' without one
   */
  async colorMap(pressed, name, color, line = this._modal?._answers ?? null) {
    if (line === null || this._modal === null || !this._modal.contains(pressed)) {
      await color({});
      return;
    }
    const coloring = underWay('Coloring');
    line.say(coloring);
    /** @type {import('./press-answer.js').PressAnswer|null} */
    let failed = null;
    const colored = await color({
      onFailure: (why, error) => { failed = { ...notDone('Map not colored', why, { refused: error instanceof ActionRefused || error instanceof GeneUnavailableError, error }), category: 'analysis' }; },
    });
    if (failed !== null) this.sayAt(line, failed);
    // A newer choice took this one's place, and the press that made it has the line.
    else if (colored === null) { if (line.says(coloring)) line.say(null); }
    // In a view closed meanwhile there is nothing to say: the cells are in sight.
    else line.say(mapColored(name));
  }

  /** Whether a line stands in the expanded view that is open. @private */
  _isOpenAt(line) {
    return line !== null && this._modal !== null && this._modal.contains(line.root);
  }

  /**
   * Say what a press did on its line in the open expanded view, or in a
   * card once that view is closed. A null answer (there was nothing to do)
   * empties the line.
   *
   * @param {import('./press-answer.js').PressLine|null} line
   * @param {import('./press-answer.js').PressAnswer|null} answer
   */
  sayAt(line, answer) {
    if (this._isOpenAt(line)) /** @type {import('./press-answer.js').PressLine} */ (line).say(answer);
    else if (answer !== null) sayInCard(this._notifications, answer);
  }

  /**
   * Destroy the slots and close the view, after every close still running.
   * Settles once; a second call answers the first's promise.
   * @returns {Promise<void>}
   */
  destroy() {
    if (this._destroyPromise !== null) return this._destroyPromise;
    this._destroyed = true;
    this._destroyPromise = (async () => {
      const errors = [];
      const tasks = [...this._pending];
      const preview = this._previewSlot;
      this._previewSlot = null;
      this._previewHost = null;
      if (preview !== null) tasks.push(preview.destroy());
      const modal = this._modal;
      if (modal !== null) {
        try {
          tasks.push(closeModal(modal));
        } catch (error) {
          errors.push(error);
        }
      }
      const outcomes = await Promise.allSettled(tasks);
      errors.push(...outcomes.filter(outcome => outcome.status === 'rejected').map(outcome => outcome.reason));
      // A view that never drew had no slot to retire on close.
      const expanded = this._expandedSlot;
      this._expandedSlot = null;
      this._modal = null;
      if (expanded !== null) {
        try {
          await expanded.destroy();
        } catch (error) {
          errors.push(error);
        }
      }
      const failure = combineErrors(errors, 'Plot panel teardown failed');
      if (failure) throw failure;
    })();
    void this._destroyPromise.catch(() => {});
    return this._destroyPromise;
  }
}

/**
 * A plot panel: one plot's preview and expanded view (see the module).
 * @param {PlotPanelOptions} options
 * @returns {PlotPanel}
 */
export function createPlotPanel(options) {
  return new PlotPanel(options);
}
