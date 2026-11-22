/**
 * One plot shown twice: as a preview where its owner puts it, and, on Expand,
 * in the expanded view (`ui/components/modal.js`) with its PNG, SVG and CSV.
 *
 * The panel owns the machinery every owner draws through, and nothing of what
 * is drawn: the `PlotlyRenderSlot` of the preview and of the expanded view,
 * the expanded view itself (made on Expand, closed and torn down here), the
 * Expand button, Plotly loaded on the first draw only, the image exports at
 * 1200 × 800 from the plot committed in the open view (else the preview), the
 * CSV of the owner's table, and the teardown order: a closing view waits for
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
import { loadPlotly, downloadImage } from '../../plots/plotly-loader.js';
import { downloadCSV } from '../../shared/analysis-utils.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { PlotlyRenderSlot } from '../../shared/plotly-render-slot.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';

/** The size of an exported image, in px: the plot laid out again at it. */
const EXPORT_WIDTH = 1200;
const EXPORT_HEIGHT = 800;

/**
 * @typedef {{plotType: string, pageData: unknown, options?: Object, layoutEngine?: Object|null,
 *   run?: Object, onRendered?: Function, valueLabel?: string}} FigureDrawing
 * @typedef {{render: (candidate: HTMLElement) => unknown, onRendered?: Function}} OwnDrawing
 * @typedef {FigureDrawing|OwnDrawing} PlotDrawing
 * @typedef {HTMLElement & {_plotContainer: HTMLElement, _body: HTMLElement, _title: HTMLElement,
 *   _optionsContent: HTMLElement, _statsContent: HTMLElement, _annotationsContent: HTMLElement}} ExpandedView
 */

/**
 * @typedef {Object} PlotPanelOptions
 * @property {import('../../../../utils/notices.js').NoticeCards} notifications - Where its notices are published
 * @property {string|(() => string)} fileName - The PNG and SVG file's name, without extension
 * @property {() => string} [title] - The expanded view's title
 * @property {(target: {view: 'preview'|'expanded', host: HTMLElement, modal: HTMLElement|null}) =>
 *   PlotDrawing|null|Promise<PlotDrawing|null>} [draw] - What to draw; null draws nothing now
 * @property {(modal: HTMLElement) => void} [controls] - The expanded view's options, drawn before its plot
 * @property {(modal: HTMLElement) => unknown} [side] - What the expanded view shows beside its plot, drawn once it commits
 * @property {(modal: HTMLElement) => Promise<boolean>} [fill] - Draws the whole expanded view instead
 *   of `title`, `controls`, `draw` and `side` (busy state included); false when it drew nothing
 * @property {() => ({name: string, csv: string|Blob}|null|Promise<{name: string, csv: string|Blob}|null>)} [table]
 *   - The CSV; without it the expanded view offers none
 * @property {() => boolean} [isCurrent] - The owner still shows this plot
 * @property {(region: HTMLElement, run: () => Promise<unknown>) => Promise<unknown>} [whileBusy]
 *   - Holds the owner's busy state on `region` for `run`
 * @property {(task: Promise<unknown>, context: string) => Promise<unknown>} [track] - The owner's
 *   tracker of a person's tasks (it reports their failures)
 * @property {(format: 'PNG'|'SVG'|'CSV') => Promise<boolean>} [refuseExport] - True when an export is
 *   refused (the owner says why)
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

function combineErrors(errors, message) {
  const present = [...new Set(errors.filter(Boolean))];
  if (present.length === 0) return null;
  if (present.length === 1) return present[0];
  return new AggregateError(present, message);
}

/**
 * A drawing as a slot's payload: a registered plot type rendered with its
 * merged options, once Plotly is loaded.
 * @param {PlotDrawing} drawing
 */
function payloadOf(drawing) {
  if (drawing === null || typeof drawing !== 'object' || Array.isArray(drawing)) {
    throw new TypeError('A plot drawing must be an object');
  }
  if ('render' in drawing && typeof drawing.render === 'function') {
    return { render: drawing.render, ...(drawing.onRendered === undefined ? {} : { onRendered: drawing.onRendered }) };
  }
  const figure = /** @type {FigureDrawing} */ (drawing);
  const { plotType } = figure;
  if (typeof plotType !== 'string' || plotType.length === 0) {
    throw new TypeError('A plot drawing names its plot type');
  }
  const definition = PlotRegistry.get(plotType);
  if (!definition) throw new RangeError(`Unknown analysis plot type: ${plotType}`);
  const options = PlotRegistry.mergeOptions(plotType, figure.options ?? {});
  return {
    pageData: figure.pageData,
    ...(figure.valueLabel === undefined ? {} : { valueLabel: figure.valueLabel }),
    ...(figure.onRendered === undefined ? {} : { onRendered: figure.onRendered }),
    render: async candidate => {
      await loadPlotly();
      return definition.render(figure.pageData, options, candidate, figure.layoutEngine ?? null, figure.run ?? {});
    }
  };
}

/** A preview size: a positive number of px, or null for none. */
function requireSize(value, label) {
  if (value !== null && (!Number.isFinite(value) || value <= 0)) {
    throw new RangeError(`Plot preview ${label} must be positive`);
  }
}

class PlotPanel {
  /** @param {PlotPanelOptions} options */
  constructor(options) {
    const {
      notifications, fileName, title = null, draw = null, controls = null, side = null, fill = null,
      table = null, isCurrent = () => true, whileBusy = holdBusy, track = task => task,
      refuseExport = async () => false, onOpen = null, onClose = null, onResizeError = null
    } = options ?? {};
    if (!notifications || typeof notifications.error !== 'function' || typeof notifications.success !== 'function') {
      throw new TypeError('A plot panel reports through a notification center');
    }
    if (typeof fileName !== 'string' && typeof fileName !== 'function') {
      throw new TypeError('A plot panel names its exported files');
    }
    for (const [name, value] of Object.entries({ title, draw, controls, side, fill, table, onOpen, onClose, onResizeError })) {
      if (value !== null && typeof value !== 'function') throw new TypeError(`A plot panel's ${name} must be a function`);
    }
    for (const [name, value] of Object.entries({ isCurrent, whileBusy, track, refuseExport })) {
      if (typeof value !== 'function') throw new TypeError(`A plot panel's ${name} must be a function`);
    }
    this._notifications = notifications;
    this._fileName = fileName;
    this._title = title;
    this._draw = draw;
    this._controls = controls;
    this._side = side;
    this._fill = fill;
    this._table = table;
    this._isCurrent = isCurrent;
    this._whileBusy = whileBusy;
    this._track = track;
    this._refuseExport = refuseExport;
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
    /** @type {ExpandedView|null} The open expanded view. */
    this._modal = null;
    /** @type {PlotlyRenderSlot|null} The open view's slot, made on its first draw. */
    this._expandedSlot = null;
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
        : new TypeError('Plot resize failed with a non-Error value'))
    }));
  }

  _requireLive() {
    if (this._destroyed) throw new Error('The plot panel has been destroyed');
  }

  _hold(task) {
    const owned = Promise.resolve(task);
    this._pending.add(owned);
    const release = () => this._pending.delete(owned);
    owned.then(release, release);
    return owned;
  }

  _fileNameNow() {
    return typeof this._fileName === 'function' ? this._fileName() : this._fileName;
  }

  /**
   * Draw the preview in `host`, sized to `height` and `minWidth` (px; a
   * narrower host scrolls it across), keeping the plot shown until the new
   * one commits. A host other than the last one's takes a new slot, and the
   * last one's is destroyed first.
   *
   * @param {{host?: HTMLElement, height?: number|null, minWidth?: number|null,
   *   isCurrent?: () => boolean, drawing?: PlotDrawing|null}} [request] - `drawing`
   *   defaults to `draw({view: 'preview'})`
   * @returns {Promise<HTMLElement|null>} The committed candidate; null when superseded, destroyed or nothing to draw
   */
  async render({ host = this._previewHost, height = null, minWidth = null, isCurrent = () => true, drawing } = {}) {
    if (this._destroyed) return null;
    if (!(host instanceof HTMLElement)) throw new TypeError('A plot preview is drawn in an element');
    requireSize(height, 'height');
    requireSize(minWidth, 'minimum width');
    const current = () => !this._destroyed && this._isCurrent() && isCurrent();
    if (this._previewSlot !== null && this._previewHost !== host) {
      const slot = this._previewSlot;
      this._previewSlot = null;
      this._previewHost = null;
      await slot.destroy();
      if (!current()) return null;
    }
    if (height !== null) host.style.height = `${height}px`;
    host.style.minWidth = minWidth === null ? '' : `${minWidth}px`;
    if (this._previewSlot === null) {
      this._previewSlot = this._slot(host, 'analysis-preview-plot');
      this._previewHost = host;
    }
    const next = drawing === undefined
      ? await this._draw?.({ view: 'preview', host, modal: null }) ?? null
      : drawing;
    if (next === null || !current()) return null;
    return this._previewSlot.render(payloadOf(next), { isCurrent: current });
  }

  /**
   * Draw `drawing` again into a view already drawn: the preview, or the open
   * expanded view (its slot made on the first draw). Nothing is resized.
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
    return slot.render(payloadOf(drawing), { isCurrent: current });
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
      if (this._previewSlot === null) throw new Error('The plot preview has not been drawn');
      return this._previewSlot;
    }
    if (view !== 'expanded') throw new RangeError(`A plot panel has no view "${view}"`);
    const modal = this._modal;
    if (modal === null) throw new Error('The expanded view is not open');
    if (!(modal._plotContainer instanceof HTMLElement)) {
      throw new TypeError('Analysis modal must provide the _plotContainer element');
    }
    this._expandedSlot ??= this._slot(modal._plotContainer, 'analysis-modal-plot-candidate');
    return this._expandedSlot;
  }

  /**
   * The Expand button: keyboard-reachable, opening the expanded view
   * through `open` (the owner's way of opening it, `expand` by default).
   *
   * @param {() => Promise<unknown>} [open]
   * @returns {HTMLButtonElement}
   */
  expandButton(open = () => this.expand()) {
    return createExpandButton(() => {
      void this._track(open(), 'Expanded analysis view');
    });
  }

  /**
   * Open the expanded view and draw it: `fill`, else the panel's own fill
   * (title, controls, the plot of `draw({view: 'expanded'})`, then `side`).
   * A view closed while it opens draws nothing. A failure closes the view
   * and rejects with it (and with the close's failure, if that fails too).
   *
   * @param {{fill?: (modal: HTMLElement) => Promise<boolean>}} [request]
   * @returns {Promise<boolean>} False when nothing was drawn
   */
  async expand({ fill = this._fill } = {}) {
    this._requireLive();
    if (this._modal !== null) await this.closeExpanded();
    /** @type {ExpandedView|null} */
    let modal = null;
    modal = /** @type {ExpandedView} */ (createAnalysisModal(/** @type {any} */ ({
      beforeClose: () => this._retireExpanded(modal),
      onClose: () => this._release(modal),
      onCloseError: error => {
        const exact = error instanceof Error ? error : new TypeError('Analysis modal close failed with a non-Error value');
        this._notifications.error(
          `Expanded view cleanup failed: ${sayFailure(exact)}`,
          { ...failureDetails(exact), category: 'analysis', title: 'Analysis cleanup error' }
        );
      },
      onExportPNG: () => this._track(this.exportPNG(), 'PNG export'),
      onExportSVG: () => this._track(this.exportSVG(), 'SVG export'),
      ...(this._table === null ? {} : { onExportCSV: () => this._track(this.exportCSV(), 'CSV export') })
    })));
    this._modal = modal;
    this._onOpen?.(modal);
    try {
      for (const field of ['_annotationsContent', '_body', '_optionsContent', '_plotContainer', '_statsContent', '_title']) {
        if (!(modal[field] instanceof HTMLElement)) throw new TypeError(`Analysis modal must provide the ${field} element`);
      }
      // Closed while it opened: its close has begun and took its plot owner.
      if (!openModal(modal)) return false;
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
    if (this._modal === modal) this._modal = null;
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
    if (slot === null) return Promise.reject(new Error('There is no drawn plot'));
    return slot.withCommittedPlot(operation);
  }

  /** The plot as a PNG file, 1200 × 800. */
  exportPNG() {
    return this._exportImage('png');
  }

  /** The plot as an SVG file, 1200 × 800. */
  exportSVG() {
    return this._exportImage('svg');
  }

  async _exportImage(format) {
    const label = format.toUpperCase();
    if (await this._refuseExport(label)) return;
    const slot = this._exportSlot();
    if (slot === null) throw new Error(`${label} export requires a drawn plot`);
    try {
      await slot.withCommittedPlot(candidate => downloadImage(candidate, {
        format, width: EXPORT_WIDTH, height: EXPORT_HEIGHT, filename: this._fileNameNow()
      }));
    } catch (error) {
      this._notifications.error(`${label} export failed: ${sayFailure(error)}`, { ...failureDetails(error), category: 'download' });
      return;
    }
    this._notifications.success(`Plot exported as ${label}`, { category: 'download' });
  }

  /** The owner's table as a CSV file. */
  async exportCSV() {
    if (this._table === null) throw new Error('This plot has no table to export');
    if (await this._refuseExport('CSV')) return;
    let file;
    try {
      file = await this._table();
    } catch (error) {
      this._notifications.error(`CSV export failed: ${sayFailure(error)}`, { ...failureDetails(error), category: 'download' });
      return;
    }
    if (file !== null) downloadCSV(file.csv, file.name, this._notifications);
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
