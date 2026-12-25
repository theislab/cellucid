/**
 * @fileoverview Keep a redraw from landing under a press.
 *
 * A browser sends a click only when the press and the release land on one
 * element. A list or dialog that rebuilds its elements (emptied, then built
 * again) between the two puts the release on a new element, and no click is
 * sent: the press does nothing, and nothing says so. Chromium, Firefox and
 * WebKit all drop it, as they do when the element pressed is only moved, or a
 * decorative child under the pointer is replaced; WebKit drops it too when
 * the text node under the pointer is replaced (`textContent` written, even
 * with the same words; `writeText` in `utils/dom-utils.js` changes a text in
 * place). A held Space is a press as well: a button, a checkbox or a summary
 * acts on its release, which a rebuild sends to a new element or to the page.
 *
 * So a redraw asked for while a press that began in its element is under way
 * waits: the press ends when its click is sent, before any handler of it
 * runs, and the held redraw runs in the next task, after the click's
 * handlers. What the click itself redraws (a Save closing its editor, focus
 * kept where it goes) runs at once, as without a press. A press that ends
 * with no click (released elsewhere, cancelled, become a drag, a context
 * menu opened, or the window losing focus) ends in the task after its
 * release. Only the primary button of the primary pointer presses: another
 * button sends no click, and a second finger's release leaves the first's
 * press under way. A held redraw whose
 * element is pressed again before it runs waits for that press too.
 *
 * One listener set per window follows the press under way, whatever the
 * number of holds: asking whether a redraw is held is one `contains` while a
 * press is under way and nothing otherwise, and no layout is read. A press on
 * a select or a slider is not followed (`unfollowed`). Enter needs no hold:
 * its click is sent with the key's press.
 *
 * @module ui/core/press-hold
 */

import { onAbort } from '../../../utils/abort.js';
import { isTextEntry } from '../../../utils/key-ownership.js';

/**
 * @typedef {Object} PressTracker
 * @property {EventTarget|null} origin - Where the press under way began; null with none.
 * @property {number|null} pointerId - The pointer whose press it is; null for a key's.
 * @property {number} press - Counts presses, so an end scheduled for one does not end the next.
 * @property {Set<{scope: Node, run: () => void}>} waiting - What waits for a press to end.
 * @property {boolean} flushQueued
 */

/** @type {WeakMap<Window, PressTracker>} */
const trackers = new WeakMap();

/**
 * A press that is not followed: a select's list of choices can take the
 * release from the page, and a slider acts on its moves, not on a click, and
 * its panel shows each move (a range's counts) while it is held.
 */
function unfollowed(target) {
  return typeof target.closest === 'function' && target.closest('select, input[type="range"]') !== null;
}

/**
 * The window's press tracker, made with its listeners on first use; null
 * for a window that cannot be listened to (no press is ever under way there).
 *
 * @param {Window} view
 * @returns {PressTracker|null}
 */
function trackerOf(view) {
  let tracker = trackers.get(view);
  if (tracker !== undefined) return tracker;
  if (typeof view.addEventListener !== 'function' || typeof view.setTimeout !== 'function') return null;
  /** @type {PressTracker} */
  const created = { origin: null, pointerId: null, press: 0, waiting: new Set(), flushQueued: false };
  tracker = created;
  trackers.set(view, created);

  const flush = () => {
    created.flushQueued = false;
    for (const entry of [...created.waiting]) {
      if (held(created, entry.scope)) continue;
      created.waiting.delete(entry);
      entry.run();
    }
  };
  const begin = (target, pointerId) => {
    created.origin = target;
    created.pointerId = pointerId;
    created.press += 1;
  };
  const end = () => {
    if (created.origin === null) return;
    created.origin = null;
    created.pointerId = null;
    if (created.waiting.size > 0 && !created.flushQueued) {
      created.flushQueued = true;
      view.setTimeout(flush, 0);
    }
  };
  const endAfterTask = () => {
    if (created.origin === null) return;
    const press = created.press;
    view.setTimeout(() => {
      if (created.press === press) end();
    }, 0);
  };

  // Only the primary button of the primary pointer makes a click: a
  // secondary press opens a context menu, which can take its release
  // without the window losing focus, and a hold begun there would never end.
  view.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const target = event.target;
    if (target === null || unfollowed(target)) return;
    begin(target, event.pointerId);
  }, { capture: true });
  view.addEventListener('keydown', (event) => {
    if (event.key !== ' ' || event.repeat) return;
    const target = event.target;
    // Space in a text field types a space.
    if (target === null || unfollowed(target) || isTextEntry(target)) return;
    begin(target, null);
  }, { capture: true });
  view.addEventListener('click', end, { capture: true });
  // The release of the pointer that pressed ends the press; another finger
  // lifted meanwhile does not.
  const pointerEnds = (event) => {
    if (created.pointerId !== null && event.pointerId === created.pointerId) endAfterTask();
  };
  view.addEventListener('pointerup', pointerEnds, { capture: true });
  view.addEventListener('pointercancel', pointerEnds, { capture: true });
  // A press that opens a context menu (Control-click on macOS) sends no
  // click, and the menu may take its release.
  view.addEventListener('contextmenu', end, { capture: true });
  view.addEventListener('keyup', (event) => {
    if (event.key === ' ' && created.pointerId === null) endAfterTask();
  }, { capture: true });
  // A press that becomes a drag sends no click, and the release of a drag
  // may never reach the page; nor may a release outside the window.
  view.addEventListener('dragstart', end, { capture: true });
  view.addEventListener('blur', end);
  return created;
}

function held(tracker, scope) {
  const origin = tracker.origin;
  return origin !== null && scope.contains(origin);
}

/** An element outside a window is never pressed: no tracker, never held. */
function trackerFor(scope) {
  const view = scope?.ownerDocument?.defaultView ?? null;
  return view === null ? null : trackerOf(view);
}

/**
 * Whether a press that began in `scope` is under way.
 *
 * @param {Element} scope
 * @returns {boolean}
 */
export function pressUnderWay(scope) {
  const tracker = trackerFor(scope);
  return tracker !== null && held(tracker, scope);
}

/**
 * Settles once no press that began in `scope` is under way: at once without
 * one, else in the task after the press has ended (its click's handlers run).
 * For work that lands asynchronously and then redraws `scope`: it awaits this
 * first, then checks that what it landed is still wanted.
 *
 * @param {Element} scope
 * @returns {Promise<void>}
 */
export function pressEnded(scope) {
  const tracker = trackerFor(scope);
  if (tracker === null || !held(tracker, scope)) return Promise.resolve();
  return new Promise((resolve) => {
    tracker.waiting.add({ scope, run: resolve });
  });
}

/**
 * Hold the redraws of `scope` while a press that began in it is under way.
 *
 * @param {Element} scope - What the redraws rebuild (or an ancestor of all of it).
 * @param {AbortSignal} [signal] - Ends the hold: a held redraw is dropped. A scope that lives as long as its elements
 *   needs none.
 * @returns {(redraw: () => void) => void} Runs `redraw` now, or once the
 *   press under way has ended (the last redraw asked for during it; a redraw
 *   run meanwhile takes its place).
 */
export function createPressHold(scope, signal) {
  const tracker = trackerFor(scope);
  /** @type {(() => void) | null} */
  let pending = null;
  const entry = {
    scope,
    run: () => {
      const redraw = pending;
      pending = null;
      redraw?.();
    },
  };
  if (signal !== undefined) {
    onAbort(signal, () => {
      pending = null;
      tracker?.waiting.delete(entry);
    });
  }
  return (redraw) => {
    if (tracker !== null && signal?.aborted !== true && held(tracker, scope)) {
      pending = redraw;
      tracker.waiting.add(entry);
      return;
    }
    pending = null;
    tracker?.waiting.delete(entry);
    redraw();
  };
}
