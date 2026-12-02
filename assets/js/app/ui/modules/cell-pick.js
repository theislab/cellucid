/**
 * @fileoverview The page's pick of one cell on the plot, and its marker.
 *
 * A form that takes one cell (a root of a pseudotime) asks for a pick
 * (`requestCellPick`): the viewer arms it (`rendering/viewer.js`
 * `armCellPick`), the next click on a cell in any view offers that cell, the
 * form says whether it takes it, and the pick ends. The viewer owns the
 * presses; this module owns what a pick means to the page:
 *
 * - a cell is named by its **original position** (`data/cell-identity.js`),
 *   the name every record and session uses, never by its open position;
 * - the form's `accept` decides: a cell it refuses is not taken, the pick
 *   stays armed and the live region says why;
 * - **Escape** cancels it. It is claimed only when nothing else has (a
 *   dialog, a menu, a text field keep theirs: `utils/key-ownership.js`
 *   `isPageKey`), and then does nothing else: select mode stays on;
 * - it **ends by itself** when another pick is asked for, the dataset
 *   changes, or the person switches select mode or a selection tool (they
 *   chose another use of the plot); a change of a view's embedding is not a
 *   reason (the click reads the frame on screen). The form ends it
 *   (`cancel`) when it goes away;
 * - it **records nothing**: the form holds the cell as a draft until it is
 *   run, and the pick never moves the camera or reads a field.
 *
 * Each end is heard once (`onEnded(reason)`): `picked`, `escape`,
 * `cancelled`, or the viewer's (`replaced`, `dataset`, `tool`, `disposed`).
 * The pick is one of the ways to give a cell, never the only one.
 *
 * `markCell` shows a cell named by its original position with the viewer's
 * marker, on the cells open now.
 *
 * @module ui/modules/cell-pick
 */

import { isPageKey } from '../../../utils/key-ownership.js';

/**
 * @typedef {object} CellPickViewer
 * @property {(callbacks: import('../../../rendering/cell-pick-gesture.js').CellPickCallbacks) => {disarm(): void}} armCellPick
 */

/**
 * @typedef {object} CellPickState
 * @property {import('../../../data/cell-identity.js').CellIdentity} cellIdentity
 */

/** The ends after which the live region says the value is as it was: the person ended it. */
const UNCHANGED_ENDS = new Set(['escape', 'tool']);

/**
 * Escape, with no modifier, that nothing on the page has claimed: the
 * page's to answer (`isPageKey`).
 *
 * @param {KeyboardEvent} event
 */
function isUnclaimedEscape(event) {
  return event.key === 'Escape'
    && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    && isPageKey(event);
}

/**
 * Ask for a pick of one cell.
 *
 * @param {object} options
 * @param {CellPickViewer} options.viewer
 * @param {CellPickState} options.state - Read at the click: the open cells then
 * @param {string} options.label - What the cell is for, as the form labels it ("Root")
 * @param {(original: number) => (string|null)} options.accept - Null takes the
 *   cell; a sentence refuses it and is said
 * @param {(picked: {original: number, viewId: string}) => void} options.onPicked
 * @param {(reason: string) => void} options.onEnded - Once, at any end: `picked`,
 *   `escape`, `cancelled`, or the viewer's (`rendering/cell-pick-gesture.js` `CELL_PICK_END_REASONS`)
 * @param {(sentence: string) => void} options.announce - The form's polite live region
 * @returns {{ cancel(): void }} Ends the pick (`onEnded('cancelled')`), if it is still armed
 */
export function requestCellPick({ viewer, state, label, accept, onPicked, onEnded, announce }) {
  if (viewer === null || typeof viewer !== 'object' || typeof viewer.armCellPick !== 'function') {
    throw new TypeError('A cell pick needs the viewer.');
  }
  if (state === null || typeof state !== 'object') throw new TypeError('A cell pick needs the data state.');
  if (typeof label !== 'string' || label.length === 0) throw new TypeError('A cell pick is labelled by what the cell is for.');
  for (const [name, value] of Object.entries({ accept, onPicked, onEnded, announce })) {
    if (typeof value !== 'function') throw new TypeError(`A cell pick's ${name} must be a function.`);
  }
  const view = globalThis.window;
  let ended = false;

  function end(reason) {
    if (ended) return;
    ended = true;
    view.removeEventListener('keydown', onKeyDown, true);
    if (UNCHANGED_ENDS.has(reason)) announce(`${label} unchanged.`);
    onEnded(reason);
  }

  // Capture phase on the window: this runs before the page's own Escape
  // (select mode's, on the document), and stopping it there keeps that one
  // from also leaving select mode.
  function onKeyDown(event) {
    if (!isUnclaimedEscape(event)) return;
    event.preventDefault();
    event.stopPropagation();
    handle.disarm();
    end('escape');
  }

  const handle = viewer.armCellPick({
    onPick({ viewId, cellIndex }) {
      const original = state.cellIdentity.originalAt(cellIndex);
      const refusal = accept(original);
      if (refusal !== null) {
        if (typeof refusal !== 'string' || refusal.length === 0) {
          throw new TypeError('A cell pick\'s accept answers null or the sentence that refuses the cell.');
        }
        announce(refusal);
        return false;
      }
      ended = true;
      view.removeEventListener('keydown', onKeyDown, true);
      onPicked({ original, viewId });
      onEnded('picked');
      return true;
    },
    onMiss() {
      // A click on no cell: the pick stays armed for the next one.
    },
    onEnd(reason) {
      end(reason);
    },
  });
  view.addEventListener('keydown', onKeyDown, true);
  announce(`${label}: click a cell in any view. Escape cancels.`);

  return {
    cancel() {
      if (ended) return;
      handle.disarm();
      end('cancelled');
    },
  };
}

/**
 * Mark the cell at original position `original` for `key` (null: take the
 * mark away), when it is open now; a cell not open is not marked.
 *
 * @param {{ viewer: { setCellMarker(key: string, cell: number|null): void }, state: CellPickState }} page
 * @param {string} key - Who marks it (a form, a result's details)
 * @param {number|null} original
 * @returns {boolean} Whether the cell is marked
 */
export function markCell({ viewer, state }, key, original) {
  if (original === null) {
    viewer.setCellMarker(key, null);
    return false;
  }
  if (!Number.isSafeInteger(original) || original < 0) {
    throw new RangeError('A cell is marked by its original position: a non-negative whole number.');
  }
  const open = original < state.cellIdentity.nOriginal ? state.cellIdentity.openPositionsOf([original])[0] : -1;
  viewer.setCellMarker(key, open >= 0 ? open : null);
  return open >= 0;
}
