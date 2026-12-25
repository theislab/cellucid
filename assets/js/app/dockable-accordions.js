// Dockable accordions: drag a section header to tear it off into a floating window.
// REDESIGN v2: Drag ghost pattern for zero-lag dragging.

import { clampFloatingPosition, clearOfOpenHeaders } from './dockable-accordions/geometry.js';
import { StyleManager } from '../utils/style-manager.js';
import { isFiniteNumber } from './utils/number-utils.js';
import { createAccordionInteractions } from './dockable-accordions/interactions.js';
import { createSheetLayout } from './dockable-accordions/sheets.js';
import { canTakeFocus, dialogOpener } from './ui/components/app-dialog.js';
import { LIST_KEYS } from './ui/components/list-keys.js';
import { returnFocus } from './ui/core/kept-focus.js';
import { announceKeyboardMove } from './ui/keyboard-move.js';
import { cancel } from '../utils/abort.js';
import { ActionRefused } from './actions/dispatcher.js';
import { quoteName } from './actions/targets/names.js';
import { createShape } from './ui/components/shape.js';
import { sectionStepName } from './state-serializer/ui-controls.js';
import { writeText } from './utils/dom-utils.js';

const DRAG_THRESHOLD_PX = 6;
const DETACH_DISTANCE_PX = 30;     // Distance from sidebar right edge to detach
const DOCK_HIT_PADDING_PX = 20;
const FLOAT_MIN_WIDTH_PX = 220;

/**
 * The layer a floating panel takes when there is nothing above it.
 *
 * `--z-layer` is read back off the panels themselves rather than tracked in a
 * counter here. A counter is a private copy of "what is currently on top", and
 * the DOM is the thing that actually holds that: a restore floats panels
 * through this module but a counter that only counts this module's own
 * calls would believe, after a session restore (which writes `--z-layer`
 * itself), that the stack was empty. Every panel torn off after that would
 * get a layer below the restored ones and could never be clicked to the
 * front again, because clicking raises it by one from the same stale base.
 */
const FLOAT_BASE_LAYER = 90;

/** `--z-layer` carries a bare integer; anything else is not a layer. */
const LAYER_PATTERN = /^-?(?:0|[1-9]\d*)$/;

/**
 * The layer this element currently declares, or `null` when it declares none.
 *
 * Read from the inline declaration `StyleManager.setLayer()` writes rather than
 * from the computed style, so raising a panel costs no style resolution.
 *
 * @param {Element} element
 * @returns {number|null}
 */
function readLayer(element) {
  const raw = element?.style?.getPropertyValue?.('--z-layer');
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!LAYER_PATTERN.test(trimmed)) return null;
  const layer = Number(trimmed);
  return Number.isSafeInteger(layer) ? layer : null;
}

/**
 * The frame a panel stands in.
 *
 * A `<summary>` is itself the disclosure button, so the window controls a panel
 * carries in its header (undock, dock, copy, close) cannot live inside it: a
 * button nested in a button is announced badly, and its clicks and keys reach
 * the toggle as well. They cannot live elsewhere in the `<details>` either,
 * because a closed `<details>` renders nothing but its summary — and a closed
 * panel still has to be undockable, a closed floating panel still dockable.
 *
 * So every panel is a frame: an `.accordion-panel` holding an
 * `.accordion-panel-actions` bar and the `<details>`, with the bar laid over
 * the right end of the summary row (`css/components/_accordion.css`). The frame
 * is the unit that floats — it carries `accordion-floating`, the `--pos-*` box
 * and `--z-layer`, and it is what moves between the sidebar and the floating
 * root. The `<details>` keeps the panel's identity (its id), its open state and
 * its card.
 *
 * The frame is read off the DOM rather than remembered, so nothing here can
 * disagree with what the page shows.
 *
 * @param {HTMLElement} details
 * @returns {HTMLElement|null}
 */
function panelFrame(details) {
  const frame = details?.parentElement ?? null;
  return frame !== null && frame.classList.contains('accordion-panel')
    ? frame
    : null;
}

/**
 * The header action bar of a frame.
 *
 * @param {HTMLElement} frame
 * @returns {HTMLElement|null}
 */
function panelActions(frame) {
  return frame.querySelector(':scope > .accordion-panel-actions');
}

/**
 * Whether this panel is floating.
 *
 * The frame's class is the owner. The stylesheet keys the entire floating
 * presentation off it, and the `layout` state domain reads it as the truth
 * about what is in the floating root (`app/state/domains/layout.js`). A
 * `state.isFloating` field beside it would be a second copy of the same fact:
 * `unregister()` could drop the record while the class stayed on the element,
 * leaving a panel that is visibly floating and that `dock()` refuses to bring
 * back, because the copy it consulted had been replaced with a default.
 *
 * @param {HTMLElement} details
 * @returns {boolean}
 */
function isFloating(details) {
  return panelFrame(details)?.classList.contains('accordion-floating') === true;
}

/**
 * Run the frame's own keyframe animation that `className` names, and drop the
 * class once that animation is over.
 *
 * `animationend` bubbles, and the card inside the frame runs a shadow
 * animation of its own, so only an event whose target is the frame itself
 * ends it (a `{ once: true }` listener would take whichever event came first, a
 * descendant's included). A canceled animation
 * ends it as well, so the class never outlives the motion it stands for.
 *
 * @param {HTMLElement} frame
 * @param {string} className
 */
function playFrameAnimation(frame, className) {
  frame.classList.add(className);
  const finish = event => {
    if (event.target !== frame) return;
    frame.classList.remove(className);
    frame.removeEventListener('animationend', finish);
    frame.removeEventListener('animationcancel', finish);
  };
  frame.addEventListener('animationend', finish);
  frame.addEventListener('animationcancel', finish);
}

/**
 * Stand a panel in its frame, building the frame the first time.
 *
 * The frame takes the panel's place in the DOM, so a docked panel keeps its
 * position in the sidebar and a window built into the floating root stays
 * there.
 *
 * @param {HTMLElement} details
 * @returns {HTMLElement}
 */
function ensurePanelFrame(details) {
  const existing = panelFrame(details);
  if (existing !== null) {
    if (panelActions(existing) === null) {
      throw new TypeError('Accordion panel frame is missing its header action bar.');
    }
    return existing;
  }
  const parent = details.parentElement;
  if (parent === null) {
    throw new TypeError('An accordion panel must be in the document to be framed.');
  }
  const frame = document.createElement('div');
  frame.className = 'accordion-panel';
  const actions = document.createElement('div');
  actions.className = 'accordion-panel-actions';
  parent.insertBefore(frame, details);
  // The bar comes first so its controls are reached by Tab before the panel's
  // own contents, which can be long; each control names its panel.
  frame.appendChild(actions);
  frame.appendChild(details);
  return frame;
}

/**
 * How far a floating window takes touches past its frame: the outer part of
 * its resize handles (`--handle-outside`, _accordion.css; larger on a touch
 * screen). 0 for a frame without handles.
 *
 * @param {HTMLElement} frame
 * @returns {number}
 */
function handleReach(frame) {
  const handle = frame.querySelector(':scope > .accordion-resize-handle');
  if (handle === null) return 0;
  const reach = Number.parseFloat(getComputedStyle(handle).getPropertyValue('--handle-outside'));
  return Number.isFinite(reach) ? reach : 0;
}

function ensureFloatingRoot() {
  let root = document.getElementById('floating-panels-root');
  if (root) return root;

  root = document.createElement('div');
  root.id = 'floating-panels-root';
  document.body.appendChild(root);
  return root;
}

/**
 * @param {{sidebar: HTMLElement, actions: ReturnType<typeof import('./actions/dispatcher.js').createActionDispatcher>}} options
 *   `actions`: the dispatcher the sidebar sections' float, dock and place
 *   actions are provided on (`app/actions/definitions/layout.js`); their
 *   buttons dispatch them, and a drag or resize is recorded when it ends.
 */
export function initDockableAccordions({ sidebar, actions } = {}) {
  if (!sidebar) {
    console.warn('[DockableAccordions] Missing sidebar element; skipping.');
    return { dock: () => {}, undock: () => {} };
  }
  for (const method of ['dispatch', 'provide', 'recordObserved']) {
    if (typeof actions?.[method] !== 'function') {
      throw new TypeError(`Dockable panels need the action dispatcher (${method}).`);
    }
  }

  const floatingRoot = ensureFloatingRoot();
  const stateByDetails = new Map();
  // The bar a phone's closed panel waits as at the foot of the screen
  // (index.html, layouts/_responsive.css): the one way back to the panel.
  const phoneBar = document.getElementById('phone-sheet-bar');
  // The sidebar's toggle (index.html): the way to close or open the panel.
  const sidebarToggle = document.getElementById('sidebar-toggle');
  // Where the agents' chat stands (index.html, agent/dock.js).
  const chatDock = document.getElementById('agent-dock');

  /**
   * The area a floating window is placed, dragged, resized and kept in: the
   * window, less what is docked in it: the panel's bar while it shows (a
   * phone with its panel closed), the strip of the sidebar's toggle while it
   * shows, and the open chat, as a column on the right or, on a narrower
   * window, along the bottom (there never more than half the height: a chat
   * as tall as a short window would leave the windows none). No window is put
   * over them, so none is ever covered; a phone's window sheets stand on the
   * bar (`--phone-bar-space`) and leave the strip at the top of the screen
   * (`--phone-strip`), and its chat is reached with them closed; a
   * floated panel as tall as the screen would otherwise cover the open
   * panel's close button.
   *
   * Its height is the visible one: the visual viewport while the page is not
   * zoomed (a phone's on-screen keyboard shortens it, not the window, and a
   * window behind the keyboard could not be reached), else the window's.
   *
   * @returns {{viewportWidth: number, viewportHeight: number, viewportTop: number}}
   */
  function floatingArea() {
    let viewportWidth = window.innerWidth;
    let viewportHeight = window.innerHeight;
    let viewportTop = 0;
    const visual = window.visualViewport ?? null;
    if (visual !== null && Math.abs(visual.scale - 1) < 0.001) {
      viewportTop = Math.max(0, visual.offsetTop);
      viewportHeight = Math.min(viewportHeight, visual.offsetTop + visual.height);
    }
    const onPhone = phoneBar !== null && phoneBar.getClientRects().length > 0;
    if (onPhone) viewportHeight = Math.min(viewportHeight, phoneBar.getBoundingClientRect().top);
    if (sidebarToggle !== null && sidebarToggle.getClientRects().length > 0) {
      viewportTop = Math.max(viewportTop, Math.min(viewportHeight, sidebarToggle.getBoundingClientRect().bottom));
    }
    if (chatDock?.dataset.chatOpen === 'true' && chatDock.getClientRects().length > 0) {
      const { left, top } = chatDock.getBoundingClientRect();
      if (chatDock.dataset.layout === 'side') viewportWidth = Math.min(viewportWidth, left);
      else if (!onPhone) viewportHeight = Math.max((viewportTop + viewportHeight) / 2, Math.min(viewportHeight, top));
    }
    return { viewportWidth, viewportHeight, viewportTop };
  }

  /**
   * The area's width and height for the windows' CSS caps (`_accordion.css`),
   * the one measure the clamp places them by. A cap of the viewport's height
   * less the margins would let a window placed under the sidebar's toggle run
   * past the screen's foot by the toggle's height once it shrank; and a cap of
   * `100dvh` less the area's edges would take the screen's height from the
   * stylesheet and the edges from here, two measures that part on a phone (its
   * keyboard).
   */
  function publishFloatingArea({ viewportWidth, viewportHeight, viewportTop }) {
    StyleManager.setVariable(floatingRoot, '--floating-area-width', `${viewportWidth}px`);
    StyleManager.setVariable(floatingRoot, '--floating-area-height', `${Math.max(0, viewportHeight - viewportTop)}px`);
  }
  // The phone layout of the panels registered as sheets; built with the
  // first of them, so a page without any never watches the viewport for it.
  let sheets = null;

  // ═══════════════════════════════════════════════════════════════════════════
  // State management
  // ═══════════════════════════════════════════════════════════════════════════

  function getState(details) {
    let state = stateByDetails.get(details);
    if (state) return state;
    state = {
      dockPlaceholder: null,
      dockable: true,
      controller: null,
      widthConstraints: null,
      minHeight: 0,
      suppressNextClick: false,
      baseFloatSize: null,
      floatLeft: 0,
      floatTop: 0,
      // The box a maximized panel goes back to; null when not maximized.
      restoreRect: null,
      readoutTimer: null,
      // The caller's observer of a size the user chose (resize, fit, maximize).
      onGeometryChange: null,
      // The caller's recorder of a box the user ended a gesture in (a window
      // that is not a sidebar section: an analysis window).
      onPlaced: null,
      // Whether the panel becomes a bottom sheet on a phone.
      sheet: false,
      // Where the focus goes back to when a window closes with it (`openersOf`).
      openers: [],
    };
    stateByDetails.set(details, state);
    return state;
  }

  /**
   * The highest layer any *other* floating frame declares.
   *
   * Analysis windows share the floating root with torn-off sidebar panels, so
   * they share one stack; asking the root is what keeps both kinds ordered
   * against each other.
   *
   * @param {Element} exclude
   * @returns {number}
   */
  function highestLayerBelow(exclude) {
    let highest = FLOAT_BASE_LAYER;
    for (const child of floatingRoot.children) {
      if (child === exclude) continue;
      const layer = readLayer(child);
      if (layer !== null && layer > highest) highest = layer;
    }
    return highest;
  }

  /**
   * Put this panel's frame above every other floating frame.
   *
   * A panel that is already above all of them is left untouched, so repeatedly
   * clicking inside the front window writes nothing and the layer numbers stay
   * bounded by the number of panels instead of by the number of clicks.
   *
   * @param {HTMLElement} frame
   */
  function raiseToTop(frame) {
    const highest = highestLayerBelow(frame);
    const current = readLayer(frame);
    if (current !== null && current > highest) return;
    StyleManager.setLayer(frame, highest + 1);
    sheets?.refresh();
  }

  /**
   * What the person opened a window with (`control`, the one that has the
   * focus), then what opened the window or the dialog that control stands in
   * (Copy in the header of another window, Add to figure under an expanded
   * plot), which is still there when that one has closed too.
   *
   * @param {Element|null} [control]
   * @returns {Element[]}
   */
  function openersOf(control = document.activeElement) {
    if (control === null || control === document.body) return [];
    const dialog = control.closest('dialog[open]');
    if (dialog !== null) return [control, ...openersOf(dialogOpener(dialog))];
    const holder = control.closest('.accordion-floating')?.querySelector(':scope > details.accordion-section');
    return [control, ...(stateByDetails.get(holder)?.openers ?? [])];
  }

  function panelTitle(summary) {
    const title = summary.textContent?.trim();
    return title && title.length > 0 ? title : 'Panel';
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Undock / dock buttons
  //
  // Both directions are buttons, tearing a panel off as well as putting it
  // back: that makes the feature reachable by keyboard, by touch, and by
  // anyone who never discovers that a header can be dragged.
  //
  // A panel is either docked or floating, so its current state already names
  // the only place it can go: this is the degenerate case of the shared
  // "pick up, aim, drop" grammar (see `ui/keyboard-move.js`) where there is one
  // destination and the control commits on activation.
  //
  // Both buttons live in the frame's header action bar, beside the summary
  // rather than inside it (see `panelFrame`). Which one shows is the
  // stylesheet's call, keyed off the frame's `accordion-floating` class.
  // ═══════════════════════════════════════════════════════════════════════════

  function ensurePanelButton(actions, selector, className, shape, label, signal, onActivate) {
    const existing = actions.querySelector(selector);
    if (existing) return existing;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.append(createShape(shape));
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.addEventListener('click', () => onActivate(), { signal });
    actions.appendChild(btn);
    return btn;
  }

  function removePanelWindowButtons(actions) {
    actions.querySelector('.accordion-dock-btn')?.remove();
    actions.querySelector('.accordion-undock-btn')?.remove();
  }

  function syncPanelWindowButtons(summary, details, actions) {
    const state = getState(details);
    if (!state.dockable) {
      removePanelWindowButtons(actions);
      return;
    }

    // `.accordion-copy-btn` is this app's existing "show this panel as its own
    // floating window" control — the analysis accordions already use it for
    // exactly that, and it carries the same mark. `.accordion-undock-btn` is
    // the behavioral hook.
    const signal = state.controller?.signal;
    const title = panelTitle(summary);
    ensurePanelButton(
      actions,
      '.accordion-undock-btn',
      'accordion-copy-btn accordion-undock-btn',
      'squares',
      `Undock ${title} panel into a floating window`,
      signal,
      () => undockFromButton(details)
    );
    ensurePanelButton(
      actions,
      '.accordion-dock-btn',
      'accordion-dock-btn',
      'undo',
      `Dock ${title} panel back into sidebar`,
      signal,
      () => dockFromButton(details)
    );
  }

  /** A button's action, dispatched; a refusal or failure is said, never thrown into the click. */
  function dispatchFromButton(type, params) {
    actions.dispatch(type, params).catch(error => {
      console.error(`[DockableAccordions] ${type} failed:`, error);
    });
  }

  function undockFromButton(details) {
    if (isFloating(details) || !getState(details).dockable) return;
    dispatchFromButton('layout.panel.float', { panel: details.id });
  }

  function dockFromButton(details) {
    if (!isFloating(details) || !getState(details).dockable) return;
    dispatchFromButton('layout.panel.dock', { panel: details.id });
  }

  /**
   * Float a section beside the sidebar, clear of the windows already open
   * (the undock button's place).
   */
  function undockBesideSidebar(details) {
    const frame = panelFrame(details);
    const rect = frame.getBoundingClientRect();
    const sidebarRect = sidebar.getBoundingClientRect();
    undock(details, sidebarRect.right + 24, rect.top, { besideOpenWindows: true });
  }

  /**
   * After a person floated or docked a section with its button: the control
   * that was activated is hidden now, so focus moves to the one that
   * reverses it, in the same bar, and the move is announced.
   */
  function followMoveWithFocus(details) {
    const frame = panelFrame(details);
    const title = panelTitle(details.querySelector(':scope > summary'));
    if (isFloating(details)) {
      panelActions(frame)?.querySelector('.accordion-dock-btn')?.focus();
      announceKeyboardMove(
        document,
        `${title} is now a floating window. `
        + 'Use the dock button in its header to put it back in the sidebar.'
      );
    } else {
      panelActions(frame)?.querySelector('.accordion-undock-btn')?.focus();
      announceKeyboardMove(document, `${title} is docked in the sidebar again.`);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Dock all
  //
  // With its sections undocked the sidebar stays a column holding the logo and
  // the footer, and the way back would be each window's own dock button,
  // wherever the window stands. While any section floats, the sidebar
  // shows one control where its sections begin — the place the emptied column
  // shows — that docks every one of them (`layout.panel.dock-all`: one step,
  // through `dock`, the path each window's Dock button takes). It is hidden
  // when nothing floats.
  // ═══════════════════════════════════════════════════════════════════════════

  let dockAllButton = null;

  function ensureDockAllButton() {
    if (dockAllButton !== null) return dockAllButton;
    const accordion = sidebar.querySelector('.accordion');
    const parent = accordion?.parentElement ?? null;
    if (parent === null) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'dock-all-panels-btn';
    button.className = 'btn btn-compact sidebar-dock-all';
    button.hidden = true;
    button.addEventListener('click', () => dispatchFromButton('layout.panel.dock-all', {}));
    parent.insertBefore(button, accordion);
    dockAllButton = button;
    return button;
  }

  /** The control shows while a section floats and names how many do. */
  function syncDockAll() {
    const button = ensureDockAllButton();
    if (button === null) return;
    const floating = sidebarSections().filter(isFloating);
    button.hidden = floating.length === 0;
    if (floating.length === 0) return;
    const text = floating.length === 1
      ? `Dock ${sectionTitle(floating[0])}`
      : `Dock all ${floating.length} panels`;
    writeText(button, text);
    button.title = `${text} back into the sidebar`;
    button.setAttribute('aria-label', `${text} back into the sidebar`);
  }

  /**
   * After a person docked every section: the control they used is hidden
   * now, so focus moves to the first of them in the sidebar (its undock
   * button), and the move is announced.
   */
  function followDockAllWithFocus(docked) {
    const first = sidebarSections().find(details => docked.includes(details));
    const frame = first === undefined ? null : panelFrame(first);
    if (frame !== null) panelActions(frame)?.querySelector('.accordion-undock-btn')?.focus();
    announceKeyboardMove(
      document,
      docked.length === 1
        ? `${sectionTitle(docked[0])} is docked in the sidebar again.`
        : `${docked.length} panels are docked in the sidebar again.`
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Undock - runs ONCE on drop, not during drag
  // ═══════════════════════════════════════════════════════════════════════════

  function applyFloatingLayout(details, targetLeft, targetTop, options = {}) {
    // `besideOpenWindows`: a window the user opens now (not one restored to a
    // saved place) keeps clear of the sidebar where the viewport allows and
    // never covers the header of a window already open.
    const { preferredSize = null, constraints = null, besideOpenWindows = false } = options;
    const state = getState(details);
    if (isFloating(details)) return;
    if (besideOpenWindows) state.openers = openersOf();
    const frame = panelFrame(details);
    if (frame === null) {
      throw new TypeError('Only a registered accordion panel can float.');
    }

    // Where the panel sits right now is what says whether it has a slot to go
    // back to: a docked accordion is a child of the sidebar, and a window built
    // straight into the floating root never had one. Reading that instead of
    // being told it by the caller is what lets a session-restored panel dock
    // back into the position it was torn from: the restore path floats a
    // panel that is standing in the sidebar, and passing "no placeholder"
    // because that path happens to share an entry point with analysis windows
    // would drop the panel at the end of the sidebar the first time it was docked.
    const dockHome = frame.parentElement;
    const hasDockHome = dockHome !== null && dockHome !== floatingRoot;

    // Measuring forces a layout, and both callers that matter — a session
    // restore and an analysis window — already know the geometry they want. So
    // the panel is measured only for the questions its own measurements answer.
    let measuredRect = null;
    const measure = () => {
      if (measuredRect === null) measuredRect = frame.getBoundingClientRect();
      return measuredRect;
    };
    const summary = details.querySelector(':scope > summary');
    const content = details.querySelector('.accordion-content');

    // Viewport constraints
    const { viewportWidth, viewportHeight, viewportTop } = floatingArea();
    publishFloatingArea({ viewportHeight, viewportTop });
    // The limits are the content's and the viewport's: no panel is held
    // narrower or shorter than it has to be. The least height is the header
    // and the content's first row.
    const headerHeight = summary ? summary.offsetHeight : 40;
    const contentScrollHeight = content ? content.scrollHeight : 0;
    const firstRowHeight = interactions.firstControlHeight(details);
    const minWidth = isFiniteNumber(constraints?.minWidth) ? constraints.minWidth : FLOAT_MIN_WIDTH_PX;
    const minHeight = Math.max(
      isFiniteNumber(constraints?.minHeight) ? constraints.minHeight : 0,
      headerHeight + firstRowHeight + 2
    );

    const viewportMaxWidth = Math.max(minWidth, viewportWidth - 16);
    const viewportMaxHeight = Math.max(minHeight, viewportHeight - viewportTop - 16);

    const requestedWidth = isFiniteNumber(preferredSize?.width)
      ? preferredSize.width
      : measure().width;
    const naturalHeight = headerHeight + contentScrollHeight + 24;
    const requestedHeight = isFiniteNumber(preferredSize?.height) ? preferredSize.height : naturalHeight;

    // A new window goes beside a visible sidebar, narrowed (never below its
    // minimum) when the viewport leaves less room than it asked for.
    const sidebarRight = besideOpenWindows && !sidebar.classList.contains('hidden')
      ? sidebar.getBoundingClientRect().right
      : 0;
    const roomBesideSidebar = viewportWidth - sidebarRight - 16;
    const widthLimit = roomBesideSidebar >= minWidth
      ? Math.min(viewportMaxWidth, roomBesideSidebar)
      : viewportMaxWidth;

    // Calculate panel dimensions
    const initialWidth = Math.min(Math.max(minWidth, requestedWidth), widthLimit);
    let initialHeight = Math.min(Math.max(minHeight, requestedHeight), viewportMaxHeight);

    // Clamp position through the one owner, so tearing off, dragging and a
    // viewport resize cannot disagree about where a panel may sit.
    const placement = {
      left: besideOpenWindows && roomBesideSidebar >= minWidth
        ? Math.max(targetLeft, sidebarRight + 8)
        : targetLeft,
      top: targetTop,
      width: initialWidth,
      height: initialHeight,
      viewportWidth,
      viewportHeight,
      viewportTop
    };
    let clampedLeft;
    let clampedTop;
    if (besideOpenWindows) {
      const placed = clearOfOpenHeaders({
        ...placement,
        minHeight,
        headers: [...floatingRoot.querySelectorAll(
          ':scope > .accordion-floating > .accordion-section > summary'
        )].map(header => header.getBoundingClientRect()),
        step: Math.max(headerHeight, 24),
        reach: handleReach(frame)
      });
      clampedLeft = placed.x;
      clampedTop = placed.y;
      initialHeight = placed.height;
    } else {
      ({ x: clampedLeft, y: clampedTop } = clampFloatingPosition(placement));
    }
    // Store position
    state.floatLeft = clampedLeft;
    state.floatTop = clampedTop;

    // Setup placeholder (panels that have a docked slot to hold open)
    if (hasDockHome) {
      if (!state.dockPlaceholder) {
        state.dockPlaceholder = document.createElement('div');
        state.dockPlaceholder.className = 'accordion-dock-placeholder';
      }
      state.dockPlaceholder.style.height = `${measure().height}px`;
      state.dockPlaceholder.hidden = false;
      dockHome.insertBefore(state.dockPlaceholder, frame);
    } else {
      state.dockPlaceholder?.remove();
      state.dockPlaceholder = null;
    }

    // Apply floating styles
    frame.classList.add('accordion-floating');
    StyleManager.setVariable(frame, '--floating-header-height', `${headerHeight}px`);
    StyleManager.setPosition(frame, {
      x: clampedLeft,
      y: clampedTop,
      width: Math.round(initialWidth),
      height: Math.round(initialHeight),
    });
    raiseToTop(frame);

    // Move to floating root
    floatingRoot.appendChild(frame);
    details.open = true;

    state.baseFloatSize = { width: initialWidth, height: initialHeight };
    state.widthConstraints = { min: minWidth };
    state.minHeight = isFiniteNumber(constraints?.minHeight) ? constraints.minHeight : 0;
    state.restoreRect = null;
    interactions.syncMaximized(details);

    // Trigger lift animation
    playFrameAnimation(frame, 'floating-enter');

    interactions.syncResizeHandles(details, {
      left: clampedLeft,
      top: clampedTop,
      width: Math.round(initialWidth),
      height: Math.round(initialHeight)
    });
    sheets?.refresh();
    syncDockAll();

    if (hasDockHome) {
      // Hide placeholder after layout settles
      requestAnimationFrame(() => {
        if (state.dockPlaceholder) {
          state.dockPlaceholder.hidden = true;
          state.dockPlaceholder.style.height = '';
        }
      });
    }
  }

  function undock(details, targetLeft, targetTop, options = {}) {
    if (isFloating(details)) return;
    if (!getState(details).dockable) return;
    applyFloatingLayout(details, targetLeft, targetTop, options);
  }

  function floatPanel(details, targetLeft, targetTop, options = {}) {
    if (isFloating(details)) return;
    applyFloatingLayout(details, targetLeft, targetTop, options);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Dock - return floating panel to sidebar
  // ═══════════════════════════════════════════════════════════════════════════

  function dock(details) {
    if (!isFloating(details)) return;
    const state = getState(details);
    if (!state.dockable) return;

    state.restoreRect = null;
    interactions.syncMaximized(details);

    // The placeholder *is* the slot: it is the only thing that knows where in
    // the sidebar this panel belongs, so it is asked directly rather than
    // through a remembered parent reference that could outlive it.
    const placeholder = state.dockPlaceholder;
    const parent = placeholder?.parentElement ?? null;
    const accordion = parent?.closest?.('.accordion') || sidebar.querySelector('.accordion');

    const frame = panelFrame(details);
    const targetParent = parent || accordion || sidebar;
    if (targetParent) {
      const beforeNode = placeholder?.parentElement === targetParent ? placeholder : null;
      if (beforeNode) targetParent.insertBefore(frame, beforeNode);
      else targetParent.appendChild(frame);
    }

    placeholder?.remove();
    state.dockPlaceholder = null;

    frame.classList.remove('accordion-floating', 'dragging');
    StyleManager.clearPosition(frame);
    StyleManager.removeVariable(frame, '--z-layer');
    StyleManager.removeVariable(frame, '--floating-header-height');

    // Trigger settle animation
    playFrameAnimation(frame, 'dock-settle');
    syncDockAll();
  }

  const interactions = createAccordionInteractions({
    sidebar,
    StyleManager,
    getState,
    panelFrame,
    isFloating,
    raiseToTop,
    undock,
    dock,
    floatingArea,
    placed: (details, kind) => placedByGesture(details, kind),
    constants: {
      DRAG_THRESHOLD_PX,
      DETACH_DISTANCE_PX,
      DOCK_HIT_PADDING_PX,
      FLOAT_MIN_WIDTH_PX
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Initialize
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Make a panel dockable, floatable and draggable.
   *
   * `options.actions` are the caller's own header controls (an analysis
   * window's copy, maximize and close buttons), placed in the frame's header
   * action bar beside the summary. They stay with the frame for its lifetime.
   * `options.onGeometryChange({width, height})` hears every size the user
   * chooses — a resize, a fit, a maximize. `options.onPlaced({left, top,
   * width, height})` records the box a window that is not a sidebar section
   * (`dockable: false`) ends a move or resize in; a sidebar section's is
   * recorded here (`layout.panel.place`). `options.sheet` makes the panel a
   * bottom sheet on a phone (`dockable-accordions/sheets.js`).
   *
   * @param {HTMLElement} details
   * @param {{ dockable?: boolean, actions?: Element[], onGeometryChange?: Function, onPlaced?: Function, sheet?: boolean }} [options]
   */
  function register(details, options = {}) {
    if (!(details instanceof HTMLElement)) return;
    if (!details.matches?.('details.accordion-section')) return;

    const summary = details.querySelector(':scope > summary');
    if (!summary) return;

    const frame = ensurePanelFrame(details);
    const actions = panelActions(frame);
    for (const action of options.actions ?? []) actions.appendChild(action);

    const state = getState(details);
    state.dockable = options.dockable !== false;
    if (options.onGeometryChange !== undefined && typeof options.onGeometryChange !== 'function') {
      throw new TypeError('A panel geometry observer must be a function.');
    }
    state.onGeometryChange = options.onGeometryChange ?? null;
    if (options.onPlaced !== undefined && typeof options.onPlaced !== 'function') {
      throw new TypeError('A panel placement recorder must be a function.');
    }
    state.onPlaced = options.onPlaced ?? null;
    state.sheet = options.sheet === true;

    // One controller per registration owns every listener and every element
    // this module attaches to the panel, so `unregister()` is a real teardown
    // rather than a note that one happened. Otherwise unregistering would drop the
    // state record and leave the handlers installed: the next pointer press on
    // a closing analysis window would run the drag handler, which rebuilds the state
    // record just dropped, and the panel would stay draggable, with the
    // rebuilt record holding the removed element in this map for good.
    if (state.controller === null) {
      state.controller = new AbortController();
      const { signal } = state.controller;

      // On the frame, so a press on a header action raises its window too.
      frame.addEventListener('pointerdown', () => {
        const s = stateByDetails.get(details);
        if (!s) return;
        // A suppression armed by the previous gesture belongs to that gesture.
        // A canceled pointer produces no click to consume it, so without this
        // it would survive to swallow the user's next real click on the header.
        s.suppressNextClick = false;
        if (!isFloating(details)) return;
        raiseToTop(frame);
      }, { capture: true, signal });

      // Suppress click after drag
      summary.addEventListener('click', (e) => {
        const s = stateByDetails.get(details);
        if (!s?.suppressNextClick) return;
        s.suppressNextClick = false;
        e.preventDefault();
        e.stopImmediatePropagation();
      }, { capture: true, signal });

      // Drag handlers - both check state to determine which behavior to use
      interactions.setupDockedDrag(summary, details, signal);
      interactions.setupFloatingDrag(summary, details, signal);

      // The arrows go from section to section of the sidebar; Alt+Arrow moves a
      // floating panel; a double-click on its header
      // maximizes it or gives it back its size. The two clicks of a
      // double-click toggle the panel closed and open again, so it ends as
      // it began.
      summary.addEventListener('keydown', (e) => {
        if (!interactions.moveByKeyboard(details, e)) goToSection(details, e);
      }, { signal });
      summary.addEventListener('dblclick', (e) => {
        if (!isFloating(details)) return;
        e.preventDefault();
        interactions.toggleMaximize(details);
      }, { signal });
    }

    syncPanelWindowButtons(summary, details, actions);
    interactions.ensureResizeHandles(details, state.controller.signal);
    if (state.sheet) {
      sheets ??= createSheetLayout({
        floatingRoot,
        StyleManager,
        panelFrame,
        raiseToTop
      });
      sheets.adopt(details, state.controller.signal);
    }
  }

  function unregister(details) {
    const state = stateByDetails.get(details);
    if (!state) return;
    cancel(state.controller, 'closed', 'The accordion was unregistered.');
    try { state.dockPlaceholder?.remove(); } catch {}
    // The handle and the two window buttons are this module's own elements and
    // carry its listeners; leaving them behind would leave a re-registered
    // panel with controls nothing is listening to. The frame itself stays: a
    // floating panel is floating by its frame, and must still be dockable.
    try { interactions.removeResizeHandles(details); } catch {}
    const frame = panelFrame(details);
    const actions = frame === null ? null : panelActions(frame);
    if (actions !== null) {
      try { removePanelWindowButtons(actions); } catch {}
    }
    stateByDetails.delete(details);
    // The window goes with the control that has the focus (its Close): it goes on from what opened the window.
    if (frame?.contains(document.activeElement)) {
      const opener = state.openers.find(control => canTakeFocus(control) && control.closest('dialog:not([open])') === null);
      if (opener !== undefined) returnFocus(/** @type {HTMLElement} */ (opener));
    }
    if (state.sheet) sheets?.release(details);
    syncDockAll();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Actions: float, dock and place a sidebar section (definitions/layout.js)
  // ═══════════════════════════════════════════════════════════════════════════

  /** The sidebar's sections, docked or floating, in registration order. */
  function sidebarSections() {
    return [...stateByDetails].filter(([details, state]) => state.dockable && details.id.length > 0
      && details.isConnected !== false).map(([details]) => details);
  }

  function sectionTitle(details) {
    return panelTitle(details.querySelector(':scope > summary') ?? details);
  }

  /**
   * From the focused heading of a docked section, go to the heading `LIST_KEYS`
   * names (the one before or after, the first, the last), so a section is
   * reached past the controls of those open before it.
   *
   * @param {HTMLElement} details
   * @param {KeyboardEvent} event
   */
  function goToSection(details, event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || isFloating(details)) return;
    const headings = sidebarSections().filter(section => !isFloating(section))
      .map(section => section.querySelector(':scope > summary')).filter(heading => heading.checkVisibility());
    const at = headings.indexOf(event.currentTarget);
    const next = {
      [LIST_KEYS.previous]: headings[at - 1], [LIST_KEYS.next]: headings[at + 1],
      [LIST_KEYS.first]: headings[0], [LIST_KEYS.last]: headings.at(-1),
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  }

  /**
   * The section a name stands for: its id, or its title as the sidebar shows
   * it (any case), or an `ActionRefused` listing the sections.
   *
   * @param {string} name
   * @returns {HTMLElement}
   */
  function resolveSection(name) {
    const sections = sidebarSections();
    const byId = sections.find(details => details.id === name);
    if (byId !== undefined) return byId;
    const wanted = String(name).trim().toLowerCase();
    const byTitle = sections.filter(details => sectionTitle(details).toLowerCase() === wanted);
    if (byTitle.length === 1) return byTitle[0];
    throw new ActionRefused(
      `There is no sidebar section ${quoteName(name)}; the sections are ${sections.map(sectionTitle).join(', ')}.`,
      { code: 'no-such-section' }
    );
  }

  /** A section's box as its frame holds it (`--pos-*`). */
  function boxOf(details) {
    return interactions.frameRect(panelFrame(details));
  }

  /** What a gesture ended in, recorded (a step per drag, coalesced per panel). */
  function placedByGesture(details, kind) {
    const state = stateByDetails.get(details);
    if (state === undefined) return;
    if (!state.dockable) {
      if (state.onPlaced !== null && isFloating(details)) state.onPlaced(boxOf(details));
      return;
    }
    if (details.id.length === 0) return;
    const outcome = { panel: sectionStepName(details) };
    const [type, params] = kind === 'dock'
      ? ['layout.panel.dock', { panel: details.id }]
      : [kind === 'float' ? 'layout.panel.float' : 'layout.panel.place', { panel: details.id, ...boxOf(details) }];
    // The end of the person's drag or press: their act, never an action's.
    actions.recordObserved(type, params, {}, outcome, { person: true })
      .catch(error => console.error(`[DockableAccordions] ${type} could not be recorded:`, error));
  }

  const RECT_KEYS = ['left', 'top', 'width', 'height'];

  actions.provide('layout.panel.float', (params, { meta }) => {
    const details = resolveSection(params.panel);
    const given = RECT_KEYS.filter(key => params[key] !== undefined);
    if (given.length !== 0 && given.length !== RECT_KEYS.length) {
      throw new ActionRefused('Give all of left, top, width and height, or none of them to place it beside the sidebar.', {
        code: 'panel-place-partial'
      });
    }
    if (isFloating(details)) return null;
    if (given.length === 0) {
      undockBesideSidebar(details);
    } else {
      undock(details, params.left, params.top, {
        preferredSize: { width: params.width, height: params.height }
      });
    }
    if (!isFloating(details)) {
      throw new ActionRefused(`${sectionTitle(details)} cannot float.`, { code: 'section-cannot-float' });
    }
    if (meta.origin === 'user') followMoveWithFocus(details);
    return { panel: sectionStepName(details) };
  });

  actions.provide('layout.panel.dock', (params, { meta }) => {
    const details = resolveSection(params.panel);
    if (!isFloating(details)) return null;
    dock(details);
    if (meta.origin === 'user') followMoveWithFocus(details);
    return { panel: sectionStepName(details) };
  });

  actions.provide('layout.panel.dock-all', (_params, { meta }) => {
    const floating = sidebarSections().filter(isFloating);
    if (floating.length === 0) return null;
    for (const details of floating) dock(details);
    if (meta.origin === 'user') followDockAllWithFocus(floating);
    return { panels: floating.map(sectionStepName) };
  });

  actions.provide('layout.panel.place', params => {
    const details = resolveSection(params.panel);
    if (!isFloating(details)) {
      throw new ActionRefused(
        `${sectionTitle(details)} is docked in the sidebar; undock it first (layout.panel.float).`,
        { code: 'section-docked' }
      );
    }
    interactions.placeFloating(details, params);
    return { panel: sectionStepName(details) };
  });

  sidebar.querySelectorAll('details.accordion-section').forEach((details) => {
    register(details, { dockable: true });
  });
  syncDockAll();

  // A floating panel is positioned against the viewport it was placed in. Make
  // the window smaller and it can end up entirely outside the new one, with its
  // header - and so the drag handle, the dock button and the close button - out
  // of reach, leaving no way to recover it but clearing the saved layout. A
  // restore clamps, and so does a live resize, so the same panel is
  // recoverable by resizing back, not only by reloading.
  //
  // Panels are re-clamped rather than restored to where they were: the user may
  // have wanted them at an edge, and moving them back on a later resize would
  // fight their placement.
  // This module owns the floating root for the life of the page and exposes no
  // teardown, so the listener is page-scoped too rather than carrying a
  // controller nothing would ever abort.
  // A window resize fires many times per frame; the panels are re-clamped
  // once per frame. Every panel is measured before any is moved, so one
  // panel's write never forces the next panel's read to lay out again.
  // The area shrinks too when a phone's panel closes and its bar shows at the
  // foot of the screen, and where the chat opens: a window there is moved
  // clear of them.
  let resizeFrame = null;
  const reclampFloating = () => {
    if (resizeFrame !== null) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null;
      const { viewportWidth, viewportHeight, viewportTop } = floatingArea();
      publishFloatingArea({ viewportWidth, viewportHeight, viewportTop });
      const measured = [];
      for (const frame of [...floatingRoot.children]) {
        const details = frame.querySelector(':scope > details.accordion-section');
        const state = details === null ? undefined : stateByDetails.get(details);
        if (!state) continue;
        // Its laid-out size, not its drawn box: a window still in its lift
        // animation (scaled) would measure short and be left past the new foot.
        measured.push({ frame, state, rect: { width: frame.offsetWidth, height: frame.offsetHeight } });
      }
      for (const { frame, state, rect } of measured) {
        const clamped = clampFloatingPosition({
          left: state.floatLeft,
          top: state.floatTop,
          width: rect.width,
          height: rect.height,
          viewportWidth,
          viewportHeight,
          viewportTop
        });
        if (clamped.x === state.floatLeft && clamped.y === state.floatTop) continue;
        state.floatLeft = clamped.x;
        state.floatTop = clamped.y;
        StyleManager.setPosition(frame, { x: clamped.x, y: clamped.y });
      }
    });
  };
  window.addEventListener('resize', reclampFloating);
  // A phone's keyboard and its browser bars change only the visual viewport.
  window.visualViewport?.addEventListener('resize', reclampFloating);
  window.visualViewport?.addEventListener('scroll', reclampFloating);
  publishFloatingArea(floatingArea());
  // The bar and the toggle show and hide as the panel opens and closes; the
  // chat opens, closes and is made wider.
  if (phoneBar !== null) new ResizeObserver(reclampFloating).observe(phoneBar);
  if (sidebarToggle !== null) new ResizeObserver(reclampFloating).observe(sidebarToggle);
  if (chatDock !== null) new ResizeObserver(reclampFloating).observe(chatDock);

  return {
    dock,
    undock: (details) => {
      const rect = panelFrame(details).getBoundingClientRect();
      undock(details, rect.left, rect.top);
    },
    float: (details, leftOrOptions, top, options = {}) => {
      // Measuring is a forced layout, so it happens only for a coordinate the
      // caller did not supply. A restore and an analysis window both supply
      // both, and neither should pay for a measurement it throws away.
      let measuredRect = null;
      const measure = () => {
        if (measuredRect === null) measuredRect = panelFrame(details).getBoundingClientRect();
        return measuredRect;
      };
      if (isFiniteNumber(leftOrOptions)) {
        floatPanel(
          details,
          leftOrOptions,
          isFiniteNumber(top) ? top : measure().top,
          options
        );
        return;
      }
      const opts = leftOrOptions && typeof leftOrOptions === 'object' ? leftOrOptions : {};
      floatPanel(
        details,
        isFiniteNumber(opts.left) ? opts.left : measure().left,
        isFiniteNumber(opts.top) ? opts.top : measure().top,
        opts
      );
    },
    register,
    unregister,
    panelFrame,
    floatingRoot,
    /**
     * Maximize a floating panel or give it back its size.
     * @param {HTMLElement} details
     * @returns {boolean} Whether it is maximized now.
     */
    toggleMaximize: details => interactions.toggleMaximize(details),
    /**
     * Put a floating panel at a box (kept inside the area and its size
     * limits); returns the box it stands in.
     */
    place: (details, rect) => interactions.placeFloating(details, rect),
    /**
     * Bring a window to the front for the person, who asked for it from
     * where the focus is, if anywhere: there it goes back when the window
     * closes.
     * @param {HTMLElement} details
     */
    raise: details => {
      const frame = /** @type {HTMLElement} */ (panelFrame(details));
      const openers = frame.contains(document.activeElement) ? [] : openersOf();
      if (openers.length > 0) getState(details).openers = openers;
      raiseToTop(frame);
    },
    /** Whether a panel floats. */
    isFloating,
    /**
     * The sidebar's sections as the layout read gives them: id, title,
     * floating or docked, open, and a floating one's box.
     * @returns {Array<{id: string, title: string, floating: boolean, open: boolean, left?: number, top?: number, width?: number, height?: number}>}
     */
    describeSections: () => sidebarSections().map(details => ({
      id: details.id,
      title: sectionTitle(details),
      floating: isFloating(details),
      open: details.open === true,
      ...(isFloating(details) ? boxOf(details) : {})
    })),
    resolveSection
  };
}
