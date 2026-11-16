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
 * - else the first element in view.
 * The anchor is chosen at once on a key press, before the key acts on the
 * focused control. A move of the mouse that does not change where it is
 * (the browser makes one up after a scroll or a layout) is not a move.
 * The anchor is never inside a scroll box of its own or a sticky or fixed
 * element (its place there moves with that box's scroll, not with the
 * sidebar's content): that box itself, or what holds it, stands for it.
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
 * what is under it down.
 *
 * Paused while a panel is dragged or the sidebar's edge is resized
 * (`body.dock-dragging`, `body.dock-resizing`): the layout moves under the
 * pointer by intent then.
 *
 * @module ui/core/sidebar-anchor
 */

/** The marks of a drag that moves the layout on purpose (`dockable-accordions.js`). */
const DRAGGING = ['dock-dragging', 'dock-resizing'];

/** The keys held with a click (a modified click), not pressed to act on the focused control. */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta']);

/** The overflow of a box a person scrolls: what is in it moves with its own scroll. */
const SCROLLS = new Set(['auto', 'scroll']);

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
  /** @type {{element: Element, top: number, scroll: number}|null} */
  let anchor = null;
  let frame = 0;

  /** An element's top in the sidebar's content: its place whatever the scroll. */
  const contentTop = element => element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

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

  /** The element in view nearest the sidebar's top edge, under its middle. */
  function firstInView() {
    const box = scroller.getBoundingClientRect();
    const x = box.left + box.width / 2;
    for (let y = box.top + 1; y < Math.min(box.bottom, box.top + FIRST_IN_VIEW_REACH); y += FIRST_IN_VIEW_STEP) {
      const element = standIn(doc.elementFromPoint(x, y));
      if (element !== null) return element;
    }
    return null;
  }

  const inView = element => {
    const box = element.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    return box.height > 0 && box.bottom > view.top && box.top < view.bottom;
  };

  /** The anchor for the input in use (module doc). */
  function choose() {
    let focused = standIn(doc.activeElement);
    if (focused !== null && !inView(focused)) focused = null;
    let element = keyed ? focused : null;
    if (element === null && pointer !== null) element = standIn(doc.elementFromPoint(pointer.x, pointer.y));
    if (element === null) element = focused ?? firstInView();
    anchor = element === null ? null : { element, top: contentTop(element), scroll: scroller.scrollTop };
  }

  /** Take back the anchor's move, then choose the anchor again. */
  function settle() {
    if (anchor !== null && !paused() && anchor.element.isConnected && scroller.contains(anchor.element)
      && anchor.element.getClientRects().length > 0 && scroller.scrollTop === anchor.scroll) {
      const moved = contentTop(anchor.element) - anchor.top;
      if (moved !== 0) scroller.scrollTop += moved;
    }
    choose();
  }

  /**
   * Choose the anchor again at the next frame: the mouse moved, the focus moved, or the sidebar scrolled. Its
   * place in the content holds meanwhile, the hit test waits for the frame, and a change meanwhile is still taken
   * back from it.
   */
  const chooseSoon = () => {
    if (frame === 0) frame = win.requestAnimationFrame(() => { frame = 0; choose(); });
  };
  // A scroll the browser has reported is the sidebar's place from now on; one it has not reported yet (the page
  // scrolled in the same moment as it changed) wins over the anchor's move.
  const onScroll = () => {
    if (anchor !== null) anchor.scroll = scroller.scrollTop;
    chooseSoon();
  };

  const onPointer = event => {
    if (event.pointerType !== 'mouse') return;
    const still = pointer !== null && pointer.x === event.clientX && pointer.y === event.clientY;
    pointer = { x: event.clientX, y: event.clientY };
    if (event.type === 'pointerdown') {
      keyed = false;
      choose();
    } else if (!still) {
      keyed = false;
      chooseSoon();
    }
  };
  const onKey = event => {
    if (MODIFIER_KEYS.has(event.key)) return;
    keyed = true;
    choose();
  };
  const onLeave = () => {
    pointer = null;
    chooseSoon();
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
  doc.addEventListener('focusin', chooseSoon);
  choose();

  return {
    destroy() {
      mutations.disconnect();
      rootChanges.disconnect();
      win.removeEventListener('resize', settle);
      doc.fonts?.removeEventListener('loadingdone', settle);
      if (frame !== 0) win.cancelAnimationFrame(frame);
      scroller.removeEventListener('pointermove', onPointer);
      scroller.removeEventListener('pointerdown', onPointer, { capture: true });
      scroller.removeEventListener('pointerleave', onLeave);
      scroller.removeEventListener('scroll', onScroll);
      doc.removeEventListener('keydown', onKey, { capture: true });
      doc.removeEventListener('focusin', chooseSoon);
    },
  };
}
