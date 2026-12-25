/**
 * @fileoverview What the sidebar shows stays where it is when something
 * above it changes height.
 *
 * The page changes the sidebar by itself: a result lands and Show when done
 * colors the view by it, so the legend gains a row; a step joins the
 * history's graph; a dataset's facts arrive while it opens. Each moves
 * everything under it, and a control that moves between the press and the
 * release of a click is missed: the release lands on what moved there, and
 * the control pressed hears nothing.
 *
 * So the sidebar keeps one element in place, its **anchor**, chosen by the
 * input the person is using:
 * - after a key press, until the mouse moves or presses again, the focused
 *   control while it is in view: a keyboard user acts on it, and a mouse
 *   left resting over the sidebar is not where they are (a key that goes
 *   with a click, Shift, Control, Alt or Meta, is not a key press here);
 * - else the element under the mouse while the mouse is over the sidebar
 *   (the control a person is about to press); a press of the mouse makes
 *   the element pressed the anchor at once, before the press acts, so the
 *   press and the release land on the same control;
 * - else the focused control while it is in view;
 * - else the first element in view (by its box when a dialog covers the
 *   sidebar: a point there finds the dialog).
 * The focus in a menu or popup a control of the sidebar opened above the
 * page (the control `aria-expanded`, naming it by `aria-controls`: the
 * History ⋯ menu, a menu a menu button opens for the moment) is at that
 * control: the person is using it, and its menu is shown under it, so it
 * stays where it is while the panels above it fill in.
 * The anchor is chosen at once on a key press, before the key acts on the
 * focused control, and chosen again at once whenever what decides it
 * changes: the mouse moves, presses or leaves, the focus moves, the sidebar
 * scrolls. Never later, at the next frame: a change of the sidebar that
 * lands before that choice (a frame callback asked for earlier draws first,
 * as the History list draws its rows) would be taken back on the anchor
 * before, which is no longer where the person is: a key that moves the
 * focus to a control out of view, which the browser then scrolls into view,
 * would leave the anchor on the element under a mouse resting elsewhere, and
 * a row landing between the two would move the control just reached. A
 * scroll is reported once a frame, so choosing on it costs no more than
 * choosing at the frame. A move of the mouse that does
 * not change where it is (the browser makes one up after a scroll or a
 * layout) is not a move.
 * The view begins below the find field where that sticks to the sidebar's
 * top: what is behind it is not seen.
 * The anchor is never inside a scroll box of its own or a sticky or fixed
 * element (its place there moves with that box's scroll, not with the
 * sidebar's content): that box itself, or what holds it, stands for it.
 * Nor is it an element that begins above the view and holds others, as the
 * one a gap between two sections belongs to: it stays where it is while
 * what it holds above the view grows, so the first one in view inside it is
 * taken.
 *
 * Its place is kept in the sidebar's content (its top plus the sidebar's
 * scroll), so a scroll by the person or by the page is never undone. After
 * every change of the sidebar's elements (a mutation observer: it runs at the
 * end of the change's own task, before the browser handles the next input
 * event, so a release never lands on a layout that moved and was not set
 * back) and after every change of the sidebar's layout the page did not make
 * through its elements (the window resized, a font loaded, the page's root
 * or body changed a class, a style or the theme), the anchor's move is taken
 * back by scrolling the sidebar as far, and the anchor is chosen again. A
 * scroll in the same moment (the page revealing a control) wins: nothing is
 * taken back, and the anchor is chosen again.
 *
 * A panel's height need not be a whole pixel, and the engines differ in
 * what they make of a fractional scroll offset: WebKit floors one it is
 * given, Chromium rounds it, and Firefox keeps it (in sixtieths of a pixel),
 * so a person's or the page's scroll there leaves the sidebar between two
 * pixels. So the sidebar scrolls by the whole pixels of the anchor's move,
 * from where it is, never to a rounded offset: an anchor that did not move
 * scrolls nothing in any engine, and a fractional offset stays as it is. The
 * part of a move a whole-pixel scroll could not take back, under half a
 * pixel, is carried into the next move of the same anchor, so moves of
 * fractional heights never add up to a drift. A popup shown at a control
 * of the sidebar (a menu under its button) is told that such a scroll is the
 * sidebar's own (`scrolledToKeepPlace`): it follows its control through it
 * (the control the anchor is moves by that rest at most), where a person's
 * scroll closes it.
 *
 * No resize observer watches the panels: a panel holds content that other
 * resize observers draw (a plot sized to its box), and a panel that grows in
 * such a callback is an observation the browser cannot deliver in the same
 * frame, which it reports as an error ("ResizeObserver loop completed with
 * undelivered notifications"). Every way the page changes a panel's size is
 * one of the changes above.
 *
 * The browser's own scroll anchoring is off in the sidebar and on every
 * element in it (`overflow-anchor: none`, `components/_sidebar.css`): it
 * chooses its anchor by its own rules and holds back in cases it defines,
 * which differ between engines, so one implementation keeps the place in
 * every browser. What cannot be kept is a place the sidebar cannot scroll
 * to: content that shrinks while the sidebar is scrolled to its end moves
 * what is above it down.
 *
 * Not under a press: from a press to its end (`press-hold.js`) the sidebar
 * scrolls at least as far as it did when the press began, so the release
 * lands on the element pressed. WebKit needs it with nothing gone: it lays a
 * change of many elements out shorter for a moment, and an offset at the end
 * is cut to that. An element of its own beside the panels, out of their flow
 * and as tall as the content was, holds that room (`.sidebar-room`). A height
 * written on the panels' box would have WebKit lay every panel out again, at
 * each press and at each release.
 *
 * Paused while a panel is dragged or the sidebar's edge is resized
 * (`body.dock-dragging`, `body.dock-resizing`): the layout moves under the
 * pointer by intent then.
 *
 * @module ui/core/sidebar-anchor
 */

import { pressEnded, pressUnderWay } from './press-hold.js';

/** The marks of a drag that moves the layout on purpose (`dockable-accordions.js`). */
const DRAGGING = ['dock-dragging', 'dock-resizing'];

/** The keys held with a click (a modified click), not pressed to act on the focused control. */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta']);

/** The overflow of a box a person scrolls: what is in it moves with its own scroll. */
const SCROLLS = new Set(['auto', 'scroll']);

/**
 * The scroll offset each sidebar last scrolled itself to while keeping its
 * place, until the scroll it reports next is another (`scrolledToKeepPlace`).
 * @type {WeakMap<Element, number>}
 */
const keptOffsets = new WeakMap();

/**
 * Whether `box` is scrolled now where the sidebar scrolled it to keep what
 * it shows in place, with no scroll by the person since: a popup shown at a
 * control in it follows the control through that scroll instead of closing.
 *
 * @param {Element} box - A scrolled box, as a scroll event names it
 * @returns {boolean}
 */
export function scrolledToKeepPlace(box) {
  const kept = keptOffsets.get(box);
  return kept !== undefined && kept === box.scrollTop;
}

/** How far apart the points are that find the first element in view, from the sidebar's top edge (px). */
const FIRST_IN_VIEW_STEP = 8;
const FIRST_IN_VIEW_REACH = 96;

/**
 * Keep what the sidebar shows in place while what is above it changes height.
 *
 * @param {HTMLElement} scroller - The sidebar's scroll area (`.sidebar-scroll`)
 * @returns {{destroy: () => void}}
 */
export function keepSidebarInPlace(scroller) {
  const doc = scroller.ownerDocument;
  const win = doc.defaultView;
  /** The mouse over the sidebar, in the window's coordinates; null while it is elsewhere. */
  let pointer = null;
  /** A key was pressed and the mouse has not moved or pressed since: the person is at the focused control. */
  let keyed = false;
  /**
   * The anchor, its top in the content where it is kept (where it is less
   * the part of its last move a whole-pixel scroll could not take back), and
   * the sidebar's scroll when that was read.
   * @type {{element: Element, top: number, scroll: number}|null}
   */
  let anchor = null;
  /** The part of the anchor's last move not taken back, under half a pixel; 0 once another anchor is chosen or the person scrolls. */
  let carried = 0;

  /** An element's top in the sidebar's content: its place whatever the scroll. */
  const contentTop = element => element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

  /** What sticks to the sidebar's top while the rest scrolls under it (the find field). */
  const head = [...scroller.children].find(child => win.getComputedStyle(child).position === 'sticky') ?? null;

  /** Where the view begins, in the window's coordinates. */
  function viewTop() {
    const { top } = scroller.getBoundingClientRect();
    const box = head?.getBoundingClientRect();
    return box !== undefined && box.height > 0 && box.top <= top + 1 ? Math.max(top, box.bottom) : top;
  }

  /** What holds the room at the sidebar's end while a press is under way (module doc). */
  const room = doc.createElement('div');
  room.className = 'sidebar-room';
  scroller.append(room);

  const keepRoom = () => {
    if (!pressUnderWay(scroller)) return;
    room.style.height = `${scroller.scrollHeight}px`;
    void pressEnded(scroller).then(() => { room.style.height = ''; });
  };

  const paused = () => DRAGGING.some(name => doc.body.classList.contains(name));

  /**
   * What stands for `hit` in the sidebar's content: `hit`, or the outermost
   * scroll box or sticky or fixed element that holds it (by that element, or
   * what holds a sticky or fixed one). Null when that is the sidebar itself.
   */
  function standIn(hit) {
    if (!(hit instanceof win.Element) || hit === scroller || !scroller.contains(hit)) return null;
    let chosen = hit;
    for (let node = hit; node !== null && node !== scroller; node = node.parentElement) {
      const style = win.getComputedStyle(node);
      if (style.position === 'fixed' || style.position === 'sticky') chosen = node.parentElement;
      else if (node !== hit && SCROLLS.has(style.overflowY) && node.scrollHeight > node.clientHeight) chosen = node;
    }
    return chosen === scroller || chosen === null ? null : chosen;
  }

  /**
   * The element in view nearest the sidebar's top edge, under its middle: the
   * deepest whose box first reaches into the view, from the element a point
   * there finds. Under a dialog over the sidebar the points find the dialog,
   * so it is looked for from the sidebar itself.
   */
  function firstInView() {
    const box = scroller.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const top = viewTop();
    for (let y = top + 1; y < Math.min(box.bottom, top + FIRST_IN_VIEW_REACH); y += FIRST_IN_VIEW_STEP) {
      const element = standIn(doc.elementFromPoint(x, y));
      if (element !== null) return startsAbove(element) ? standIn(deepestInView(element)) : element;
    }
    return standIn(deepestInView(scroller));
  }

  /** The deepest element in `from` whose box first reaches into the view, or `from`. */
  function deepestInView(from) {
    const top = viewTop();
    const { bottom } = scroller.getBoundingClientRect();
    let deepest = from;
    for (let next = from; next !== undefined;) {
      deepest = next;
      next = [...deepest.children].find(child => {
        const at = child.getBoundingClientRect();
        return child !== head && at.height > 0 && at.bottom > top && at.top < bottom;
      });
    }
    return deepest;
  }

  /** Whether `element` holds others and begins above the view: what grows in it there does not move it. */
  const startsAbove = element => element.children.length > 0 && element.getBoundingClientRect().top < viewTop();

  const inView = element => {
    const box = element.getBoundingClientRect();
    return box.height > 0 && box.bottom > viewTop() && box.top < scroller.getBoundingClientRect().bottom;
  };

  /**
   * The control the focus is at: the focused element, or the control of the
   * sidebar that opened the menu or popup holding it (module doc).
   */
  function focusedControl() {
    const active = doc.activeElement;
    if (!(active instanceof win.Element) || scroller.contains(active)) return active;
    for (let node = active; node !== null; node = node.parentElement) {
      if (node.id === '') continue;
      const opener = scroller.querySelector(`[aria-expanded="true"][aria-controls~="${win.CSS.escape(node.id)}"]`);
      if (opener !== null) return opener;
    }
    return active;
  }

  /** The anchor for the input in use (module doc). */
  function choose() {
    let focused = standIn(focusedControl());
    if (focused !== null && !inView(focused)) focused = null;
    let element = keyed ? focused : null;
    if (element === null && pointer !== null) element = standIn(doc.elementFromPoint(pointer.x, pointer.y));
    if (element !== null && startsAbove(element)) element = null;
    if (element === null) element = focused ?? firstInView();
    if (element !== anchor?.element) carried = 0;
    anchor = element === null ? null : { element, top: contentTop(element) - carried, scroll: scroller.scrollTop };
  }

  /**
   * Take back the anchor's move by scrolling by its whole pixels from where
   * the sidebar is (the module doc), then choose the anchor again.
   */
  function settle() {
    if (anchor !== null && !paused() && anchor.element.isConnected && scroller.contains(anchor.element)
      && anchor.element.getClientRects().length > 0 && scroller.scrollTop === anchor.scroll) {
      const moved = contentTop(anchor.element) - anchor.top;
      const step = Math.round(moved);
      const from = scroller.scrollTop;
      if (step !== 0) {
        scroller.scrollTop = from + step;
        keptOffsets.set(scroller, scroller.scrollTop);
      }
      // What the scroll took back is read back: an engine holds an offset in
      // its own unit (Firefox's sixtieth of a pixel). A scroll stopped at the
      // sidebar's end leaves the rest where it is: a place the sidebar cannot
      // scroll to is not carried into the next move.
      const took = scroller.scrollTop - from;
      carried = Math.abs(took - step) < 0.5 ? moved - took : 0;
    }
    choose();
  }

  // A scroll the browser has reported is the sidebar's place from now on; one it has not reported yet (the page
  // scrolled in the same moment as it changed) wins over the anchor's move.
  const onScroll = () => {
    if (!scrolledToKeepPlace(scroller)) {
      // The person's scroll (or the page's, revealing a control): the place is theirs, with nothing carried.
      keptOffsets.delete(scroller);
      if (anchor !== null) anchor.top += carried;
      carried = 0;
    }
    if (anchor !== null) anchor.scroll = scroller.scrollTop;
    choose();
  };

  const onPointer = event => {
    if (event.type === 'pointerdown') keepRoom();
    if (event.pointerType !== 'mouse') return;
    const still = pointer !== null && pointer.x === event.clientX && pointer.y === event.clientY;
    pointer = { x: event.clientX, y: event.clientY };
    if (event.type === 'pointerdown') {
      keyed = false;
      choose();
    } else if (!still) {
      keyed = false;
      choose();
    }
  };
  const onKey = event => {
    if (MODIFIER_KEYS.has(event.key)) return;
    keyed = true;
    choose();
  };
  const onLeave = () => {
    pointer = null;
    choose();
  };

  const mutations = new win.MutationObserver(() => settle());
  // The root's and the body's own attributes (a class, a style, the theme) change the sidebar's layout with no
  // change of its elements. A drag's mark ending is no such change: the layout moved by intent meanwhile.
  let wasPaused = paused();
  const rootChanges = new win.MutationObserver(() => {
    const now = paused();
    if (wasPaused || now) choose();
    else settle();
    wasPaused = now;
  });

  mutations.observe(scroller, { subtree: true, childList: true, attributes: true, characterData: true });
  rootChanges.observe(doc.documentElement, { attributes: true });
  rootChanges.observe(doc.body, { attributes: true });
  win.addEventListener('resize', settle, { passive: true });
  doc.fonts?.addEventListener('loadingdone', settle);
  scroller.addEventListener('pointermove', onPointer, { passive: true });
  // A press and a key are seen before the control they reach acts on them (the capture phase).
  scroller.addEventListener('pointerdown', onPointer, { capture: true, passive: true });
  scroller.addEventListener('pointerleave', onLeave, { passive: true });
  scroller.addEventListener('scroll', onScroll, { passive: true });
  doc.addEventListener('keydown', onKey, { capture: true, passive: true });
  doc.addEventListener('focusin', choose);
  // Presses are followed from the first ask on: the page's first one is too.
  pressUnderWay(scroller);
  choose();

  return {
    destroy() {
      mutations.disconnect();
      rootChanges.disconnect();
      win.removeEventListener('resize', settle);
      doc.fonts?.removeEventListener('loadingdone', settle);
      scroller.removeEventListener('pointermove', onPointer);
      scroller.removeEventListener('pointerdown', onPointer, { capture: true });
      scroller.removeEventListener('pointerleave', onLeave);
      scroller.removeEventListener('scroll', onScroll);
      doc.removeEventListener('keydown', onKey, { capture: true });
      doc.removeEventListener('focusin', choose);
      room.remove();
    },
  };
}
