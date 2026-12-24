/**
 * @fileoverview The sizes a user gave each analysis's window and expanded
 * view, remembered per analysis.
 *
 * A new window of an analysis opens at the size its last window was resized
 * to, and its expanded view with what it was last given of its size and
 * splits: what nobody gave stays the view's own and follows the window. The
 * record lives for the dataset (a dataset change clears it) and travels in
 * the session (`analysis/windows` chunk, `sizes`); it is never in the URL.
 *
 * @module analysis/shared/analysis-view-sizes
 */

import { isPlainRecord, requireExactKeys, requireKeys } from '../../../utils/exact-record.js';
import { createListenerSet } from '../../../utils/listener-set.js';
import { ContractError } from '../../../utils/errors.js';


const WINDOW_KEYS = ['height', 'width'];
const EXPANDED_VIEW_KEYS = ['columnWidth', 'footerHeight', 'height', 'optionsWidth', 'statsHeight', 'statsWidth', 'width'];

/**
 * @typedef {Partial<Record<'width'|'height'|'optionsWidth'|'footerHeight'|'statsWidth'|'columnWidth'|'statsHeight', number>>} ExpandedViewSize
 *   What a person gave of an expanded view's box and splits (`ui/components/modal.js` `SPLITS`), in px
 */

function requireLengths(value, label) {
  for (const [key, length] of Object.entries(value)) {
    if (!Number.isFinite(length) || length <= 0) {
      throw new ContractError('analysis-size-length', `${label} ${key} must be a positive finite number`);
    }
  }
  return { ...value };
}

const requireWindowSize = (value, label) => requireLengths(requireExactKeys(value, WINDOW_KEYS, label), label);
const requireExpandedViewSize = (value, label) => requireLengths(requireKeys(value, [], EXPANDED_VIEW_KEYS, label), label);

function requireModeId(modeId) {
  if (typeof modeId !== 'string' || modeId.length === 0) {
    throw new ContractError('analysis-size-id', 'An analysis size needs a non-empty analysis id');
  }
}

class AnalysisViewSizes {
  constructor() {
    /** @type {Map<string, {width: number, height: number}>} */
    this._window = new Map();
    /** @type {Map<string, ExpandedViewSize>} */
    this._expandedView = new Map();
    this._listeners = createListenerSet('an expanded view resized');
  }

  /** @param {string} modeId */
  windowSize(modeId) {
    const size = this._window.get(modeId);
    return size === undefined ? null : { ...size };
  }

  /**
   * @param {string} modeId
   * @param {{width: number, height: number}} size
   */
  rememberWindowSize(modeId, size) {
    requireModeId(modeId);
    this._window.set(modeId, requireWindowSize(size, `Window size of "${modeId}"`));
  }

  /** @param {string} modeId */
  expandedViewSize(modeId) {
    const size = this._expandedView.get(modeId);
    return size === undefined ? null : { ...size };
  }

  /**
   * @param {string} modeId
   * @param {ExpandedViewSize} size - An empty one: the view has its own size again
   */
  rememberExpandedViewSize(modeId, size) {
    requireModeId(modeId);
    const given = requireExpandedViewSize(size, `Expanded view size of "${modeId}"`);
    if (Object.keys(given).length === 0) this._expandedView.delete(modeId);
    else this._expandedView.set(modeId, given);
  }

  /**
   * A person resized the expanded view of `modeId` (`ui/components/modal.js`):
   * remembered, and told to the listeners (`analysis/actions.js` records it
   * as a step, `analysis.size.set`). An action and a restore remember through
   * `rememberExpandedViewSize` / `importSizes`, which tell nobody.
   * @param {string} modeId
   * @param {ExpandedViewSize} size
   */
  personResizedExpandedView(modeId, size) {
    this.rememberExpandedViewSize(modeId, size);
    this._listeners.notify(modeId, { ...size });
  }

  /**
   * Hear every expanded view a person resizes; returns what stops it.
   * @param {(modeId: string, size: object) => void} listener
   * @returns {() => void}
   */
  onPersonResize(listener) {
    return this._listeners.add(listener);
  }

  /** The session record: `{window: {[modeId]: size}, expandedView: {[modeId]: size}}`. */
  exportSizes() {
    return {
      window: Object.fromEntries([...this._window].map(([id, size]) => [id, { ...size }])),
      expandedView: Object.fromEntries(
        [...this._expandedView].map(([id, size]) => [id, { ...size }])
      )
    };
  }

  /**
   * Replace every remembered size with a session's. The record is checked
   * whole before anything changes.
   *
   * @param {{window: Object, expandedView: Object}} sizes
   * @param {(modeId: string) => boolean} isKnownMode
   */
  importSizes(sizes, isKnownMode) {
    requireExactKeys(sizes, ['expandedView', 'window'], 'Analysis view sizes');
    const windowSizes = new Map();
    const expandedViewSizes = new Map();
    for (const [target, record, requireSize, label] of [
      [windowSizes, sizes.window, requireWindowSize, 'Window size'],
      [expandedViewSizes, sizes.expandedView, requireExpandedViewSize, 'Expanded view size']
    ]) {
      if (!isPlainRecord(record)) throw new ContractError('analysis-sizes-object', `${label}s must be an object`);
      for (const [modeId, size] of Object.entries(record)) {
        if (!isKnownMode(modeId)) {
          throw Object.assign(new Error(`${label} names an unknown analysis "${modeId}"`), { code: 'analysis-size-unknown-analysis' });
        }
        target.set(modeId, requireSize(size, `${label} of "${modeId}"`));
      }
    }
    this._window = windowSizes;
    this._expandedView = expandedViewSizes;
  }

  /** Forget every size (a new dataset). */
  clear() {
    this._window.clear();
    this._expandedView.clear();
  }
}

/** The one record for the page; the analysis panel is a single instance. */
export const analysisViewSizes = new AnalysisViewSizes();
