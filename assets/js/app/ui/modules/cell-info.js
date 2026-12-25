/**
 * @fileoverview Cell info: a card that describes the cell under the pointer.
 *
 * On by default; the "Show cell info" checkbox in Coloring & filtering turns
 * it off. Hovering a cell in any pane shows its value of the field that pane
 * is colored by and, for a categorical field, how many cells of that category
 * are visible in the pane: exactly the cells selecting the category would pick.
 *
 * The cost is what decides every rule here, because a million-cell view is the
 * case the card must not slow down:
 *
 * - Picking reuses the viewer's exact per-view pick, which walks the view's
 *   spatial index on panes of 250,000 cells or more
 *   (`INTERACTIVE_SPATIAL_INDEX_POINT_THRESHOLD` in `rendering/viewer.js`).
 *   Those indices are built in a worker in idle time, at any size; smaller
 *   panes are scanned directly.
 * - The per-category counts are one pass over the pane's codes and visibility,
 *   made once and reused until that pane's coloring or visibility changes.
 * - A pointer move only records the position; a lookup runs once the pointer
 *   has rested for REST_MS, never while it sweeps, and none while the camera is
 *   moving or a drag or touch gesture is in progress. A pointer that moved less
 *   than two pixels since the last lookup reuses it.
 * - The card is an absolutely positioned DOM element moved with a transform. It
 *   never asks the scene to redraw.
 * - It reads only data that is already in memory: the pane's colors and the
 *   loaded fields. A hover never loads a field. Of labels a model gave, how
 *   sure it is and the label that came next are four more fields, read in idle
 *   time once such a pane is hovered.
 *
 * On a touch screen the card appears on a press held still for a moment, and
 * goes away with the next touch.
 *
 * @module ui/modules/cell-info
 */

import { formatCount, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { createGroupSwatch } from '../components/controls.js';
import { POINT_VISIBILITY_THRESHOLD } from '../../../rendering/alpha-visibility.js';
import { drawnCellRgb } from '../../../rendering/read-cell-layer.js';
import { GENES_READ_PLACE, geneSampleText } from '../../../data/gene-read-plan.js';
import { geneValueLabel } from '../../../data/expression-words.js';
import { categoryCssAt } from '../../utils/category-state.js';
import { MISSING_LABEL, categoryDisplayName, isUnnamedCategory } from '../../actions/targets/names.js';
import { log10 } from '../../../numerics/det-math.js';
import { requireMethod } from '../../../utils/exact-record.js';

const PICK_MOVE_THRESHOLD_PX = 2;
// A lookup runs only once the pointer has rested this long, like a tooltip:
// sweeping across the plot does no work at all, so frame time while moving is
// exactly what it is with the card off.
export const REST_MS = 60;
// One column of the card. More loaded fields than fit the window's height
// flow into further columns of this width.
const CARD_COLUMN_PX = 240;
const CARD_OFFSET_PX = 16;
const EDGE_MARGIN_PX = 8;
// A finger held still this long shows the card; a shorter tap shows none.
export const TOUCH_HOLD_MS = 450;
const TOUCH_HOLD_SLOP_PX = 8;
const MOTION_RECHECK_MS = 120;

function requireElement(value, label) {
  if (!(value instanceof Element)) {
    throw new TypeError(`${label} must be an element.`);
  }
  return value;
}

/**
 * A cell's value, in the one number format (`formatSignificant`) to six
 * significant figures: a count up to 999,999 is written whole; no value
 * (NaN) is "Missing", the word the legend and the filters use
 * (`MISSING_LABEL`).
 */
export function formatCellValue(value) {
  return Number.isFinite(value) ? formatSignificant(value, 6) : MISSING_LABEL;
}

/** A cell's category as shown (`categoryDisplayName`), or null for none. */
function categoryLabel(field, cellIndex) {
  const code = field.codes[cellIndex];
  const categories = field.categories;
  if (!(code >= 0 && code < categories.length)) return null;
  return categoryDisplayName(categories[code]);
}

/** Whether a cell's category has no name (shown quietly, as a missing value is). */
function unnamedAt(field, cellIndex) {
  const code = field.codes[cellIndex];
  return code >= 0 && code < field.categories.length && isUnnamedCategory(field.categories[code]);
}

/**
 * The color cell `cellIndex` is drawn in: its own, or, for a cell beneath
 * (no value) or not read, its layer's color over the view's background
 * (`layerColors`, `rendering/read-cell-layer.js`).
 */
function cssColor(colors, cellIndex, layerColors) {
  if (!(colors instanceof Uint8Array) || colors.length < (cellIndex + 1) * 4) {
    return null;
  }
  const [r, g, b] = drawnCellRgb(colors, cellIndex, layerColors);
  return `rgb(${r}, ${g}, ${b})`;
}

function createCard(ownerDocument) {
  const el = (tag, className) => {
    const node = ownerDocument.createElement(tag);
    if (className) node.className = className;
    return node;
  };
  const card = el('div', 'cell-info-card');
  card.id = 'cell-info-card';
  // The card repeats what the pointer already shows; a screen reader user
  // reaches the same values through the legend and the field selectors.
  card.setAttribute('aria-hidden', 'true');
  card.hidden = true;

  const head = el('div', 'cell-info-head');
  const swatch = createGroupSwatch(null, ownerDocument);
  const value = el('span', 'cell-info-value');
  const count = el('span', 'cell-info-count');
  head.append(swatch, value, count);
  const field = el('div', 'cell-info-field');
  const prediction = el('div', 'cell-info-prediction');
  prediction.hidden = true;

  const scale = el('div', 'cell-info-scale');
  const scaleBar = el('div', 'cell-info-scale-bar');
  const scaleMarker = el('span', 'cell-info-scale-marker');
  scaleBar.append(scaleMarker);
  const scaleEnds = el('div', 'cell-info-scale-ends');
  const scaleMin = el('span');
  const scaleMax = el('span');
  scaleEnds.append(scaleMin, scaleMax);
  scale.append(scaleBar, scaleEnds);

  const rows = el('dl', 'cell-info-rows');
  rows.hidden = true;
  // Shown only when the window cannot fit every loaded field, naming how
  // many are left out.
  const more = el('p', 'cell-info-more');
  more.hidden = true;

  card.append(head, field, prediction, scale, rows, more);
  return {
    card, swatch, value, field, prediction, scale, scaleBar, scaleMarker, scaleMin, scaleMax,
    rows, more, count
  };
}

/**
 * @param {object} options
 * @param {object} options.viewer - Needs pickReadyCellRecordAtScreen,
 *   isCameraInMotion, prepareCellPicking, isContextLost and onGraphicsReset.
 * @param {object} options.state - The data state.
 * @param {HTMLInputElement} options.toggle - The Show cell info checkbox.
 * @param {HTMLInputElement} options.categoriesToggle - Also list the cell's
 *   other loaded categories.
 * @param {HTMLCanvasElement} options.canvas - The plot canvas.
 */
export function initCellInfo({ viewer, state, toggle, categoriesToggle, canvas }) {
  for (const method of [
    'pickReadyCellRecordAtScreen',
    'isCameraInMotion',
    'onPresentedViewStateChanged',
    'prepareCellPicking',
    'getCellLayerColors',
    'isContextLost',
    'onGraphicsReset'
  ]) requireMethod(viewer, method, 'Cell info viewer');
  if (state === null || typeof state !== 'object') {
    throw new TypeError('Cell info requires the data state.');
  }
  requireElement(toggle, 'Cell info checkbox');
  requireElement(categoriesToggle, 'Cell info categories checkbox');
  requireElement(canvas, 'Cell info canvas');
  if (toggle.type !== 'checkbox') {
    throw new TypeError('The Cell info control must be a checkbox.');
  }

  const ownerDocument = canvas.ownerDocument;
  const view = ownerDocument.defaultView;
  const parts = createCard(ownerDocument);
  ownerDocument.body.appendChild(parts.card);

  let enabled = false;
  let destroyed = false;
  let frameHandle = 0;
  let idleHandle = 0;
  let motionTimer = 0;
  let holdTimer = 0;
  let pointer = null; // { x, y, type }
  let lastPick = null; // { x, y, viewId, cellIndex }
  // A spot that held no cell, and the scene it was looked up in. The scene
  // can change under a still pointer (inertia, a key, Reset camera, a new
  // layout), so a miss is only remembered for the scene it was made in: the
  // viewer announces every such change, and each one moves the generation.
  let lastMiss = null; // { x, y, sceneGeneration }
  let sceneGeneration = 0;
  let shownKey = '';
  let cardSize = { width: 0, height: 0 };
  let suppressedByPress = false;
  let touchHold = null; // { x, y, pointerId, at: when it was pressed }
  // A finger held still owns the card: the viewer counts a resting finger as
  // a camera drag, but nothing moves until the finger does, and a move past
  // the slop takes the card away.
  let touchCard = false;

  function hide() {
    touchCard = false;
    if (!parts.card.hidden) {
      parts.card.classList.remove('is-visible');
      parts.card.hidden = true;
    }
    shownKey = '';
    lastPick = null;
  }

  function cancelFrame() {
    if (frameHandle !== 0) {
      view.cancelAnimationFrame(frameHandle);
      frameHandle = 0;
    }
  }

  function scheduleFrame() {
    if (frameHandle === 0 && enabled && !destroyed) {
      frameHandle = view.requestAnimationFrame(onFrame);
    }
  }

  function scheduleMotionRecheck() {
    if (motionTimer !== 0) return;
    motionTimer = view.setTimeout(() => {
      motionTimer = 0;
      scheduleFrame();
    }, MOTION_RECHECK_MS);
  }

  // The card is on by default, so large panes get their lookup index from a
  // worker (viewer.prepareCellPicking): nothing is built on the main thread,
  // at any size. Until a pane's index arrives, its lookups answer null and the
  // card simply does not show there.
  function prepare() {
    if (idleHandle !== 0) return;
    const run = () => {
      idleHandle = 0;
      // While the graphics context is lost the viewer refuses every change
      // (a stale idle request would throw there); it is asked again once restored.
      if (!enabled || destroyed || viewer.isContextLost()) return;
      viewer.prepareCellPicking();
    };
    idleHandle = typeof view.requestIdleCallback === 'function'
      ? view.requestIdleCallback(run, { timeout: 1000 })
      : view.setTimeout(run, 0);
  }

  function cancelIdle() {
    if (idleHandle === 0) return;
    if (typeof view.cancelIdleCallback === 'function') view.cancelIdleCallback(idleHandle);
    else view.clearTimeout(idleHandle);
    idleHandle = 0;
  }

  function viewColors(viewId) {
    if (String(viewId) === String(state.activeViewId)) return state.colorsArray ?? null;
    return state.viewContexts?.get?.(String(viewId))?.colorsArray ?? null;
  }

  function fillScale(field, cellIndex) {
    if (field.kind !== 'continuous' || typeof state.getContinuousColorDomain !== 'function') {
      parts.scale.hidden = true;
      return;
    }
    const value = field.values[cellIndex];
    const domain = state.getContinuousColorDomain(field);
    const colormap = state.drawnColormapOf(field);
    if (!Number.isFinite(domain?.min) || !Number.isFinite(domain?.max)) {
      parts.scale.hidden = true;
      return;
    }
    const useLog = domain.scale === 'log';
    let t = 0.5;
    if (Number.isFinite(value) && !(useLog && value <= 0)) {
      const lo = useLog ? log10(domain.min) : domain.min;
      const hi = useLog ? log10(domain.max) : domain.max;
      const v = useLog ? log10(value) : value;
      t = hi === lo ? 0.5 : Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    }
    parts.scaleBar.style.setProperty('--cell-info-stops', colormap.cssStops.join(', '));
    parts.scaleMarker.style.setProperty('--cell-info-t', String(t));
    // The scale's ends as the legend's color bar writes them.
    parts.scaleMin.textContent = formatSignificant(domain.min);
    parts.scaleMax.textContent = formatSignificant(domain.max);
    parts.scale.hidden = false;
  }

  // Visible cells per category in one pane, for the field it is colored by.
  // A count is one pass over every cell (tens of milliseconds at ten million),
  // so it never runs on the hover path: a hover reads a finished count or asks
  // for one in idle time, and the card fills the number in when it is ready.
  // A count is kept until the field, its codes or the pane's visibility array
  // changes; a field or visibility change also clears it through refresh().
  let countsMemo = null;
  let countIdleHandle = 0;

  function countsMatch(memo, viewId, field, transparency) {
    return memo !== null && memo.viewId === viewId && memo.field === field
      && memo.codes === field.codes && memo.transparency === transparency;
  }

  function visibleCategoryCounts(viewId, field) {
    const transparency = typeof viewer.getViewTransparency === 'function'
      ? viewer.getViewTransparency(viewId)
      : null;
    if (!transparency || !field.codes) return null;
    if (countsMatch(countsMemo, viewId, field, transparency)) return countsMemo.counts;
    if (countIdleHandle !== 0) return null;
    const run = () => {
      countIdleHandle = 0;
      if (!enabled || destroyed) return;
      const codes = field.codes;
      const current = viewer.getViewTransparency(viewId);
      if (!codes || current !== transparency) return;
      const counts = new Uint32Array(field.categories.length);
      const n = Math.min(codes.length, current.length);
      for (let i = 0; i < n; i++) {
        const code = codes[i];
        if (code < counts.length && current[i] >= POINT_VISIBILITY_THRESHOLD) counts[code]++;
      }
      countsMemo = { viewId, field, codes, transparency: current, counts };
      // Fill the number into the card still showing this pane. A resting
      // pointer runs no new lookup, so the card is refilled here directly.
      if (!parts.card.hidden && lastPick !== null && lastPick.viewId === viewId) {
        shownKey = '';
        show({ viewId, cellIndex: lastPick.cellIndex }, lastPick.x, lastPick.y);
      }
    };
    countIdleHandle = typeof view.requestIdleCallback === 'function'
      ? view.requestIdleCallback(run, { timeout: 500 })
      : view.setTimeout(run, 0);
    return null;
  }

  function cancelCountIdle() {
    if (countIdleHandle === 0) return;
    if (typeof view.cancelIdleCallback === 'function') view.cancelIdleCallback(countIdleHandle);
    else view.clearTimeout(countIdleHandle);
    countIdleHandle = 0;
  }

  /** The idle read of the fields a prediction is said with, for one prediction: again only once another is hovered. */
  let predictionRead = null;

  /**
   * What the model said of one cell of labels it gave: the cell's own label
   * and how sure the model is of it, then the label that came next. Empty
   * while the fields that hold them are not in memory (`readPrediction`).
   */
  function predictionText(prediction, cellIndex) {
    const fields = state.obsData?.fields ?? [];
    const at = name => fields.find(each => each !== null && each._isDeleted !== true && each._isUserDefined !== true && (each._originalKey ?? each.key) === prediction[name]);
    const said = ['label', 'second'].map(name => {
      const [labels, sure] = [at(name), at(name === 'label' ? 'confidence' : 'secondConfidence')];
      if (!labels?.codes || !sure?.values) return null;
      const label = categoryLabel(labels, cellIndex);
      const confidence = formatSignificant(sure.values[cellIndex], 2);
      return label === null ? null : `${label} · ${confidence}`;
    });
    if (said[0] === null) {
      readPrediction(prediction, ['label', 'confidence', 'second', 'secondConfidence'].map(at));
      return '';
    }
    return `Predicted: ${said[0]}${said[1] === null ? '' : `, then ${said[1]}`}`;
  }

  /** Have the fields of a prediction read in idle time, and the card still showing its cell filled in. */
  function readPrediction(prediction, fields) {
    if (predictionRead?.prediction === prediction || fields.includes(undefined)) return;
    predictionRead?.controller.abort();
    const controller = new AbortController();
    predictionRead = { prediction, controller };
    void (async () => {
      for (const field of fields) {
        await new Promise(resolve => {
          if (typeof view.requestIdleCallback === 'function') view.requestIdleCallback(resolve, { timeout: 500 });
          else view.setTimeout(resolve, 0);
        });
        const index = (state.obsData?.fields ?? []).indexOf(field);
        if (!enabled || destroyed || index < 0) return;
        if (field.loaded !== true) await state.ensureFieldLoaded(index, { silent: true, signal: controller.signal });
      }
      if (parts.card.hidden || lastPick === null || controller.signal.aborted) return;
      shownKey = '';
      show({ viewId: lastPick.viewId, cellIndex: lastPick.cellIndex }, lastPick.x, lastPick.y);
    })().catch(error => {
      if (!controller.signal.aborted) console.warn('[CellInfo] What the model said of a cell could not be read:', error);
    });
  }

  function cancelPredictionRead() {
    predictionRead?.controller.abort();
    predictionRead = null;
  }

  // Optional: the cell's label in every other categorical field already in
  // memory (never fetched).
  function fillRows(primary, cellIndex) {
    parts.more.hidden = true;
    if (!categoriesToggle.checked) {
      parts.rows.replaceChildren();
      parts.rows.hidden = true;
      return;
    }
    const fields = state.obsData?.fields ?? [];
    const rows = [];
    for (const field of fields) {
      if (
        !field || field === primary || field._isDeleted === true
        || field.kind !== 'category' || !Array.isArray(field.categories)
        // Codes exist only once a field is loaded; an unloaded field is
        // skipped, never fetched.
        || !field.codes || field.codes.length <= cellIndex
      ) {
        continue;
      }
      const label = categoryLabel(field, cellIndex);
      // A field no view has colored holds no colors yet: its row has no swatch.
      const color = label === null || field._categoryColors === undefined
        ? null
        : categoryCssAt(field._categoryColors, field.codes[cellIndex]);
      rows.push({ key: field.key, label, color, quiet: label === null || unnamedAt(field, cellIndex) });
    }
    const fragment = ownerDocument.createDocumentFragment();
    for (const row of rows) {
      // A dt/dd pair is wrapped so a column break never separates the two.
      const pair = ownerDocument.createElement('div');
      pair.className = 'cell-info-row';
      const dt = ownerDocument.createElement('dt');
      dt.textContent = row.key;
      const dd = ownerDocument.createElement('dd');
      if (row.color) dd.append(createGroupSwatch(row.color, ownerDocument));
      // A cell without a category: the legend's Missing row names it so.
      dd.append(row.label ?? MISSING_LABEL);
      if (row.quiet) dd.classList.add('is-missing');
      pair.append(dt, dd);
      fragment.append(pair);
    }
    parts.rows.replaceChildren(fragment);
    parts.rows.hidden = rows.length === 0;
  }

  function fill(record) {
    const { viewId, cellIndex } = record;
    const field = typeof state.getFieldForView === 'function'
      ? state.getFieldForView(viewId)
      : null;
    const color = cssColor(viewColors(viewId), cellIndex, viewer.getCellLayerColors(viewId));
    parts.swatch.style.backgroundColor = color ?? '';
    parts.swatch.hidden = color === null;
    parts.prediction.textContent = '';

    if (field && field.kind === 'category' && field.codes && field.codes.length > cellIndex) {
      const label = categoryLabel(field, cellIndex);
      parts.value.textContent = label ?? MISSING_LABEL;
      parts.value.classList.toggle('is-missing', label === null || unnamedAt(field, cellIndex));
      parts.field.textContent = field.key;
      parts.scale.hidden = true;
      const code = field.codes[cellIndex];
      const counts = label === null ? null : visibleCategoryCounts(viewId, field);
      parts.count.textContent = counts ? `${formatCountOf(counts[code], 'cell')}` : '';
      const prediction = state.predictionOf?.(field) ?? null;
      if (prediction !== null) parts.prediction.textContent = predictionText(prediction, cellIndex);
    } else if (field && field.kind === 'continuous' && field.values && field.values.length > cellIndex) {
      const value = field.values[cellIndex];
      // A gene read for a sample of the open cells (`gene-sample.js`) has no
      // value on the others: not read, which is neither 0 nor missing.
      const key = String(viewId || 'live');
      const source = key === String(state.activeViewId) ? state.activeFieldSource : state.viewContexts?.get(key)?.activeFieldSource;
      const sample = source === 'var' ? state.geneSampleOfField(field) : null;
      const unread = sample !== null && cellIndex >= sample.cells;
      parts.value.textContent = unread ? 'not read' : formatCellValue(value);
      parts.value.title = unread ? `${geneSampleText(sample)}; this cell is not among them (read genes for more cells in ${GENES_READ_PLACE}).` : '';
      parts.value.classList.toggle('is-missing', unread || !Number.isFinite(value));
      // A gene's values not as stored are named in their units (Data
      // mapping › Expression values).
      parts.field.textContent = geneValueLabel(field.key, source === 'var' ? state.valuesShownOf(field) : null);
      fillScale(field, cellIndex);
      parts.count.textContent = '';
    } else {
      parts.value.textContent = 'Cell';
      parts.value.classList.remove('is-missing');
      parts.field.textContent = 'No field selected';
      parts.scale.hidden = true;
      parts.count.textContent = '';
    }
    fillRows(field, cellIndex);
    parts.prediction.hidden = parts.prediction.textContent === '';
    parts.count.hidden = parts.count.textContent === '';
  }

  function fitCard() {
    const { card, rows, more } = parts;
    card.style.setProperty('--cell-info-columns', '1');
    let size = { width: card.offsetWidth, height: card.offsetHeight };
    const available = view.innerHeight - 2 * EDGE_MARGIN_PX;
    if (size.height <= available || rows.hidden) return size;

    const pairs = Array.from(rows.children);
    const rowsHeight = rows.offsetHeight;
    const fixedHeight = size.height - rowsHeight;
    const rowHeight = rowsHeight / pairs.length;
    const maxColumns = Math.max(
      1,
      Math.floor((view.innerWidth - 2 * EDGE_MARGIN_PX) / CARD_COLUMN_PX)
    );
    const perColumn = Math.max(1, Math.floor((available - fixedHeight) / rowHeight));
    const columns = Math.min(maxColumns, Math.ceil(pairs.length / perColumn));
    // The window is the only limit: rows beyond what every column can hold
    // are named, never dropped silently.
    const capacity = columns * perColumn;
    if (pairs.length > capacity) {
      const kept = Math.max(0, capacity - 1);
      for (const pair of pairs.slice(kept)) pair.remove();
      more.textContent = `+${formatCount(pairs.length - kept)} more loaded fields (no room in the window)`;
      more.hidden = false;
    }
    card.style.setProperty('--cell-info-columns', String(columns));
    size = { width: card.offsetWidth, height: card.offsetHeight };
    // Rows wrap (a long name or label), so they are not all one height and
    // the estimate above can leave the card taller than the window: take the
    // last rows away, naming them, until it fits.
    const left = Array.from(rows.children);
    let named = pairs.length - left.length;
    while (size.height > available && left.length > 0) {
      left.pop().remove();
      named += 1;
      more.textContent = `+${formatCount(named)} more loaded fields (no room in the window)`;
      more.hidden = false;
      size = { width: card.offsetWidth, height: card.offsetHeight };
    }
    return size;
  }

  function place(x, y) {
    const vw = view.innerWidth;
    const vh = view.innerHeight;
    let left = x + CARD_OFFSET_PX;
    let top = y + CARD_OFFSET_PX;
    if (left + cardSize.width + EDGE_MARGIN_PX > vw) left = x - CARD_OFFSET_PX - cardSize.width;
    if (top + cardSize.height + EDGE_MARGIN_PX > vh) top = y - CARD_OFFSET_PX - cardSize.height;
    left = Math.max(EDGE_MARGIN_PX, left);
    top = Math.max(EDGE_MARGIN_PX, top);
    parts.card.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  function preparingKey(record) {
    return `${record.viewId}:preparing`;
  }

  /** The card while a large pane's cell lookup is being prepared. */
  function showPreparing(record, x, y) {
    const key = preparingKey(record);
    if (key !== shownKey) {
      parts.swatch.hidden = true;
      parts.value.textContent = 'Preparing cell lookup…';
      parts.value.classList.remove('is-missing');
      parts.field.textContent = 'A large dataset needs a moment before hovering names a cell.';
      parts.scale.hidden = true;
      parts.prediction.hidden = true;
      parts.rows.hidden = true;
      parts.more.hidden = true;
      parts.count.textContent = '';
      parts.count.hidden = true;
      const wasHidden = parts.card.hidden;
      parts.card.hidden = false;
      cardSize = fitCard();
      shownKey = key;
      lastPick = null;
      if (wasHidden) {
        place(x, y);
        view.requestAnimationFrame(() => {
          if (shownKey === key) parts.card.classList.add('is-visible');
        });
        return;
      }
    }
    place(x, y);
  }

  function show(record, x, y) {
    const key = `${record.viewId}:${record.cellIndex}`;
    if (key !== shownKey) {
      fill(record);
      const wasHidden = parts.card.hidden;
      parts.card.hidden = false;
      // One layout read per changed cell: the size decides which side of the
      // pointer the card goes on. A card taller than the window takes more
      // columns (a second read, only then).
      cardSize = fitCard();
      shownKey = key;
      if (wasHidden) {
        place(x, y);
        // Start the fade from the placed position, not from the corner.
        view.requestAnimationFrame(() => {
          if (shownKey === key) parts.card.classList.add('is-visible');
        });
        return;
      }
    }
    place(x, y);
  }

  function onFrame() {
    frameHandle = 0;
    if (!enabled || destroyed) return;
    if (pointer === null || suppressedByPress || viewer.isContextLost()) {
      hide();
      return;
    }
    if (!touchCard && viewer.isCameraInMotion()) {
      hide();
      scheduleMotionRecheck();
      return;
    }
    const { x, y } = pointer;
    if (
      lastMiss !== null
      && lastMiss.sceneGeneration === sceneGeneration
      && Math.abs(x - lastMiss.x) < PICK_MOVE_THRESHOLD_PX
      && Math.abs(y - lastMiss.y) < PICK_MOVE_THRESHOLD_PX
    ) {
      // The same empty spot of the same scene: looking again finds nothing.
      return;
    }
    if (
      lastPick !== null
      && Math.abs(x - lastPick.x) < PICK_MOVE_THRESHOLD_PX
      && Math.abs(y - lastPick.y) < PICK_MOVE_THRESHOLD_PX
    ) {
      if (!parts.card.hidden && !touchCard) {
        // Still on the same spot: keep watching the camera so a key press or
        // inertia started under a resting pointer takes the card away.
        scheduleMotionRecheck();
      }
      return;
    }
    // Never scans a large pane on the hover path: until its tree lands
    // (the lookup asked for it) the card says so, and looks again then.
    const record = viewer.pickReadyCellRecordAtScreen(x, y);
    if (record === null) {
      lastMiss = { x, y, sceneGeneration };
      hide();
      return;
    }
    if (record.preparing !== undefined) {
      lastMiss = null;
      showPreparing(record, x, y);
      record.preparing.then(
        () => {
          if (!destroyed && shownKey === preparingKey(record)) scheduleFrame();
        },
        error => console.warn('[CellInfo] The cell lookup could not be prepared:', error)
      );
      return;
    }
    lastMiss = null;
    lastPick = { x, y, viewId: record.viewId, cellIndex: record.cellIndex };
    show(record, x, y);
    if (!touchCard) scheduleMotionRecheck();
  }

  let restTimer = 0;
  function cancelRest() {
    if (restTimer === 0) return;
    view.clearTimeout(restTimer);
    restTimer = 0;
  }

  function onPointerMove(event) {
    if (!enabled || event.pointerType === 'touch') return;
    // Captured (Capture pointer, in free-fly), the pointer is drawn nowhere: its moves carry the place it was captured at.
    if (ownerDocument.pointerLockElement === canvas) return;
    // A move with no button held means the press is over, even if its release
    // never reached us; the card must not stay suppressed for good.
    if (suppressedByPress && event.buttons === 0) suppressedByPress = false;
    pointer = { x: event.clientX, y: event.clientY };
    // Moving off the cell the card describes takes it away until the next rest.
    if (
      !parts.card.hidden && lastPick !== null
      && (Math.abs(pointer.x - lastPick.x) >= PICK_MOVE_THRESHOLD_PX
        || Math.abs(pointer.y - lastPick.y) >= PICK_MOVE_THRESHOLD_PX)
    ) {
      hide();
    }
    cancelRest();
    restTimer = view.setTimeout(() => {
      restTimer = 0;
      scheduleFrame();
    }, REST_MS);
  }

  function onPointerLeave(event) {
    if (event.pointerType === 'touch') return;
    pointer = null;
    hide();
  }

  function clearHold() {
    if (holdTimer !== 0) {
      view.clearTimeout(holdTimer);
      holdTimer = 0;
    }
    touchHold = null;
  }

  function onPointerDown(event) {
    if (!enabled) return;
    hide();
    if (event.pointerType === 'touch') {
      pointer = null;
      clearHold();
      touchHold = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, at: event.timeStamp };
      holdTimer = view.setTimeout(() => {
        holdTimer = 0;
        if (touchHold === null || !enabled) return;
        pointer = { x: touchHold.x, y: touchHold.y };
        lastPick = null;
        lastMiss = null;
        touchCard = true;
        scheduleFrame();
      }, TOUCH_HOLD_MS);
      return;
    }
    suppressedByPress = true;
  }

  function onPointerMoveTouch(event) {
    if (touchHold === null || event.pointerId !== touchHold.pointerId) return;
    if (
      Math.abs(event.clientX - touchHold.x) > TOUCH_HOLD_SLOP_PX
      || Math.abs(event.clientY - touchHold.y) > TOUCH_HOLD_SLOP_PX
    ) {
      clearHold();
      pointer = null;
      hide();
    }
  }

  function onPointerUp(event) {
    if (event.pointerType === 'touch') {
      // A held press keeps its card until the next touch; a short tap had
      // its timer cleared here and never shows one, nor where a busy page
      // hears of its end only once the timer has gone.
      const isTap = holdTimer === 0 && touchHold !== null && event.timeStamp - touchHold.at < TOUCH_HOLD_MS;
      clearHold();
      if (isTap) {
        pointer = null;
        hide();
      }
      return;
    }
    suppressedByPress = false;
    lastPick = null;
    if (pointer !== null) scheduleFrame();
  }

  function onScrollOrWheel() {
    hide();
    if (pointer !== null) scheduleMotionRecheck();
  }

  function setEnabled(next) {
    // The option only means something while the card is on.
    setControlAvailability(categoriesToggle, next ? null : 'the cell card is off; turn Show cell info on first');
    if (next === enabled) return;
    enabled = next;
    if (enabled) {
      prepare();
    } else {
      cancelIdle();
      cancelCountIdle();
      cancelPredictionRead();
      cancelRest();
      cancelFrame();
      clearHold();
      pointer = null;
      hide();
    }
  }

  const listeners = [];
  function listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  }

  listen(toggle, 'change', () => setEnabled(toggle.checked === true));
  listen(categoriesToggle, 'change', () => refresh());
  listen(canvas, 'pointermove', onPointerMove, { passive: true });
  listen(canvas, 'pointermove', onPointerMoveTouch, { passive: true });
  listen(canvas, 'pointerleave', onPointerLeave, { passive: true });
  listen(canvas, 'pointerdown', onPointerDown, { passive: true });
  // Capture phase: a selection tool that captures the pointer and stops the
  // release from bubbling would otherwise leave the card suppressed for good.
  listen(view, 'pointerup', onPointerUp, { passive: true, capture: true });
  listen(view, 'pointercancel', onPointerUp, { passive: true, capture: true });
  listen(canvas, 'wheel', onScrollOrWheel, { passive: true });
  const forgetPointer = () => { pointer = null; hide(); };
  listen(view, 'blur', forgetPointer);
  // Captured or let go, the pointer is not where its last move said, and not every browser sends the plot a
  // `pointerleave` for it: the card waits for the next move.
  listen(ownerDocument, 'pointerlockchange', forgetPointer);

  // Views are added, removed and re-dimensioned while the card is on; each
  // of those can present a pane whose index is not built yet.
  const prepareAgain = () => {
    if (!enabled) return;
    prepare();
    refresh();
  };
  // A recolored or refiltered pane changes what the resting card says.
  function refresh() {
    countsMemo = null;
    cancelCountIdle();
    if (!enabled) return;
    shownKey = '';
    lastPick = null;
    lastMiss = null;
    if (pointer !== null) scheduleFrame();
  }
  listeners.push(viewer.onPresentedViewStateChanged(() => {
    sceneGeneration += 1;
  }));
  // Nothing is looked up while the graphics context is lost; restored, the
  // panes' indexes are asked for again, as when the card is turned on.
  listeners.push(viewer.onGraphicsReset(phase => {
    if (phase === 'lost') {
      cancelIdle();
      cancelFrame();
      hide();
    } else if (phase === 'restored') {
      prepareAgain();
    }
  }));
  const stateEvents = [
    ['view:representation-changed', prepareAgain],
    ['visibility:changed', prepareAgain],
    ['field:changed', refresh]
  ];
  if (typeof state.on === 'function') {
    for (const [name, handler] of stateEvents) state.on(name, handler);
    listeners.push(() => {
      for (const [name, handler] of stateEvents) state.off(name, handler);
    });
  }

  setEnabled(toggle.checked === true);

  return {
    isEnabled: () => enabled,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      setEnabled(false);
      if (motionTimer !== 0) view.clearTimeout(motionTimer);
      for (const remove of listeners.splice(0)) remove();
      parts.card.remove();
    }
  };
}
