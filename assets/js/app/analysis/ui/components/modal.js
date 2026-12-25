/**
 * Modal System for Analysis
 *
 * Provides the analysis popup/modal component with:
 * - Resizable grid layout with plot, options panel, and statistical panel
 * - Resize from every edge and corner, by pointer (mouse, pen, touch) and keyboard
 * - Internal panel splitters, by pointer and keyboard
 * - Moving by the header; a double-click on it maximizes
 * - The room of the window, until it is given a size
 * - The statistics under the plot, or in a column beside it in a wide view (`statisticsBeside`)
 * - What a person gave of its size and splits remembered per analysis (shared/analysis-view-sizes.js)
 * - A pane offered only while it holds something (`offerPanes`): no options
 *   column, statistics or statistical analysis that would stand empty
 * - Full screen on a narrow screen, with a touch grip on its split
 * - Lifecycle management (open/close)
 */

import { purgePlot } from '../../plots/plotly-loader.js';
import { createExportToolbar, createPlotFileSize } from './export.js';
import { createPressLine } from './press-answer.js';
import { coalesceToFrame, createButton } from '../../../ui/components/controls.js';
import {
  RESIZE_EDGES,
  clampFloatingPosition,
  keyboardResizeTravel,
  maximizedFloatingRect,
  resizeFloatingRect
} from '../../../dockable-accordions/geometry.js';
import { analysisViewSizes } from '../../shared/analysis-view-sizes.js';
import { capturePointer } from '../../../ui/pointer-capture.js';
import { wireAppDialog } from '../../../ui/components/app-dialog.js';
import { combineErrors, throwCombined } from '../../../../utils/errors.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { promiseWithResolvers } from '../../../../utils/promise-resolvers.js';
import { mediaMatches } from '../../../../utils/media-query.js';

// =============================================================================
// CONSTANTS
// =============================================================================

/** The least each part of a view keeps, in px, as its stylesheet has it. */
const MIN_SIZES = {
  optionsWidth: 200,      // The options column
  plotWidth: 250,         // The plot
  bodyHeight: 224,        // The plot with its options: the plot's 200 and the padding around it
  footerHeight: 200,      // The statistics under the plot
  columnWidth: 280,       // The statistics beside it
  pane: 200,              // Each of the two panes of the statistics, along their split
};
/** The most the options column takes, in px, and the statistics of a view's height or width, as its stylesheet has them. */
const MAX_OPTIONS_WIDTH = 400;
const MOST_STATISTICS = 0.5;
/** What a splitter takes, in px. */
const SPLITTER = 8;

let analysisModalIdCounter = 0;

/**
 * The panes an expanded view offers only while they hold something
 * (`offerPanes`), each by the element its owner draws it into. A pane not
 * offered is named on the content as `data-<pane>="none"` (_modals.css).
 */
const OFFERED_PANES = Object.freeze({
  options: '_optionsContent',
  stats: '_statsContent',
  annotations: '_annotationsContent',
});

/**
 * The splits a person moves, each an inline custom property of what lays it
 * out that stands only once one is given: the stylesheet has each pane's own
 * share of the view (_modals.css). The statistics' height and the summary's
 * width are of a view that has them under the plot, their width and the
 * summary's height of one that has them beside it.
 */
const SPLITS = Object.freeze({
  optionsWidth: ['.analysis-modal-options', '--analysis-modal-options-width'],
  footerHeight: ['.analysis-modal-footer-area', '--analysis-modal-footer-height'],
  statsWidth: ['.analysis-modal-stats-panel', '--analysis-modal-stats-width'],
  columnWidth: ['.analysis-modal-footer-area', '--analysis-modal-column-width'],
  statsHeight: ['.analysis-modal-footer-area', '--analysis-modal-stats-height'],
});

/**
 * From this width a view wider than high has its statistics in a column beside
 * the plot, in px: the plot has the larger room that way. A narrower one, or
 * one that stands upright, has them under it.
 */
const COLUMN_FROM = 1400;

/** Whether a view of a size has its statistics beside the plot. */
const statisticsBeside = ({ width, height }) => width >= COLUMN_FROM && width > height;

function captureInlineStyle(style, property) {
  return {
    priority: style.getPropertyPriority(property),
    value: style.getPropertyValue(property)
  };
}

function restoreInlineStyle(style, property, snapshot) {
  style.removeProperty(property);
  if (snapshot.value !== '') {
    style.setProperty(property, snapshot.value, snapshot.priority);
  }
}

function captureUserSelectStyles(style) {
  return {
    standard: captureInlineStyle(style, 'user-select'),
    webkit: captureInlineStyle(style, '-webkit-user-select')
  };
}

function setUserSelect(style, value) {
  style.setProperty('user-select', value);
  style.setProperty('-webkit-user-select', value);
}

function restoreUserSelectStyles(style, snapshots) {
  restoreInlineStyle(style, 'user-select', snapshots.standard);
  restoreInlineStyle(style, '-webkit-user-select', snapshots.webkit);
}

/** The arrows that move a splitter: across a standing one, along the height a lying one, all of them the corner where two cross (null). */
const SPLITTER_KEYS = Object.freeze({ vertical: 'ArrowLeft ArrowRight', horizontal: 'ArrowUp ArrowDown', null: 'ArrowLeft ArrowRight ArrowUp ArrowDown' });

/**
 * A splitter stands (`vertical`) between panes beside each other, or lies (`horizontal`) between one above the other.
 *
 * @param {Element} splitter
 * @param {'vertical'|'horizontal'} orientation
 */
function orient(splitter, orientation) {
  splitter.setAttribute('aria-orientation', orientation);
  splitter.setAttribute('aria-keyshortcuts', SPLITTER_KEYS[orientation]);
}

/**
 * An internal splitter: a focusable separator, moved by pointer or arrows.
 *
 * @param {string} className
 * @param {'vertical'|'horizontal'|null} orientation - null for the corner
 *   where two splitters cross, which moves both.
 * @param {string} label
 * @returns {HTMLDivElement}
 */
function createSplitter(className, orientation, label) {
  const splitter = document.createElement('div');
  splitter.className = className;
  splitter.setAttribute('role', 'separator');
  if (orientation === null) splitter.setAttribute('aria-keyshortcuts', SPLITTER_KEYS.null);
  else orient(splitter, orientation);
  splitter.setAttribute('aria-label', label);
  splitter.tabIndex = 0;
  return splitter;
}

// =============================================================================
// MODAL CREATION
// =============================================================================

/**
 * Create the analysis popup/modal component
 * The output area is a popup following the design principles of the website
 * Features:
 * - Resizable grid layout with plot, options panel, and statistical panel
 * - Summary statistics and statistical annotations
 * @param {Object} options
 * @param {Function} [options.beforeClose] - Awaited teardown before Plotly/DOM cleanup
 * @param {Function} [options.onClose] - Callback when modal is closed
 * @param {Function} [options.onCloseError] - Observer for event-triggered close failures
 * @param {Function} [options.onExportPNG] - Export PNG callback; without it the toolbar has no PNG button
 * @param {Function} [options.onExportSVG] - Export SVG callback; without it the toolbar has no SVG button
 * @param {Function} [options.onExportPDF] - Export PDF callback; without it the toolbar has no PDF button
 * @param {Function} [options.onExportCSV] - Export CSV callback; without it the toolbar has no CSV button
 * @param {Function} [options.onAddToFigure] - Adds the plot to the figure page; without it the toolbar has no such button
 * @returns {HTMLElement}
 */
export function createAnalysisModal(options = {}) {
  const {
    beforeClose,
    onClose,
    onCloseError,
    onExportPNG,
    onExportSVG,
    onExportPDF,
    onExportCSV,
    onAddToFigure
  } = options;
  for (const [name, callback] of [
    ['beforeClose', beforeClose],
    ['onClose', onClose],
    ['onCloseError', onCloseError]
  ]) {
    if (callback !== undefined && typeof callback !== 'function') {
      throw new TypeError(`Analysis modal ${name} must be a function`);
    }
  }

  // The expanded view is a modal dialog: its backdrop covers the page and
  // closes it, so the page behind is out of use. It is a `<dialog>` opened
  // through `wireAppDialog`, as every modal of the app: the browser makes
  // the page inert, holds Tab and gives Escape (`aria-modal` with a
  // hand-made Tab trap leaves the page behind reachable).
  const modal = document.createElement('dialog');
  modal.className = 'analysis-modal';
  const modalId = ++analysisModalIdCounter;
  const titleId = `analysis-modal-title-${modalId}`;
  modal.setAttribute('aria-labelledby', titleId);
  modal.tabIndex = -1;
  modal._cleanupFns = [];
  modal._cleanupDone = false;
  modal._beforeClose = beforeClose ?? null;
  modal._onClose = onClose ?? null;
  modal._onCloseError = onCloseError ?? null;
  modal._closePromise = null;
  // The app dialog it is opened through (`openModal`); null until then.
  modal._appDialog = null;

  const backdrop = document.createElement('div');
  backdrop.className = 'analysis-modal-backdrop';
  backdrop.addEventListener('click', () => {
    requestModalClose(modal);
  });
  modal.appendChild(backdrop);

  // Create modal content with resizable grid
  const content = document.createElement('div');
  content.className = 'analysis-modal-content';

  // Header with title and close button
  const header = document.createElement('div');
  header.className = 'analysis-modal-header';

  const title = document.createElement('h3');
  title.className = 'analysis-modal-title';
  title.id = titleId;
  title.textContent = 'Page analysis';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'analysis-modal-close';
  closeBtn.innerHTML = '×';
  closeBtn.title = 'Close';
  closeBtn.setAttribute('aria-label', 'Close analysis');
  closeBtn.addEventListener('click', () => {
    requestModalClose(modal);
  });

  // The view may fill the window, and a message that comes meanwhile never
  // changes its size: with no room beside it, the line that stands for the
  // messages takes this empty part of the header (`beside-dialog.js`).
  const lineRoom = document.createElement('div');
  lineRoom.className = 'analysis-modal-header-room';
  lineRoom.setAttribute('data-line-room', '');

  header.appendChild(title);
  header.appendChild(lineRoom);
  header.appendChild(closeBtn);
  content.appendChild(header);

  // What is said of the result shown: the line it has in its panel (`base-analysis-ui.js` `_expandedLine`).
  const status = document.createElement('div');
  status.className = 'analysis-modal-status';
  content.appendChild(status);

  // Main body with resizable grid: plot + options
  const body = document.createElement('div');
  body.className = 'analysis-modal-body';

  // Left side: Plot container
  const plotSection = document.createElement('div');
  plotSection.className = 'analysis-modal-plot-section';

  const plotContainer = document.createElement('div');
  plotContainer.className = 'analysis-modal-plot';
  plotSection.appendChild(plotContainer);
  body.appendChild(plotSection);

  // Between the plot and its options
  const optionsSplitter = createSplitter(
    'analysis-modal-resizer analysis-modal-resizer-options',
    'vertical',
    'Plot and plot options split'
  );
  body.appendChild(optionsSplitter);

  // Right side: Options panel
  const optionsPanel = document.createElement('div');
  optionsPanel.className = 'analysis-modal-options';

  const optionsTitle = document.createElement('div');
  optionsTitle.className = 'analysis-options-title';
  const exportToolbar = createExportToolbar({ onExportPNG, onExportSVG, onExportPDF, onExportCSV });
  if (exportToolbar.childElementCount > 0) {
    exportToolbar.classList.add('analysis-options-export-toolbar');

    const exportRow = document.createElement('div');
    exportRow.className = 'analysis-options-export-row';

    // The caption names the group of export buttons.
    const exportLabel = document.createElement('span');
    exportLabel.className = 'analysis-options-export-label';
    exportLabel.id = `${titleId}-export`;
    exportLabel.textContent = 'Export';
    exportToolbar.setAttribute('role', 'group');
    exportToolbar.setAttribute('aria-labelledby', exportLabel.id);

    exportRow.appendChild(exportLabel);
    exportRow.appendChild(exportToolbar);
    optionsTitle.appendChild(exportRow);
  }
  if (onExportPNG || onExportSVG || onExportPDF) {
    const fileSize = createPlotFileSize();
    optionsTitle.appendChild(fileSize.root);
    modal._cleanupFns.push(fileSize.stop);
  }
  // What a press of these did stands on one line with the last of them.
  modal._answers = null;
  if (exportToolbar.childElementCount > 0 || onAddToFigure) {
    modal._answers = createPressLine({ label: 'About the last press' });
    const row = document.createElement('div');
    row.className = 'press-answer-row analysis-options-answer';
    if (onAddToFigure) {
      row.appendChild(createButton({
        label: 'Add to figure', title: 'Add the whole plot to the figure page, beside your views and other plots',
        className: 'btn-compact', onClick: onAddToFigure,
      }));
    }
    row.appendChild(modal._answers.root);
    optionsTitle.appendChild(row);
  }

  const optionsTitleText = document.createElement('span');
  optionsTitleText.className = 'analysis-options-title-text';
  optionsTitleText.textContent = 'Plot options';
  optionsTitle.appendChild(optionsTitleText);
  optionsPanel.appendChild(optionsTitle);

  const optionsContent = document.createElement('div');
  optionsContent.className = 'analysis-options-content';
  optionsPanel.appendChild(optionsContent);

  body.appendChild(optionsPanel);
  content.appendChild(body);

  // Between the plot and the statistics, under it or beside it
  const statisticsSplitter = createSplitter(
    'analysis-modal-resizer analysis-modal-resizer-statistics',
    'horizontal',
    'Plot and statistics split'
  );
  content.appendChild(statisticsSplitter);

  // Where the two cross, while the statistics are under the plot
  const cornerSplitter = createSplitter(
    'analysis-modal-resizer-intersection',
    null,
    'Plot, plot options and statistics split'
  );
  content.appendChild(cornerSplitter);

  // The statistics: the summary, then the statistical analysis
  const footerArea = document.createElement('div');
  footerArea.className = 'analysis-modal-footer-area';

  const statsPanel = document.createElement('div');
  statsPanel.className = 'analysis-modal-stats-panel';

  const statsTitle = document.createElement('div');
  statsTitle.className = 'analysis-panel-title';
  statsTitle.textContent = 'Summary statistics';
  statsPanel.appendChild(statsTitle);

  const statsContent = document.createElement('div');
  statsContent.className = 'analysis-stats-content';
  statsPanel.appendChild(statsContent);

  footerArea.appendChild(statsPanel);

  // Between the two
  const summarySplitter = createSplitter(
    'analysis-modal-resizer analysis-modal-resizer-summary',
    'vertical',
    'Summary statistics and statistical analysis split'
  );
  footerArea.appendChild(summarySplitter);

  const annotationsPanel = document.createElement('div');
  annotationsPanel.className = 'analysis-modal-annotations-panel';

  const annotationsTitle = document.createElement('div');
  annotationsTitle.className = 'analysis-panel-title';
  annotationsTitle.textContent = 'Statistical analysis';
  annotationsPanel.appendChild(annotationsTitle);

  const annotationsContent = document.createElement('div');
  annotationsContent.className = 'analysis-annotations-content';
  annotationsPanel.appendChild(annotationsContent);

  footerArea.appendChild(annotationsPanel);
  content.appendChild(footerArea);

  // Resize handles on every edge and corner, after the content in the Tab
  // order. Only the bottom-right corner is a Tab stop: it moves both edges.
  const handles = RESIZE_EDGES.map(edge => {
    const handle = document.createElement('div');
    handle.className = `analysis-modal-edge-resize analysis-modal-edge-resize-${edge}`;
    handle.setAttribute('data-edge', edge);
    handle.setAttribute('role', 'separator');
    if (edge === 'e' || edge === 'w') handle.setAttribute('aria-orientation', 'vertical');
    if (edge === 'n' || edge === 's') handle.setAttribute('aria-orientation', 'horizontal');
    handle.setAttribute('aria-label', `Resize from the ${MODAL_EDGE_NAMES[edge]}`);
    handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Home End');
    handle.tabIndex = edge === 'se' ? 0 : -1;
    content.appendChild(handle);
    return handle;
  });

  modal.appendChild(content);

  // Initialize modal edge resize
  modal._cleanupFns.push(initializeModalResize(modal, content, handles));

  // Initialize internal panel resizers
  modal._cleanupFns.push(
    initializeResizers(content, { options: optionsSplitter, statistics: statisticsSplitter, summary: summarySplitter, corner: cornerSplitter }, () => rememberModalSizes(modal))
  );

  // Initialize modal dragging
  modal._cleanupFns.push(initializeModalDrag(modal, content, header));

  // Store references
  modal._content = content;
  modal._plotContainer = plotContainer;
  modal._optionsContent = optionsContent;
  modal._statsContent = statsContent;
  modal._annotationsContent = annotationsContent;
  modal._title = title;
  modal._status = status;
  // The plot and its options, busy while an expanded view is drawn; the statistics are beside it.
  modal._body = body;

  // A pane not offered is offered again the moment something is drawn into
  // it, by whichever writer draws it (an option shown after a change, a
  // statistic that arrives later): no writer has to ask.
  const reveal = new MutationObserver(records => {
    const grown = new Set(records.map(record => record.target));
    const panes = Object.keys(OFFERED_PANES).filter(pane => grown.has(modal[OFFERED_PANES[pane]]) && modal[OFFERED_PANES[pane]].childElementCount > 0);
    if (panes.length > 0) offerPanes(modal, panes);
  });
  for (const field of Object.values(OFFERED_PANES)) reveal.observe(modal[field], { childList: true });
  modal._cleanupFns.push(() => reveal.disconnect());

  return modal;
}

/**
 * Offer each named pane of an expanded view only while it holds something,
 * so the view reserves no empty area: an options pane with no option is no
 * column beside the plot (its Export row stands above the plot instead), and
 * a footer with neither summary statistics nor a statistical analysis is no
 * band under it; one of the two alone takes the footer's width. Until its
 * owner asks, every pane is offered (a view being drawn); the plot panel asks
 * once the view is drawn, and for the options before its plot is drawn, so
 * the plot is laid out at its final size (`ui/components/plot-panel.js`). A pane
 * that gains content later is offered at once (`createAnalysisModal`).
 *
 * @param {HTMLElement} modal - From `createAnalysisModal`
 * @param {ReadonlyArray<'options'|'stats'|'annotations'>} [panes] - Every pane by default
 */
export function offerPanes(modal, panes = Object.keys(OFFERED_PANES)) {
  const content = modal._content;
  for (const pane of panes) {
    if (!Object.hasOwn(OFFERED_PANES, pane)) throw new RangeError(`An expanded view has no pane "${pane}"`);
    if (modal[OFFERED_PANES[pane]].childElementCount > 0) content.removeAttribute(`data-${pane}`);
    else content.setAttribute(`data-${pane}`, 'none');
  }
  // An open view's least size follows the panes it shows (`openModal` set it first).
  if (content.style.getPropertyValue('--modal-min-width') !== '') writeContentMinimum(content);
}

/**
 * Whether an expanded view's content offers a pane now (`offerPanes`).
 *
 * @param {HTMLElement} content
 * @param {'options'|'stats'|'annotations'} pane
 */
function offers(content, pane) {
  return content.getAttribute(`data-${pane}`) !== 'none';
}

/** Whether the footer is offered: its summary statistics or its statistical analysis are. */
function offersFooter(content) {
  return offers(content, 'stats') || offers(content, 'annotations');
}

// =============================================================================
// MODAL RESIZE
// =============================================================================

/** Below this width the expanded view fills the screen (_modals.css). */
const FULL_SCREEN_QUERY = '(max-width: 768px)';
const KEY_STEP_PX = 16;
const KEY_STEP_LARGE_PX = 64;
const MODAL_EDGE_NAMES = {
  n: 'top edge',
  ne: 'top-right corner',
  e: 'right edge',
  se: 'bottom-right corner',
  s: 'bottom edge',
  sw: 'bottom-left corner',
  w: 'left edge',
  nw: 'top-left corner'
};
const MODAL_EDGE_CURSORS = {
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
  ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize'
};

/** Asked at each gesture and placement, never kept (`utils/media-query.js`). */
function isFullScreenLayout() {
  return mediaMatches(window, FULL_SCREEN_QUERY);
}

function modalViewport() {
  return { viewportWidth: window.innerWidth, viewportHeight: window.innerHeight };
}

/**
 * The least size the content still lays out in: the plot's and the options'
 * least widths beside each other, and the header, the line of the result, the
 * plot's least height and the statistics' least height above each other; a pane the view does not
 * offer takes no room (`offerPanes`).
 *
 * @param {HTMLElement} content
 */
function contentMinimum(content) {
  const header = content.querySelector('.analysis-modal-header');
  const options = offers(content, 'options') ? MIN_SIZES.optionsWidth + SPLITTER : 0;
  const footer = offersFooter(content) ? MIN_SIZES.footerHeight + SPLITTER : 0;
  return {
    minWidth: MIN_SIZES.plotWidth + options + 2,
    minHeight: (header?.offsetHeight ?? 0) + statusHeight(content) + MIN_SIZES.bodyHeight + footer + 2
  };
}

/** The height of the line of the result under the header (0: none is said). */
const statusHeight = content => content.querySelector('.analysis-modal-status')?.offsetHeight ?? 0;

/** Give the content its least size (`contentMinimum`), which its stylesheet holds it to. */
function writeContentMinimum(content) {
  const { minWidth, minHeight } = contentMinimum(content);
  content.style.setProperty('--modal-min-width', `${minWidth}px`);
  content.style.setProperty('--modal-min-height', `${minHeight}px`);
}

/** The content's box in layout pixels, which the open transition never scales. */
function contentBox(content) {
  return {
    left: content.offsetLeft,
    top: content.offsetTop,
    width: content.offsetWidth,
    height: content.offsetHeight
  };
}

function writeContentBox(content, rect) {
  content.style.left = `${Math.round(rect.left)}px`;
  content.style.top = `${Math.round(rect.top)}px`;
  content.style.width = `${Math.round(rect.width)}px`;
  content.style.height = `${Math.round(rect.height)}px`;
  placeStatistics(content);
}

/** The statistics stand where the view's size puts them (`statisticsBeside`), which its stylesheet lays out, their splitters with them. */
function placeStatistics(content) {
  const beside = statisticsBeside({ width: content.offsetWidth, height: content.offsetHeight });
  content.toggleAttribute('data-statistics-beside', beside);
  orient(content.querySelector('.analysis-modal-resizer-statistics'), beside ? 'vertical' : 'horizontal');
  orient(content.querySelector('.analysis-modal-resizer-summary'), beside ? 'horizontal' : 'vertical');
}

/** The style that holds a size of a view, and its property: the view's own box, or a pane's split. */
function sizeAt(content, name) {
  const [selector, property] = SPLITS[name] ?? [null, name];
  return { style: (selector === null ? content : content.querySelector(selector)).style, property };
}

/** What a person gave of a view's size and splits, in px: what stands inline. */
function givenSizes(content) {
  const given = {};
  for (const name of ['width', 'height', ...Object.keys(SPLITS)]) {
    const { style, property } = sizeAt(content, name);
    const value = parseFloat(style.getPropertyValue(property));
    if (value > 0) given[name] = value;
  }
  return given;
}

/** Give a view a size, in whole px. */
function giveSize(content, name, value) {
  const { style, property } = sizeAt(content, name);
  style.setProperty(property, `${Math.round(value)}px`);
}

/**
 * Keep the handles' `aria-value*` on the box: the separator role reads the
 * size off them on every key.
 */
function syncModalHandles(content, handles) {
  const box = contentBox(content);
  const { minWidth, minHeight } = contentMinimum(content);
  for (const handle of handles) {
    const edge = handle.getAttribute('data-edge');
    const vertical = edge === 'n' || edge === 's';
    handle.setAttribute('aria-valuenow', String(Math.round(vertical ? box.height : box.width)));
    handle.setAttribute('aria-valuemin', String(Math.round(vertical ? minHeight : minWidth)));
    handle.setAttribute('aria-valuetext', `${Math.round(box.width)} × ${Math.round(box.height)} pixels`);
  }
}

/**
 * Remember what a person gave of this view's size and splits for the next
 * expanded view of the same analysis; what was not given stays the view's own
 * and follows the window. A full-screen phone layout is not a size the user
 * chose.
 *
 * @param {HTMLElement} modal
 */
function rememberModalSizes(modal) {
  const key = modal._sizeKey ?? null;
  if (key === null || isFullScreenLayout()) return;
  analysisViewSizes.personResizedExpandedView(key, givenSizes(modal._content));
}

/**
 * Maximize the expanded view to the viewport (less the margin), or give it
 * back its size.
 *
 * @param {HTMLElement} modal
 * @param {HTMLElement} content
 */
function toggleModalMaximize(modal, content) {
  if (isFullScreenLayout()) return;
  if (modal._restoreRect) {
    // A view that had not been given a size has the window's room again.
    Object.assign(content.style, modal._restoreRect);
    placeStatistics(content);
    modal._restoreRect = null;
  } else {
    const { left, top, width, height } = content.style;
    modal._restoreRect = { left, top, width, height };
    const { viewportWidth, viewportHeight } = modalViewport();
    writeContentBox(content, maximizedFloatingRect({
      sidebarRight: 0,
      minWidth: 0,
      viewportWidth,
      viewportHeight
    }));
  }
  content.classList.toggle('maximized', modal._restoreRect != null);
  rememberModalSizes(modal);
}

/**
 * Resize the expanded view from any edge or corner, by mouse, pen, finger or
 * keyboard. Each handle is a focusable separator; the bottom-right corner is
 * in the Tab order and moves both edges, the others answer arrows once
 * pressed.
 *
 * @param {HTMLElement} modal
 * @param {HTMLElement} content
 * @param {HTMLElement[]} handles
 * @returns {() => void} Teardown.
 */
function initializeModalResize(modal, content, handles) {
  let active = null;
  let previousBodyCursor = null;
  let previousBodyUserSelect = null;

  const finishResize = () => {
    if (active === null) return;
    const { handle, pointerId, rafId } = active;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      if (active.pending !== null) writeContentBox(content, active.pending);
    }
    const moved = active.pending !== null;
    active = null;
    restoreInlineStyle(document.body.style, 'cursor', previousBodyCursor);
    restoreUserSelectStyles(document.body.style, previousBodyUserSelect);
    previousBodyCursor = null;
    previousBodyUserSelect = null;
    content.classList.remove('resizing');
    if (
      typeof handle.releasePointerCapture === 'function' &&
      (typeof handle.hasPointerCapture !== 'function' || handle.hasPointerCapture(pointerId))
    ) {
      handle.releasePointerCapture(pointerId);
    }
    syncModalHandles(content, handles);
    if (moved) rememberModalSizes(modal);
  };

  const onPointerDown = (e) => {
    if (active !== null || e.button !== 0 || isFullScreenLayout()) return;
    const handle = e.currentTarget;
    // The press keeps its default, which focuses the handle (a separator
    // keys move too), so Ctrl/⌘+Z next undoes the history, not a field typed
    // in before; the page selects no text while it resizes (below).
    e.stopPropagation();
    previousBodyCursor = captureInlineStyle(document.body.style, 'cursor');
    previousBodyUserSelect = captureUserSelectStyles(document.body.style);
    document.body.style.setProperty('cursor', MODAL_EDGE_CURSORS[handle.getAttribute('data-edge')]);
    setUserSelect(document.body.style, 'none');
    content.classList.add('resizing');
    modal._restoreRect = null;
    content.classList.remove('maximized');
    active = {
      handle,
      pointerId: e.pointerId,
      edge: handle.getAttribute('data-edge'),
      startX: e.clientX,
      startY: e.clientY,
      start: contentBox(content),
      limits: contentMinimum(content),
      pending: null,
      rafId: null
    };
    // Capture keeps the drag when the pointer leaves the handle.
    capturePointer(handle, e.pointerId);
  };

  const onPointerMove = (e) => {
    if (active === null || e.pointerId !== active.pointerId) return;
    const { rect } = resizeFloatingRect({
      start: active.start,
      edge: active.edge,
      dx: e.clientX - active.startX,
      dy: e.clientY - active.startY,
      ...active.limits,
      ...modalViewport()
    });
    active.pending = rect;
    if (active.rafId === null) {
      active.rafId = requestAnimationFrame(() => {
        if (active === null) return;
        active.rafId = null;
        writeContentBox(content, active.pending);
      });
    }
  };

  const onPointerUp = (e) => {
    if (active === null || e.pointerId !== active.pointerId) return;
    finishResize();
  };

  const onKeyDown = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || isFullScreenLayout()) return;
    const handle = e.currentTarget;
    const travel = keyboardResizeTravel(
      handle.getAttribute('data-edge'),
      e.key,
      e.shiftKey ? KEY_STEP_LARGE_PX : KEY_STEP_PX,
      modalViewport()
    );
    if (travel === null) return;
    e.preventDefault();
    e.stopPropagation();
    const { rect } = resizeFloatingRect({
      start: contentBox(content),
      edge: handle.getAttribute('data-edge'),
      ...travel,
      ...contentMinimum(content),
      ...modalViewport()
    });
    modal._restoreRect = null;
    content.classList.remove('maximized');
    writeContentBox(content, rect);
    syncModalHandles(content, handles);
    rememberModalSizes(modal);
  };

  const onFocus = () => syncModalHandles(content, handles);

  for (const handle of handles) {
    handle.addEventListener('pointerdown', onPointerDown);
    handle.addEventListener('pointermove', onPointerMove);
    handle.addEventListener('pointerup', onPointerUp);
    handle.addEventListener('pointercancel', onPointerUp);
    handle.addEventListener('keydown', onKeyDown);
    handle.addEventListener('focus', onFocus);
  }
  window.addEventListener('blur', finishResize);

  return () => {
    finishResize();
    for (const handle of handles) {
      handle.removeEventListener('pointerdown', onPointerDown);
      handle.removeEventListener('pointermove', onPointerMove);
      handle.removeEventListener('pointerup', onPointerUp);
      handle.removeEventListener('pointercancel', onPointerUp);
      handle.removeEventListener('keydown', onKeyDown);
      handle.removeEventListener('focus', onFocus);
    }
    window.removeEventListener('blur', finishResize);
  };
}

// =============================================================================
// INTERNAL PANEL RESIZERS
// =============================================================================

/**
 * An element's layout offset inside one of its offset ancestors.
 *
 * Sums `offsetLeft`/`offsetTop` up the offset-parent chain, which CSS
 * transforms do not affect. Throws when `ancestor` is not on that chain, since
 * a partial sum would be a position relative to some other box.
 *
 * @param {HTMLElement} element
 * @param {HTMLElement} ancestor
 * @returns {{ left: number, top: number }}
 */
function layoutOffsetWithin(element, ancestor) {
  let left = 0;
  let top = 0;
  let node = element;
  while (node !== ancestor) {
    if (node === null || node === undefined) {
      throw new TypeError(
        'Analysis modal layout offset requires an offset ancestor on the chain.'
      );
    }
    left += node.offsetLeft;
    top += node.offsetTop;
    node = node.offsetParent;
  }
  return { left, top };
}

/** The pointer over a splitter being moved, by the way it moves. */
const SPLIT_CURSORS = Object.freeze({ x: 'col-resize', y: 'row-resize', xy: 'nwse-resize' });

/**
 * Move the splits of an expanded view, by pointer and by arrows: the options'
 * width, the statistics' height under the plot or their width beside it
 * (`statisticsBeside`), the summary's share of the statistics, and, at the
 * corner where the first two cross, both. What is given stands on the panes
 * (`SPLITS`).
 *
 * @param {HTMLElement} content
 * @param {{options: HTMLElement, statistics: HTMLElement, summary: HTMLElement, corner: HTMLElement}} splitters
 * @param {() => void} onCommit - Runs when a drag or a key has changed a split.
 * @returns {() => void} Teardown.
 */
function initializeResizers(content, splitters, onCommit) {
  /** @type {{type: string, startX: number, startY: number, target: Element, pointerId: number}|null} */
  let active = null;
  /** The sizes as a move starts, measured once; see `measureStart`. */
  let start = null;
  let cornerFrame = null;
  let previousBodyCursor = null;
  let previousBodyUserSelect = null;

  const optionsPanel = content.querySelector('.analysis-modal-options');
  const statistics = content.querySelector('.analysis-modal-footer-area');
  const summary = content.querySelector('.analysis-modal-stats-panel');
  const body = content.querySelector('.analysis-modal-body');
  const isBeside = () => content.hasAttribute('data-statistics-beside');
  /** The way a splitter moves now. */
  const wayOf = type => (type === 'corner' ? 'xy' : splitters[type].getAttribute('aria-orientation') === 'vertical' ? 'x' : 'y');

  // The corner stands where the splitters of the options and of the statistics
  // cross. Layout offsets, not client rectangles: the content box is under
  // a `scale()` open transition, and a rectangle read while it runs is scaled
  // about the box center, so the corner landed somewhere different on every
  // open depending on how far the transition had got.
  const placeCorner = () => {
    // A box that is not rendered has no offset parent and no corner to mark:
    // the narrow layout hides these splitters, a wide view its corner.
    if (splitters.corner.offsetParent === null || splitters.options.offsetParent === null || splitters.statistics.offsetParent === null) return;
    const size = splitters.corner.offsetWidth;
    const { left } = layoutOffsetWithin(splitters.options, content);
    const { top } = layoutOffsetWithin(splitters.statistics, content);
    splitters.corner.style.left = `${left + (splitters.options.offsetWidth - size) / 2}px`;
    splitters.corner.style.top = `${top + (splitters.statistics.offsetHeight - size) / 2}px`;
  };

  const scheduleCorner = () => {
    if (cornerFrame !== null) return;
    cornerFrame = requestAnimationFrame(() => {
      cornerFrame = null;
      placeCorner();
    });
  };

  // Everything a move measures is fixed for its duration, so it is measured
  // once at its start; moves then only compute and write.
  const measureStart = () => {
    start = {
      beside: isBeside(),
      options: optionsPanel.offsetWidth,
      body: body.offsetWidth,
      statistics: { width: statistics.offsetWidth, height: statistics.offsetHeight },
      summary: { width: summary.offsetWidth, height: summary.offsetHeight },
      content: { width: content.clientWidth, height: content.clientHeight },
      header: content.querySelector('.analysis-modal-header').offsetHeight + statusHeight(content),
    };
  };

  // Each splitter reports the size of the panes it moves.
  const syncSplitterValues = () => {
    const beside = isBeside();
    for (const [type, size, words] of [
      ['options', optionsPanel.offsetWidth, value => `Plot options ${value} wide`],
      ['statistics', beside ? statistics.offsetWidth : statistics.offsetHeight, value => `Statistics ${value} ${beside ? 'wide' : 'tall'}`],
      ['summary', beside ? summary.offsetHeight : summary.offsetWidth, value => `Summary statistics ${value} ${beside ? 'tall' : 'wide'}`],
    ]) {
      splitters[type].setAttribute('aria-valuenow', String(Math.round(size)));
      splitters[type].setAttribute('aria-valuetext', words(formatCountOf(Math.round(size), 'pixel')));
    }
  };

  const give = (name, size, least, most) => giveSize(content, name, Math.max(least, Math.min(size, most)));

  // Pointer moves arrive several times per frame. Each one only computes the
  // target sizes from what was measured as the move started; the sizes are
  // written once per frame, followed by the corner's place. The options, the
  // statistics beside the plot and those under it all grow toward the plot.
  const applyMove = coalesceToFrame((dx, dy, type) => {
    if (start === null) return;
    if (type === 'options' || type === 'corner') {
      give('optionsWidth', start.options - dx, MIN_SIZES.optionsWidth, Math.min(MAX_OPTIONS_WIDTH, start.body - MIN_SIZES.plotWidth - SPLITTER));
    }
    if ((type === 'statistics' || type === 'corner') && start.beside) {
      give('columnWidth', start.statistics.width - dx, MIN_SIZES.columnWidth, start.content.width * MOST_STATISTICS);
    } else if (type === 'statistics' || type === 'corner') {
      give('footerHeight', start.statistics.height - dy, MIN_SIZES.footerHeight, Math.min(start.content.height * MOST_STATISTICS, start.content.height - start.header - MIN_SIZES.bodyHeight - SPLITTER));
    }
    if (type === 'summary') {
      const [name, size, room] = start.beside ? ['statsHeight', start.summary.height + dy, start.statistics.height] : ['statsWidth', start.summary.width + dx, start.statistics.width];
      give(name, size, MIN_SIZES.pane, room - MIN_SIZES.pane - SPLITTER);
    }
    placeCorner();
  });

  const release = () => {
    const { target, pointerId } = active;
    active = null;
    for (const splitter of Object.values(splitters)) splitter.classList.remove('resizing');
    restoreInlineStyle(document.body.style, 'cursor', previousBodyCursor);
    restoreUserSelectStyles(document.body.style, previousBodyUserSelect);
    previousBodyCursor = null;
    previousBodyUserSelect = null;
    if (
      typeof target.releasePointerCapture === 'function' &&
      (typeof target.hasPointerCapture !== 'function' || target.hasPointerCapture(pointerId))
    ) {
      target.releasePointerCapture(pointerId);
    }
  };

  const onPointerDown = type => (e) => {
    // The press keeps its default, which focuses the splitter, as a window
    // edge's does (`onPointerDown` above).
    e.stopPropagation();
    if (active !== null) return;
    const target = e.currentTarget ?? e.target;
    target.setPointerCapture(e.pointerId);
    active = { type, startX: e.clientX, startY: e.clientY, target, pointerId: e.pointerId };
    measureStart();
    for (const part of type === 'corner' ? ['options', 'statistics', 'corner'] : [type]) splitters[part].classList.add('resizing');
    previousBodyCursor = captureInlineStyle(document.body.style, 'cursor');
    previousBodyUserSelect = captureUserSelectStyles(document.body.style);
    document.body.style.setProperty('cursor', SPLIT_CURSORS[wayOf(type)]);
    setUserSelect(document.body.style, 'none');
  };

  const onPointerMove = (e) => {
    if (active !== null) applyMove(e.clientX - active.startX, e.clientY - active.startY, active.type);
  };

  const finishMove = ({ commit = true } = {}) => {
    if (active === null) return;
    // The last move of the drag is applied before the drag ends.
    applyMove.flush();
    start = null;
    release();
    if (!commit) return;
    placeCorner();
    syncSplitterValues();
    onCommit();
  };
  const onEnd = () => finishMove();

  // Arrows move a splitter as a drag would: left or up moves it left or up.
  const onKeyDown = type => (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || active !== null) return;
    const step = e.shiftKey ? KEY_STEP_LARGE_PX : KEY_STEP_PX;
    const [way, dx, dy] = { ArrowLeft: ['x', -step, 0], ArrowRight: ['x', step, 0], ArrowUp: ['y', 0, -step], ArrowDown: ['y', 0, step] }[e.key] ?? [null, 0, 0];
    if (way === null || !wayOf(type).includes(way)) return;
    e.preventDefault();
    e.stopPropagation();
    measureStart();
    applyMove(dx, dy, type);
    applyMove.flush();
    start = null;
    syncSplitterValues();
    onCommit();
  };

  // What listens: each splitter to its own press, keys and focus, the page to a move and its end.
  const listeners = [
    ...Object.entries(splitters).flatMap(([type, splitter]) => [
      [splitter, 'pointerdown', onPointerDown(type)],
      [splitter, 'keydown', onKeyDown(type)],
      [splitter, 'focus', syncSplitterValues],
    ]),
    [document, 'pointermove', onPointerMove],
    [document, 'pointerup', onEnd],
    [document, 'pointercancel', onEnd],
    [window, 'blur', onEnd],
    [window, 'resize', scheduleCorner],
  ];
  for (const [target, name, listener] of listeners) target.addEventListener(name, listener);

  // Follows the view's size, whatever changes it: where the statistics stand,
  // then the corner. It also fires when the view is first laid out, and because
  // the corner's place is read from layout offsets, that first layout is final:
  // the open transition cannot move it afterwards.
  const resizeObserver = new ResizeObserver(() => {
    if (content.isConnected) placeStatistics(content);
    scheduleCorner();
  });
  for (const element of [content, body, statistics]) resizeObserver.observe(element);

  return () => {
    const errors = [];
    const run = operation => {
      try {
        operation();
      } catch (error) {
        errors.push(error);
      }
    };
    run(() => finishMove({ commit: false }));
    for (const [target, name, listener] of listeners) run(() => target.removeEventListener(name, listener));
    run(() => resizeObserver.disconnect());
    if (cornerFrame !== null) {
      run(() => cancelAnimationFrame(cornerFrame));
      cornerFrame = null;
    }
    throwCombined(errors, 'Analysis modal resize teardown failed.');
  };
}

// =============================================================================
// MODAL DRAG
// =============================================================================

/**
 * Move the expanded view by its header, by mouse, pen or finger; a
 * double-click on the header maximizes it or gives it back its size. The
 * header always stays inside the viewport, so the view can be moved back.
 *
 * @param {HTMLElement} modal - Modal element
 * @param {HTMLElement} content - Modal content element
 * @param {HTMLElement} header - Modal header element
 * @returns {() => void} Teardown.
 */
function initializeModalDrag(modal, content, header) {
  let active = null;
  let previousBodyCursor = null;
  let previousBodyUserSelect = null;

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    // The close button is a button, not a grip.
    if (e.target.closest('.analysis-modal-close')) return;
    if (active !== null || isFullScreenLayout()) return;
    const box = contentBox(content);
    active = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
      moved: false
    };
    previousBodyCursor = captureInlineStyle(document.body.style, 'cursor');
    previousBodyUserSelect = captureUserSelectStyles(document.body.style);
    document.body.style.setProperty('cursor', 'move');
    setUserSelect(document.body.style, 'none');
    capturePointer(header, e.pointerId);
    // The press keeps its default, which takes the focus from a field typed
    // in before, as a window edge's does (`onPointerDown` above).
  };

  const onPointerMove = (e) => {
    if (active === null || e.pointerId !== active.pointerId) return;
    const { x, y } = clampFloatingPosition({
      left: active.left + e.clientX - active.startX,
      top: active.top + e.clientY - active.startY,
      width: active.width,
      // Only the header has to stay in reach.
      height: header.offsetHeight,
      ...modalViewport()
    });
    active.moved = true;
    content.style.left = `${Math.round(x)}px`;
    content.style.top = `${Math.round(y)}px`;
  };

  const finishDrag = () => {
    if (active === null) return;
    const { pointerId, moved } = active;
    active = null;
    restoreInlineStyle(document.body.style, 'cursor', previousBodyCursor);
    restoreUserSelectStyles(document.body.style, previousBodyUserSelect);
    previousBodyCursor = null;
    previousBodyUserSelect = null;
    if (
      typeof header.hasPointerCapture !== 'function' || header.hasPointerCapture(pointerId)
    ) {
      header.releasePointerCapture(pointerId);
    }
    if (moved) {
      modal._restoreRect = null;
      content.classList.remove('maximized');
    }
  };

  const onPointerUp = (e) => {
    if (active === null || e.pointerId !== active.pointerId) return;
    finishDrag();
  };

  const onDoubleClick = (e) => {
    if (e.target.closest('.analysis-modal-close')) return;
    toggleModalMaximize(modal, content);
  };

  // A smaller window moves the view inside it, whole (its stylesheet cuts it
  // to the screen), once per frame; a view still inside stays where it
  // is. Without this a view placed on a large window would be left past a smaller
  // one's edges, its header and close button out of reach.
  let reclampFrame = null;
  const onWindowResize = () => {
    if (reclampFrame !== null) return;
    reclampFrame = requestAnimationFrame(() => {
      reclampFrame = null;
      if (active !== null || isFullScreenLayout() || content.style.position !== 'absolute') return;
      const box = contentBox(content);
      const { x, y } = clampFloatingPosition({ ...box, ...modalViewport() });
      if (x !== box.left) content.style.left = `${Math.round(x)}px`;
      if (y !== box.top) content.style.top = `${Math.round(y)}px`;
    });
  };

  header.addEventListener('pointerdown', onPointerDown);
  header.addEventListener('pointermove', onPointerMove);
  header.addEventListener('pointerup', onPointerUp);
  header.addEventListener('pointercancel', onPointerUp);
  header.addEventListener('dblclick', onDoubleClick);
  window.addEventListener('blur', finishDrag);
  window.addEventListener('resize', onWindowResize);

  return () => {
    finishDrag();
    window.removeEventListener('resize', onWindowResize);
    if (reclampFrame !== null) cancelAnimationFrame(reclampFrame);
    header.removeEventListener('pointerdown', onPointerDown);
    header.removeEventListener('pointermove', onPointerMove);
    header.removeEventListener('pointerup', onPointerUp);
    header.removeEventListener('pointercancel', onPointerUp);
    header.removeEventListener('dblclick', onDoubleClick);
    window.removeEventListener('blur', finishDrag);
  };
}

/**
 * Give a new expanded view what a person gave the last one of its analysis;
 * a smaller window cuts it (_modals.css).
 *
 * @param {HTMLElement} content
 * @param {Partial<Record<'width'|'height'|keyof typeof SPLITS, number>>} size
 */
function applyRememberedSizes(content, size) {
  for (const [name, value] of Object.entries(size)) giveSize(content, name, value);
}

// =============================================================================
// MODAL LIFECYCLE
// =============================================================================

/**
 * Open the analysis modal from the control that opens it.
 *
 * The opener is named by the caller, never read from the focus: a click
 * leaves a button unfocused in WebKit, so the focus would name another
 * control there, or none. The opener gets the focus back on close, and the
 * analysis it sits in (a docked analysis's region or a window's panel
 * carries its id) gives the view its last size and splits.
 *
 * @param {HTMLElement} modal - Modal element to open
 * @param {{opener: HTMLElement|null}} options - `opener`: the control that
 *   opens it; null when no control does (nothing gets the focus back, and
 *   the view opens at its own size)
 * @returns {boolean} Whether it is open: false when it closed while it
 *   opened (its close has begun, and `beforeClose` may have run), so the
 *   caller draws nothing into it.
 */
export function openModal(modal, { opener }) {
  if (!modal || typeof modal !== 'object') {
    throw new TypeError('openModal requires a modal element');
  }
  if (modal._cleanupDone === true || modal._closePromise != null) {
    throw new Error('Cannot reopen an analysis modal after close has begun');
  }
  if (modal.isConnected === true || modal.classList?.contains?.('open')) {
    throw new Error('Analysis modal is already open');
  }
  if (opener !== null && typeof opener?.focus !== 'function') {
    throw new TypeError('openModal names the control that opens it, or null');
  }

  // The analysis this view belongs to, read off the control that opened it.
  const scope = opener?.closest?.(
    '[data-analysis-mode], .analysis-mode-content[data-mode]'
  ) ?? null;
  modal._sizeKey = scope?.getAttribute('data-analysis-mode')
    ?? scope?.getAttribute('data-mode')
    ?? null;

  document.body.appendChild(modal);
  // Opened before anything is measured (a closed dialog is not laid out).
  // Escape and the end of every other way out close the dialog, which asks
  // the view to close (`requestModalClose`, a no-op once closing began).
  modal._appDialog = wireAppDialog(modal, { onClose: () => requestModalClose(modal) });
  // At its close button: a view is looked at first, and a key pressed over it changes none of its options.
  modal._appDialog.open(opener, { focus: modal.querySelector('.analysis-modal-close') });
  // Closed while it opened (`wireAppDialog`): its close has begun already.
  if (!modal.open) return false;
  const content = modal._content;
  const remembered = modal._sizeKey === null
    ? null
    : analysisViewSizes.expandedViewSize(modal._sizeKey);
  if (remembered !== null && !isFullScreenLayout()) applyRememberedSizes(content, remembered);
  placeStatistics(content);
  // Force reflow for animation
  modal.offsetHeight;

  // Anchor the content at its centered layout position so a resize grows from
  // the top-left corner. The position is the layout offset, which a transform
  // never changes, so it is read now rather than after the `scale()` open
  // transition: a client rectangle read while that transition runs is scaled
  // about the box center, and a timer cannot know when it has finished.
  writeContentMinimum(content);
  const { left, top } = layoutOffsetWithin(content, modal);
  content.style.position = 'absolute';
  content.style.left = `${left}px`;
  content.style.top = `${top}px`;
  content.style.margin = '0';
  modal.classList.add('open');
  return true;
}

function requireCloseError(error) {
  if (error instanceof Error) return error;
  return new TypeError('Analysis modal close rejected with a non-Error value');
}

function reportEventCloseFailure(modal, error) {
  const exactError = requireCloseError(error);
  if (typeof modal._onCloseError !== 'function') {
    console.error('[AnalysisModal] Close failed:', exactError);
    return;
  }
  try {
    modal._onCloseError(exactError);
  } catch (reportError) {
    console.error(
      '[AnalysisModal] Close and failure reporting both failed:',
      new AggregateError(
        [exactError, requireCloseError(reportError)],
        'Analysis modal close and failure reporting both failed'
      )
    );
  }
}

function requestModalClose(modal) {
  try {
    const result = closeModal(modal);
    if (result && typeof result.then === 'function') {
      void result.catch(error => {
        reportEventCloseFailure(modal, error);
      });
    }
  } catch (error) {
    reportEventCloseFailure(modal, error);
  }
}

function beginModalCleanup(modal) {
  if (modal._cleanupDone === true) {
    return { errors: [], tasks: [] };
  }
  const errors = [];
  const tasks = [];
  const run = operation => {
    try {
      return operation();
    } catch (error) {
      errors.push(error);
      return undefined;
    }
  };
  modal._cleanupDone = true;


  // Slot-owning callers retire their exact child before this parent purge
  // runs. Directly owned modal plots retain synchronous cleanup here.
  if (modal._plotContainer) {
    run(() => purgePlot(modal._plotContainer));
  }

  // Remove any global listeners/observers registered during initialization.
  if (Array.isArray(modal._cleanupFns)) {
    for (const cleanup of modal._cleanupFns) {
      if (typeof cleanup !== 'function') {
        errors.push(
          new TypeError('Modal cleanup entries must be functions')
        );
      } else {
        run(cleanup);
      }
    }
    modal._cleanupFns.length = 0;
  }

  // Closed at once, faded out after: the dialog leaves the top layer now (the
  // page is usable again, focus goes back, its notifications go home) and
  // the view, inert, fades where it was until it is detached (`.closing`,
  // _modals.css). Left open while it faded, it held the page inert and its
  // controls in reach for the fade's length after the person closed it.
  run(() => modal.classList.add('closing'));
  run(() => { modal.inert = true; });
  if (modal._appDialog !== null) run(() => modal._appDialog.close());
  run(() => modal.classList.remove('open'));
  if (!modal.parentNode && modal._appDialog !== null) run(() => modal._appDialog.destroy());
  if (modal.parentNode) {
    tasks.push(new Promise((resolve, reject) => {
      modal._detachTimeout = setTimeout(() => {
        modal._detachTimeout = null;
        try {
          // Its listeners go with it.
          if (modal._appDialog !== null) modal._appDialog.destroy();
          if (modal.parentNode) {
            modal.parentNode.removeChild(modal);
          }
          resolve();
        } catch (error) {
          reject(requireCloseError(error));
        }
      }, 200);
    }));
  }

  if (typeof modal._onClose === 'function') {
    const onCloseResult = run(() => modal._onClose());
    if (onCloseResult && typeof onCloseResult.then === 'function') {
      tasks.push(Promise.resolve(onCloseResult));
    }
  }

  return { errors, tasks };
}

async function settleModalCleanup(
  { errors, tasks },
  closePromise
) {
  const outcomes = await Promise.allSettled(
    tasks.filter(task => task !== closePromise)
  );
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') {
      errors.push(requireCloseError(outcome.reason));
    }
  }
  const failure = combineErrors(errors, 'Analysis modal teardown failed');
  if (failure) throw failure;
}

function createClosePromiseOwner(modal) {
  const { promise: closePromise, resolve: resolveClose, reject: rejectClose } = promiseWithResolvers();
  modal._closePromise = closePromise;
  // Some event-driven close callers cannot observe a returned Promise. Keep
  // the rejection handled here while preserving it for every explicit await.
  void closePromise.catch(() => {});
  return { closePromise, rejectClose, resolveClose };
}

/**
 * Close the analysis modal
 * @param {HTMLElement} modal - Modal element to close
 * @returns {Promise<void>} Stable Promise for the complete close lifecycle
 */
export function closeModal(modal) {
  if (!modal || typeof modal !== 'object') {
    throw new TypeError('closeModal requires a modal element');
  }
  if (modal._closePromise !== null && modal._closePromise !== undefined) {
    return modal._closePromise;
  }
  if (modal._cleanupDone === true) return Promise.resolve();

  const {
    closePromise,
    rejectClose,
    resolveClose
  } = createClosePromiseOwner(modal);

  if (typeof modal._beforeClose !== 'function') {
    const cleanup = beginModalCleanup(modal);
    const synchronousFailure = combineErrors(
      cleanup.errors,
      'Analysis modal teardown failed'
    );
    if (synchronousFailure) {
      rejectClose(synchronousFailure);
      void Promise.allSettled(cleanup.tasks);
      throw synchronousFailure;
    }
    void settleModalCleanup(cleanup, closePromise).then(
      resolveClose,
      rejectClose
    );
    return closePromise;
  }

  // Defer invocation until after `_closePromise` is published. A reentrant
  // close from `beforeClose` therefore observes this exact Promise and cannot
  // start a second teardown.
  void Promise.resolve().then(async () => {
    const errors = [];
    try {
      const beforeCloseResult = modal._beforeClose();
      if (beforeCloseResult !== closePromise) {
        await beforeCloseResult;
      }
    } catch (error) {
      errors.push(requireCloseError(error));
    }
    const cleanup = beginModalCleanup(modal);
    errors.push(...cleanup.errors.map(requireCloseError));
    const outcomes = await Promise.allSettled(
      cleanup.tasks.filter(task => task !== closePromise)
    );
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') {
        errors.push(requireCloseError(outcome.reason));
      }
    }
    const failure = combineErrors(
      errors,
      'Analysis modal pre-close and teardown failed'
    );
    if (failure) throw failure;
  }).then(resolveClose, rejectClose);
  return closePromise;
}
