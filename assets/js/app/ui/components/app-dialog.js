/**
 * @fileoverview Every modal dialog in the app: a native `<dialog>` opened
 * with `showModal()` through `wireAppDialog`.
 *
 * The browser gives a modal `<dialog>` the backdrop (`::backdrop`), the inert
 * page behind it (no focus, no clicks, nothing read by a screen reader), the
 * top layer (above every floating panel and window whatever their z-index),
 * Escape (the `cancel` event), stacking (a dialog opened over another is the
 * one in use; closing it hands the page back to the one below) and the return
 * of focus when focus was inside it. This helper adds what it does not:
 *
 * - a close button (`[data-dialog-close]`) and a click on the backdrop close it
 *   (a press and a release both on the backdrop: a text selection dragged out
 *   of the card does not);
 * - focus returns to the opener even when a mouse click never focused it
 *   (WebKit does not focus a clicked link or button), or to what a function
 *   names at close time when the opener is gone; with nothing to return to
 *   (the dialog opened over the body, its opener gone or disabled), focus
 *   still in the closed dialog goes to the body at once, in every engine,
 *   not when the browser next moves it off a hidden element;
 * - it starts where the person works: at its first field, else at its main
 *   button, else at its close button, never at the (i) beside its title, which
 *   the browser would take as the first control (`startOf`);
 * - Tab that comes back from the browser's own controls lands on the dialog's
 *   first control: a selection left in the page behind is moved to the
 *   dialog's start (`startSelectionIn`), where Firefox starts Tab;
 * - keys pressed inside the open dialog stay in it: the page's own keys (the
 *   camera, the shortcuts, Escape leaving a selection or a tour) never act
 *   behind an open dialog. Listeners in the capture phase still see them
 *   first, which is how a tip or popover shown inside the dialog takes its own
 *   Escape. A closed dialog keeps no keys: one pressed while focus has yet to
 *   leave it is the page's;
 * - every close settles at once (focus back, `onClose`): `close()`, the close
 *   button, the backdrop and Escape. The native `close` event comes later, in
 *   Chromium with the page's next frame, and on a busy page after the person has
 *   opened the dialog again: what a dialog lets go of when it closes, it lets
 *   go of in `onClose`, never in a listener of that event, which would empty the
 *   new opening. A close while `open()` runs (a focus listener reacting to the
 *   dialog's first focus) settles before `open()` returns, and `dialog.open`
 *   is then false: what an opener records after `open()` it records only when
 *   the dialog is still open;
 * - what an action does to the dialog that started it as it ends (it closes it,
 *   or says there why it was refused) it does to its own opening (`opening()`):
 *   closed meanwhile, the dialog may be open again for something else;
 * - a dialog that shows or changes the dataset it was opened on
 *   (`ofDataset`) closes when another is shown, or none: an agent can open
 *   one, or a slow opening end, while the dialog is up, and its answer would
 *   land on a dataset it was never asked of. The dataset is told by its
 *   history (`history/current.js`), so cells opened or cut in the same one
 *   leave the dialog open;
 * - a dialog under the topmost is made inert itself (`inert`), as the stacking
 *   promises, and given back when it is the topmost again: Linux's WebKit let
 *   focus into a dialog under a confirmation;
 * - what must stay usable over any dialog (the notification cards, an
 *   agent's question) moves into the topmost open one (`keepAboveModals`)
 *   and back when the last closes: outside it, it would be inert. There it
 *   stands beside the dialog, never over it (`beside-dialog.js`).
 *
 * There is no other modal implementation: no overlay `div`, no Tab trap, no
 * `aria-modal`. Content that handles Escape itself (an inline editor, a
 * combobox's suggestions) calls `preventDefault()` on the key, and the dialog
 * stays open.
 *
 * @module ui/components/app-dialog
 */

import { holdPlace, releaseFocusFrom } from '../../utils/dom-utils.js';
import { createDomId } from '../../utils/dom-id.js';
import { ContractError } from '../../../utils/errors.js';
import { mediaMatches } from '../../../utils/media-query.js';
import { getCurrentHistory, subscribeCurrentHistory } from '../../history/current.js';
import { returnFocus } from '../core/kept-focus.js';
import { createBesideDialog } from './beside-dialog.js';

/** Open modal dialogs, the topmost last. */
const openModals = [];

/** What each dialog was opened with last, or a function that says it when asked. @type {WeakMap<Element, HTMLElement|(() => HTMLElement|null)|null>} */
const openers = new WeakMap();

/**
 * The control the focus goes back to from `dialog`, open or closed since;
 * null: none is known.
 *
 * @param {Element} dialog
 * @returns {HTMLElement|null}
 */
export function dialogOpener(dialog) {
  const opener = openers.get(dialog) ?? null;
  return typeof opener === 'function' ? opener() : opener;
}

/** Dialogs this module made inert because another opened over them. */
const coveredModals = new Set();

/** Elements kept inside the topmost dialog → where they live without one, and their stack. */
const followers = new Map();

function topModal() {
  for (let index = openModals.length - 1; index >= 0; index -= 1) {
    const dialog = openModals[index];
    if (dialog.open && dialog.isConnected) return dialog;
  }
  return null;
}

/**
 * A dialog under the topmost is inert, set here and not only left to the
 * browser: Linux's WebKit (Playwright's WPE build, as GNOME Web) still lets a
 * control of a dialog under a confirmation take focus
 * (`community-annotation-cap-voting.spec.mjs`), where the stacking a modal
 * dialog promises makes everything outside the topmost unreachable. The
 * attribute is taken off when the dialog is the topmost again.
 */
function coverModalsBelowTop() {
  const top = topModal();
  for (const dialog of openModals) {
    if (dialog === top || !dialog.open || !dialog.isConnected) continue;
    if (coveredModals.has(dialog) || dialog.inert) continue;
    dialog.inert = true;
    coveredModals.add(dialog);
  }
  for (const dialog of [...coveredModals]) {
    if (dialog !== top && openModals.includes(dialog) && dialog.open && dialog.isConnected) continue;
    dialog.inert = false;
    coveredModals.delete(dialog);
  }
}

/**
 * Back where it lives without a dialog (`holdPlace`); to the end of its
 * parent when that place is gone.
 */
function goHome(element, home) {
  if (!home.goBack()) home.parent?.append(element);
}

function placeFollowers() {
  coverModalsBelowTop();
  const top = topModal();
  for (const [element, state] of followers) {
    if (top !== null) {
      state.home ??= { parent: element.parentNode, goBack: holdPlace(element) };
      if (element.parentNode !== top) top.append(element);
      continue;
    }
    if (state.home === null) continue;
    goHome(element, state.home);
    state.home = null;
  }
  beside.place();
}

/** What is kept above dialogs stands beside the topmost one's card (`beside-dialog.js`). */
const beside = createBesideDialog(() => {
  const dialog = topModal();
  const inside = [...followers].filter(([element]) => dialog === null || element.parentNode === dialog);
  return { dialog, stacks: new Map(inside.map(([element, { stack }]) => [element, stack])) };
});

/**
 * Keep a stack of cards usable over every modal dialog: while one is open
 * the stack lives inside the topmost, beside its card and never over it, as
 * much of it as fits, the rest folded into its line (`beside-dialog.js`); it
 * goes back where it was, whole, when the last one closes.
 *
 * @param {HTMLElement} element
 * @param {import('./beside-dialog.js').KeptStack} stack - What it holds and how it folds
 * @returns {{release: () => boolean, refresh: () => void, toggle: () => boolean}} `release` (true the first time);
 *   `refresh` after anything changed in the stack; `toggle` when its line is pressed (false: no dialog is open)
 */
export function keepAboveModals(element, stack) {
  if (element === null || typeof element !== 'object') {
    throw new ContractError('dialog-above-element', 'Only an element can be kept above dialogs.');
  }
  if (followers.has(element)) {
    throw Object.assign(new Error('This element is already kept above dialogs.'), { code: 'dialog-above-twice' });
  }
  const state = { home: null, stack };
  followers.set(element, state);
  placeFollowers();
  return {
    release() {
      if (followers.get(element) !== state) return false;
      if (state.home !== null) {
        goHome(element, state.home);
        state.home = null;
      }
      followers.delete(element);
      beside.forget(element, stack);
      // The others may take the room it leaves.
      beside.place();
      return true;
    },
    refresh: () => beside.place(),
    toggle: () => beside.toggle(element),
  };
}

/**
 * Put the document's selection at the start of `dialog` when it lies in the
 * page the dialog makes inert. With nothing focused (Tab went past the
 * dialog's last control to the browser's own controls and came back), Firefox
 * starts Tab from the selection, and a script's focus does not move it: a
 * caret left where a highlight page was renamed sent every lap of Tab from the
 * licence text past the browser and back to the text, never to Close. From
 * the dialog's start, Tab comes back to its first control, as in the other
 * engines (which start from what was focused last).
 */
function startSelectionIn(dialog) {
  const selection = dialog.ownerDocument.getSelection();
  if (selection === null || selection.rangeCount === 0) return;
  if (selection.anchorNode !== null && dialog.contains(selection.anchorNode)) return;
  selection.collapse(dialog, 0);
}

/** A field a person types or chooses in. */
const FIELD = 'select, textarea, input:not([type="checkbox"], [type="radio"], [type="range"], [type="color"], [type="file"], [type="hidden"])';

/**
 * Where work in `dialog` starts: its first field in sight, else its main
 * button, else its close button; null: it has none of them. On a touch screen
 * no field takes the focus by itself: the keyboard it brings would cover half
 * the dialog before anything of it is read.
 *
 * @param {HTMLDialogElement} dialog
 * @returns {HTMLElement|null}
 */
function startOf(dialog) {
  const first = selector => [...dialog.querySelectorAll(selector)].find(control => {
    if (control.disabled || !control.checkVisibility({ visibilityProperty: true })) return false;
    const card = dialog.getBoundingClientRect();
    const box = control.getBoundingClientRect();
    return box.top >= card.top && box.bottom <= card.bottom;
  }) ?? null;
  const field = first(FIELD);
  const byTouch = () => mediaMatches(dialog.ownerDocument.defaultView, '(pointer: coarse)');
  if (field !== null && !byTouch()) return field;
  return first('.btn-primary') ?? first('[data-dialog-close]');
}

/** A control focus can go back to: still in the page, enabled, not the body. */
export function canTakeFocus(target) {
  return (
    target instanceof HTMLElement &&
    target.isConnected &&
    target !== target.ownerDocument.body &&
    !target.matches(':disabled')
  );
}

/**
 * The head of a dialog built here, as `index.html` writes one: the title the
 * dialog is named by, the (i) of what it is about beside it, and the × that
 * closes it, which every dialog the person may leave has (`wireAppDialog`,
 * called once the head is in the dialog, wires it).
 *
 * @param {HTMLDialogElement} dialog
 * @param {{title: string, info?: {button: HTMLElement, popover: HTMLElement}|null}} options - `info`: `createInfoTip`'s
 * @returns {{head: HTMLElement, closeButton: HTMLButtonElement}} An (i)'s popover the caller puts under the head
 */
export function createDialogHead(dialog, { title, info = null }) {
  const doc = dialog.ownerDocument;
  const heading = doc.createElement('h2');
  heading.id = createDomId('dialog-title');
  heading.textContent = title;
  dialog.setAttribute('aria-labelledby', heading.id);
  const row = doc.createElement('div');
  row.className = 'app-dialog-title-row';
  row.append(heading);
  if (info !== null) row.append(info.button);
  const closeButton = doc.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'app-dialog-close';
  closeButton.setAttribute('aria-label', 'Close');
  closeButton.setAttribute('data-dialog-close', '');
  closeButton.textContent = '×';
  const head = doc.createElement('div');
  head.className = 'app-dialog-header';
  head.append(row, closeButton);
  return { head, closeButton };
}

/**
 * @param {HTMLDialogElement} dialog
 * @param {{onClose?: (() => void) | null, dismissible?: boolean, ofDataset?: boolean}} [options] - `onClose` runs once
 *   per open, after focus went back, however the dialog closed.
 *   `dismissible: false`: Escape and the backdrop leave it open, for a
 *   dialog the page cannot be used behind (the graphics reset); it closes
 *   only through `close()`. `ofDataset: true`: it closes, as a cancel, when
 *   the dataset it was opened on is no longer the one shown.
 * @returns {{
 *   open: (opener?: HTMLElement | (() => HTMLElement | null) | null,
 *          options?: {focus?: HTMLElement | null}) => void,
 *   close: () => void,
 *   opening: () => {isShown: () => boolean, close: () => void},
 *   destroy: () => void
 * }}
 */
export function wireAppDialog(dialog, { onClose = null, dismissible = true, ofDataset = false } = {}) {
  // Read at call time: a module importing this one loads where there is no DOM.
  if (typeof HTMLDialogElement === 'undefined' || !(dialog instanceof HTMLDialogElement)) {
    throw new ContractError('dialog-element', 'An app dialog must be a <dialog> element.');
  }
  if (onClose !== null && typeof onClose !== 'function') {
    throw new ContractError('dialog-close-callback', 'An app dialog onClose must be a function or null.');
  }
  if (typeof dismissible !== 'boolean') {
    throw new ContractError('dialog-dismissible-flag', 'An app dialog is dismissible or not (a boolean).');
  }
  if (typeof ofDataset !== 'boolean') {
    throw new ContractError('dialog-dataset-flag', 'An app dialog is of the dataset shown or not (a boolean).');
  }
  const controller = new AbortController();
  const { signal } = controller;
  /** What was focused as the dialog opened, while it is open; null while closed. */
  let session = null;
  /** Stops watching for another dataset, while a dialog of one is open. */
  let stopWatching = () => {};

  /** Close once another history than the one shown now is: the dataset's own begins only when its first view stands. */
  function watchDataset() {
    let opened = getCurrentHistory();
    stopWatching = subscribeCurrentHistory(() => {
      const shown = getCurrentHistory();
      if (opened === null) opened = shown;
      else if (shown !== opened) close();
    });
  }

  const settle = () => {
    if (session === null) return;
    stopWatching();
    const { before } = session;
    session = null;
    const index = openModals.indexOf(dialog);
    if (index >= 0) openModals.splice(index, 1);
    placeFollowers();
    // A close this helper did not make settles later (the native `close`
    // event): focus that moved on meanwhile (a row the person, or a key,
    // focused right after it) stays where it went. Focus is taken back only
    // from the dialog, the body (focus lost with the dialog), or where the
    // browser put it back itself (what was focused at open). A dialog that
    // took focus back from the row focused next would send a Delete to the
    // wrong row.
    const active = dialog.ownerDocument.activeElement;
    const movedOn = active !== null && active !== dialog.ownerDocument.body && !dialog.contains(active) && active !== before;
    const target = dialogOpener(dialog);
    if (!movedOn && canTakeFocus(target)) returnFocus(target);
    // Focus still in the closed dialog (nothing to go back to) leaves it for
    // the body now.
    releaseFocusFrom(dialog);
    onClose?.();
  };

  dialog.addEventListener('close', () => {
    // A close event queued before the dialog was opened again belongs to
    // the earlier opening, which close() already settled.
    if (!dialog.open) settle();
  }, { signal });
  for (const button of dialog.querySelectorAll('[data-dialog-close]')) {
    button.addEventListener('click', () => close(), { signal });
  }
  // The dialog's own box is only ever the target on the backdrop (its content
  // fills it), and only a press that started there too is a click on it.
  let pressedOnBackdrop = false;
  dialog.addEventListener('pointerdown', event => {
    pressedOnBackdrop = event.target === dialog;
  }, { signal });
  dialog.addEventListener('click', event => {
    const onBackdrop = event.target === dialog && pressedOnBackdrop;
    pressedOnBackdrop = false;
    if (onBackdrop && dismissible) close();
  }, { signal });
  // Escape, as the browser says it before it closes the dialog itself: closed
  // here, that close finds nothing left to do. A file field inside says
  // `cancel` too, of its own chooser, and its event comes by here.
  dialog.addEventListener('cancel', event => {
    if (!dismissible) event.preventDefault();
    else if (event.target === dialog) close();
  }, { signal });
  dialog.addEventListener('keydown', event => {
    if (dialog.open) event.stopPropagation();
  }, { signal });

  function close() {
    if (dialog.open) dialog.close();
    settle();
  }

  return {
    /**
     * @param {HTMLElement | (() => HTMLElement | null) | null} [opener] -
     *   Where focus returns on close (a function is asked at close time); the
     *   focused element when omitted.
     * @param {{focus?: HTMLElement | null}} [options] - What takes focus on
     *   open, for a dialog that starts elsewhere than its content says
     *   (`startOf`): a question on its safe answer.
     */
    open(opener = null, { focus = null } = {}) {
      if (dialog.open) return;
      // Closed by something else than this helper, its native close event
      // still to come: that opening ends now, with its focus and its
      // `onClose`, so each opening settles once and the dialog is listed once.
      settle();
      const before = dialog.ownerDocument.activeElement;
      const opening = { before };
      openers.set(dialog, opener ?? /** @type {HTMLElement|null} */ (before));
      // `showModal()` focuses the dialog's first control before it returns,
      // and a focus listener may close the dialog there: that close settles
      // at once like any other, so the opening is known before the call;
      // otherwise only the native close event would settle it, which
      // Chromium dispatches with the next animation frame.
      session = opening;
      openModals.push(dialog);
      try {
        dialog.showModal();
      } catch (error) {
        session = null;
        openModals.splice(openModals.indexOf(dialog), 1);
        throw error;
      }
      if (session !== opening) return;
      if (ofDataset) watchDataset();
      placeFollowers();
      startSelectionIn(dialog);
      (focus ?? startOf(dialog))?.focus({ preventScroll: true });
    },
    close,
    /**
     * The opening there is now, for an action it starts. The person may close the dialog while the action runs, and open
     * it again for something else: what the action does to the dialog as it ends, it does to its own opening alone.
     */
    opening() {
      const own = session;
      const isShown = () => own !== null && session === own;
      return { isShown, close: () => { if (isShown()) close(); } };
    },
    destroy() {
      close();
      controller.abort();
    },
  };
}
