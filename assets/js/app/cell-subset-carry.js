/**
 * @fileoverview What a dataset read again with other cells (Open data, Cells
 * to open) needs beside its state domains, which put back what the person
 * made (`session/view-carry.js`), each cell by its **original position**
 * (`data/cell-identity.js`):
 *
 * - the cells hidden by hand in the view shown stay hidden from the first
 *   frame on (`restoreCarried`): their domain comes back after the views,
 *   and a view colored by a gene reads that gene for the new cells first;
 * - the cells newly open join what is derived from the file, as growing in
 *   place lets them (`takeInNewCells`): a category or range highlight group
 *   takes those in its category or range that are visible, a label made from
 *   a file's column (a copy, an edit, a consensus) labels them, a column made
 *   of a table gives them what it says of their category, and one of several
 *   columns together what they have in each (`DataState.takeInNewlyOpenCells`);
 *   any other column has none for them. What follows a gene takes in too the
 *   cells the gene was not read for before;
 * - one sentence says what was kept (`describeCarried`).
 *
 * Cells are matched by original position with typed arrays (each found by
 * binary search), so a carry holds a few bytes a cell whatever the count.
 *
 * Cells grown or cut in place (a larger or smaller share of the same method
 * and seed) carry nothing: what is shown stays (`open-cells-resize.js`).
 *
 * @module cell-subset-carry
 */

import { formatCountOf } from '../utils/format-units.js';

/**
 * The cells a reading had open, for telling which are newly open.
 *
 * @typedef {{kept: Uint32Array|null}} OpenBefore - Their original positions, ascending
 *   (`cell-identity.js` `kept`); null when every cell was open
 */

/**
 * Take what is carried from the dataset on screen.
 *
 * @param {object} state - The DataState
 * @param {{before: OpenBefore, behind: Map<number, Uint32Array>}|null} [untaken] - What was taken before the
 *   reading of the cells now open, when the cells newly open in it have not
 *   joined what is derived from the file yet
 * @returns {{hidden: Uint32Array, before: OpenBefore, behind: Map<number, Uint32Array>}}
 *   `hidden`: the original positions of the cells hidden by hand in the view
 *   shown; `before`: the cells open that what is derived from the file covers
 *   (which cells are newly open is told by it, `takeInNewCells`); `behind`:
 *   those of them whose value what follows a gene does not know
 *   (`DataState.followersBehind`)
 */
export function captureCarried(state, untaken = null) {
  const identity = state.cellIdentity;
  const mask = state.cellVisibilityMask;
  let hidden = 0;
  if (ArrayBuffer.isView(mask) && mask.length === state.pointCount) for (let i = 0; i < mask.length; i++) if (mask[i] === 0) hidden++;
  const hiddenCells = new Uint32Array(hidden);
  if (hidden > 0) {
    let at = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i] === 0) hiddenCells[at++] = i;
  }
  return {
    hidden: hidden === 0 ? hiddenCells : identity.toOriginal(hiddenCells),
    before: { kept: untaken === null ? identity.kept : cellsInBoth(untaken.before.kept, identity.kept) },
    behind: untaken === null ? state.followersBehind() : untaken.behind,
  };
}

/** The original positions in both of two ascending lists (null: every cell). */
function cellsInBoth(a, b) {
  if (a === null || b === null) return a ?? b;
  const both = new Uint32Array(Math.min(a.length, b.length));
  let count = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) {
      both[count++] = a[i++];
      j++;
    } else if (a[i] < b[j]) i++;
    else j++;
  }
  return both.slice(0, count);
}

/** Open positions `0 … n-1`. */
function openPositions(n) {
  const positions = new Uint32Array(n);
  for (let i = 0; i < n; i++) positions[i] = i;
  return positions;
}

/**
 * The open positions (ascending) of the cells `now` opens that `before`
 * did not: their original positions are not among `before`'s kept cells
 * (ascending, `cell-identity.js`; null when every cell was open).
 */
function newlyOpen(before, now, n) {
  if (before.kept === null) return new Uint32Array(0);
  const kept = before.kept;
  const originals = now.toOriginal(openPositions(n));
  const isNew = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const original = originals[i];
    let lo = 0;
    let hi = kept.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (kept[mid] < original) lo = mid + 1;
      else hi = mid;
    }
    if (lo === kept.length || kept[lo] !== original) {
      isNew[i] = 1;
      count++;
    }
  }
  const cells = new Uint32Array(count);
  let at = 0;
  for (let i = 0; i < n; i++) if (isNew[i] === 1) cells[at++] = i;
  return cells;
}

/**
 * Hide again what was hidden by hand, once the fields and the highlights are
 * back on the dataset now on screen (`session/view-carry.js` `giveBack`,
 * `first`), and count what was kept. What follows a gene waits from here on
 * for the cells newly open (`cellsCarried`, `DataState.takeInCellsKnown`).
 *
 * @param {object} state
 * @param {{hidden: Uint32Array}} carried
 * @param {{pages: Array<{groups: unknown[]}>}|null} highlights - The
 *   `highlights` domain's value taken before the reading
 * @returns {{groups: number, fields: number, hidden: number}} The highlight groups, the
 *   fields the person made, and the cells hidden by hand that are open
 */
export function restoreCarried(state, carried, highlights) {
  const identity = state.cellIdentity;
  state.cellsCarried = true;
  const groups = (highlights?.pages ?? []).reduce((count, page) => count + page.groups.length, 0);
  const { positions: hidden } = carried.hidden.length === 0 ? { positions: new Uint32Array(0) } : identity.fromOriginal(carried.hidden);
  if (hidden.length > 0) state.setCellVisibility(hidden, false);
  const fields = state.getUserDefinedFieldsRegistry().getAllFields().filter(field => field._isDeleted !== true).length;
  return { groups, fields, hidden: hidden.length };
}

/**
 * The cells open now that the reading before did not open (ascending
 * positions), given what is derived from the file as growing in place
 * gives the cells added (`DataState.takeInNewlyOpenCells`): the fields that
 * needs (the columns user-defined ones were made from, the fields of
 * category and range groups) are loaded first; one that cannot be leaves
 * what depends on it as it is. Nothing is looked at when no cell is newly
 * open or known or nothing is derived from the file, and nothing is given when other
 * cells were opened (or the app closed) while the fields were loaded.
 *
 * @param {object} state
 * @param {{before: OpenBefore, behind: Map<number, Uint32Array>}} carried
 * @returns {Promise<{fields: number, groups: number}>}
 */
export async function takeInNewCells(state, carried) {
  const identity = state.cellIdentity;
  const took = await givenToNewCells(state, carried);
  if (state.cellIdentity === identity) state.cellsCarried = false;
  return took;
}

/** `takeInNewCells`, whatever comes of it. */
async function givenToNewCells(state, carried) {
  const cells = newlyOpen(carried.before, state.cellIdentity, state.pointCount);
  if (cells.length === 0 && carried.behind.size === 0) return state.takeInNewlyOpenCells(cells);
  // The fields read: obs and genes by name.
  const wanted = { obs: new Set(), var: new Set() };
  for (const field of state.obsData?.fields ?? []) {
    const from = field?._isUserDefined === true && field.kind === 'category' ? field._sourceField : null;
    if (typeof from?.sourceKey === 'string') wanted[from.kind === 'gene-expression' ? 'var' : 'obs'].add(from.sourceKey);
    // Those a table's column or a combined one was made of; the person's own hold their categories.
    for (const { key } of field?._operation?.sources ?? []) if (key !== undefined) wanted.obs.add(key);
  }
  for (const page of state.getHighlightPages?.() ?? []) {
    for (const group of page.highlightedGroups ?? []) {
      if (group.type === 'category' || group.type === 'range') wanted[group.fieldSource === 'var' ? 'var' : 'obs'].add(group.fieldKey);
    }
  }
  if (wanted.obs.size === 0 && wanted.var.size === 0) return { fields: 0, groups: 0 };
  // The genes of the dataset read again are listed after its first view.
  const identity = state.cellIdentity;
  if (wanted.var.size > 0) {
    await state.whenGenesListed();
    await state.openFeatures([...wanted.var]);
  }
  const loads = [];
  for (const source of ['obs', 'var']) {
    const fields = (source === 'var' ? state.varData : state.obsData)?.fields ?? [];
    fields.forEach((field, index) => {
      if (field == null || field.loaded === true) return;
      if (!wanted[source].has(field._originalKey || field.key) && !wanted[source].has(field.key)) return;
      const load = source === 'var' ? state.ensureVarFieldLoaded(index, { silent: true }) : state.ensureFieldLoaded(index, { silent: true });
      loads.push(load.catch(() => null));
    });
  }
  await Promise.all(loads);
  // Other cells opened meanwhile, or the app was closed: nothing to give.
  if (state.cellIdentity !== identity || state.viewer?.isDisposed?.() === true) return { fields: 0, groups: 0 };
  return state.takeInNewlyOpenCells(cells, carried.behind);
}

/**
 * One sentence on what was carried, or '' when nothing was.
 *
 * @param {{groups: number, fields: number, hidden?: number}} outcome
 * @returns {string}
 */
export function describeCarried({ groups, fields, hidden = 0 }) {
  const parts = [];
  if (groups > 0) parts.push(formatCountOf(groups, 'highlight group'));
  if (fields > 0) parts.push(formatCountOf(fields, 'field you made', 'fields you made'));
  if (hidden > 0) parts.push(formatCountOf(hidden, 'cell hidden by hand', 'cells hidden by hand'));
  const listed = parts.length <= 2 ? parts.join(' and ') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return parts.length === 0 ? '' : `Kept ${listed} on the cells open now.`;
}
