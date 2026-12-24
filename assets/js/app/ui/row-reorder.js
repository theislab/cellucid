/**
 * @fileoverview A list of rows put in order by hand: by the pointer (a row
 * dragged onto another takes its place) and by the keyboard (each row's grip
 * is picked up and dropped, `keyboard-move.js`). Both mark the row aimed at
 * with `drag-over` and the row moved with `dragging`, and both hand the list's
 * owner one move, from a place to a place.
 *
 * @module ui/row-reorder
 */

import { createShape } from './components/shape.js';
import { announceKeyboardMove, createKeyboardMove, getKeyboardMoveInstructionsId } from './keyboard-move.js';

/**
 * The grip a row is moved by.
 *
 * @param {Document} ownerDocument
 * @param {string} kind - What the row is, as a screen reader says it ("category label")
 * @param {string} name - What it is called
 * @returns {HTMLElement}
 */
export function createRowGrip(ownerDocument, kind, name) {
  const grip = ownerDocument.createElement('span');
  grip.className = 'reorder-grip';
  grip.title = 'Drag to reorder';
  grip.append(createShape('grip', ownerDocument));
  grip.setAttribute('role', 'button');
  grip.setAttribute('tabindex', '0');
  grip.setAttribute('aria-roledescription', `movable ${kind}`);
  grip.setAttribute('aria-label', `Move ${name}`);
  grip.setAttribute('aria-describedby', getKeyboardMoveInstructionsId(ownerDocument));
  grip.setAttribute('aria-keyshortcuts', 'Enter Space');
  return grip;
}

/**
 * Let the rows of `container` (its children, each with a `createRowGrip`) be
 * put in another order.
 *
 * @param {{
 *   container: HTMLElement,
 *   kind: string,
 *   nameAt: (place: number) => string,
 *   move: (from: number, to: number) => void,
 *   signal: AbortSignal,
 * }} options - `kind` as `createRowGrip`'s; `move` draws the rows again with the one at `from` standing at `to`
 */
export function bindRowReorder({ container, kind, nameAt, move, signal }) {
  const { ownerDocument } = container;
  const rows = () => /** @type {HTMLElement[]} */ ([...container.children]);
  /** The row the pointer drags, or null. */
  let dragged = null;
  const unmark = () => { for (const row of rows()) row.classList.remove('drag-over', 'dragging'); };

  rows().forEach((row, place) => {
    row.draggable = true;
    row.addEventListener('dragstart', event => {
      dragged = place;
      row.classList.add('dragging');
      event.dataTransfer.effectAllowed = 'move';
      // Firefox starts a drag only with data set.
      event.dataTransfer.setData('text/plain', nameAt(place));
    }, { signal });
    row.addEventListener('dragend', () => {
      dragged = null;
      unmark();
    }, { signal });
    row.addEventListener('dragover', event => {
      if (dragged === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    }, { signal });
    row.addEventListener('dragenter', () => { if (dragged !== null && dragged !== place) row.classList.add('drag-over'); }, { signal });
    row.addEventListener('dragleave', event => { if (!row.contains(event.relatedTarget)) row.classList.remove('drag-over'); }, { signal });
    row.addEventListener('drop', event => {
      if (dragged === null) return;
      event.preventDefault();
      const from = dragged;
      dragged = null;
      unmark();
      if (from !== place) move(from, place);
    }, { signal });

    const grip = row.querySelector('.reorder-grip');
    const keys = createKeyboardMove({
      ownerDocument,
      describeSource: () => nameAt(place),
      listTargets: () => {
        const all = rows();
        // Aimed first at the neighbor, so a row of a long list moves by one in two presses.
        const beside = place + 1 < all.length ? place + 1 : place - 1;
        return all.flatMap((element, at) => (at === place ? [] : [{ element, place: at, label: `position ${at + 1}, ${nameAt(at)}`, aimFirst: at === beside }]));
      },
      onAim: (aimed, previous) => {
        previous?.element.classList.remove('drag-over');
        aimed?.element.classList.add('drag-over');
        aimed?.element.scrollIntoView({ block: 'nearest' });
      },
      onCommit: aimed => {
        const name = nameAt(place);
        move(place, aimed.place);
        announceKeyboardMove(ownerDocument, `${name} moved to position ${aimed.place + 1} of ${rows().length}.`);
        rows()[aimed.place]?.querySelector('.reorder-grip')?.focus();
      },
      onPickStateChange: picked => { row.classList.toggle('dragging', picked); },
      emptyMessage: `There is no other ${kind} to move this one past.`,
    });
    grip.addEventListener('keydown', event => { keys.handleKeydown(event); }, { signal });
    grip.addEventListener('blur', () => keys.cancel(), { signal });
  });
}
