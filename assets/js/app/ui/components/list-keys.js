/**
 * @fileoverview A list as long as the data (a field's categories, a run's
 * groups, their markers, a set's genes) by keyboard: one row of it is in the Tab order, and the arrows go
 * from row to row.
 *
 * Tab enters the list at the row last used (the first, before any), walks
 * that row's controls and leaves the list. ↑/↓ go to the same control of the
 * row before or after, Home/End to the first or last row. The keys a control
 * has of its own stay with it: a text being typed, a slider, a select, a
 * thing picked up to be moved (`ui/keyboard-move.js`).
 *
 * Rows come and go as the list draws them (a windowed list holds only those
 * in view): each is taken in as it enters the document.
 *
 * @module ui/components/list-keys
 */

import { onAbort } from '../../../utils/abort.js';
import { returnFocus } from '../core/kept-focus.js';

/**
 * The keys (`KeyboardEvent.key`), by step: the handler below reads them and
 * the Keyboard shortcuts panel lists them (`ui/onboarding/shortcut-table.js`).
 */
export const LIST_KEYS = Object.freeze({ previous: 'ArrowUp', next: 'ArrowDown', first: 'Home', last: 'End' });

const CONTROLS = 'button, input, select, textarea, a[href], [tabindex]';
/** The inputs whose own keys are none of the four. */
const KEYLESS_INPUTS = new Set(['checkbox', 'color', 'button']);

/** @param {Element} row @returns {HTMLElement[]} */
const controlsOf = row => [...row.querySelectorAll(CONTROLS)];

/**
 * Focus the control at `position` of a row, or its first usable one.
 *
 * @param {Element} row
 * @param {number} position
 */
export function focusRowControl(row, position) {
  const controls = controlsOf(row);
  const usable = controls.filter(control => !(/** @type {HTMLButtonElement} */ (control).disabled));
  const wanted = usable.includes(controls[position]) ? controls[position] : usable[0];
  if (wanted === undefined) return;
  returnFocus(wanted, { preventScroll: false });
}

/**
 * The row of a list that holds the focus and the position of the control in
 * it, for a list about to be drawn again (`focusRowControl` gives it back);
 * null: the focus is elsewhere.
 *
 * @param {Element} list
 * @param {string} row - The rows' selector
 * @returns {{row: HTMLElement, position: number}|null}
 */
export function focusedRowControl(list, row) {
  const control = /** @type {HTMLElement} */ (list.ownerDocument.activeElement);
  const at = /** @type {HTMLElement|null} */ (list.contains(control) ? control.closest(row) : null);
  return at === null ? null : { row: at, position: controlsOf(at).indexOf(control) };
}

/**
 * @param {HTMLElement} list - Holds the rows, at any depth
 * @param {{row: string, showEnd?: ((last: boolean) => void)|null, signal?: AbortSignal}} options -
 *   `row`: the rows' selector; `showEnd`: a windowed list draws its first or last rows, now
 */
export function bindListKeys(list, { row, showEnd = null, signal = undefined }) {
  const view = list.ownerDocument.defaultView;
  let current = /** @type {HTMLElement|null} */ (null);

  const rowsNow = () => /** @type {HTMLElement[]} */ ([...list.querySelectorAll(row)]);
  const setStop = (each, on) => {
    for (const control of controlsOf(each)) {
      if (control.tabIndex !== (on ? 0 : -1)) control.tabIndex = on ? 0 : -1;
    }
  };
  const setCurrent = next => {
    if (next === current) return;
    if (current !== null) setStop(current, false);
    current = next;
    if (current !== null) setStop(current, true);
  };

  const takeIn = () => {
    const rows = rowsNow();
    if (current === null || !current.isConnected) current = rows[0] ?? null;
    for (const each of rows) setStop(each, each === current);
  };

  list.addEventListener('focusin', event => {
    const used = /** @type {Element} */ (event.target).closest(row);
    if (used !== null && list.contains(used)) setCurrent(/** @type {HTMLElement} */ (used));
  }, { signal });

  list.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const control = /** @type {HTMLElement} */ (event.target);
    const from = /** @type {HTMLElement|null} */ (control.closest(row));
    if (from === null || !list.contains(from)) return;
    if (control instanceof view.HTMLInputElement ? !KEYLESS_INPUTS.has(control.type) : control.matches('select, textarea')) return;
    const position = controlsOf(from).indexOf(control);
    if (event.key === LIST_KEYS.first || event.key === LIST_KEYS.last) {
      const last = event.key === LIST_KEYS.last;
      event.preventDefault();
      showEnd?.(last);
      const end = rowsNow().at(last ? -1 : 0);
      if (end !== undefined) focusRowControl(end, position);
      return;
    }
    if (event.key !== LIST_KEYS.previous && event.key !== LIST_KEYS.next) return;
    event.preventDefault();
    const rows = rowsNow();
    const next = rows[rows.indexOf(from) + (event.key === LIST_KEYS.next ? 1 : -1)];
    if (next !== undefined) focusRowControl(next, position);
  }, { signal });

  const watch = new view.MutationObserver(records => {
    if (records.some(record => [...record.addedNodes].some(node => node instanceof view.Element))) takeIn();
  });
  watch.observe(list, { childList: true, subtree: true });
  onAbort(signal, () => watch.disconnect());
  takeIn();
}
