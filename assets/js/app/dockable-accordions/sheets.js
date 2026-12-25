/**
 * @fileoverview Floating panels as bottom sheets on a phone.
 *
 * On a screen of 720 px or less a floating window has no room to float: it
 * would cover the plot or the full-screen sidebar wherever it sat, and its
 * edges are too thin for a finger. There, every panel registered as a sheet
 * (`register(details, { sheet: true })`; the analysis windows) is laid out as
 * a bottom sheet instead:
 *
 * - full width, at one of three heights — 40%, 75% or all of the screen —
 *   chosen by dragging, tapping or arrowing its 24 px grip; the strip at the
 *   top of the screen stays free, where the open panel is closed and the line
 *   for the notices stands, and while the panel's bar shows, the sheet stands
 *   on it, so the way to and from the panel is never covered;
 * - a tap on its header collapses it to the header, as anywhere else;
 * - one sheet shows at a time: the frontmost window. When there are several,
 *   a tab strip above the sheet names them all and brings one to the front.
 *   The floating root names the one that shows (`data-sheet`), so the notices
 *   stand beside it (`ui/components/phone-fill.js`).
 *
 * The layout follows the viewport live: whether it is a phone's is asked
 * whenever the sheets are laid out, and a change of it lays them out again
 * (`utils/media-query.js`; a kept list would say the width that was until the
 * browser's next rendering update). It never touches
 * a panel's own box (`--pos-*`): turning the phone or widening the window
 * gives every window back the place and size it had.
 *
 * @module dockable-accordions/sheets
 */

import { capturePointer, releasePointer } from '../ui/pointer-capture.js';
import { formatPercent } from '../../utils/format-units.js';
import { mediaMatches, onMediaChange } from '../../utils/media-query.js';
// Panels are sheets on the phone layout, the full-screen sidebar's.
import { PHONE_LAYOUT_QUERY } from '../sidebar-metrics.js';
/** Sheet heights, as a share of the screen. */
const SNAP_FRACTIONS = [0.4, 0.75, 1];
const DEFAULT_SNAP = 1;
/** Travel below this is a tap on the grip, not a drag. */
const TAP_TRAVEL_PX = 6;
const LAYER_PATTERN = /^-?(?:0|[1-9]\d*)$/;

function layerOf(frame) {
  const raw = frame.style.getPropertyValue('--z-layer').trim();
  return LAYER_PATTERN.test(raw) ? Number(raw) : 0;
}

function titleOf(details) {
  const summary = details.querySelector(':scope > summary');
  const title = summary?.querySelector('.disclosure-title')?.textContent ?? summary?.textContent;
  const text = typeof title === 'string' ? title.trim() : '';
  return text.length > 0 ? text : 'Window';
}

/**
 * How high a sheet stands at each of its heights, in px: that share of the
 * screen, or all its style leaves it (`--sheet-area`).
 */
function snapHeights(frame) {
  const area = Number.parseFloat(getComputedStyle(frame).maxHeight);
  return SNAP_FRACTIONS.map(fraction => Math.min(fraction * window.innerHeight, area));
}

function nearestSnap(frame, height) {
  const away = snapHeights(frame).map(each => Math.abs(each - height));
  return away.indexOf(Math.min(...away));
}

/** The height after `index`, round to the smallest: the next that stands higher or lower (on a low screen 75% is all of it). */
function snapAfter(frame, index) {
  const heights = snapHeights(frame);
  const order = heights.map((_, step) => (index + step + 1) % heights.length);
  return order.find(each => Math.abs(heights[each] - heights[index]) >= 1) ?? index;
}

/**
 * @param {object} deps
 * @param {HTMLElement} deps.floatingRoot
 * @param {object} deps.StyleManager
 * @param {(details: HTMLElement) => HTMLElement|null} deps.panelFrame
 * @param {(frame: HTMLElement) => void} deps.raiseToTop
 */
export function createSheetLayout({ floatingRoot, StyleManager, panelFrame, raiseToTop }) {
  /** Panels registered as sheets, in registration order. */
  const panels = new Set();
  /** Each panel's chosen height (an index into SNAP_FRACTIONS). */
  const snapByDetails = new WeakMap();
  let tabs = null;
  let scheduled = false;

  function setSnap(details, index) {
    const clamped = Math.min(Math.max(index, 0), SNAP_FRACTIONS.length - 1);
    snapByDetails.set(details, clamped);
    const frame = panelFrame(details);
    if (frame === null) return;
    const percent = Math.round(SNAP_FRACTIONS[clamped] * 100);
    // A share of the screen, or all its style leaves it (`--sheet-area`, _analysis-windows.css).
    StyleManager.setVariable(frame, '--sheet-height', `${percent}dvh`);
    const grip = frame.querySelector(':scope > .floating-sheet-grip');
    if (grip !== null) {
      grip.setAttribute('aria-valuenow', String(percent));
      grip.setAttribute('aria-valuetext', `${formatPercent(percent)} of the screen`);
    }
  }

  function snapOf(details) {
    return snapByDetails.get(details) ?? DEFAULT_SNAP;
  }

  /** Whether the next refresh puts the focus on the selected tab. */
  let focusSelectedTab = false;

  function ensureTabs() {
    if (tabs !== null) return tabs;
    tabs = document.createElement('div');
    tabs.className = 'floating-sheet-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Open windows');
    const select = (tab) => {
      const frame = [...floatingRoot.children].find(child => child.dataset?.sheetId === tab.dataset.sheetId);
      if (frame === undefined) return;
      // The strip is rebuilt (and may move to the window now in front): the
      // tab chosen from the keyboard or by a press keeps the focus there.
      focusSelectedTab = tabs.contains(document.activeElement) || document.activeElement === tab;
      raiseToTop(frame);
    };
    tabs.addEventListener('click', (event) => {
      const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
      if (tab !== null) select(tab);
    });
    // The tab pattern's keys: arrows move between tabs (and show the window),
    // Home and End go to the first and last.
    tabs.addEventListener('keydown', (event) => {
      const all = [...tabs.querySelectorAll('[role="tab"]')];
      const at = all.indexOf(event.target);
      if (at < 0) return;
      const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = all[(next + all.length) % all.length];
      target.focus();
      select(target);
    });
    return tabs;
  }

  /** Lay every sheet panel out for the current viewport. */
  function refresh() {
    scheduled = false;
    const phone = mediaMatches(window, PHONE_LAYOUT_QUERY);
    const frames = [];
    for (const details of panels) {
      const frame = panelFrame(details);
      if (frame === null) continue;
      const floating = frame.parentElement === floatingRoot
        && frame.classList.contains('accordion-floating');
      frame.classList.toggle('floating-sheet', phone && floating);
      if (!phone || !floating) {
        frame.classList.remove('sheet-active', 'has-sheet-tabs');
        continue;
      }
      frames.push({ details, frame });
    }
    frames.sort((a, b) => layerOf(a.frame) - layerOf(b.frame));
    const front = frames.at(-1) ?? null;
    for (const { frame } of frames) {
      frame.classList.toggle('sheet-active', frame === front?.frame);
      frame.classList.toggle('has-sheet-tabs', frame === front?.frame && frames.length > 1);
    }
    if (front === null) delete floatingRoot.dataset.sheet;
    else floatingRoot.dataset.sheet = front.frame.dataset.sheetId;
    if (front === null || frames.length < 2) {
      tabs?.remove();
      return;
    }
    // Tabs keep the order the windows opened in; only the selection moves.
    const tabOrder = [...frames].sort((a, b) => Number(a.frame.dataset.sheetId) - Number(b.frame.dataset.sheetId));
    const strip = ensureTabs();
    strip.replaceChildren(...tabOrder.map(({ details, frame }) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'floating-sheet-tab';
      tab.setAttribute('role', 'tab');
      tab.dataset.sheetId = frame.dataset.sheetId;
      tab.setAttribute('aria-selected', frame === front.frame ? 'true' : 'false');
      tab.tabIndex = frame === front.frame ? 0 : -1;
      tab.textContent = titleOf(details);
      return tab;
    }));
    if (strip.parentElement !== front.frame) front.frame.prepend(strip);
    if (focusSelectedTab) {
      focusSelectedTab = false;
      strip.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
    }
  }

  /** Coalesce the refreshes one change can cause into one per frame. */
  function scheduleRefresh() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(refresh);
  }

  onMediaChange(window, PHONE_LAYOUT_QUERY, () => refresh());
  // A window opening or closing changes which one is in front.
  new MutationObserver(scheduleRefresh).observe(floatingRoot, { childList: true });

  let sheetCounter = 0;

  /**
   * Make a registered panel a sheet on phones: give it its grip.
   *
   * @param {HTMLElement} details
   * @param {AbortSignal} signal - The registration's own signal.
   */
  function adopt(details, signal) {
    const frame = panelFrame(details);
    if (frame === null) throw new TypeError('A sheet panel must stand in its frame.');
    panels.add(details);
    sheetCounter += 1;
    frame.dataset.sheetId = String(sheetCounter);
    if (frame.querySelector(':scope > .floating-sheet-grip') === null) {
      const grip = document.createElement('div');
      grip.className = 'floating-sheet-grip';
      grip.setAttribute('role', 'separator');
      grip.setAttribute('aria-orientation', 'horizontal');
      grip.setAttribute('aria-label', 'Window height');
      grip.setAttribute('aria-valuemin', String(Math.round(SNAP_FRACTIONS[0] * 100)));
      grip.setAttribute('aria-valuemax', '100');
      grip.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown Home End');
      grip.tabIndex = 0;
      frame.prepend(grip);
      grip.addEventListener('keydown', (event) => {
        const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
        let next = null;
        if (step !== undefined) next = snapOf(details) + step;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = SNAP_FRACTIONS.length - 1;
        if (next === null) return;
        event.preventDefault();
        details.open = true;
        setSnap(details, next);
      }, { signal });
      // A tap steps to the next height, round to the smallest. It steps by its click, the last event of a press: a
      // sheet that moves before it lets the click of a finger fall on what is under it then, its own header (which
      // collapses it) or a control of the panel.
      let dragged = false;
      grip.addEventListener('click', () => {
        if (dragged) return;
        details.open = true;
        setSnap(details, snapAfter(frame, snapOf(details)));
      }, { signal });
      grip.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        dragged = false;
        // The press keeps its default, which focuses the grip (a separator
        // keys move too), as a window's resize handle does.
        const pointerId = event.pointerId;
        const startY = event.clientY;
        // The sheet's foot: the top of the panel's bar while it shows, else
        // the bottom of the screen. Its height is measured up from there.
        const foot = frame.getBoundingClientRect().bottom;
        let travelled = 0;
        capturePointer(grip, pointerId);
        frame.classList.add('resizing');
        const onMove = (move) => {
          if (move.pointerId !== pointerId) return;
          travelled = Math.max(travelled, Math.abs(move.clientY - startY));
          if (travelled < TAP_TRAVEL_PX) return;
          details.open = true;
          const height = Math.min(Math.max(foot - move.clientY, 0), foot);
          StyleManager.setVariable(frame, '--sheet-height', `${Math.round(height)}px`);
        };
        const onUp = (up) => {
          if (up.pointerId !== pointerId) return;
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onUp);
          releasePointer(grip, pointerId);
          frame.classList.remove('resizing');
          if (travelled < TAP_TRAVEL_PX) return;
          dragged = true;
          setSnap(details, nearestSnap(frame, foot - up.clientY));
        };
        grip.addEventListener('pointermove', onMove, { signal });
        grip.addEventListener('pointerup', onUp, { signal });
        grip.addEventListener('pointercancel', onUp, { signal });
      }, { signal });
    }
    setSnap(details, snapOf(details));
    scheduleRefresh();
  }

  /**
   * Stop laying a panel out as a sheet (it is closing or re-registering).
   *
   * @param {HTMLElement} details
   */
  function release(details) {
    panels.delete(details);
    const frame = panelFrame(details);
    if (frame !== null) {
      frame.querySelector(':scope > .floating-sheet-grip')?.remove();
      if (tabs?.parentElement === frame) tabs.remove();
      frame.classList.remove('floating-sheet', 'sheet-active', 'has-sheet-tabs');
      StyleManager.removeVariable(frame, '--sheet-height');
    }
    scheduleRefresh();
  }

  return { adopt, release, refresh };
}
