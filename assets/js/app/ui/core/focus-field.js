/**
 * @fileoverview Focus for a text field the page moves to itself.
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
