/**
 * @fileoverview Which inputs a person is editing now.
 *
 * A control drawn from the state (a legend's color, a typed share, a
 * setting) is written from the state on every sync, an undo's, an agent's or
 * a session's included, except while the person's edit of it is under way:
 * it then shows what they are typing or picking until they commit it.
 *
 * An edit is of a control whose value the person composes over time: a text
 * field, a color picker, a slider. (A checkbox, a radio or a select takes its
 * value in one act: its `input` and `change` come together, and there is no
 * edit to leave alone.) It starts with an `input` event (the person's typing,
 * picking or dragging fires one; a value the page writes fires none) and ends
 * with its `change` (the value committed), or when the focus moves on to
 * another part of the page without one (an edit taken back: a typed text
 * restored, a picker closed on the color it opened with). A focus the page loses as a whole does not end
 * it: a native color picker's panel is a window of its own, and the person
 * is still picking in it.
 *
 * The focus alone never stands for an edit. An input keeps the focus after
 * its value is committed (a picker closed, Enter pressed, a value filled in),
 * so a control skipped while it is focused would keep showing a value the
 * state no longer holds once the state moves on.
 *
 * When an edit ends, `onEnd` is told once the event is over (a task later), so
 * the control is written from the state that commit left: a commit refused, or
 * the state moved by something else meanwhile, is shown at once. Not in a
 * microtask: a browser runs those between two listeners of one event, and a
 * commit heard on `root` itself after this one would read the control already
 * written back.
 *
 * @module ui/components/edits
 */

import { isTextEntry } from '../../../utils/key-ownership.js';

/** The input types besides text whose value a person composes over several `input` events. */
const COMPOSED_TYPES = new Set(['color', 'range']);

/** Whether `target` is a control a person edits over time (module doc). */
const composed = target => isTextEntry(target) || (String(target?.tagName ?? '') === 'INPUT' && COMPOSED_TYPES.has(target.type));

/**
 * Follow the edits of the inputs inside `root` (one listener of each kind,
 * however many inputs it holds or draws later).
 *
 * @param {HTMLElement} root - What holds the inputs
 * @param {{signal: AbortSignal, onEnd?: (input: EventTarget) => void}} options -
 *   `signal` removes the listeners; `onEnd` is told each input whose edit ended
 * @returns {{editing: (input: EventTarget|null) => boolean}} Whether the
 *   person's edit of `input` is under way
 */
export function watchEdits(root, { signal, onEnd = () => {} }) {
  /** The inputs under edit; one let go while edited is not held. */
  const editing = new WeakSet();
  const end = input => {
    if (!editing.delete(input)) return;
    setTimeout(() => {
      if (!signal.aborted) onEnd(input);
    }, 0);
  };
  const options = { signal };
  root.addEventListener('input', event => {
    if (composed(event.target)) editing.add(event.target);
  }, options);
  root.addEventListener('change', event => end(event.target), options);
  root.addEventListener('focusout', event => {
    const input = event.target;
    if (input === null || !editing.has(input)) return;
    // An input under edit is a control (`composed`): an element of a document.
    if (/** @type {Element} */ (input).ownerDocument?.hasFocus?.() === false) return;
    end(input);
  }, options);
  return { editing: input => input !== null && editing.has(input) };
}
