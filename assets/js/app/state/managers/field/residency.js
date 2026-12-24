/**
 * @fileoverview Byte-bounded residency of loaded field data.
 *
 * A loaded field keeps its per-cell arrays (continuous values, category codes,
 * outlier quantiles) on its field object, and every view context shares them.
 * Nothing but this module releases them: a cache bounded by entry count drops
 * only its own reference while the field objects keep the arrays alive, so
 * browsing genes would grow the heap by four bytes per cell per gene until
 * the tab ran out of memory.
 *
 * Arrays a view still needs are always resident: the active field of every
 * view, every field carrying filter state in any view (every filter applies
 * whatever is colored, and a disabled filter or a deleted field can come back
 * without a reload), every field mid-load, and a user-defined field's own
 * arrays, which no file can give back (its codes, a pushed column's values:
 * only a copy of a file's column reads its values again). A released field
 * keeps what was set on it, its colors, every category shown and its full
 * range; the visibility pass reads no array for those. An inactive gene whose column has a
 * sparse form (`data/column-forms.js`: nearly every gene) keeps that form
 * alone, its entries instead of four bytes a cell, and
 * selecting it again makes its column from the form without a read
 * (`compactedColumn`). The remaining inactive fields are released
 * least-recently-used first while their bytes exceed the inactive-field
 * budget (`data/memory-budget.js`, a share of the device memory the browser
 * reports); selecting one again reloads it. The budget only decides what is
 * kept warm: a field of any size is loaded and shown.
 *
 * Release runs when the active field changes, and whenever the memory model
 * trims (`data/memory-budget.js`: over budget, and down to nothing when the
 * page is hidden, so any tab switch releases every inactive field). A reader
 * that loads several fields before using them reads again what went meanwhile
 * (`state/domains/fields.js` `loadFields`); a batch is never trimmed.
 *
 * @module state/managers/field/residency
 */

import { residencyBudgetBytes } from '../../../../data/memory-budget.js';
import { cellsReadOf, columnFormOf, noteCellsRead, noteColumnForm } from '../../../../data/column-forms.js';
import { allocateTypedArray } from '../../../../utils/large-arrays.js';
import { fieldIdentity, isModalityFeature } from '../../../utils/field-identity.js';
import { hasCategoryFilter, hasOutlierFilter, hasRangeFilter } from '../filter-manager.js';
import { datasetFieldCount } from './genes-read.js';

const FIELD_ARRAY_KEYS = Object.freeze(['values', 'codes', 'outlierQuantiles']);

function viewsOf(state) {
  const views = [state];
  if (state.viewContexts instanceof Map) {
    for (const ctx of state.viewContexts.values()) {
      if (ctx === null || typeof ctx !== 'object') continue;
      // The active view's context shares the state's own inventories
      // (view-context-core.js `_syncActiveContext`); walking them twice would
      // only repeat the state's answer.
      if (ctx.obsData === state.obsData && ctx.varData === state.varData) continue;
      views.push(ctx);
    }
  }
  return views;
}

/**
 * Whether a field carries a filter in some state (enabled or not): its arrays
 * stay, since every filter applies whatever is colored.
 */
export function hasFilterState(field) {
  // A deleted field's filter applies again when the field comes back.
  const kept = field._isDeleted === true ? { ...field, _isDeleted: false } : field;
  return kept.kind === 'category' ? hasCategoryFilter(kept) || hasOutlierFilter(kept) : hasRangeFilter(kept);
}

/**
 * Whether a field's arrays exist nowhere else: a user-defined field's, unless
 * it is a copy of a file's continuous column, which reads its values again
 * from its source (`field/loading.js`).
 */
function holdsOnlyCopy(field) {
  if (field._isUserDefined !== true) return false;
  return !(field.kind === 'continuous' && typeof field._sourceField?.sourceKey === 'string');
}

/**
 * Where a dataset's own fields are by what each is (`fieldIdentity`), made
 * once per field list and kept while it has as many of them. Every view's
 * copy of a gene list has its genes at the same places, so theirs is one,
 * kept by the record they share (`genes-read.js`). The residency questions
 * are asked on every memory report (each worker report, each working-set
 * change), so they look up the few cached keys here instead of walking every
 * gene.
 *
 * @type {WeakMap<object, {length: number, positions: Map<string, number>}>}
 */
const inventoryIndexes = new WeakMap();

const indexOwnerOf = inventory => inventory.genesRead ?? inventory.fields;

function inventoryIndex(inventory) {
  const { fields } = inventory;
  const length = datasetFieldCount(fields);
  const known = inventoryIndexes.get(indexOwnerOf(inventory));
  if (known !== undefined && known.length === length) return known.positions;
  const positions = new Map();
  for (let index = 0; index < length; index++) {
    const field = fields[index];
    if (field !== null && typeof field === 'object') positions.set(fieldIdentity(field), index);
  }
  inventoryIndexes.set(indexOwnerOf(inventory), { length, positions });
  return positions;
}

/**
 * The field cached under `key` in a view's list (undefined: none), the
 * dataset's or one that follows them, checked against the field itself: an
 * index that no longer matches is made again.
 *
 * @param {{fields: object[]}} inventory
 * @param {string} key
 * @returns {object|undefined}
 */
function cachedField(inventory, key) {
  const { fields } = inventory;
  const is = field => field !== null && typeof field === 'object' && fieldIdentity(field) === key;
  const at = inventoryIndex(inventory).get(key);
  if (at === undefined) return fields.slice(datasetFieldCount(fields)).find(is);
  if (is(fields[at])) return fields[at];
  inventoryIndexes.delete(indexOwnerOf(inventory));
  return fields[inventoryIndex(inventory).get(key)];
}

/**
 * Cache keys whose arrays some view needs right now, per source, among the
 * cached ones (no other key holds bytes): each view's active field, cached
 * fields mid-load or carrying filter state, user-defined fields' own arrays,
 * and the sources of loaded user-defined aliases. The work is the views times the cached keys and
 * aliases, not the inventories' length.
 *
 * @param {object} state
 * @param {Array<[string, Map]>} caches - `[source, cache]` pairs
 * @returns {{obs: Set<string>, var: Set<string>}}
 */
function keysInUse(state, caches) {
  const inUse = { obs: new Set(), var: new Set() };
  for (const view of viewsOf(state)) {
    for (const [source, cache] of caches) {
      const inventory = source === 'obs' ? view.obsData : view.varData;
      const fields = inventory?.fields;
      if (!Array.isArray(fields)) continue;
      const used = inUse[source];
      const activeIndex = view.activeFieldSource === source
        ? (source === 'obs' ? view.activeFieldIndex : view.activeVarFieldIndex)
        : -1;
      const active = Number.isInteger(activeIndex) && activeIndex >= 0 ? fields[activeIndex] : undefined;
      if (active !== null && typeof active === 'object') used.add(fieldIdentity(active));
      for (const field of fields.slice(datasetFieldCount(fields))) {
        // A copy of a file's column or gene shares its source's arrays, and a category made from one labels cells
        // opened later from them (`open-cells.js`): a source is read from the file, and its name is its key here. A
        // feature of another modality has arrays of its own.
        const { sourceKey, kind } = (isModalityFeature(field) ? null : field._sourceField) ?? {};
        if (field.loaded === true && typeof sourceKey === 'string') (kind === 'gene-expression' ? inUse.var : used).add(sourceKey);
      }
      for (const key of cache.keys()) {
        if (used.has(key)) continue;
        const field = cachedField(inventory, key);
        if (field !== undefined && (field._loadingPromise || hasFilterState(field) || holdsOnlyCopy(field))) used.add(key);
      }
    }
  }
  return inUse;
}

function entryBuffers(entry) {
  const buffers = [];
  for (const key of FIELD_ARRAY_KEYS) {
    const array = entry?.[key];
    if (ArrayBuffer.isView(array)) buffers.push(array.buffer);
  }
  // A gene kept as its sparse form.
  if (entry?.form) buffers.push(entry.form.indices.buffer, entry.form.values.buffer);
  return buffers;
}

/**
 * The column of a gene kept as its sparse form (`releaseInactiveFieldsOverBudget`),
 * made again from it, its form noted: what reading it again would give, bit
 * for bit, without a read. Null when the entry holds no form.
 *
 * @param {object|undefined} entry - The gene's cache entry
 * @returns {Float32Array|Float64Array|null}
 */
export function compactedColumn(entry) {
  const form = entry?.form ?? null;
  if (form === null) return null;
  const column = allocateTypedArray(form.values.constructor, form.length, 'Gene column');
  column.fill(Number.NaN, form.readRows);
  const { indices, values } = form;
  for (let k = 0; k < indices.length; k++) column[indices[k]] = values[k];
  if (entry.cellsRead !== null) noteCellsRead(column, entry.cellsRead);
  return noteColumnForm(column, form);
}

function releaseField(state, source, cacheKey) {
  for (const view of viewsOf(state)) {
    const inventory = source === 'obs' ? view.obsData : view.varData;
    if (!Array.isArray(inventory?.fields)) continue;
    const field = cachedField(inventory, cacheKey);
    if (field === undefined) continue;
    for (const key of FIELD_ARRAY_KEYS) delete field[key];
    field.loaded = false;
  }
}

/**
 * The inactive fields that may be released, least recently used first, and
 * the bytes they hold (each buffer once, none a field in use shares).
 *
 * @param {object} state
 * @returns {{candidates: Array<{source: string, cache: Map, key: string, buffers: ArrayBuffer[]}>, inactiveBytes: number}}
 */
function inactiveFields(state) {
  const caches = [
    ['obs', state._fieldDataCache],
    ['var', state._varFieldDataCache],
  ].filter(([, cache]) => cache && typeof cache.entries === 'function');
  if (caches.length === 0) return { candidates: [], inactiveBytes: 0 };

  const inUse = keysInUse(state, caches);
  const pinned = new Set();
  for (const [source, cache] of caches) {
    for (const [key, entry] of cache.entries()) {
      if (inUse[source].has(key)) {
        for (const buffer of entryBuffers(entry)) pinned.add(buffer);
      }
    }
  }

  // Candidates in recency order across both caches (`_fieldUseOrder` is the
  // shared clock; entries never touched sort first).
  const order = state._fieldUseOrder instanceof Map ? state._fieldUseOrder : null;
  const candidates = [];
  for (const [source, cache] of caches) {
    for (const [key, entry] of cache.entries()) {
      if (inUse[source].has(key)) continue;
      const buffers = entryBuffers(entry).filter(buffer => !pinned.has(buffer));
      if (buffers.length === 0) continue;
      candidates.push({
        source,
        cache,
        key,
        buffers,
        use: order?.get(`${source}\u0000${key}`) ?? 0,
      });
    }
  }
  candidates.sort((a, b) => a.use - b.use);

  const counted = new Set();
  let inactiveBytes = 0;
  for (const candidate of candidates) {
    for (const buffer of candidate.buffers) {
      if (counted.has(buffer)) continue;
      counted.add(buffer);
      inactiveBytes += buffer.byteLength;
    }
  }
  return { candidates, inactiveBytes };
}

/**
 * What the inactive fields hold, in bytes (the `inactiveFields` share the
 * memory model counts, `data/memory-budget.js`).
 *
 * @param {object} state
 * @returns {number}
 */
export function inactiveFieldBytes(state) {
  return inactiveFields(state).inactiveBytes;
}

/**
 * Release inactive field data, least recently used first, while it exceeds
 * `budgetBytes`.
 *
 * @param {object} state - DataState (or an equivalent owner of the two caches).
 * @param {number} [budgetBytes]
 * @returns {number} Bytes released.
 */
export function releaseInactiveFieldsOverBudget(
  state,
  budgetBytes = residencyBudgetBytes('inactiveFields')
) {
  const { candidates, inactiveBytes: held } = inactiveFields(state);
  const order = state._fieldUseOrder instanceof Map ? state._fieldUseOrder : null;
  // Every candidate buffer, so one shared by two fields is subtracted once.
  const counted = new Set(candidates.flatMap(candidate => candidate.buffers));
  let inactiveBytes = held;

  let released = 0;
  // An inactive gene with a sparse form keeps the form alone: its column's
  // bytes are released, whatever the budget, and it is made again from the
  // form when shown (`compactedColumn`).
  for (const candidate of candidates) {
    const entry = candidate.source === 'var' ? candidate.cache.get(candidate.key) : undefined;
    const form = columnFormOf(entry?.values);
    if (form === null || entry.codes !== undefined || entry.outlierQuantiles !== undefined) continue;
    const column = entry.values.buffer;
    if (!candidate.buffers.includes(column)) continue;
    candidate.cache.set(candidate.key, { form, cellsRead: cellsReadOf(entry.values) });
    releaseField(state, candidate.source, candidate.key);
    candidate.buffers = candidate.buffers.filter(buffer => buffer !== column);
    if (counted.delete(column)) {
      inactiveBytes -= column.byteLength;
      released += column.byteLength;
    }
  }
  for (const candidate of candidates) {
    if (inactiveBytes <= budgetBytes) break;
    // Kept as its form just now: its form is counted from the next release on.
    if (candidate.buffers.length === 0) continue;
    candidate.cache.delete(candidate.key);
    order?.delete(`${candidate.source}\u0000${candidate.key}`);
    releaseField(state, candidate.source, candidate.key);
    for (const buffer of candidate.buffers) {
      if (!counted.delete(buffer)) continue;
      inactiveBytes -= buffer.byteLength;
      released += buffer.byteLength;
    }
  }
  return released;
}

/**
 * Let go of every gene no view shows, filters by or copies: what was read of
 * them is not what the file answers now. Each is read again when it is next
 * chosen. `formsOnly`: of those kept as their sparse form alone.
 *
 * @param {object} state - DataState
 * @param {{formsOnly?: boolean}} [options]
 */
export function releaseInactiveGenes(state, { formsOnly = false } = {}) {
  for (const { source, cache, key } of inactiveFields(state).candidates) {
    if (source !== 'var' || (formsOnly && !cache.get(key)?.form)) continue;
    cache.delete(key);
    state._fieldUseOrder?.delete(`var\u0000${key}`);
    releaseField(state, 'var', key);
  }
}

/**
 * Record a use of one field's data on the shared recency clock.
 *
 * @param {object} state
 * @param {'obs'|'var'} source
 * @param {string} cacheKey
 */
export function touchFieldResidency(state, source, cacheKey) {
  if (!(state._fieldUseOrder instanceof Map)) {
    state._fieldUseOrder = new Map();
    state._fieldUseClock = 0;
  }
  state._fieldUseClock += 1;
  state._fieldUseOrder.set(`${source}\u0000${cacheKey}`, state._fieldUseClock);
}
