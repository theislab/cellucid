/**
 * @fileoverview Copy-on-write ownership of the per-cell view arrays.
 *
 * Every view context (the live view and each kept view) owns three per-cell
 * arrays: RGBA colors, transparency and the cell visibility mask. A kept view
 * starts out sharing all three with the view it was kept from, so keeping a
 * view costs no per-cell bytes until one of the views actually diverges. Each
 * writer asks this module for a writable array first, and an array another
 * view still holds is copied at that moment, so no view ever observes another
 * view's write.
 *
 * Colors carry one more rule. The viewer and renderer keep a snapshot's colors
 * by reference (the renderer's snapshot store never copies them), so an array
 * once handed to a snapshot is frozen: it is never written again, and any view
 * that recolors from it writes a copy.
 *
 * Each colors array also carries what coloured it, as the density ink reads
 * it (`rendering/ink/ink-coloring.js`): the writer records it beside its
 * write (`recordInkColoring`), and it moves with the array from view to view
 * as the array does.
 *
 * @module state/managers/per-cell-array-ownership
 */

import { firstNonBinaryByte } from '../../../rendering/alpha-visibility.js';
import { fillNeutralGray } from '../../../rendering/neutral-gray.js';
import {
  CATEGORICAL_INK_COLORING,
  NEUTRAL_INK_COLORING,
  requireInkColoring,
} from '../../../rendering/ink/ink-coloring.js';
import { ContractError } from '../../../utils/errors.js';

/** Colors arrays handed to a snapshot view; never written again. */
const SNAPSHOT_PUBLISHED_COLORS = new WeakSet();

/**
 * How many times each transparency array, each cell visibility mask and each
 * colors array was handed out for writing. A result derived from one array (a
 * visibility pass, `filter-manager.js`; a smoke volume, `getSmokeDensitySource`)
 * records its count and stays valid while the count does, whichever view
 * holds the array by then.
 */
const TRANSPARENCY_WRITES = new WeakMap();
const MASK_WRITES = new WeakMap();
const COLOR_WRITES = new WeakMap();

/**
 * @param {Uint8Array} colors
 * @returns {number} How many times `colors` was handed out for writing.
 */
export function colorArrayWrites(colors) {
  return COLOR_WRITES.get(colors) ?? 0;
}

/** What coloured each colors array (`recordInkColoring`). */
const INK_COLORINGS = new WeakMap();

/**
 * Record what coloured `colors`, as its writer wrote them.
 *
 * @param {Uint8Array} colors
 * @param {import('../../../rendering/ink/ink-coloring.js').InkColoring} coloring
 */
export function recordInkColoring(colors, coloring) {
  INK_COLORINGS.set(colors, requireInkColoring(coloring));
}

/**
 * What each colors array a category field colored holds: the field's codes,
 * the RGBA word of each code, and the array's write count then
 * (`recordCategoryColors`). `published`: the viewer has been given them since.
 */
const CATEGORY_COLORS = new WeakMap();

/**
 * Record that `colors` holds, for every cell, the word of `words` its code
 * names.
 *
 * @param {Uint8Array} colors
 * @param {ArrayBufferView} codes - never written in place once a field holds them
 * @param {Uint32Array} words - one a category, then the missing value's
 */
export function recordCategoryColors(colors, codes, words) {
  CATEGORY_COLORS.set(colors, { codes, words, writes: colorArrayWrites(colors), published: false });
}

/** Record that a view's viewer was given `colors` as they are now. */
export function recordColorsPublished(colors) {
  const held = CATEGORY_COLORS.get(colors);
  if (held !== undefined && held.writes === colorArrayWrites(colors)) held.published = true;
}

/**
 * Whether `colors` already holds exactly what writing `words` by `codes`
 * would write, and the viewer was given them: neither has to happen again.
 *
 * @param {Uint8Array} colors
 * @param {ArrayBufferView} codes
 * @param {Uint32Array} words
 * @returns {boolean}
 */
export function holdsPublishedCategoryColors(colors, codes, words) {
  const held = CATEGORY_COLORS.get(colors);
  return held !== undefined
    && held.published
    && held.writes === colorArrayWrites(colors)
    && held.codes === codes
    && held.words.length === words.length
    && held.words.every((word, index) => word === words[index]);
}

/**
 * What coloured `colors`: none when every cell holds the neutral gray, the
 * record of its writer otherwise; an array no writer recorded (colors given
 * whole, as a session's view) mixes its colours.
 *
 * @param {Uint8Array} colors
 * @returns {Readonly<import('../../../rendering/ink/ink-coloring.js').InkColoring>}
 */
export function inkColoringOf(colors) {
  if (NEUTRAL_COLORS.has(colors)) return NEUTRAL_INK_COLORING;
  return INK_COLORINGS.get(colors) ?? CATEGORICAL_INK_COLORING;
}

/**
 * Tell a viewer what coloured a view's colors (`inkColoringOf`), which its
 * density ink mixes by.
 *
 * @param {{setInkColoring?: Function}|null|undefined} viewer
 * @param {string} viewId
 * @param {Uint8Array} colors - the colors that view now draws
 */
export function publishInkColoring(viewer, viewId, colors) {
  if (typeof viewer?.setInkColoring !== 'function') return;
  viewer.setInkColoring(viewId, inkColoringOf(colors));
}

/**
 * @param {Uint8Array} transparency
 * @returns {number} How many times `transparency` was handed out for writing.
 */
export function transparencyArrayWrites(transparency) {
  return TRANSPARENCY_WRITES.get(transparency) ?? 0;
}

/**
 * Record on `state` the transparency array (and its write count) whose bytes
 * the viewer now holds for `viewId`, or forget it (`null`).
 */
export function recordViewerTransparency(state, viewId, transparency) {
  state._viewerTransparency ??= new Map();
  if (transparency === null) state._viewerTransparency.delete(viewId);
  else state._viewerTransparency.set(viewId, { transparency, writes: transparencyArrayWrites(transparency) });
}

/**
 * @param {Uint8Array} mask
 * @returns {number} How many times `mask` was handed out for writing.
 */
export function cellVisibilityMaskWrites(mask) {
  return MASK_WRITES.get(mask) ?? 0;
}

/**
 * Record that `colors` was handed to a snapshot view.
 *
 * @param {Uint8Array} colors
 */
export function markSnapshotPublishedColors(colors) {
  SNAPSHOT_PUBLISHED_COLORS.add(colors);
}

/**
 * Whether a stored view context other than the active one holds `array`.
 *
 * @param {{viewContexts?: Map<string, object>, activeViewId?: string}} state
 * @param {ArrayBufferView} array
 * @returns {boolean}
 */
function isHeldByInactiveView(state, array) {
  const contexts = state.viewContexts;
  if (!(contexts instanceof Map)) return false;
  const activeId = String(state.activeViewId);
  for (const [viewId, ctx] of contexts) {
    if (viewId === activeId || ctx === null || typeof ctx !== 'object') continue;
    if (
      ctx.colorsArray === array
      || ctx.categoryTransparency === array
      || ctx.cellVisibilityMask === array
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The active view's colors, safe to write in place.
 *
 * @param {object} state - DataState (or an equivalent view owner).
 * @returns {Uint8Array}
 */
export function writableColors(state) {
  const colors = state.colorsArray;
  if (
    SNAPSHOT_PUBLISHED_COLORS.has(colors)
    || isHeldByInactiveView(state, colors)
  ) {
    state.colorsArray = new Uint8Array(colors);
    // The copy holds the same colours, coloured by the same field.
    const coloring = INK_COLORINGS.get(colors);
    if (coloring !== undefined) INK_COLORINGS.set(state.colorsArray, coloring);
  }
  const writable = state.colorsArray;
  NEUTRAL_COLORS.delete(writable);
  COLOR_WRITES.set(writable, colorArrayWrites(writable) + 1);
  return writable;
}

/**
 * Colors arrays whose every cell holds the opaque neutral gray
 * (`fillNeutralGray`) since they were last handed out by `writableColors`.
 */
const NEUTRAL_COLORS = new WeakSet();

/**
 * A new colors array of `pointCount` cells, opaque neutral gray.
 *
 * @param {number} pointCount
 * @returns {Uint8Array}
 */
export function createNeutralColors(pointCount) {
  const colors = fillNeutralGray(new Uint8Array(pointCount * 4));
  NEUTRAL_COLORS.add(colors);
  return colors;
}

/**
 * The active view's colors, opaque neutral gray, written only when they do
 * not already hold it.
 *
 * @param {object} state
 * @returns {Uint8Array}
 */
export function writableNeutralColors(state) {
  const colors = state.colorsArray;
  if (
    NEUTRAL_COLORS.has(colors)
    && !SNAPSHOT_PUBLISHED_COLORS.has(colors)
    && !isHeldByInactiveView(state, colors)
  ) {
    return colors;
  }
  const writable = writableColors(state);
  fillNeutralGray(writable);
  NEUTRAL_COLORS.add(writable);
  return writable;
}

/**
 * The active view's transparency, safe to write in place. The viewer copies
 * every transparency it accepts, so only stored contexts can share this array.
 *
 * @param {object} state
 * @returns {Uint8Array}
 */
export function writableTransparency(state) {
  const transparency = state.categoryTransparency;
  if (isHeldByInactiveView(state, transparency)) {
    state.categoryTransparency = new Uint8Array(transparency);
  }
  // Every transparency write goes through here, so these counters move on
  // every write: results derived from the array (category counts, visibility
  // passes) compare them instead of rescanning the array.
  state._transparencyEpoch = transparencyEpoch(state) + 1;
  const writable = state.categoryTransparency;
  TRANSPARENCY_WRITES.set(writable, transparencyArrayWrites(writable) + 1);
  return writable;
}

/**
 * How many times the state's transparency has been handed out for writing.
 *
 * @param {object} state
 * @returns {number}
 */
export function transparencyEpoch(state) {
  return Number.isSafeInteger(state._transparencyEpoch)
    ? state._transparencyEpoch
    : 0;
}

/**
 * Masks proven to hold only 0 and 1 since their last write. Every write goes
 * through `writableCellVisibilityMask`, which withdraws the proof, so a mask
 * is checked once per change instead of on every visibility computation.
 */
const PROVEN_BINARY_MASKS = new WeakSet();

/**
 * The active view's cell visibility mask, safe to write in place.
 *
 * @param {object} state
 * @returns {Uint8Array}
 */
export function writableCellVisibilityMask(state) {
  const mask = state.cellVisibilityMask;
  if (isHeldByInactiveView(state, mask)) {
    state.cellVisibilityMask = new Uint8Array(mask);
  }
  const writable = state.cellVisibilityMask;
  PROVEN_BINARY_MASKS.delete(writable);
  ALL_SHOWN_MASKS.delete(writable);
  MASK_WRITES.set(writable, cellVisibilityMaskWrites(writable) + 1);
  return writable;
}

/**
 * A new cell visibility mask that shows every cell; it holds only 1s, so it
 * is proven binary as it is made.
 *
 * @param {number} pointCount
 * @returns {Uint8Array}
 */
export function createShownCellVisibilityMask(pointCount) {
  const mask = new Uint8Array(pointCount).fill(1);
  PROVEN_BINARY_MASKS.add(mask);
  ALL_SHOWN_MASKS.add(mask);
  return mask;
}

/**
 * Masks made by `createShownCellVisibilityMask` and not handed out for
 * writing since: every entry is 1.
 */
const ALL_SHOWN_MASKS = new WeakSet();

/**
 * Whether every entry of `mask` is known to be 1 (it was made showing every
 * cell and has not been handed out for writing since).
 *
 * @param {Uint8Array} mask
 * @returns {boolean}
 */
export function isAllShownCellVisibilityMask(mask) {
  return ALL_SHOWN_MASKS.has(mask);
}

/**
 * Require every entry of a cell visibility mask to be exactly 0 or 1.
 *
 * @param {Uint8Array} mask
 * @returns {Uint8Array}
 */
export function requireBinaryCellVisibilityMask(mask) {
  if (PROVEN_BINARY_MASKS.has(mask)) return mask;
  const index = firstNonBinaryByte(mask);
  if (index >= 0) {
    throw new ContractError('visibility-mask-value', `Cell visibility mask entry ${index} must be exactly 0 or 1.`);
  }
  PROVEN_BINARY_MASKS.add(mask);
  return mask;
}
