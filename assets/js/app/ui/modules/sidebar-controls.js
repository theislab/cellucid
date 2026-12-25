/**
 * @fileoverview Sidebar toggle + resize wiring.
 *
 * Keeps sidebar open/close state, updates ARIA attributes, makes the hidden
 * sidebar `inert` (nothing in it is focusable or tabbable), and manages the
 * resize drag handle by updating the desktop `--sidebar-user-width` input.
 *
 * It is also the one owner of the presented area: the part of the canvas the
 * sidebar does not cover. It publishes that area as the fraction of the
 * canvas covered from the left (`onViewportOcclusionChange(ratio)`), and the
 * viewer lays every view out inside the rest. The ratio is republished on
 * every geometry change: a toggle (and again when its slide animation ends;
 * while it slides, the area stays the one beside the open sidebar), a live
 * resize drag, a window or canvas resize, and a responsive breakpoint. On
 * the phone layout the open sidebar is a full-screen sheet the user closes
 * to reach the plot, not a panel beside it, so it occludes nothing.
 *
 * Showing, hiding and resizing the sidebar are actions
 * (`layout.sidebar.show`, `layout.sidebar.width`, provided here): the toggle
 * dispatches, and a resize drag is recorded when it ends.
 *
 * The phone sheet is page chrome, not state: on the
 * phone layout the toggle, the peek bar and the H key open and close the
 * sheet and record nothing, and the sidebar shown or hidden (the `layout`
 * state, `isShownChosen`) is not the sheet. An action, an undo or a session
 * changes that choice there without touching the sheet, so Undo pressed
 * inside the sheet never closes it; the choice shows again once the window
 * is wider than the phone layout. The sheet keeps its own state the same way:
 * a phone turned on its side and back finds it open or closed as it was left
 * (closed, before it was ever opened), not open over the plot because the
 * sidebar stood beside the plot meanwhile.
 *
 * @module ui/modules/sidebar-controls
 */

import { rememberPhoneSheet } from '../core/phone-sheet-memory.js';
import { clampSidebarWidthPx, PHONE_LAYOUT_QUERY, SIDEBAR_COMPACT_QUERY } from '../../sidebar-metrics.js';
import { StyleManager } from '../../../utils/style-manager.js';
import { computeLeftOcclusionRatio } from '../../../rendering/viewport-center.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { mediaMatches, onMediaChange } from '../../../utils/media-query.js';
import { closeInfoPopoversWithin } from '../components/info-popovers.js';
import { closeMenuWithin } from '../components/menu.js';
import { createShape } from '../components/shape.js';
import { coalesceToFrame } from '../components/controls.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { writeText } from '../../utils/dom-utils.js';

/** The sidebar a reveal is waiting for, and the promise every caller gets. */
let pendingReveal = null;

/**
 * Bring something in the sidebar into view, in the one order the history
 * keeps whole: the sidebar shown first (its step, `layout.sidebar.show`),
 * then `open` (the panels and sections to open, the control to focus) once
 * it is. Every way to a control inside the sidebar from outside it takes
 * this path (Genes read for, Data mapping, `?`), so none opens a section in
 * the moment the sidebar's action starts. Resolves with what `open`
 * returns; a refused show leaves it pending (`showSidebar`).
 *
 * @template T
 * @param {Document} ownerDocument
 * @param {() => T} open
 * @returns {Promise<T>}
 */
export function revealInSidebar(ownerDocument, open) {
  return showSidebar(ownerDocument).then(() => open());
}

/**
 * Open the sidebar for a control outside it that leads to one inside it
 * (Data mapping's way to its checklist, a gene sample's way to Genes read
 * for, `?`'s way to the Keyboard shortcuts). It works from the first frame:
 * until the controls below take the phone's peek state over, that state is
 * still the root's mark (`viewport-init.js`), which is dropped so the panel
 * starts open; afterwards the toggle opens it, through the one path that
 * keeps its state, ARIA and the presented area.
 *
 * The toggle asks through an action (`layout.sidebar.show`), so the sidebar
 * opens after this returns, and until it does it is `inert`: a control in it
 * cannot take focus. The promise resolves once the sidebar is shown, and the
 * caller focuses then: a `?` pressed with the sidebar hidden would open the
 * shortcuts with focus never reaching them, and Genes read for and Data
 * mapping's focus would have the same gap. A refused action
 * leaves the sidebar hidden and the promise pending: there is nothing to
 * focus. One reveal waits at a time; a second call shares it.
 *
 * Open the sections to show (a panel, a Session section) once it resolves,
 * not before: a section opened in the same moment reaches the history (its
 * `toggle`, recorded as `layout.section.open`) while the sidebar's action is
 * starting, which keeps it as a change made outside the history.
 *
 * @param {Document} ownerDocument
 * @returns {Promise<void>}
 */
function showSidebar(ownerDocument) {
  const root = ownerDocument.documentElement;
  if (root.dataset.phoneSheet === 'peek') {
    delete root.dataset.phoneSheet;
    rememberPhoneSheet(ownerDocument.defaultView, 'open');
    return Promise.resolve();
  }
  const sidebar = ownerDocument.getElementById('sidebar');
  if (sidebar === null || !sidebar.classList.contains('hidden')) return Promise.resolve();
  if (pendingReveal?.sidebar === sidebar) return pendingReveal.shown;
  const View = ownerDocument.defaultView;
  const shown = new Promise(resolve => {
    const observer = new View.MutationObserver(() => {
      if (sidebar.classList.contains('hidden')) return;
      observer.disconnect();
      pendingReveal = null;
      resolve();
    });
    observer.observe(sidebar, { attributes: true, attributeFilter: ['class'] });
  });
  pendingReveal = { sidebar, shown };
  ownerDocument.getElementById('sidebar-toggle')?.click();
  return shown;
}

export function initSidebarControls({ dom, onViewportOcclusionChange, actions }) {
  if (dom === null || typeof dom !== 'object' || Array.isArray(dom)) {
    throw new TypeError('Sidebar controls require one DOM reference object.');
  }
  for (const method of ['dispatch', 'provide', 'recordObserved']) {
    if (typeof actions?.[method] !== 'function') {
      throw new TypeError(`Sidebar controls require the action dispatcher (${method}).`);
    }
  }
  if (typeof onViewportOcclusionChange !== 'function') {
    throw new TypeError(
      'Sidebar controls require one viewport-occlusion callback.',
    );
  }
  const {
    el: sidebar,
    toggleBtn: sidebarToggle,
    resizeHandle: sidebarResizeHandle,
    canvas,
  } = dom;
  for (const [label, element] of [
    ['sidebar', sidebar],
    ['sidebar toggle', sidebarToggle],
    ['sidebar resize handle', sidebarResizeHandle],
    ['canvas', canvas],
  ]) {
    if (!(element instanceof HTMLElement)) {
      throw new TypeError(`Sidebar controls require the ${label} HTMLElement.`);
    }
  }
  const ownerDocument = sidebar.ownerDocument;
  if (
    sidebarToggle.ownerDocument !== ownerDocument ||
    sidebarResizeHandle.ownerDocument !== ownerDocument ||
    canvas.ownerDocument !== ownerDocument
  ) {
    throw new TypeError('Sidebar controls require elements from one document.');
  }
  if (!(ownerDocument.documentElement instanceof HTMLElement)) {
    throw new TypeError('Sidebar controls require an HTML document root.');
  }
  const ownerWindow = ownerDocument.defaultView;
  if (ownerWindow === null || typeof ownerWindow.matchMedia !== 'function') {
    throw new TypeError('Sidebar controls require a window with matchMedia.');
  }
  if (typeof ResizeObserver !== 'function') {
    throw new Error('Sidebar controls require ResizeObserver support.');
  }
  if (typeof sidebar.getAnimations !== 'function') {
    throw new Error('Sidebar controls require Web Animations getAnimations().');
  }
  // Whether the window is narrow is asked when a press, a move or an action
  // decides on it, never kept: a kept media query list says the layout that
  // was until the browser's next rendering update (utils/media-query.js).
  const compact = () => mediaMatches(ownerWindow, SIDEBAR_COMPACT_QUERY);
  let destroyed = false;
  const occlusionGeometry = {
    canvasLeft: 0,
    canvasWidth: 0,
    sidebarLeft: 0,
    sidebarWidth: 0,
    sidebarVisible: false,
  };

  // The open/close slide is a CSS transform, which no ResizeObserver sees.
  // While it runs, the presented area stays the one beside the *open*
  // sidebar: on opening it shrinks at once, before the sidebar slides into
  // the space; on closing it grows only when the sidebar has finished
  // sliding away. The panes are therefore never under the moving sidebar,
  // every pane keeps the same visible area in every frame, and nothing is
  // republished per frame. One rAF poll per frame watches for the end.
  let transitionFrame = 0;
  // Whether the sidebar slides away because it was just hidden. A sidebar
  // hidden before moves too, out of sight, where the window turns from a
  // phone's width to a desktop's: it covers nothing on that way, and counted
  // as shown it would lay the panes beside a gap until it arrived.
  let slidingShut = false;
  const isSidebarTransitionRunning = () => sidebar.getAnimations().length > 0;

  // A sidebar at least as wide as the canvas is the phone sheet: it hides the
  // plot instead of sitting beside it, and the plot is used with it closed.
  const captureSidebarGeometry = () => {
    occlusionGeometry.sidebarLeft = sidebar.offsetLeft;
    occlusionGeometry.sidebarWidth = sidebar.offsetWidth;
    occlusionGeometry.sidebarVisible =
      sidebar.offsetWidth < occlusionGeometry.canvasWidth &&
      (!sidebar.classList.contains('hidden') || (slidingShut && isSidebarTransitionRunning()));
  };

  // With what the sidebar covers now goes what it covers once it stands: a
  // hidden one nothing, though its slide still counts as shown. A tab in the
  // background draws no frame, so there the slide ends when it is looked at.
  const publishOcclusionGeometry = () => {
    const ratio = computeLeftOcclusionRatio(occlusionGeometry);
    onViewportOcclusionChange(ratio, sidebar.classList.contains('hidden') ? 0 : ratio);
  };

  const publishViewportOcclusion = () => {
    if (destroyed) return;
    const canvasRect = canvas.getBoundingClientRect();
    occlusionGeometry.canvasLeft = canvasRect.left;
    occlusionGeometry.canvasWidth = canvasRect.width;
    captureSidebarGeometry();
    publishOcclusionGeometry();
    // Taken while the sidebar slides, the area beside it is published again
    // once it has stopped: sliding shut counts as shown until then.
    if (transitionFrame === 0 && isSidebarTransitionRunning()) {
      transitionFrame = ownerWindow.requestAnimationFrame(awaitSidebarTransitionEnd);
    }
  };

  const publishCachedViewportOcclusion = (sidebarWidth) => {
    if (destroyed) return;
    occlusionGeometry.sidebarWidth = sidebarWidth;
    publishOcclusionGeometry();
  };

  const awaitSidebarTransitionEnd = () => {
    transitionFrame = 0;
    if (destroyed) return;
    if (isSidebarTransitionRunning()) {
      transitionFrame = ownerWindow.requestAnimationFrame(
        awaitSidebarTransitionEnd
      );
      return;
    }
    slidingShut = false;
    publishViewportOcclusion();
  };

  const syncSidebarToggleState = () => {
    if (destroyed) return;
    const isHidden = sidebar.classList.contains('hidden');
    // A hidden sidebar is off screen: none of its controls may take focus,
    // be tabbed to, or be reached by assistive technology until it reopens.
    // The page's markup starts it inert, until this first runs.
    sidebar.inert = isHidden;
    // The layers placed beside the sidebar read its state on the root
    // (`:root[data-sidebar]`), never through `body:has(#sidebar…)`: a `:has()`
    // on the body restyles every element after any `:has()` in the page on
    // each element added anywhere (assets/css/README.md).
    ownerDocument.documentElement.dataset.sidebar = isHidden ? 'hidden' : 'shown';
    sidebarToggle.classList.toggle('sidebar-open', !isHidden);
    sidebarToggle.replaceChildren(createShape(isHidden ? 'menu' : 'cross', ownerDocument));
    sidebarToggle.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
    sidebarToggle.setAttribute('aria-label', isHidden ? 'Show sidebar' : 'Hide sidebar');
    sidebarToggle.title = isHidden ? 'Show sidebar' : 'Hide sidebar';
    ownerDocument.getElementById('phone-sheet-bar')?.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
  };

  sidebarToggle.type = 'button';
  if (sidebar.id.length === 0) {
    throw new TypeError('Sidebar controls require a non-empty sidebar id.');
  }
  sidebarToggle.setAttribute('aria-controls', sidebar.id);

  const initialWidth = sidebar.getBoundingClientRect().width;
  if (!Number.isFinite(initialWidth) || initialWidth <= 0) {
    throw new RangeError('Sidebar width must be positive before initialization.');
  }
  // The phone layout starts with the plot (`viewport-init.js` marked the root
  // before the stylesheet applied): the panel waits as the peek bar, a state
  // the sidebar's own `hidden` holds from here.
  const root = ownerDocument.documentElement;
  if (root.dataset.phoneSheet === 'peek') {
    sidebar.classList.add('hidden');
    delete root.dataset.phoneSheet;
  }
  syncSidebarToggleState();
  publishViewportOcclusion();

  const onPhone = () => mediaMatches(ownerWindow, PHONE_LAYOUT_QUERY);
  const isShown = () => !sidebar.classList.contains('hidden');
  /** Whether the phone sheet was left open; closed until it is opened. */
  let sheetOpen = onPhone() && isShown();
  // Whether this tab left the phone panel open or as the peek bar, kept for
  // the next load of the tab (session storage: never in the address).
  const rememberSheet = () => {
    if (!onPhone()) return;
    sheetOpen = isShown();
    rememberPhoneSheet(ownerWindow, sheetOpen ? 'open' : 'peek');
  };

  /** What its controls opened over the page (a list, a menu, an (i) tip) stands beside them and goes with them. */
  const closeWhatItOpened = () => {
    for (const list of /** @type {NodeListOf<HTMLElement>} */ (sidebar.querySelectorAll(':popover-open'))) list.hidePopover();
    closeMenuWithin(sidebar);
    closeInfoPopoversWithin(sidebar);
  };

  const handleSidebarToggle = () => {
    if (destroyed) return;
    slidingShut = sidebar.classList.toggle('hidden');
    if (slidingShut) closeWhatItOpened();
    rememberSheet();
    syncSidebarToggleState();
    publishViewportOcclusion();
    // The slide may start a frame after the class changes: wait for its end.
    if (transitionFrame === 0) {
      transitionFrame = ownerWindow.requestAnimationFrame(
        awaitSidebarTransitionEnd
      );
    }
  };
  /**
   * The sidebar shown or hidden as the `layout` state holds it. Beside the
   * plot it is what shows; on the phone layout the sheet opens and closes
   * apart from it, and the phone layout starts with it shown.
   */
  let shownChosen = onPhone() ? true : isShown();
  /** Show what was chosen, beside the plot; the phone sheet is left as it is. */
  const showChosen = () => {
    if (!destroyed && !onPhone() && isShown() !== shownChosen) handleSidebarToggle();
  };
  /** The window crossed the phone layout's width: each layout shows its own state. */
  const showOfLayout = () => {
    if (!onPhone()) showChosen();
    else if (!destroyed && isShown() !== sheetOpen) handleSidebarToggle();
  };
  /** Choose the sidebar shown or hidden; false when it already was. */
  const choose = shown => {
    if (destroyed || shownChosen === shown) return false;
    shownChosen = shown;
    showChosen();
    return true;
  };
  /**
   * The toggle, the phone bar and the links that reveal the sidebar: beside
   * the plot they ask through the action (a failure reaches the page's
   * unhandled-rejection report like any other); on the phone layout they
   * open or close the sheet, which is no step.
   */
  const requestShown = shown => {
    if (destroyed) return;
    if (onPhone()) {
      if (isShown() !== shown) handleSidebarToggle();
      return;
    }
    void actions.dispatch('layout.sidebar.show', { shown });
  };
  // Wider than the phone layout again, the sidebar is as it was chosen; narrower, the sheet as it was left.
  const stopPhoneLayoutWatch = onMediaChange(ownerWindow, PHONE_LAYOUT_QUERY, () => showOfLayout());
  const requestToggle = () => requestShown(!isShown());
  sidebarToggle.addEventListener('click', requestToggle);
  setControlAvailability(sidebarToggle, null);

  // The phone panel's peek bar: the dataset's name and a handle; a tap or an
  // upward swipe opens the panel.
  const phoneSheetBar = ownerDocument.getElementById('phone-sheet-bar');
  const phoneSheetName = ownerDocument.getElementById('phone-sheet-name');
  const datasetName = ownerDocument.getElementById('dataset-name');
  const openFromBar = () => {
    if (!destroyed && !isShown()) requestShown(true);
  };
  let swipeFrom = null;
  const onBarPointerDown = event => { swipeFrom = event.clientY; };
  const onBarPointerUp = event => {
    const from = swipeFrom;
    swipeFrom = null;
    if (from !== null && from - event.clientY > 24) openFromBar();
  };
  // The name lies on the bar, which may be under a press as another dataset lands: its words change in place.
  const nameBar = () => writeText(phoneSheetName, datasetName.textContent);
  const nameObserver = datasetName === null || phoneSheetName === null ? null : new MutationObserver(nameBar);
  if (phoneSheetBar !== null) {
    phoneSheetBar.addEventListener('click', openFromBar);
    phoneSheetBar.addEventListener('pointerdown', onBarPointerDown);
    phoneSheetBar.addEventListener('pointerup', onBarPointerUp);
    setControlAvailability(phoneSheetBar, null);
  }
  if (nameObserver !== null) {
    nameBar();
    nameObserver.observe(datasetName, { childList: true, characterData: true, subtree: true });
  }

  let isResizing = false;
  let startX = 0;
  let startWidth = 0;
  /** The width the person or an action chose last, or null while the stylesheet's holds. */
  let chosenWidth = null;
  let resizedWidth = null;

  const finishSidebarResize = () => {
    if (!isResizing) return;
    isResizing = false;
    sidebar.classList.remove('resizing');
    ownerDocument.body.style.cursor = '';
    ownerDocument.body.style.userSelect = '';
    ownerDocument.body.style.webkitUserSelect = '';
    // One step per drag, with the width it ended at.
    if (resizedWidth !== null && resizedWidth !== startWidth) {
      void actions.recordObserved('layout.sidebar.width', { width: resizedWidth }, {}, null, { person: true });
    }
    resizedWidth = null;
  };

  const updateSidebarWidth = (width) => {
    const clampedWidth = clampSidebarWidthPx(width);
    chosenWidth = clampedWidth;
    resizedWidth = isResizing ? clampedWidth : null;
    StyleManager.setVariable(
      ownerDocument.documentElement,
      '--sidebar-user-width',
      `${clampedWidth}px`
    );
    // The drag path reuses the last observed canvas geometry, so the camera
    // follows immediately without a layout read or per-event object.
    publishCachedViewportOcclusion(clampedWidth);
  };

  const handleSidebarResizeStart = (event) => {
    if (destroyed) return;
    if (!(event instanceof MouseEvent)) {
      throw new TypeError('Sidebar resize start requires a MouseEvent.');
    }
    // The stylesheet hides the handle on a narrow window: a press that reached
    // it is refused only when the window is narrow now.
    if (compact()) {
      event.preventDefault();
      return;
    }
    if (!Number.isFinite(sidebar.offsetWidth) || sidebar.offsetWidth <= 0) {
      throw new RangeError('Sidebar resize requires a positive current width.');
    }
    isResizing = true;
    startX = event.clientX;
    startWidth = sidebar.offsetWidth;
    sidebar.classList.add('resizing');
    ownerDocument.body.style.cursor = 'ew-resize';
    // Safari honors only the -webkit- property.
    ownerDocument.body.style.userSelect = 'none';
    ownerDocument.body.style.webkitUserSelect = 'none';
    // The press keeps its default, which takes the focus from a field typed
    // in before, so Ctrl/⌘+Z next undoes the history, not the field's text.
  };
  sidebarResizeHandle.addEventListener(
    'mousedown',
    handleSidebarResizeStart
  );

  const handleSidebarResizeMove = (event) => {
    if (destroyed) return;
    if (!isResizing) return;
    if (compact()) {
      finishSidebarResize();
      return;
    }
    updateSidebarWidth(startWidth + event.clientX - startX);
  };
  ownerDocument.addEventListener('mousemove', handleSidebarResizeMove);

  ownerDocument.addEventListener('mouseup', finishSidebarResize);
  // A window narrowed during a drag ends it, without waiting for the next move.
  const stopCompactWatch = onMediaChange(ownerWindow, SIDEBAR_COMPACT_QUERY, narrow => {
    if (!destroyed && narrow) finishSidebarResize();
  });

  // In the next frame, which draws the panes at the new layout: resolved
  // inside this delivery, the layout would move the selection bar and the
  // agents' dock there, whose sizes are watched too, and the browser raises
  // that as an error of the page ("ResizeObserver loop completed with
  // undelivered notifications"; developer doc 35).
  const publishOnceSized = coalesceToFrame(publishViewportOcclusion);
  const geometryObserver = new ResizeObserver(() => publishOnceSized());
  geometryObserver.observe(sidebar);
  geometryObserver.observe(canvas);

  const removeShowAction = actions.provide('layout.sidebar.show', ({ shown }) => (choose(shown) ? { shown } : null));
  const removeWidthAction = actions.provide('layout.sidebar.width', ({ width }) => {
    if (destroyed) return null;
    if (compact()) {
      throw new ActionRefused('On a window this narrow the sidebar takes the width the screen gives it; widen the window to set it.', {
        code: 'sidebar-width-narrow-window',
      });
    }
    const before = chosenWidth;
    updateSidebarWidth(width);
    return chosenWidth === before ? null : { width: chosenWidth };
  });

  return {
    /**
     * Whether the sidebar is shown (as chosen: on the phone layout, not
     * whether its sheet is open), and its width (the one a person or an
     * action chose, else the stylesheet's).
     */
    describe: () => ({ shown: shownChosen, width: chosenWidth ?? sidebar.offsetWidth }),
    /** Whether the sidebar is shown as the `layout` state holds it (not the phone sheet). */
    isShownChosen: () => shownChosen,
    /**
     * Show or hide the sidebar the way the action does, without a step: what
     * a restore of the `layout` state domain calls (the toggle itself
     * dispatches `layout.sidebar.show`). The phone sheet is left as it is.
     */
    show(shown) {
      choose(shown);
    },
    /** Give the sidebar a width (null: the stylesheet's), without a step: the `layout` domain's restore. */
    setWidth(width) {
      if (destroyed) return;
      if (width === null) {
        chosenWidth = null;
        StyleManager.removeVariable(ownerDocument.documentElement, '--sidebar-user-width');
        publishViewportOcclusion();
        return;
      }
      updateSidebarWidth(width);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      removeShowAction();
      removeWidthAction();
      if (transitionFrame !== 0) {
        ownerWindow.cancelAnimationFrame(transitionFrame);
        transitionFrame = 0;
      }
      finishSidebarResize();
      sidebarToggle.removeEventListener('click', requestToggle);
      if (phoneSheetBar !== null) {
        phoneSheetBar.removeEventListener('click', openFromBar);
        phoneSheetBar.removeEventListener('pointerdown', onBarPointerDown);
        phoneSheetBar.removeEventListener('pointerup', onBarPointerUp);
      }
      nameObserver?.disconnect();
      sidebarResizeHandle.removeEventListener(
        'mousedown',
        handleSidebarResizeStart
      );
      ownerDocument.removeEventListener(
        'mousemove',
        handleSidebarResizeMove
      );
      ownerDocument.removeEventListener('mouseup', finishSidebarResize);
      stopCompactWatch();
      stopPhoneLayoutWatch();
      geometryObserver.disconnect();
      publishOnceSized.cancel();
    },
  };
}
