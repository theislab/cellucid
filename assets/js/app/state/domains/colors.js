/**
 * @fileoverview The `colors` state domain: how each view colors each field.
 *
 * Value: `{views: [ViewColors, …]}` (live first, then kept views:
 * `view-list.js`), each `ViewColors` a list of the fields whose colors
 * differ from the field's opening state, in reference order:
 *
 *     {field: {source, key, of?}|{source, user},   // fields.js
 *      colors?: [{category: label, color: '#rrggbb'}, …],
 *                              // categories recolored (the bytes drawn), in category
 *                              // order, then labels held for cells not open yet
 *      colormap?: id,          // a color map other than the field's default; a
 *                              // categorical's palette its colors were set from
 *                              // (`setCategoryPalette`), which its legend shows
 *      range?: {min, max},     // a continuous color range other than the data's
 *      log?: boolean,          // log color scale as a person set it; without it
 *                              // the field's default holds (on for a gene shown
 *                              // as counts)
 *      rescale?: false,        // the color scale spans the data, not the color range
 *      zeroGray?: boolean,     // gray for zero as a person set it; without it the
 *                              // field's default holds (on for a gene)
 *      smallOnTop?: true}      // a categorical's small groups drawn on top
 *
 * A category's color is recorded only when it differs from the color its
 * position opens with (the file's palette, else Cellucid's), by label. A
 * color range is measured against the field's data, never its filter, so a
 * filter change is the `filters` domain's alone.
 *
 * Restore changes only the fields whose entry differs, in each view whose
 * colors differ, through the methods the legend uses (`setCategoryStates`),
 * and draws the field a view is colored by again.
 *
 * @module app/state/domains/colors
 */

import { compareRefs, entryOfGroupsHere, groupsRef, categoryPlaces, loadFields, requireCategoriesOf, requireField, refId, whenGenesListed } from './fields.js';
import { differingViews, inEachView, requireViewsFit, viewIdsOf, viewOwner, viewPart, viewPartRead } from './view-list.js';
import { describePerViewFields } from './filters.js';
import { holdsColorState } from '../../utils/view-field-state.js';
import { pendingCategoryState, holdPendingCategoryState } from '../managers/field/pending-categories.js';
import { fieldsOfView } from '../managers/field/genes-read.js';
import { defaultCategoryColors } from '../../utils/category-state.js';
import { requireCategoryPalette } from '../../../data/palettes.js';
import { requireColormap } from '../managers/color-manager.js';
import { HEX_COLOR, bytesOfHex, hexOfBytes, hexOfRgb01, rgb01OfHex } from '../../../utils/hex-color.js';

const RANGE_EPSILON = 1e-6;

/** A color a value holds (`#rrggbb`) as its bytes. */
function bytesOfColor(color) {
  if (!HEX_COLOR.test(color)) throw new TypeError(`A field's colors give each category's color as #rrggbb, not ${JSON.stringify(color)}.`);
  return bytesOfHex(color);
}

/** A color a value holds (`#rrggbb`) as 0–1 channels. */
function rgb01OfColor(color) {
  bytesOfColor(color);
  return rgb01OfHex(color);
}

/**
 * The default color bytes of a field's categories (a function of position
 * and the file's palette), made once per category list and count.
 */
const DEFAULTS = new WeakMap();
function defaultsOf(field) {
  let entry = DEFAULTS.get(field.categories);
  if (entry === undefined || entry.palette !== (field.palette ?? null) || entry.count !== field.categories.length) {
    entry = { palette: field.palette ?? null, count: field.categories.length, colors: defaultCategoryColors(field) };
    DEFAULTS.set(field.categories, entry);
  }
  return entry.colors;
}

/**
 * One field's colors, or null when they are the field's opening colors. Gray
 * for zero is recorded as it was set, whatever its default: the default moves
 * with the data mapping, and a value that moved with it would read as a change
 * no one made.
 *
 * @param {object} field
 * @param {'obs'|'var'} source
 */
export function captureFieldColors(field, source) {
  const entry = {};
  if (field.kind === 'category') {
    const colors = [];
    const own = field._categoryColors;
    if (own instanceof Uint8Array && Array.isArray(field.categories) && own.length === field.categories.length * 3) {
      const defaults = defaultsOf(field);
      for (let i = 0; i < field.categories.length; i++) {
        const at = i * 3;
        if (own[at] !== defaults[at] || own[at + 1] !== defaults[at + 1] || own[at + 2] !== defaults[at + 2]) {
          colors.push({ category: field.categories[i], color: hexOfBytes(own[at], own[at + 1], own[at + 2]) });
        }
      }
    }
    for (const { categoryName, color } of pendingCategoryState(field).colors) {
      colors.push({ category: categoryName, color: hexOfRgb01(color) });
    }
    if (colors.length > 0) entry.colors = colors;
    if (typeof field._colormapId === 'string') entry.colormap = field._colormapId;
    if (field._smallGroupsOnTop === true) entry.smallOnTop = true;
  } else if (field.kind === 'continuous') {
    const range = field._continuousColorRange;
    const stats = field._continuousStats;
    if (range != null && stats !== undefined
      && (Math.abs(range.min - stats.min) > RANGE_EPSILON || Math.abs(range.max - stats.max) > RANGE_EPSILON)) {
      entry.range = { min: range.min, max: range.max };
    }
    if (typeof field._useLogScale === 'boolean') entry.log = field._useLogScale;
    if (field._useFilterColorRange === false) entry.rescale = false;
    if (typeof field._zeroGray === 'boolean') entry.zeroGray = field._zeroGray;
    if (typeof field._colormapId === 'string') entry.colormap = field._colormapId;
  }
  return Object.keys(entry).length === 0 ? null : { field: groupsRef(field, source), ...entry };
}

const mayHoldColors = field => holdsColorState(field) || (field.kind === 'category' && pendingCategoryState(field).colors.length > 0);

/** One view's colors (`ViewColors`): `owner`'s fields (the state's or a kept view's). */
export function captureViewColors(owner) {
  const entries = [];
  for (const { field, source } of fieldsOfView(owner)) {
    if (field === null || typeof field !== 'object' || !mayHoldColors(field)) continue;
    const entry = captureFieldColors(field, source);
    if (entry !== null) entries.push(entry);
  }
  return entries.sort((a, b) => compareRefs(a.field, b.field));
}

/** Put one field of the focused view to `entry` (null: its opening colors), inside a batch. */
function applyFieldColors(state, field, entry, place) {
  if (field.kind === 'category') {
    state.ensureCategoryMetadata(field);
    const wanted = defaultsOf(field).slice();
    const held = [];
    for (const { category, color } of entry?.colors ?? []) {
      const index = place.get(category);
      if (index === undefined) {
        held.push({ categoryName: category, color: rgb01OfColor(color) });
        continue;
      }
      wanted.set(bytesOfColor(color), index * 3);
    }
    const own = field._categoryColors;
    const colors = [];
    for (let i = 0; i < field.categories.length; i++) {
      const at = i * 3;
      if (own[at] !== wanted[at] || own[at + 1] !== wanted[at + 1] || own[at + 2] !== wanted[at + 2]) {
        colors.push({ index: i, rgb: [wanted[at] / 255, wanted[at + 1] / 255, wanted[at + 2] / 255] });
      }
    }
    if (colors.length > 0) state.setCategoryStates(field, { visibility: [], colors });
    holdPendingCategoryState(field, { visibility: pendingCategoryState(field).visibility, colors: held });
    if (entry?.colormap !== undefined) field._colormapId = requireCategoryPalette(entry.colormap).id;
    else delete field._colormapId;
    state.setSmallGroupsOnTop(field, entry?.smallOnTop === true);
    return;
  }
  const { stats } = state.ensureContinuousMetadata(field);
  const range = entry?.range ?? stats;
  field._continuousColorRange = { min: range.min, max: range.max };
  field._useFilterColorRange = entry?.rescale !== false;
  // Unset, a log scale and gray for zero follow the field's default.
  if (entry?.log === undefined) delete field._useLogScale;
  else field._useLogScale = entry.log;
  if (entry?.zeroGray === undefined) delete field._zeroGray;
  else field._zeroGray = entry.zeroGray;
  // Unset, the color map is the field's default (`colormapOf`).
  if (entry?.colormap === undefined) delete field._colormapId;
  else field._colormapId = requireColormap(entry.colormap).id;
}

async function restoreFocusedColors(state, target, signal) {
  const current = new Map(captureViewColors(state).map(entry => [refId(entry.field), entry]));
  const wanted = new Map(target.map(entry => [refId(entry.field), entry]));
  const changed = [...new Set([...current.keys(), ...wanted.keys()])]
    .filter(id => JSON.stringify(current.get(id) ?? null) !== JSON.stringify(wanted.get(id) ?? null));
  if (changed.length === 0) return;
  const refs = changed.map(id => (wanted.get(id) ?? current.get(id)).field);
  if (refs.some(ref => ref.source === 'var')) await whenGenesListed(state, refs, signal);
  const found = refs.map(ref => requireField(state, ref, {}, 'the colors'));
  await loadFields(state, refs, found, signal);
  const lookups = {};
  const fields = refs.map(ref => requireField(state, ref, lookups, 'the colors').field);
  const places = fields.map(field => (field.kind === 'category' ? categoryPlaces(field) : null));
  // Everything named is checked before anything changes: a restore refused leaves every color as it was.
  const entries = fields.map((field, i) => entryOfGroupsHere(field, wanted.get(changed[i]) ?? null, { domain: 'colors', what: 'colors' }));
  fields.forEach((field, i) => {
    const entry = entries[i];
    if (entry?.colormap !== undefined) (places[i] === null ? requireColormap : requireCategoryPalette)(entry.colormap);
    if (places[i] === null) return;
    const colors = entry?.colors ?? [];
    for (const { color } of colors) bytesOfColor(color);
    requireCategoriesOf(field, places[i], colors.map(({ category }) => category), 'A color');
  });
  state.beginBatch();
  try {
    fields.forEach((field, i) => applyFieldColors(state, field, entries[i], places[i]));
  } finally {
    state.endBatch();
  }
  // The field the view is colored by is drawn in its colors again
  // (categories are drawn by the batch's end, `endBatch`).
  const active = state.getActiveField();
  if (active !== null && fields.includes(active) && active.kind === 'continuous' && active.loaded === true) {
    state.updateColorsContinuous(active);
    state._pushColorsToViewer();
  }
  state._syncActiveContext();
}

/** What differs between two entries of one field, a line each; `withheld` as the filters' (`filters.js` `describeEntry`). */
function describeEntry(label, before, after, withheld) {
  const lines = [];
  const a = before ?? {};
  const b = after ?? {};
  const colorsA = new Map((a.colors ?? []).map(({ category, color }) => [category, color]));
  const recolored = (b.colors ?? []).filter(({ category, color }) => colorsA.get(category) !== color).map(({ category }) => String(category));
  const reset = [...colorsA.keys()].filter(category => !(b.colors ?? []).some(entry => entry.category === category)).map(String);
  if (recolored.length > 0) lines.push(`${label}: recolored ${recolored.slice(0, 3).join(', ')}${recolored.length > 3 ? ` and ${recolored.length - 3} more` : ''}`);
  if (reset.length > 0) lines.push(`${label}: default color for ${reset.slice(0, 3).join(', ')}${reset.length > 3 ? ` and ${reset.length - 3} more` : ''}`);
  if ((a.colormap ?? null) !== (b.colormap ?? null)) {
    // A categorical's is the palette its colors were set from.
    const what = a.colors !== undefined || b.colors !== undefined ? 'palette' : 'color map';
    lines.push(`${label}: ${what} ${b.colormap ?? 'default'}`);
  }
  if (JSON.stringify(a.range ?? null) !== JSON.stringify(b.range ?? null)) {
    const range = withheld ? 'another color range' : `color range ${b.range?.min} to ${b.range?.max}`;
    lines.push(`${label}: ${b.range ? range : 'color range of the data'}`);
  }
  if (a.log !== b.log) lines.push(`${label}: ${b.log === undefined ? 'default' : b.log ? 'log' : 'linear'} color scale`);
  if ((a.rescale !== false) !== (b.rescale !== false)) lines.push(`${label}: colors ${b.rescale === false ? 'span the data' : 'span the range'}`);
  if (a.zeroGray !== b.zeroGray) lines.push(`${label}: zeros ${b.zeroGray === undefined ? 'by default' : b.zeroGray ? 'gray' : 'colored'}`);
  if ((a.smallOnTop === true) !== (b.smallOnTop === true)) lines.push(`${label}: small groups ${b.smallOnTop ? 'on top' : 'not on top'}`);
  return lines;
}

/**
 * @param {{state: object, viewer: object, refreshUi: () => void}} options
 */
export function createColorsDomain({ state, viewer, refreshUi }) {
  return {
    // A step read the view it acted in: staleness compares that view's part alone.
    partRead: viewPartRead,
    part: viewPart,
    capture() {
      return { views: viewIdsOf(viewer).map(id => captureViewColors(viewOwner(state, id))) };
    },
    async restore(value, { signal = null } = {}) {
      const ids = viewIdsOf(viewer);
      requireViewsFit(value, ids, 'colors');
      const current = ids.map(id => captureViewColors(viewOwner(state, id)));
      const indices = differingViews(current, value.views);
      await inEachView(state, ids, indices, (_viewId, index) => restoreFocusedColors(state, value.views[index], signal));
      if (indices.length > 0) refreshUi();
    },
    /** `context.liveHidden`: the live view is hidden at the later value (`views` domain), so the list numbers the kept views from 1; `context.viewLabels`: the views' names there (`viewLabelsInValue`); `context.withheld`: for a reader sent names and summaries only. */
    describe(a, b, { liveHidden = false, viewLabels = null, withheld = false } = {}) {
      return describePerViewFields(state, a, b, describeEntry, { liveHidden, viewLabels, withheld });
    },
  };
}
