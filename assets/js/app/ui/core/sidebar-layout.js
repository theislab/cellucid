/**
 * @fileoverview The sidebar and the plot area it leaves uncovered.
 *
 * The sidebar toggle, its resize handle and the selection bar are static
 * markup, painted with the first frame. On a phone the open sidebar is a
 * full-screen sheet whose ✕ is the only way to the plot, so the toggle must
 * work from that first frame, not from the end of the first dataset load,
 * which can take seconds. `main.js` therefore wires this right after the
 * viewer exists, before any startup await, and tears it down with the
 * application.
 *
 * The sidebar publishes the part of the plot it covers; the viewer lays its
 * views out in the rest (the presented area), and the selection bar centers
 * itself in that same presented layout. What the sidebar shows stays in
 * place while what is above it changes height (`sidebar-anchor.js`), from
 * that first frame on: a dataset's opening fills the panels above the one a
 * person reaches for. The first dataset of a first visit opens it at
 * Coloring & filtering (`openAtColoring`).
 *
 * @module ui/core/sidebar-layout
 */

import { initSidebarControls } from '../modules/sidebar-controls.js';
import { initSelectBarPlacement } from '../modules/select-bar-placement.js';
import { keepSidebarInPlace } from './sidebar-anchor.js';
import { webStorage } from '../../../utils/web-storage.js';

/** Kept once this browser has opened Cellucid (the privacy model's list of `localStorage` keys). */
const OPENED_BEFORE_KEY = 'cellucid:opened-before';

/**
 * Whether this is the browser's first visit, marking it as seen. A browser
 * that keeps nothing for the site has every visit as its first.
 */
function takeFirstVisit() {
  const storage = webStorage('localStorage');
  if (storage === null) return true;
  try {
    if (storage.getItem(OPENED_BEFORE_KEY) !== null) return false;
    storage.setItem(OPENED_BEFORE_KEY, '1');
  } catch {
    // A full or refusing store keeps no mark: the next visit is a first too.
  }
  return true;
}

/**
 * Bring Coloring & filtering, the legend of the field a dataset opens
 * colored by, to the sidebar's top: on a laptop's screen it is below the
 * fold, under Session. Done once, when the first dataset of a first visit is
 * on its way: before that there is no legend, and later visits stay at the
 * top, at Session, where data is opened. A sidebar the person scrolled stays
 * where they put it. It comes before Session fills in, so the section stays
 * where it is meanwhile (`sidebar-anchor.js`).
 */
function openAtColoring(documentOwner, scroller) {
  if (scroller.scrollTop !== 0) return;
  const section = documentOwner.getElementById('coloring-filtering-section');
  if (section === null) return;
  // Its top below the find field at the sidebar's top edge, a whole pixel the
  // same in every engine: Session wholly behind the field, so the section is
  // the first element in view, the one kept in place (`sidebar-anchor.js`).
  const below = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
  scroller.scrollTop = Math.floor(section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - below);
}

/**
 * @param {object} options
 * @param {Document} options.documentOwner
 * @param {boolean} options.datasetOnItsWay - The page opens a dataset by itself (a link names it), or one was chosen already
 * @param {{
 *   setViewportLeftOcclusionRatio: (ratio: number, resting: number) => void,
 *   onPresentedLayoutChange: (listener: (layout: Object) => void) => () => void
 * }} options.viewer
 * @param {object} options.actions The page's action dispatcher (`app/actions`)
 * @returns {{destroy: () => void, describeSidebar: () => {shown: boolean, width: number},
 *   isSidebarShown: () => boolean, showSidebar: (shown: boolean) => void,
 *   setSidebarWidth: (width: number|null) => void}}
 */
export function initSidebarLayout({ documentOwner, viewer, actions, datasetOnItsWay }) {
  const byId = id => documentOwner.getElementById(id);
  const selectBarPlacement = initSelectBarPlacement({ bar: byId('select-bar') });
  const sidebarControls = initSidebarControls({
    dom: {
      el: byId('sidebar'),
      toggleBtn: byId('sidebar-toggle'),
      resizeHandle: byId('sidebar-resize-handle'),
      canvas: byId('glcanvas'),
    },
    onViewportOcclusionChange: viewer.setViewportLeftOcclusionRatio,
    actions,
  });
  const scroller = /** @type {HTMLElement} */ (byId('sidebar').querySelector('.sidebar-scroll'));
  let toOpenAtColoring = takeFirstVisit();
  const datasetChosen = () => {
    if (toOpenAtColoring) openAtColoring(documentOwner, scroller);
    toOpenAtColoring = false;
  };
  if (datasetOnItsWay) datasetChosen();
  const place = keepSidebarInPlace(scroller);
  const unsubscribeSelectBarPlacement = viewer.onPresentedLayoutChange(
    layout => selectBarPlacement.place(layout)
  );
  return {
    /** A dataset was chosen in the start's window. */
    datasetChosen,
    describeSidebar: () => sidebarControls.describe(),
    // Shown as chosen: on a phone, not whether its sheet is open (chrome, no state).
    isSidebarShown: () => sidebarControls.isShownChosen(),
    showSidebar: shown => sidebarControls.show(shown),
    setSidebarWidth: width => sidebarControls.setWidth(width),
    destroy() {
      sidebarControls.destroy();
      place.destroy();
      unsubscribeSelectBarPlacement();
      selectBarPlacement.destroy();
    },
  };
}
