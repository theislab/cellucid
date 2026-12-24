/**
 * @fileoverview A word about the name a control shows that is no part of the
 * name: a field "voting" is open on or that a person "renamed", a value that
 * is "missing" from the choices.
 *
 * It stands beside the control, on the line of its label, never in the text
 * of a select's option: the select would show it as the end of the name, the
 * part its box cuts first (`full-text-reveal.js`). A screen reader hears it
 * after the control's value, as the control's description. In the open list
 * the heading over such options says the same (`<optgroup>`).
 *
 * @module ui/components/control-mark
 */

import { createDomId } from '../../utils/dom-id.js';

/**
 * @typedef {Object} ControlMark
 * @property {string} text - The word or two shown
 * @property {string} [why] - What it means here, for a screen reader and on hover
 * @property {boolean} [invalid] - Whether the control cannot keep the value it holds
 */

/** The heading, in an open list, over a value held that the choices no longer offer. */
export const MISSING_HEADING = 'Missing';

/** The mark of a control that holds a value its choices no longer offer. @param {string} [text] @returns {ControlMark} */
export function missingMark(text = 'missing') {
  return { text, why: 'The value held is no longer among the choices. Choose another.', invalid: true };
}

/** One mark as it is drawn, for a row that is not a control's (a deleted field's). @param {ControlMark} mark @returns {HTMLSpanElement} */
export function markElement({ text, why, invalid = false }, doc = document) {
  const element = doc.createElement('span');
  element.className = 'control-mark';
  drawMark(element, { text, why, invalid });
  return element;
}

function drawMark(element, { text, why = '', invalid = false }) {
  element.textContent = text;
  element.title = why;
  element.dataset.tone = invalid ? 'danger' : 'muted';
  if (why === '') return;
  const spoken = element.ownerDocument.createElement('span');
  spoken.className = 'sr-only';
  spoken.textContent = `. ${why}`;
  element.appendChild(spoken);
}

/**
 * The mark of a control, empty and hidden until it is set.
 *
 * @param {HTMLElement} control
 * @param {HTMLElement} [root] - Where it stands, when the page has it already
 * @returns {{root: HTMLElement, set: (mark: ControlMark|null) => void}}
 */
export function createControlMark(control, root = document.createElement('span')) {
  root.className = 'control-mark';
  root.hidden = true;
  if (!root.id) root.id = createDomId('control-mark');
  let shown = null;
  return {
    root,
    set(mark) {
      if (mark?.text === shown?.text && mark?.why === shown?.why && mark?.invalid === shown?.invalid) return;
      const others = (control.getAttribute('aria-describedby') ?? '').split(' ').filter(id => id !== '' && id !== root.id);
      const describedBy = mark === null ? others : [...others, root.id];
      if (describedBy.length > 0) control.setAttribute('aria-describedby', describedBy.join(' '));
      else control.removeAttribute('aria-describedby');
      if (mark?.invalid === true) control.setAttribute('aria-invalid', 'true');
      else if (shown?.invalid === true) control.removeAttribute('aria-invalid');
      root.hidden = mark === null;
      if (mark === null) root.replaceChildren();
      else drawMark(root, mark);
      shown = mark;
    },
  };
}
