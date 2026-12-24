/**
 * @fileoverview Focus for a text field the page moves to itself, and the
 * refusal of what one holds.
 *
 * A plain `focus()` on an input or a textarea asks the engine to bring the
 * field's caret into view. Firefox does that part later, at its next refresh
 * tick, and through every scrolling ancestor (Gecko's
 * `ScrollSelectionIntoViewAsync` with its ancestors). On a slow renderer that
 * tick can come after a scroll the page makes in the meantime, such as `?`
 * opening the Keyboard shortcuts at the top of the sidebar, and the late
 * scroll takes the sidebar back to the field. Chromium and WebKit scroll at
 * once. `focusField` focuses without the engine's scroll and brings the field
 * into view itself, at once, so it behaves the same in every engine and a
 * later scroll the page makes is the one that stays (developer docs 35).
 *
 * @module ui/core/focus-field
 */

/**
 * Focus a text field and bring it into view now, selecting its text when asked.
 *
 * @param {HTMLInputElement | HTMLTextAreaElement} field
 * @param {{ select?: boolean }} [options]
 */
export function focusField(field, { select = false } = {}) {
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (select) field.select();
}

/**
 * Say on a field why what it holds is not taken, and put the keyboard there:
 * what a button that would run with it (Export, Apply, Run) does instead of
 * running with another value. The words go with the next edit of the field,
 * or by `acceptField`. What is refused as it is typed is `refuseEntry`'s. A form drawn from an options schema has the same rule
 * of its own (`renderOptionsForm` `holdRun`), its words at its Run.
 *
 * @param {HTMLInputElement} field
 * @param {string} reason
 */
export function refuseField(field, reason) {
  field.setCustomValidity(reason);
  field.addEventListener('input', () => acceptField(field), { once: true });
  field.reportValidity();
}

/** The fields `refuseEntry` marked: the title each had, and the state's value it was drawn beside first (`keepsRefused`). @type {WeakMap<HTMLInputElement, {title: string, beside?: unknown}>} */
const marked = new WeakMap();

/**
 * Say on a field why what was typed in it is not taken, as it is entered or left: the field is framed and the reason
 * is its title, until its next edit, `acceptField`, or another value of the state (`keepsRefused`). The browser shows the reason too while the keyboard is still in
 * the field (Enter). A field the person has left keeps its mark and never takes the keyboard back, which showing the
 * reason would do: the words meant for the next field would land in this one, and no Tab would lead out of it.
 *
 * @param {HTMLInputElement} field
 * @param {string} reason
 */
export function refuseEntry(field, reason) {
  if (!marked.has(field)) {
    marked.set(field, { title: field.title });
    field.addEventListener('input', () => acceptField(field), { once: true });
  }
  field.setAttribute('aria-invalid', 'true');
  field.title = reason;
  field.setCustomValidity(reason);
  // Asked once the event that brought it is over: a field being left still counts as focused during its `change`.
  setTimeout(() => {
    if (marked.has(field) && document.activeElement === field) field.reportValidity();
  }, 0);
}

/**
 * Whether a field drawn from the state keeps what it shows: an entry refused stands, its reason on it, for as long as
 * the state's own value stays what it was. A value that changed since (an undo, an agent) is drawn over it, and
 * nothing is said on the field any more.
 *
 * @param {HTMLInputElement} field
 * @param {unknown} value - What the state would show in it now, compared by `Object.is`
 * @returns {boolean}
 */
export function keepsRefused(field, value) {
  const mark = marked.get(field);
  if (mark === undefined) return false;
  if (!('beside' in mark)) mark.beside = value;
  if (Object.is(mark.beside, value)) return true;
  acceptField(field);
  return false;
}

/** What the field holds is taken: nothing is said on it. @param {HTMLInputElement} field */
export function acceptField(field) {
  field.setCustomValidity('');
  if (!marked.has(field)) return;
  field.removeAttribute('aria-invalid');
  field.title = marked.get(field).title;
  marked.delete(field);
}
