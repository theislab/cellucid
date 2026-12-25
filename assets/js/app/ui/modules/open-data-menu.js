/**
 * @fileoverview The "Open…" button of the Session panel: one button for
 * every local dataset, with a two-item menu.
 *
 * A browser's file dialog picks either files or one folder, never both, so
 * one button cannot open both an `.h5ad` / `.zarr.zip` file and a `.zarr`
 * folder with a single dialog. The button therefore opens a small menu --
 * "File…" and "Folder…" -- and each item opens its own dialog. What was
 * picked decides how it is read (`dataset-connections.js`). A file or folder
 * dropped anywhere on the page opens the same way (`dataset-drop.js`).
 *
 * Keyboard: Enter, Space or Down opens the menu on its first item that can
 * be used now, Up on its last; in the menu, the keys of every menu
 * (`menuKeyDown` in `ui/components/menu.js`: Up, Down, Home and End move;
 * Escape closes it and returns to the button; Tab closes it and moves on from
 * the button). An item that cannot be used now stays listed and reachable,
 * `aria-disabled` with why as its title, as in every menu; choosing it does
 * nothing (the value a menu shows, `aria-current`, chosen again closes it).
 * (A `disabled` item could not take the focus: a menu of such items would
 * leave the keyboard on its button.) What an item can do is asked of its
 * owner when the menu opens and again when an item is chosen
 * (`refreshItems`), never taken from what was written before: the owner's
 * own drawing may wait for a frame, and a menu opened in the task that
 * changed what its items can do (a key pressed while the page is busy)
 * would show what was. Which items there are is asked each time too
 * (`items`), so a menu whose items come from a list that changes is bound
 * once, and drawn again while it is open (`redraw`).
 *
 * The History panel's ⋯ menu and My datasets open the same way. Open, a
 * menu is shown above the page (moved to the body, or to the open dialog
 * that holds its button, at a fixed place under the button, or above it
 * when the window has no room below), never inside the panel it belongs
 * to: a sidebar section clips what overflows it (`.accordion-content`), and
 * a floating panel is a box of its own (`transform`, `overflow: clip`), so
 * a menu at the bottom of the State section was cut off. It keeps its width
 * and its alignment with the button, goes back in place when it closes, and
 * closes when a person scrolls a box holding the button while it is open (it
 * would leave its button). A scroll the sidebar makes to keep what it shows
 * in place (`ui/core/sidebar-anchor.js`) is no such scroll: the menu follows
 * its button through it. Nor is the scroll that brings a focused button into
 * view: the menu brings its button into view itself before it is placed, so
 * the browser's own reveal of the focus (WebKit makes it after the layout the
 * focus found pending, which can be after the menu opened) has nothing left
 * to scroll.
 *
 * @module ui/modules/open-data-menu
 */

import { onAbort } from '../../../utils/abort.js';
import { menuKeyDown } from '../components/menu.js';
import { StyleManager } from '../../../utils/style-manager.js';
import { holdPlace, releaseFocusFrom } from '../../utils/dom-utils.js';
import { scrolledToKeepPlace } from '../core/sidebar-anchor.js';

/**
 * @param {Object} options
 * @param {HTMLButtonElement} options.button
 * @param {HTMLElement} options.menu
 * @param {() => ReadonlyArray<HTMLElement>} options.items - The menu's items now, in order
 * @param {(item: HTMLButtonElement) => void} options.onChoose - Runs inside
 *   the click, so a file dialog it opens is allowed
 * @param {() => void} [options.refreshItems] - Writes what each item can do
 *   now (`hidden`, and `aria-disabled` with why as its title): run as the
 *   menu opens, before it is placed and an item takes the focus, and as an
 *   item is chosen. A menu whose items can always be used leaves it out.
 * @param {AbortSignal} options.signal - Removes every listener
 * @returns {{close: () => void, redraw: (change: () => void) => void}} `redraw` runs `change`, which draws the items
 *   again, the menu open or not: an open menu's place follows its height, and the focus of an item that went goes
 *   to the first that can be used
 */
export function initOpenDataMenu({ button, menu, items, onChoose, refreshItems = () => {}, signal }) {
  for (const [name, element] of Object.entries({ button, menu })) {
    if (element === null || typeof element?.addEventListener !== 'function') {
      throw new TypeError(`The open menu requires its ${name}.`);
    }
  }
  if (typeof items !== 'function') throw new TypeError('The open menu requires its items.');
  if (typeof onChoose !== 'function') throw new TypeError('The open menu requires onChoose.');
  if (typeof refreshItems !== 'function') throw new TypeError('The open menu\'s refreshItems must be a function.');
  const ownerDocument = button.ownerDocument;
  const options = { signal };

  const isOpen = () => !menu.hidden;
  /**
   * Where the menu sits in the page while closed (it is moved above the page
   * while open), where its button was when it was last placed, how far each
   * box holding the button was scrolled then, and the menu's place beside
   * its button (its offset from the button's left edge, the gap under it,
   * its width and height).
   */
  let home = null;

  /** How far each box holding the button is scrolled, the root included. */
  function scrollOffsets() {
    const offsets = new Map();
    for (let node = button.parentElement; node !== null; node = node.parentElement) {
      offsets.set(node, { top: node.scrollTop, left: node.scrollLeft });
    }
    return offsets;
  }

  /** Show the menu above the page, where it lays out under its button, inside the window. */
  function place() {
    const natural = menu.getBoundingClientRect();
    const anchor = button.getBoundingClientRect();
    const view = ownerDocument.defaultView;
    home = {
      parent: menu.parentNode,
      goBack: holdPlace(menu),
      anchor: { top: anchor.top, left: anchor.left },
      offsets: scrollOffsets(),
      shift: natural.left - anchor.left,
      gap: natural.top - anchor.bottom,
      width: Math.min(natural.width, view.innerWidth - 16),
      height: 0,
    };
    (button.closest('dialog[open]') ?? ownerDocument.body).append(menu);
    menu.classList.add('open-menu-placed');
    StyleManager.setVariable(menu, '--open-menu-width', `${home.width}px`);
    home.height = menu.offsetHeight;
    placeAt(anchor);
  }

  /** The menu's place for its button at `anchor` (the button's box), inside the window. */
  function placeAt(anchor) {
    const view = ownerDocument.defaultView;
    const left = Math.max(8, Math.min(anchor.left + home.shift, view.innerWidth - home.width - 8));
    const below = anchor.bottom + home.gap;
    const top = below + home.height + 8 <= view.innerHeight ? below : Math.max(8, anchor.top - home.gap - home.height);
    StyleManager.setVariable(menu, '--open-menu-left', `${left}px`);
    StyleManager.setVariable(menu, '--open-menu-top', `${top}px`);
  }

  /** The menu's place for its button where that is now. */
  function placeAgain() {
    const anchor = button.getBoundingClientRect();
    home.anchor = { top: anchor.top, left: anchor.left };
    placeAt(anchor);
  }

  /** The menu goes with its button, which `scrolled` moved by keeping the sidebar's place. */
  function follow(scrolled) {
    home.offsets.set(scrolled, { top: scrolled.scrollTop, left: scrolled.scrollLeft });
    placeAgain();
  }

  function putBack() {
    if (home === null) return;
    menu.classList.remove('open-menu-placed');
    if (home.parent?.isConnected && !home.goBack()) home.parent.append(menu);
    home = null;
  }

  /** Whether `item` can be used now (one that cannot stays listed, `aria-disabled`). */
  const usable = item => item.getAttribute('aria-disabled') !== 'true';
  /** The items listed now: a menu leaves out an item that does not apply here (`hidden`), and the keys skip it. */
  const listed = () => items().filter(item => !item.hidden);
  /** The focus on the first listed item that can be used now (`last`: the last), else on the first (the last) listed. */
  function focusItem({ last = false } = {}) {
    const order = last ? listed().reverse() : listed();
    (order.find(usable) ?? order[0])?.focus({ preventScroll: true });
  }

  /** Open on the first item that can be used now (`last`: the last). */
  function open({ last = false } = {}) {
    // What the items can do now decides which are listed (and so the menu's
    // height, placed below) and which one takes the focus.
    refreshItems();
    // An arrow key on the button of an open menu only moves focus: the menu
    // is placed once, from where it lives in the page.
    if (!isOpen()) {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      menu.hidden = false;
      place();
      button.setAttribute('aria-expanded', 'true');
    }
    focusItem({ last });
  }

  function redraw(change) {
    const focused = menu.contains(ownerDocument.activeElement);
    change();
    if (!isOpen()) return;
    if (menu.offsetHeight !== home.height) {
      home.height = menu.offsetHeight;
      placeAgain();
    }
    if (focused && !menu.contains(ownerDocument.activeElement)) focusItem();
  }

  function close({ restoreFocus = false } = {}) {
    if (!isOpen()) return;
    menu.hidden = true;
    putBack();
    button.setAttribute('aria-expanded', 'false');
    if (restoreFocus) button.focus({ preventScroll: true });
    // Focus never stays in the hidden menu (closed by a scroll, a resize or a
    // press elsewhere).
    releaseFocusFrom(menu);
  }

  button.addEventListener('click', () => {
    if (isOpen()) close();
    else open();
  }, options);

  button.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open({ last: event.key === 'ArrowUp' });
    } else if (event.key === 'Escape' && isOpen()) {
      event.preventDefault();
      close({ restoreFocus: true });
    }
  }, options);

  menu.addEventListener('keydown', event => {
    menuKeyDown(event, listed(), refocus => close({ restoreFocus: refocus }));
  }, options);

  menu.addEventListener('click', event => {
    const item = items().find(each => each.contains(event.target));
    if (item === undefined) return;
    // The value the menu shows (`aria-current`, My datasets' dataset open now) chosen again closes it, as a
    // select does; an item that cannot be used now leaves it open on that item, and one that no longer
    // applies here is not chosen.
    refreshItems();
    if (item.hidden) return;
    if (!usable(item)) {
      if (item.getAttribute('aria-current') === 'true') close({ restoreFocus: true });
      return;
    }
    close({ restoreFocus: true });
    onChoose(item);
  }, options);

  // A press anywhere else closes the menu.
  ownerDocument.addEventListener('pointerdown', event => {
    if (!isOpen()) return;
    const target = event.target;
    if (button.contains(target) || menu.contains(target)) return;
    close();
  }, { ...options, capture: true });
  // Shown at a fixed place, the menu would leave its button when the page
  // under it scrolls. Only a scroll made while the menu is open that moved
  // the button closes it. A scroll event is told at the next rendering
  // update, so the one of focusing the button (scrolled into view, then
  // Enter at once) arrives after the menu opened; by then the page above the
  // button may have moved it without any scroll (a panel filling in, where
  // no scroll anchor holds it: WebKit), so where the button is now cannot
  // tell that event from a new scroll, and how far its box is scrolled can.
  // The sidebar's own scroll to keep its place moves the button by the
  // sub-pixel rest a whole-pixel scroll leaves, or by what moved the element
  // it keeps in place: the menu follows its button through it. A box scrolled
  // so that the button stays exactly where it was leaves the menu open too.
  ownerDocument.addEventListener('scroll', event => {
    const scrolled = event.target === ownerDocument ? ownerDocument.documentElement : event.target;
    if (!isOpen() || home === null || typeof scrolled?.contains !== 'function' || !scrolled.contains(button)) return;
    const then = home.offsets.get(scrolled);
    if (then !== undefined && scrolled.scrollTop === then.top && scrolled.scrollLeft === then.left) return;
    if (scrolledToKeepPlace(scrolled)) {
      follow(scrolled);
      return;
    }
    const now = button.getBoundingClientRect();
    if (now.top !== home.anchor.top || now.left !== home.anchor.left) close();
  }, { ...options, capture: true });
  ownerDocument.defaultView?.addEventListener('resize', () => close(), options);
  menu.addEventListener('focusout', event => {
    const next = event.relatedTarget;
    if (next !== null && !menu.contains(next) && next !== button) close();
  }, options);

  onAbort(signal, () => {
    close();
    putBack();
  });
  return Object.freeze({ close, redraw });
}
