/**
 * @fileoverview The `layout` state domain: how the page is arranged around
 * the data. Floating panels and where they float, the row of Analysis that
 * is open, what of the analyses' options forms is, the analysis windows'
 * places and the sizes remembered per analysis, which sidebar sections are
 * open, the sidebar itself, and the theme. History settings › "Panels and
 * theme" switches its recording, off by default (`history-settings.js`):
 * opening a section, a row or "More options" is finding one's way, not work
 * to undo.
 *
 * Value:
 *
 *     {theme: string,                        // the theme chosen (#theme-select): light, dark
 *                                            // or system, never the theme that means here
 *      sections: {[detailsId]: boolean},     // every accordion section, open or not
 *      panels: [{id, rect: {left, top, width, height}}, …],
 *                                            // floating sections (not analysis windows),
 *                                            // by id: their own box, not what the
 *                                            // stylesheet draws of it
 *      analysis: {row: string|null,          // the row of Analysis that is open
 *                                            // (an analysis's mode id, or a row of Compute)
 *                 folds: {[mode]: {more, groups}},  // what is open of the options forms of
 *                                            // its rows; a form folded whole is left out
 *                 windows: [{rect, open, folds}, …],  // each analysis window's own box,
 *                                            // whether it is unfolded and what of its
 *                                            // options form is open, in window order
 *                                            // (the `analysis` domain's windows)
 *                 sizes: {window, expandedView} | null},
 *                                            // the sizes remembered per analysis;
 *                                            // null: the analysis code never loaded
 *      sidebar: {open: boolean, width: number|null}}   // open: shown or hidden as
 *                                            // chosen (never the phone sheet); width:
 *                                            // a width the person dragged it to, null
 *                                            // for the default
 *
 * The theme is part of this value (with that setting on, layout, panels,
 * docking and theme are steps; a session keeps it either way). Page chrome
 * is not: the phone sheet open or closed, the sidebar's
 * scroll and focus, which panel is in front. The sidebar's `open` is the
 * choice its owner keeps (`ui/modules/sidebar-controls.js`), which on the
 * phone layout the sheet does not change. A restore shows the theme on this
 * page through its control, `system` as the computer it is opened on is set;
 * the theme new pages open with stays the one the person picked in this
 * browser (`utils/theme-manager.js` `showTheme`).
 *
 * Which floating panel is in front is not part of the value: raising a
 * panel is not a step, and a restore leaves the order as it is.
 *
 * Restore docks, floats and places only the panels that differ, through the
 * dockable owner (`dockable-accordions.js` `dock`/`float`/`place`); opens
 * the row of Analysis as a click does (`ComparisonModule.openMode`) and the
 * forms' folds (`applyFolds`), puts each analysis window at its place and the
 * remembered sizes back through the window manager (`applyWindowPlaces`, `importViewSizes`; the `analysis`
 * domain, restored before this one, opened the windows), sets each section's open state
 * and the theme through the generic control path
 * (`state-serializer/ui-controls.js`), and shows, hides and sizes the sidebar
 * through its owner (`ui/modules/sidebar-controls.js` `show`, `setWidth`:
 * the paths the layout actions take, which keep its state, ARIA and the
 * plot's presented area, and leave the phone sheet as it is), never through
 * its toggle, which asks for a step.
 *
 * @module app/state/domains/layout
 */

import { StyleManager } from '../../../utils/style-manager.js';
import { createUiControlSerializer, isWindowSection, sectionStepName } from '../../state-serializer/ui-controls.js';
import { sameValue } from './same-value.js';
import { reportUnreadSettings } from './unread-settings.js';
import { requireFolds } from '../../analysis/options/form-folds.js';
import { rowsOf } from '../../analysis/options/analysis-rows.js';
import { ACCORDION_SECTIONS } from '../../compute/rows.js';
import { PLACES } from '../../../words/place-names.js';
import { ContractError } from '../../../utils/errors.js';
import { isPlainRecord } from '../../../utils/exact-record.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';

const THEME_CONTROL_ID = 'theme-select';
const SIDEBAR_WIDTH_VARIABLE = '--sidebar-user-width';

// ---------------------------------------------------------------------------
// Floating panels
// ---------------------------------------------------------------------------

function requireDetailsElement(value, context) {
  if (typeof HTMLDetailsElement === 'undefined' || !(value instanceof HTMLDetailsElement)) {
    throw new ContractError('layout-details-element', `${context} must be an HTMLDetailsElement.`);
  }
  if (typeof value.matches !== 'function' || !value.matches('details.accordion-section')) {
    throw new ContractError('layout-accordion-section', `${context} must be a current accordion section.`);
  }
  return value;
}

/** `--pos-*` is written by `StyleManager.setPosition()` as a bare pixel length. */
const PANEL_LENGTH_PATTERN = /^(-?(?:\d+(?:\.\d+)?|\.\d+))px$/;

function readPanelLength(frame, property, context) {
  const raw = StyleManager.getVariable(frame, property);
  const match = typeof raw === 'string' ? PANEL_LENGTH_PATTERN.exec(raw.trim()) : null;
  if (match === null) throw new ContractError('layout-panel-length', `${context} must be an exact pixel length.`);
  const value = Number(match[1]);
  if (!Number.isFinite(value)) throw new ContractError('layout-panel-length', `${context} must be an exact pixel length.`);
  return value;
}

function requirePanelFrame(dockable, details, context) {
  const frame = dockable.panelFrame(details);
  if (frame === null || typeof frame !== 'object') throw new ContractError('layout-panel-frame', `${context} must stand in its dockable panel frame.`);
  return frame;
}

/**
 * The geometry a floating panel *has*, which is not always what it shows: a
 * collapsed panel is drawn `height: auto` and a panel wider than the window
 * is capped by `max-width` (`css/components/_accordion.css`). Measuring what
 * is drawn would save the header height of a collapsed panel and narrow a wide
 * panel on every save on a narrow window; the box is the frame's
 * `--pos-x/y/width/height`, which the dockable owner sets.
 */
function readPanelRect(frame, context) {
  const rect = {
    left: readPanelLength(frame, '--pos-x', `${context} left`),
    top: readPanelLength(frame, '--pos-y', `${context} top`),
    width: readPanelLength(frame, '--pos-width', `${context} width`),
    height: readPanelLength(frame, '--pos-height', `${context} height`),
  };
  if (rect.width <= 0 || rect.height <= 0) throw Object.assign(new RangeError(`${context} width and height must be positive.`), { code: 'layout-panel-size' });
  return rect;
}

function requireFloatingRoot(dockable) {
  const root = dockable?.floatingRoot;
  if (root === null || typeof root !== 'object' || typeof root.querySelectorAll !== 'function') {
    throw new ContractError('layout-floating-root', 'The floating panels need the current floating root.');
  }
  return root;
}

/** Every floating section of the layout (not a window of its own) with its frame. */
function floatingSections(dockable) {
  const sections = [];
  const ids = new Set();
  for (const candidate of requireFloatingRoot(dockable).querySelectorAll('details.accordion-section')) {
    const details = requireDetailsElement(candidate, 'Floating accordion');
    const frame = requirePanelFrame(dockable, details, 'Floating accordion');
    if (!frame.classList.contains('accordion-floating')) throw new ContractError('layout-floating-mark', 'Every accordion in the floating root must be marked floating.');
    if (isWindowSection(details)) continue;
    const id = details.id;
    if (typeof id !== 'string' || id.length === 0) throw new ContractError('layout-panel-id', 'Every floating accordion needs a stable nonempty DOM id.');
    if (ids.has(id)) throw new ContractError('layout-panel-id-twice', `Floating accordion id "${id}" is duplicated.`);
    ids.add(id);
    sections.push({ id, details, frame });
  }
  return sections;
}

/**
 * Every floating section (not a window of its own) and its box, by id.
 *
 * @param {object} dockable - The dockable-accordions owner
 * @returns {Array<{id: string, rect: {left: number, top: number, width: number, height: number}}>}
 */
function captureFloatingPanels(dockable) {
  return floatingSections(dockable)
    .map(({ id, frame }) => ({ id, rect: readPanelRect(frame, `Floating accordion "${id}" geometry`) }))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

/**
 * Float exactly `panels` (`captureFloatingPanels`'s shape) at their boxes:
 * every record is checked, and every panel it names found, before anything
 * moves; then a panel floating now that is not listed docks, a listed one
 * docked now floats at its box, and a floating one whose box differs is
 * placed there. A panel already where it should be is not touched, so which
 * one is in front stays as it is.
 *
 * @param {object} dockable
 * @param {Array<{id: string, rect: object}>} panels
 */
function applyFloatingPanels(dockable, panels) {
  if (!Array.isArray(panels)) throw new ContractError('layout-panels-list', 'The floating panels must be a list.');
  const wanted = new Map();
  panels.forEach((panel, index) => {
    const context = `Floating panel ${index}`;
    if (panel === null || typeof panel !== 'object' || typeof panel.id !== 'string' || panel.id.length === 0) {
      throw new ContractError('layout-panel-id', `${context} needs a stable nonempty DOM id.`);
    }
    const { left, top, width, height } = panel.rect ?? {};
    if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
      throw Object.assign(new RangeError(`${context} needs a box with a positive width and height.`), { code: 'layout-panel-size' });
    }
    if (wanted.has(panel.id)) throw new ContractError('layout-panel-id-twice', `Floating panel id "${panel.id}" is duplicated.`);
    const details = requireDetailsElement(document.getElementById(panel.id), `Floating panel "${panel.id}" current element`);
    if (isWindowSection(details)) throw new ContractError('layout-panel-not-saved', `Floating panel "${panel.id}" is not part of the saved layout.`);
    wanted.set(panel.id, { rect: panel.rect, details });
  });
  const floating = new Map(floatingSections(dockable).map(section => [section.id, section]));
  for (const [id, { details, frame }] of floating) {
    if (wanted.has(id)) continue;
    dockable.dock(details);
    if (frame.classList.contains('accordion-floating')) throw Object.assign(new Error(`The panel "${id}" could not be docked.`), { code: 'layout-panel-not-docked' });
  }
  for (const [id, { rect, details }] of wanted) {
    const now = floating.get(id);
    if (now === undefined) {
      dockable.float(details, { left: rect.left, top: rect.top, preferredSize: { width: rect.width, height: rect.height } });
      if (!requirePanelFrame(dockable, details, `Floating panel "${id}"`).classList.contains('accordion-floating')) {
        throw Object.assign(new Error(`The panel "${id}" could not be floated.`), { code: 'layout-panel-not-floated' });
      }
    } else if (!sameValue(readPanelRect(now.frame, `Floating accordion "${id}" geometry`), rect)) {
      dockable.place(details, rect);
    }
  }
}

// ---------------------------------------------------------------------------
// The domain
// ---------------------------------------------------------------------------

/**
 * The sidebar as the person chose it: shown or hidden (its owner's choice,
 * never the phone sheet, which is chrome) and a width dragged to.
 */
function readSidebar(sidebarLayout) {
  const raw = StyleManager.getVariable(document.documentElement, SIDEBAR_WIDTH_VARIABLE);
  const match = typeof raw === 'string' ? /^(\d+(?:\.\d+)?)px$/.exec(raw.trim()) : null;
  return {
    open: sidebarLayout.isSidebarShown(),
    width: match === null ? null : Number(match[1]),
  };
}

// ---------------------------------------------------------------------------
// The open row of Analysis, its windows' places and the sizes remembered per analysis
// ---------------------------------------------------------------------------

/** No size remembered, as the analysis window manager exports it. */
const NO_VIEW_SIZES = Object.freeze({ window: Object.freeze({}), expandedView: Object.freeze({}) });

/** A row of Analysis as its header names it ("Marker genes"); one this version no longer has, by its id. */
function rowTitle(id) {
  return rowsOf(ACCORDION_SECTIONS).find(row => row.id === id)?.title ?? id;
}

/** Whether two values arrange the analyses alike (`sizes: null` is no size remembered). */
function sameAnalysisLayout(a, b) {
  return a.row === b.row && sameValue(a.folds, b.folds) && sameValue(a.windows, b.windows) && sameValue(a.sizes ?? NO_VIEW_SIZES, b.sizes ?? NO_VIEW_SIZES);
}

/**
 * The part of the layout the analyses make (`layout.analysis`):
 * `{row: string|null, folds: {<mode>: {more, groups}}, windows: [{rect, open, folds}, …], sizes: {window, expandedView} | null}`
 * (`folds`: what of the options forms is open, those of the panel's rows folded whole left out),
 * read and put back through the Analysis panel's module and the analysis
 * window manager. Pure of the DOM. Capture never waits for the analysis
 * code; restore waits for it only to open, place or size what it shows.
 *
 * @param {() => {comparisonModule: object, analysisWindowManager: object}|null} analysis - The analyses now, null
 *   before their code has arrived and when it could not load
 * @param {() => Promise<{comparisonModule: object, analysisWindowManager: object}|null>} analysisArrived - Settles
 *   with them once the code has arrived, or with null once it could not load
 */
export function createAnalysisLayout(analysis, analysisArrived) {
  if (typeof analysis !== 'function' || typeof analysisArrived !== 'function') {
    throw new ContractError('layout-analysis-reader', 'The layout domain needs the analyses (analysis() and analysisArrived()).');
  }

  /**
   * `{row: null, folds: {}, windows: [], sizes: null}` is no row open, every
   * options form folded, no window and no size remembered: before the
   * analysis code has arrived, on a page where it could not load, and where
   * it has and nothing was opened, placed or sized, which is one value, so
   * the code's arrival changes nothing the history holds.
   */
  async function capture() {
    const refs = analysis();
    if (refs === null) return { row: null, folds: {}, windows: [], sizes: null };
    const sizes = refs.analysisWindowManager.exportViewSizes();
    return {
      row: refs.comparisonModule.getOpenMode(),
      folds: refs.comparisonModule.exportFolds(),
      windows: refs.analysisWindowManager.exportWindowPlaces(),
      sizes: sameValue(sizes, NO_VIEW_SIZES) ? null : sizes,
    };
  }

  /** Checked whole before anything moves. */
  function check(value) {
    if (value === null || typeof value !== 'object' || Object.keys(value).length !== 4 || !Array.isArray(value.windows)
      || (value.row !== null && typeof value.row !== 'string') || !isPlainRecord(value.folds)
      || !Object.hasOwn(value, 'sizes') || (value.sizes !== null && typeof value.sizes !== 'object')) {
      throw new ContractError('layout-analysis-windows', 'The analyses\' layout must be exactly the open row, the forms\' folds, the windows\' places and the sizes remembered per analysis.');
    }
    for (const [id, folds] of Object.entries(value.folds)) requireFolds(folds, `The folds of ${rowTitle(id)}`);
  }

  async function restore(current, value) {
    if (sameAnalysisLayout(current, value)) return;
    // A row, places and sizes to put back while the analysis code is still loading are put back once it has arrived.
    if (analysis() === null) {
      if (await analysisArrived() === null) {
        throw Object.assign(new Error('The analysis tools could not load on this page, so its open row and its windows cannot be put back.'), { code: 'layout-analysis-unavailable' });
      }
      current = await capture();
      if (sameAnalysisLayout(current, value)) return;
    }
    const refs = analysis();
    if (current.row !== value.row) {
      if (value.row === null) refs.comparisonModule.closeOpenMode();
      else if (refs.comparisonModule.getRows().some(row => row.id === value.row)) refs.comparisonModule.openMode(value.row);
      // A row this version no longer has never fails the rest of the layout.
      else reportUnreadSettings([{ label: 'Open row of Analysis', reason: `there is no row "${value.row}"` }]);
    }
    if (!sameValue(current.folds, value.folds)) refs.comparisonModule.applyFolds(structuredClone(value.folds));
    // Places first: placing a window remembers its size for its analysis,
    // which the remembered sizes then set exactly. Places for other windows
    // than are open (the analysis domain left as it is) are applied to those
    // both name (`applyWindowPlaces`).
    if (!sameValue(current.windows, value.windows)) refs.analysisWindowManager.applyWindowPlaces(structuredClone(value.windows));
    const sizes = value.sizes ?? NO_VIEW_SIZES;
    if (!sameValue(current.sizes ?? NO_VIEW_SIZES, sizes)) refs.analysisWindowManager.importViewSizes(structuredClone(sizes));
  }

  function describe(a, b) {
    const lines = [];
    if (a.row !== b.row) lines.push(`${rowTitle(b.row ?? a.row)} ${b.row === null ? 'closed' : 'opened'} in ${PLACES.analysis.name}`);
    for (const id of new Set([...Object.keys(a.folds), ...Object.keys(b.folds)])) {
      if (!sameValue(a.folds[id], b.folds[id])) lines.push(`Options of ${rowTitle(id)} opened or folded`);
    }
    if (a.windows.length !== b.windows.length) lines.push(`${formatCountOf(b.windows.length, 'analysis window')} placed (was ${formatCount(a.windows.length)})`);
    else {
      b.windows.forEach((place, index) => {
        const was = a.windows[index];
        if (was.open !== place.open) lines.push(`Analysis window ${index + 1} ${place.open ? 'unfolded' : 'folded'}`);
        if (!sameValue(was.rect, place.rect)) lines.push(`Analysis window ${index + 1} moved`);
        if (!sameValue(was.folds, place.folds)) lines.push(`Options of analysis window ${index + 1} opened or folded`);
      });
    }
    if (!sameValue(a.sizes, b.sizes)) lines.push('Analysis sizes remembered');
    return lines;
  }

  return { capture, check, restore, describe };
}

/** A panel of the sidebar as its heading names it ("Camera path panel"); one this page no longer has, by its id. */
function panelName(id) {
  const section = document.getElementById(id);
  return `${section === null ? id : sectionStepName(section)} panel`;
}

/**
 * @param {{sidebar: HTMLElement, getDockable: () => object|null,
 *   analysis: () => {comparisonModule: object, analysisWindowManager: object}|null,
 *   analysisArrived: () => Promise<{comparisonModule: object, analysisWindowManager: object}|null>,
 *   sidebarLayout: {isSidebarShown: () => boolean, showSidebar: (shown: boolean) => void,
 *     setSidebarWidth: (width: number|null) => void}}} options
 */
export function createLayoutDomain({ sidebar, getDockable, analysis, analysisArrived, sidebarLayout }) {
  for (const method of ['isSidebarShown', 'showSidebar', 'setSidebarWidth']) {
    if (typeof sidebarLayout?.[method] !== 'function') {
      throw new ContractError('layout-sidebar-reader', 'The layout domain needs the sidebar\'s owner (isSidebarShown, showSidebar, setSidebarWidth).');
    }
  }
  const analyses = createAnalysisLayout(analysis, analysisArrived);
  const controls = createUiControlSerializer({ sidebar, domains: ['layout'] });

  async function capture() {
    const records = controls.collectUIControls();
    const sections = {};
    let theme = null;
    for (const [id, record] of Object.entries(records)) {
      if (record.type === 'details') sections[id.slice('accordion:'.length)] = record.open;
      else if (id === THEME_CONTROL_ID) theme = record.value;
    }
    const dockable = getDockable();
    return {
      theme,
      sections,
      panels: dockable === null ? [] : captureFloatingPanels(dockable),
      analysis: await analyses.capture(),
      sidebar: readSidebar(sidebarLayout),
    };
  }

  async function restore(value) {
    if (value === null || typeof value !== 'object' || typeof value.sections !== 'object' || !Array.isArray(value.panels)) {
      throw new ContractError('layout-record', 'The layout to restore must name its sections, panels, analysis windows and sidebar.');
    }
    analyses.check(value.analysis);
    const current = await capture();
    if (sameValue(current, value)) return;
    const dockable = getDockable();
    if (!sameValue(current.panels, value.panels)) {
      if (dockable === null) throw Object.assign(new Error('Floating panels cannot be arranged on this page.'), { code: 'layout-floating-unavailable' });
      applyFloatingPanels(dockable, value.panels);
    }
    await analyses.restore(current.analysis, value.analysis);
    const records = {};
    for (const [id, open] of Object.entries(value.sections)) records[`accordion:${id}`] = { type: 'details', open };
    if (value.theme !== null) records[THEME_CONTROL_ID] = { type: 'select', value: value.theme };
    // Read one control at a time: a section added or removed since the record was saved never
    // fails the others (`readSavedControls`); what could not be used is said.
    const read = controls.readSavedControls(records);
    reportUnreadSettings([...read.unread, ...controls.restoreUIControls(read.controls)()]);
    const shown = readSidebar(sidebarLayout);
    if (shown.open !== value.sidebar.open) sidebarLayout.showSidebar(value.sidebar.open);
    if (shown.width !== value.sidebar.width) sidebarLayout.setSidebarWidth(value.sidebar.width);
  }

  return {
    capture,
    restore,
    describe(a, b) {
      const lines = [];
      if (a.theme !== b.theme) lines.push(`Theme ${b.theme}`);
      for (const [id, open] of Object.entries(b.sections)) {
        if (a.sections[id] !== open) lines.push(`${panelName(id)} ${open ? 'opened' : 'closed'}`);
      }
      const panelsA = new Map(a.panels.map(panel => [panel.id, panel]));
      const panelsB = new Map(b.panels.map(panel => [panel.id, panel]));
      for (const [id, panel] of panelsB) {
        const was = panelsA.get(id);
        if (was === undefined) lines.push(`${panelName(id)} floated`);
        else if (!sameValue(was, panel)) lines.push(`${panelName(id)} moved`);
      }
      for (const id of panelsA.keys()) if (!panelsB.has(id)) lines.push(`${panelName(id)} docked`);
      lines.push(...analyses.describe(a.analysis, b.analysis));
      if (a.sidebar.open !== b.sidebar.open) lines.push(b.sidebar.open ? 'Sidebar shown' : 'Sidebar hidden');
      if (a.sidebar.width !== b.sidebar.width) lines.push(b.sidebar.width === null ? 'Sidebar at its default width' : `Sidebar ${Math.round(b.sidebar.width)} px wide`);
      return lines;
    },
  };
}
