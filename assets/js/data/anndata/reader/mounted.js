/**
 * The reader's mounted elements: what a computation made, presented as
 * part of the open dataset (`views/mounted.js`), so every other method
 * group reads a computed column, embedding or graph through the roots it
 * reads a stored one through, with no branch of its own.
 *
 * `mount(requests)` names the whole set to present; the reader applies the
 * difference. It keeps the two bases (the store as stored, and the open
 * cells' root) and builds `_fullRoot` and `_root` from them at every mount
 * (one object when the bases are one, so `_fullRoot === _root` still means
 * every cell in file order). The file's own keys keep their order and the
 * mounted ones follow in the order of the requests. A key the dataset
 * already has is refused, and so is a name Cellucid or anndata writes for
 * itself (`write/names.js` `computedKeyRefusal`); the one exception is an
 * element a writer of Cellucid made from a computed result
 * (`write/in-place.js` `writtenByCellucid`: an earlier save into the folder
 * wrote it, or a copy or a package's apply recorded it in
 * `uns['cellucid']['computed']`): a result is presented in its place,
 * keeping its key and its place in every list, until a save writes the
 * result there (`AnnDataReader.adoptFolderChanges`) or the result leaves.
 *
 * **Where an element is.** Each slot of `element-slots.js` is mounted at
 * its path: `raw.var` and `raw.varm` below `raw/` (the gene axis of
 * `raw.X`), a modality's own below `mod/<name>/`. A gene-axis element holds
 * one row a gene of its frame (the modality's `var`, or `raw/var`), checked
 * when its node is made. A modality's `var`, `varm`, `raw.var` and
 * `raw.varm` are at the root too when the root presents that modality's
 * features (the default modality's). A modality's per-cell element (`obs`,
 * `obsm`) is on the modality's own rows below its group, and is presented
 * on the cells as the MuData view presents a stored one (`views/mudata.js`:
 * `obs['<name>:<key>']`, `obsm['<name>:<key>']`, missing where the modality
 * did not measure a cell), through the same placing functions
 * (`views/modalities.js`), so a computed modality column is read, listed and
 * copied exactly as a stored one is.
 *
 * **What an element is.** Each is presented as the form it was written in
 * (`element-slots.js` `formOf`: what the request says, its slot's first
 * when it says none), by the node kinds of `views/mounted.js`: a data frame
 * over its rows (indexed by the names of its axis's rows on each base), a
 * table as a data frame of its own rows, its index their count from 0, one
 * cell as its row on the file's (or its modality's) rows, cells as the
 * names of theirs. A made result's record says the form each element was
 * kept as; a request that says another is refused. A matrix is presented as
 * the one it is made of on the same base, its values worked out as they are
 * read (`views/corrected-matrix.js`, `views/normalized-matrix.js`), and is
 * read by the reader through that one (`corrected.js`, `normalized.js`).
 *
 * A result is opened from the computed store of the open dataset
 * (`this.computed`, `data/kept/computed-store.js`), which holds it until
 * it leaves the mount. A request names the values it wants by the code
 * behind them (`kept/result-code.js`): the store's of that code are
 * presented, else what it keeps of the result (`computed-store.js` `open`),
 * and the mount says which. One the store does not hold (never made here, removed for room,
 * laid out by other code, found damaged) is presented all the same, from
 * what the request says of it (`about`): its node refuses a read of its
 * values with `ComputedNotMade` (`data/kept/not-made.js`), and whoever
 * answers that refusal has it made and mounts again.
 *
 * A scope is the cells a result was computed on (ascending original
 * positions; none: every cell), named by the digest of its cells
 * (`_noteScope`). The computed store keeps a scope's cells for as long as
 * the dataset is open, and beside its first result across visits; this
 * reader holds them (`_scopes`) only while a mounted element is of the
 * scope, and finds them in the store when a mount, a computation's read or
 * a saved session asks for a scope it does not hold (`_scopeCells`). How a
 * base's rows lie on a scope's is a placement (`views/mounted.js`
 * `placementOf`), made when an element of the scope is first reached on
 * that base; a modality's rows on each base are a base of their own. What
 * places a modality's rows (the original position of the cell of each of
 * its stored rows, `_modalityRows`) is read with the mount that first needs
 * it, and on the open cells is made from it: placements are made where a
 * node is reached, which reads nothing. The cells, the placements and the
 * modality rows held are counted in the working set (`computed maps`) and
 * go with the last mounted element that needs them.
 *
 * A method group of `AnnDataReader` (`reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes `_root`, `_fullRoot`,
 * `_obsKeys`, `_mounted`, `_mountedResults`, `_scopes`, `_modalityRows`,
 * `_mountGeneration` and `_storedOriginals`, and forgets what the other
 * groups cached of a key whose element changed.
 *
 * @module data/anndata/reader/mounted
 */

import { isGroup } from '../../../formats/store.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';
import { cellSetDigest, createCellIdentity, decodeCellSet, encodeCellSet } from '../../cell-identity.js';
import { lastsAs, madeKindOf } from '../../kept/computed-format.js';
import { ComputedNotMade } from '../../kept/not-made.js';
import { setWorkingSet } from '../../memory-budget.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import {
  ELEMENT_SLOTS, elementGroupPath, elementPath, formOf, geneAxisOfSlot, isGeneColumnSlot, matrixPath, matrixValue, perCell, presentedRef, slotOf, slotOnGeneAxis,
} from '../element-slots.js';
import { attributeValue, child, frameRows, storedElement } from '../elements.js';
import { loadFrameStructure } from '../dataframe.js';
import { frameIndex } from '../views/view-nodes.js';
import { computedKeyRefusal, requireElementKey } from '../write/names.js';
import { readPriorityLayout } from '../priority-layout.js';
import { writtenByCellucid } from '../write/in-place.js';
import { correctedMatrix } from '../views/corrected-matrix.js';
import { normalizedMatrix } from '../views/normalized-matrix.js';
import { cellMapOf, placedFrame, placedNumbers, placedObsColumn } from '../views/modalities.js';
import {
  cellNames, cellRow, framedRows, modalityRowsOriginals, mountedRoot, notMadeElement, placedColumn, placedGraph, tableFrame,
  placedRows, placementBytes, placementOf,
} from '../views/mounted.js';

/** The scope of every cell, as the table of scopes names it. */
const EVERY_CELL = '';

/** One element by where it is: its slot, its key and the modality it is of. */
export const refKey = ({ slot, key, modality = null }) => `${modality ?? ''}\u0000${slot}\u0000${key}`;
const refOf = ({ slot, key, modality = null }) => ({ slot, key, modality });

/** Whether an element is a modality's own and on the cells: on the modality's rows, and presented on the cells under `<name>:<key>`. */
const onModalityCells = entry => entry.modality !== null && perCell(entry.slot);

/**
 * What a mounted element holds before anything of it is read: its node on
 * each base (`nodes`), a modality's on the cells (`presented`), and what each
 * row of a matrix made of another is worked out by, on each base (`rows`, `corrected.js`, `normalized.js`),
 * with the bytes of that.
 */
const NOTHING_READ = () => ({ nodes: {}, presented: {}, rows: {}, rowBytes: 0 });

/** The forms that name cells of the object: placed on rows, though their slot is on none. */
const CELL_FORMS = new Set(['cell', 'cells']);

/** Whether an element is placed on a modality's rows: a modality's own on the cells, or naming cells of its rows. */
const onModalityRows = entry => entry.modality !== null && (perCell(entry.slot) || CELL_FORMS.has(entry.form));

/** The data frame a per-cell element's rows are named by: the cells' `obs`, a modality's own `obs`. */
const cellFrameOf = ({ modality = null }) => elementGroupPath({ slot: 'obs', modality });

/** The frame a gene-axis slot's rows are the genes of (`var`, `raw/var`), below the modality's group for its own. */
const geneFrameOf = ({ slot, modality = null }) => elementGroupPath({ slot: slotOnGeneAxis('var', geneAxisOfSlot(slot)), modality });

/** Whether the root presents a modality's gene-axis element of `slot` at its own paths (the default modality's, `views/mudata.js`). */
const rootPresents = (slot, root) => (slot === 'var' ? true : slot === 'varm' || slot === 'layers' ? root.has(slot) || storedElement(root, 'X') !== null : root.has('raw'));

/** A cell map read whole (`views/modalities.js` `cellMapOf`'s answer) as the function the placing functions read it through. */
function resolvedCellMap(cells) {
  return Object.assign(async () => cells, {
    rowsIn: async (_options, r0, r1) => (cells.identity ? null : cells.rows.subarray(r0, r1)),
    asked: () => true,
  });
}

/**
 * A modality's rows on the open cells of a subsample, from its rows as
 * stored: the stored rows the open cells measured, in their stored order
 * (`views/cell-subset.js` keeps a modality's rows so), each its cell's
 * original position; and the open cells' map onto them.
 *
 * @param {{originals: Int32Array|null, nRows: number}} stored - The original position of the cell of each stored row (null: row `i` is position `i`)
 * @param {Uint32Array} openOriginals - The original position of each open cell
 * @param {number} nObs - The dataset's cells
 * @param {number} nOpenRows - The modality's rows on the open cells, as the open root says
 * @param {string} modality
 * @returns {{originals: Int32Array, cells: {rows: Int32Array|null, identity: boolean, measured: number}}}
 */
function openModalityRows(stored, openOriginals, nObs, nOpenRows, modality) {
  const originalOf = row => (stored.originals === null ? row : stored.originals[row]);
  const open = allocateTypedArray(Uint8Array, nObs, `Modality '${modality}' open cells`);
  for (let i = 0; i < openOriginals.length; i++) open[openOriginals[i]] = 1;
  const rowOfCell = allocateTypedArray(Int32Array, nObs, `Modality '${modality}' rows`).fill(-1);
  const openRow = allocateTypedArray(Int32Array, stored.nRows, `Modality '${modality}' rows`).fill(-1);
  let kept = 0;
  for (let row = 0; row < stored.nRows; row++) {
    const cell = originalOf(row);
    if (cell < 0) continue;
    rowOfCell[cell] = row;
    if (open[cell] === 1) openRow[row] = kept++;
  }
  if (kept !== nOpenRows) {
    throw Object.assign(new Error(`Modality '${modality}' has ${formatCountOf(nOpenRows, 'row')} on the open cells, and its cell map places ${formatCountOf(kept, 'cell')} on them.`), { code: 'modality-cell-map' });
  }
  const originals = allocateTypedArray(Int32Array, kept, `Modality '${modality}' cells`);
  for (let row = 0; row < stored.nRows; row++) if (openRow[row] >= 0) originals[openRow[row]] = originalOf(row);
  const rows = allocateTypedArray(Int32Array, openOriginals.length, `Modality '${modality}' rows`);
  let identity = kept === openOriginals.length;
  for (let i = 0; i < openOriginals.length; i++) {
    const row = rowOfCell[openOriginals[i]];
    rows[i] = row < 0 ? -1 : openRow[row];
    if (rows[i] !== i) identity = false;
  }
  return { originals, cells: { rows: identity ? null : rows, identity, measured: kept } };
}

/** `originals` as `placementOf` takes them: null where row `i` is the cell at original position `i`. */
function ownOrNull(originals, nObs) {
  if (originals.length !== nObs) return originals;
  for (let row = 0; row < originals.length; row++) if (originals[row] !== row) return originals;
  return null;
}

export class AnnDataReaderMountedMethods {
  /**
   * Name the cells of a scope: their digest (`cell-identity.js`
   * `cellSetDigest`) and count, the cells told to the computed store, which
   * keeps them for as long as something names the scope
   * (`data/kept/computed-store.js`). The one place a scope is named: a
   * computation's `defineScope` (`compute-reads.js`; `told`: work that
   * will end, and says so) and the cells a mount's request gives both come
   * here. Nothing of the scope is held by the reader for it: that is a
   * mounted element's to do (`_mount`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Uint32Array|null} cells - Ascending original positions; null, or every cell, is every cell
   * @param {{told?: boolean}} [options]
   * @returns {{digest: string|null, n: number}} `digest` null for every cell
   */
  _noteScope(cells, { told = false } = {}) {
    this._ensureOpen();
    const nObs = this._cellSubset?.nObs ?? this._nObs;
    if (cells === null || cells === undefined) return { digest: null, n: nObs };
    if (!(cells instanceof Uint32Array)) throw new ContractError('scope-cells', 'The cells of a scope are a Uint32Array of original positions, ascending.');
    // Checked (ascending, each a cell of the dataset) by the identity made of them.
    const identity = createCellIdentity({ nObs, kept: cells });
    if (identity.kept === null) return { digest: null, n: nObs };
    const digest = cellSetDigest(nObs, cells);
    // Cells a request gave for a scope held here are ones the store knows; work that tells a scope is counted every time.
    if (told || !this._scopes.has(digest)) this.computed?.noteScope({ digest, nObs, n: cells.length, cells: encodeCellSet(identity) }, { told });
    return { digest, n: cells.length };
  }

  /**
   * The cells of the scope `digest` names (null: every cell, and null is
   * answered): those this reader holds for a mounted element, else the
   * cells `given` with the request (told to the store), else as the
   * computed store keeps them, read anew and held by whoever asked. Refused
   * when nothing knows them. The array is not the caller's to change.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{digest?: string|null, cells?: Uint32Array|null}} [scope]
   * @param {{orNull?: boolean}} [options] - `orNull`: answer `undefined` for a scope nothing knows, instead of refusing
   * @returns {Promise<Uint32Array|null|undefined>}
   */
  async _scopeCells({ digest = null, cells: given = null } = {}, { orNull = false } = {}) {
    this._ensureOpen();
    if (digest === null) return null;
    if (typeof digest !== 'string' || digest === '') throw new ContractError('scope-digest', 'A scope is named by the digest of its cells, or null for every cell.');
    const held = this._scopes.get(digest);
    if (held !== undefined) return held.cells;
    const nObs = this._cellSubset?.nObs ?? this._nObs;
    if (given !== null) {
      const noted = this._noteScope(given);
      if (noted.digest !== digest) throw Object.assign(new RangeError(`The cells given are not the scope ${digest}: their digest is ${noted.digest ?? 'that of every cell'}.`), { code: 'scope-cells-differ' });
      return given.slice();
    }
    const kept = await this.computed?.scope(digest) ?? null;
    if (kept === null) {
      if (orNull) return undefined;
      throw Object.assign(new Error(`The cells of the scope ${digest} are not known here: give them with the request.`), { code: 'scope-cells-unknown' });
    }
    const { kept: cells } = decodeCellSet(kept.cells, nObs);
    if (cells === null || cellSetDigest(nObs, cells) !== digest) throw Object.assign(new Error(`The cells kept for the scope ${digest} are not its cells.`), { code: 'scope-cells-damaged' });
    return cells;
  }

  /**
   * The original position of each row of the store as stored, or null
   * where a row is its own original position (a file in its own order). A
   * priority-ordered file's are those its opening settled, when it opened
   * every row in file order, else the order of its verified layout
   * (`priority-layout.js`). Found once and kept (`_storedOriginals`): a
   * mount places a scope's rows by them, and a computation reads a scope's
   * rows at them (`compute-reads.js`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Uint32Array|null>}
   */
  async _originalsOfStoredRows({ signal = null } = {}) {
    if (this._storedOriginals === undefined) {
      const subset = this._cellSubset;
      if (subset?.prioritySeed == null) this._storedOriginals = null;
      else if (subset.fileRows === null && subset.openOrder != null) this._storedOriginals = subset.openOrder;
      else {
        const { layout } = await readPriorityLayout(this._baseFullRoot, subset.nObs, { signal });
        this._storedOriginals = layout === null ? null : await layout.order();
      }
    }
    return this._storedOriginals;
  }

  /**
   * A mounted `obs` column, `obsm` array or `obsp` graph of the cells' own
   * (not a modality's) on the rows it was computed on: its result's root,
   * which holds it at its path on its scope's rows, the scope as the mount table
   * names it (`''`: every cell) and its cells (null: every cell). Null for a
   * key no such element is under, and for one whose result is not made (its
   * presented node stands in and refuses its reads). A computation reads a
   * computed element where it lies (`compute-reads.js`): on its own scope
   * nothing is placed or looked up.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {'obs'|'obsm'|'obsp'} slot
   * @param {string} key
   * @returns {{root: Object, scope: string, cells: Uint32Array|null}|null}
   */
  _ownRows(slot, key) {
    const entry = this._mounted.get(refKey({ slot, key }));
    if (entry === undefined) return null;
    const result = this._mountedResults.get(entry.id);
    if (result?.made !== true) return null;
    return { root: result.root, scope: entry.scope, cells: this._scopes.get(entry.scope).cells };
  }

  /**
   * The base a node is on, as its placements are named: the open cells in
   * file order are the stored rows (one placement, one node).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {'stored'|'open'} base
   * @returns {'stored'|'open'}
   */
  _baseOf(base) {
    const subset = this._cellSubset;
    return base === 'open' && (subset === null || subset.fileRows === null) ? 'stored' : base;
  }

  /**
   * How the rows of a base (`'open'`: the open cells; `'stored'`: the
   * file's rows), or of a modality's rows on that base, lie on a scope's,
   * made once a scope, base and modality. Every cell of a modality's
   * element's scope has a row of the modality as stored: an element holds
   * no value for a cell its matrix did not measure.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{cells: Uint32Array|null, placements: Map<string, Object>}} scope
   * @param {'stored'|'open'} base
   * @param {string|null} [modality]
   * @private
   */
  _placement(scope, base, modality = null) {
    const subset = this._cellSubset;
    const nObs = subset?.nObs ?? this._nObs;
    const which = this._baseOf(base);
    const name = modality === null ? which : `mod:${modality}:${which}`;
    let placement = scope.placements.get(name);
    if (placement === undefined) {
      // The lookups its rows make as they are first read through are counted when made.
      const counted = { onHeld: () => this._noteMapsHeld() };
      placement = placementOf({ nObs, cells: scope.cells }, this._baseRows(which, modality), counted);
      if (modality !== null) {
        const covered = placement.at === null ? placement.nBase : placement.at.reduce((count, at) => count + (at >= 0 ? 1 : 0), 0);
        if (which === 'stored' && covered !== placement.nScope) {
          throw Object.assign(new Error(`An element of modality '${modality}' was computed on ${formatCountOf(placement.nScope - covered, 'cell')} the modality did not measure.`), { code: 'modality-cells-not-measured' });
        }
      }
      scope.placements.set(name, placement);
    }
    return placement;
  }

  /**
   * The rows of a base, or of a modality's rows on it, by the original
   * position of the cell of each: what places an element on them.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {'stored'|'open'} which - As `_baseOf` names it
   * @param {string|null} modality
   * @returns {{rows: number, originals: Uint32Array|Int32Array|null, cellRows?: Object}} `originals` null: row `i` is
   *   position `i`; `cellRows`: the open cells' rows as the reader holds them
   * @private
   */
  _baseRows(which, modality) {
    if (modality !== null) {
      const { originals, nRows } = this._modalityRowsOn(modality, which);
      return { rows: nRows, originals };
    }
    if (which === 'stored') return { rows: this._cellSubset?.nObs ?? this._nObs, originals: this._storedOriginals };
    return { rows: this._nObs, originals: this._openOriginals(), cellRows: this._cellSubset.rows };
  }

  /**
   * Read, for each modality `names` lists that it is not held for, the
   * original position of the cell of each of its rows as stored (its cell
   * map over the stored rows, turned around: `views/mounted.js`
   * `modalityRowsOriginals`), and the cell map itself: what places a
   * modality's per-cell element on its rows and on the cells. Held in
   * `_modalityRows` while a mounted element is of the modality.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Iterable<string>} names
   * @param {AbortSignal|null} signal
   * @private
   */
  async _readModalityRows(names, signal) {
    const base = this._baseFullRoot;
    const nObs = this._cellSubset?.nObs ?? this._nObs;
    for (const name of names) {
      if (this._modalityRows.has(name)) continue;
      const modality = (Array.isArray(base.modalities) ? base.modalities : []).find(entry => entry.name === name);
      if (modality === undefined) throw Object.assign(new Error(`This file has no modality '${name}'`), { code: 'modality-unknown' });
      const cells = await cellMapOf(modality, nObs)({ signal });
      const originals = ownOrNull(modalityRowsOriginals(cells, modality.nCells, this._storedOriginals, name), nObs);
      this._modalityRows.set(name, { stored: { originals, nRows: modality.nCells, cells }, open: null });
    }
  }

  /**
   * A modality's rows on a base: the original position of the cell of each
   * (null: row `i` is position `i`), their count, and the base's cells'
   * map onto them. Those of the open cells of a subsample are made from the
   * stored ones once an opening.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} modality
   * @param {'stored'|'open'} base - As `_baseOf` names it
   * @returns {{originals: Int32Array|null, nRows: number, cells: {rows: Int32Array|null, identity: boolean, measured: number}}}
   * @private
   */
  _modalityRowsOn(modality, base) {
    const held = this._modalityRows.get(modality);
    if (held === undefined) throw Object.assign(new Error(`The rows of modality '${modality}' are read with the mount that presents its elements.`), { code: 'modality-rows-not-mounted' });
    if (base === 'stored') return held.stored;
    if (held.open === null) {
      const subset = this._cellSubset;
      const nOpenRows = this._baseRoot.modalities.find(entry => entry.name === modality).nCells;
      const { originals, cells } = openModalityRows(held.stored, this._openOriginals(), subset.nObs, nOpenRows, modality);
      held.open = { originals, nRows: nOpenRows, cells };
      this._noteMapsHeld();
    }
    return held.open;
  }

  /** Count what the scopes of the mounted elements hold (their cells, and the placements made of them), and the modality rows held, in this thread's working set. @this {import('../reader.js').AnnDataReader} */
  _noteMapsHeld() {
    let bytes = 0;
    for (const scope of this._scopes.values()) {
      bytes += scope.cells?.byteLength ?? 0;
      for (const placement of scope.placements.values()) bytes += placementBytes(placement);
    }
    for (const held of this._modalityRows.values()) {
      for (const rows of [held.stored, held.open]) bytes += (rows?.originals?.byteLength ?? 0) + (rows?.cells.rows?.byteLength ?? 0);
    }
    for (const entry of this._mounted.values()) bytes += entry.rowBytes;
    setWorkingSet(this._computedMapsPart, bytes);
  }

  /**
   * Whether the stored element `ref` names is one a writer of Cellucid made
   * from a computed result (`write/in-place.js` `writtenByCellucid`): a
   * result may be presented in its place.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _writtenByCellucid(ref) {
    const node = child(this._baseFullRoot, elementPath(ref));
    return node !== null && writtenByCellucid(this._cellucid, ref, node.attrs);
  }

  /**
   * The node of one mounted element on a base, made once: the result's own
   * (or its stand-in), a per-cell element placed on the base's rows (a
   * modality's own on the modality's rows there).
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _mountedNode(entry, base) {
    if (entry.form === 'matrix') return this._madeMatrix(entry, base);
    const onCells = perCell(entry.slot);
    // A graph is on the file's rows in both roots; what is not per cell is one node (a cell and cells too, on the
    // file's rows, as a stored `uns` element is).
    const which = !onCells || entry.slot === 'obsp' ? 'stored' : this._baseOf(base);
    if (entry.nodes[which] === undefined) {
      const at = elementPath(entry);
      const path = `/${at}`;
      const result = this._mountedResults.get(entry.id);
      let node = result.made ? child(result.root, at) : notMadeElement(entry, path);
      if (node === null) throw Object.assign(new Error(`The computed result ${entry.id.slice(0, 12)} holds no ${entry.slot}['${entry.key}'].`), { code: 'mount-element-missing' });
      const rows = entry.slot === 'obsp' ? node.attrs?.shape?.[0] : isGroup(node) ? (node.get('codes') ?? node.get('values'))?.shape?.[0] : node.shape?.[0];
      // A frame's column names are its rows' (the result's array, or what stands in for it), read before they are placed.
      const columns = entry.form === 'frame' ? Array.from(attributeValue(node, 'columns') ?? [], String) : null;
      if (onCells) {
        const scope = this._scopes.get(entry.scope);
        const placement = this._placement(scope, which, entry.modality);
        if (Number(rows) !== placement.nScope) {
          throw Object.assign(new Error(`${entry.slot}['${entry.key}'] holds ${formatCountOf(Number(rows), 'row')} for the ${formatCountOf(placement.nScope, 'cell')} it was computed on.`), { code: 'mount-rows-differ' });
        }
        if (entry.slot === 'obs') node = placedColumn(node, placement, path);
        else if (entry.slot === 'obsm') node = placedRows(node, placement, path);
        else if (placement.kind !== 'same') node = placedGraph(node, placement, path);
        this._noteMapsHeld();
      }
      if (entry.form === 'table') node = tableFrame(node, path);
      if (columns !== null) {
        // Indexed by the names of its rows: the base's cells (a modality's own on its rows), or its gene axis's.
        const frame = onCells ? cellFrameOf(entry) : geneFrameOf(entry);
        const root = which === 'stored' ? this._baseFullRoot : this._baseRoot;
        node = framedRows(node, { path, columns, index: frameIndex(child(root, frame)) });
      } else if (CELL_FORMS.has(entry.form)) {
        const words = { what: `${entry.slot}['${entry.key}']`, where: entry.modality === null ? 'the dataset' : `modality '${entry.modality}'` };
        const baseRows = this._baseRows('stored', entry.modality);
        node = entry.form === 'cell'
          ? cellRow(node, baseRows, path, words)
          : cellNames(node, baseRows, frameIndex(child(this._baseFullRoot, cellFrameOf(entry))), path, {
            ...words, gather: { mergeGapBytes: () => this._mergeGapBytes(), chunks: this._decodedChunks },
          });
      }
      entry.nodes[which] = node;
    }
    return entry.nodes[which];
  }

  /**
   * A matrix made of another on a base, made once: over the node of that one
   * there (`views/corrected-matrix.js`, `views/normalized-matrix.js`). Of the
   * open cells it is what the mapping describes; its genes and cells are read
   * by `corrected.js` and `normalized.js`.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _madeMatrix(entry, base) {
    const which = this._baseOf(base);
    if (entry.nodes[which] === undefined) {
      const { of } = entry.about.value;
      const source = child(which === 'stored' ? this._baseFullRoot : this._baseRoot, matrixPath({ ...of, modality: entry.modality }));
      if (source === null) throw Object.assign(new Error(`layers['${entry.key}'] is made of ${matrixValue(of)}, which this dataset does not have.`), { code: 'mount-matrix-missing' });
      const path = `/${elementPath(entry)}`;
      entry.nodes[which] = madeKindOf(entry.about.value) === 'normalized'
        ? normalizedMatrix(source, { path, by: this._normalizationOf(entry) }) : correctedMatrix(source, { path, by: this._correctionOf(entry) });
    }
    return entry.nodes[which];
  }

  /**
   * A modality's per-cell element on a base's cells, made once: its node on
   * the modality's rows there, placed on the cells as the MuData view places
   * a stored modality column or array (`views/modalities.js`
   * `placedObsColumn`, `placedNumbers`): missing where the modality did not
   * measure a cell.
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _presentedNode(entry, base) {
    const which = this._baseOf(base);
    if (entry.presented[which] === undefined) {
      const own = this._mountedNode(entry, which);
      const nCells = which === 'stored' ? this._cellSubset?.nObs ?? this._nObs : this._nObs;
      const map = resolvedCellMap(this._modalityRowsOn(entry.modality, which).cells);
      const { slot, key } = presentedRef(entry);
      const path = `/${slot}/${key}`;
      const index = () => frameIndex(child(which === 'stored' ? this._baseFullRoot : this._baseRoot, 'obs'));
      const node = slot === 'obs' ? placedObsColumn(own, map, nCells, path)
        : entry.form === 'frame' ? placedFrame(own, map, nCells, path, index()) : placedNumbers(own, map, nCells, path);
      if (node === null) throw Object.assign(new Error(`${slot}['${key}'] is a column of a kind that cannot be shown on cells the modality '${entry.modality}' did not measure.`), { code: 'mount-column-kind' });
      entry.presented[which] = node;
    }
    return entry.presented[which];
  }

  /**
   * Where each mounted element joins a base, as `mountedRoot` takes them: at
   * its path; a modality's gene-axis element at the root too when the root
   * presents that modality's features; a modality's per-cell element on the
   * cells too, under `<name>:<key>`.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _additions(base, root, without = new Set()) {
    const additions = [];
    for (const entry of this._mounted.values()) {
      if (without.has(refKey(entry))) continue;
      const make = () => this._mountedNode(entry, base);
      const over = entry.over === true;
      additions.push({ parent: elementGroupPath(entry), key: entry.key, make, over });
      if (onModalityCells(entry)) {
        const presented = presentedRef(entry);
        additions.push({ parent: presented.slot, key: presented.key, make: () => this._presentedNode(entry, base), over });
      } else if (entry.modality !== null && entry.modality === this._defaultModality && (slotOf(entry.slot).axis === 'genes' || entry.form === 'matrix') && rootPresents(entry.slot, root)) {
        additions.push({ parent: slotOf(entry.slot).path, key: entry.key, make, over });
      }
    }
    return additions;
  }

  /**
   * Build the two roots from their bases and the mount table, and the obs
   * keys from the file's and the mounted ones (a modality's by the name the
   * cells are shown it under).
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _buildRoots() {
    const sameBase = this._baseFullRoot === this._baseRoot;
    this._fullRoot = mountedRoot(this._baseFullRoot, this._additions('stored', this._baseFullRoot));
    this._root = sameBase ? this._fullRoot : mountedRoot(this._baseRoot, this._additions('open', this._baseRoot));
    // One presented in an element's place keeps that element's place among the file's keys.
    const mounted = [...this._mounted.values()].filter(entry => entry.slot === 'obs' && entry.over !== true).map(entry => presentedRef(entry).key);
    this._obsKeys = [...this._baseObsKeys, ...mounted];
  }

  /**
   * Forget what the reader holds of the elements `refs` name (another
   * element, or none, is under each key from now on): what was read of
   * each by the name the cells are shown it under.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _forgetElements(refs) {
    for (const ref of refs) {
      const { slot, key } = presentedRef(ref);
      if (slot === 'obs') {
        this._forgetObsField(key);
      } else if (slot === 'obsm') {
        this._payloads.forget(key);
        // Its columns as fields of the cells (`obsm-fields.js`).
        this._forgetObsmColumnFields(key);
      } else if (slot === 'obsp') {
        this._cache.delete(`connectivity:metadata:${key}`);
        this._graphShares.delete(key);
      } else if (isGeneColumnSlot(slot)) {
        for (const cached of [...this._cache.keys()]) if (cached.startsWith('var_names:') && cached.endsWith(`:column:${key}`)) this._cache.delete(cached);
      }
    }
  }

  /**
   * Open the result `id` in the computed store (its values of `code`, else
   * what is kept of it), or learn why it is not there. A result found damaged
   * while it is mounted stands in from then on (`_resultDamaged`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  async _openResult(id, code, signal) {
    const store = this.computed ?? null;
    // Heard by whichever reader holds the mount then (an opening read again with other cells takes it over).
    const owner = this._mountOwner;
    const opened = store === null ? null : await store.open(id, { code, signal, onDamage: of => owner.reader?._resultDamaged(id, of) });
    if (opened !== null) {
      this._resultsSeen.add(id);
      return { made: true, reason: null, record: opened.record, root: opened.root };
    }
    const reason = this._resultsDamaged.has(id) ? 'damaged'
      : store !== null && await store.writtenByOtherCode(id) ? 'other-code'
        : this._resultsSeen.has(id) ? 'evicted' : 'never';
    return { made: false, reason, record: null, root: null };
  }

  /**
   * A result that waited for the browser's storage no longer does
   * (`computed-store.js` `keep`): mounted, it is of `record` from now on.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {import('../../kept/computed-format.js').ResultRecord} record
   */
  _resultSettled(record) {
    const result = this._mountedResults.get(record.id);
    if (result?.made === true && result.record.code === record.code) result.record = record;
  }

  /**
   * A page of the values of `code` of a mounted result did not match its
   * checksum: they are not here any more. Its elements stand in from now on,
   * and what was cached of them goes.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _resultDamaged(id, code) {
    this._resultsDamaged.add(id);
    const result = this._mountedResults.get(id);
    if (result === undefined || !result.made || result.record.code !== code) return;
    // Its reads under way, the one that met the damage among them, end as a read of a result that is not here.
    result.root?.close?.(new ComputedNotMade({ id }));
    void this.computed?.release(id, code);
    this._mountedResults.set(id, { made: false, reason: 'damaged', record: null, root: null });
    const refs = [];
    for (const entry of this._mounted.values()) {
      if (entry.id !== id) continue;
      Object.assign(entry, NOTHING_READ());
      refs.push(refOf(entry));
    }
    this._forgetElements(refs);
    this._mountGeneration++;
    this._buildRoots();
  }

  /**
   * Present exactly the elements `requests` name, beside the dataset's
   * own: the whole set, of which the reader applies the difference.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Array<{id: string, code?: string|null, scope?: {digest: string|null, cells?: Uint32Array|null}|null,
   *   elements: Array<{slot: string, key: string, modality?: string|null, about: Object}>}>} requests -
   *   One a result, in the order their keys are listed in: its id, the code behind the values wanted (those of
   *   another are presented where they are what is kept: `results` says which), the scope it was computed on (its
   *   cells given unless they are known here), and the elements of it to present, each with what its
   *   record says of it (`about`: what stands in while its values are not here)
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Object>} A `MountSnapshot`: `{generation, obsKeys, obsmFields, notes, probes, added,
   *   removed, replaced, results}`. `obsmFields`: the columns of `obsm` offered as fields (`obsm-fields.js`
   *   `ObsmFieldListing`). `added`, `removed`, `replaced`: the elements (`{slot, key, modality}`) that joined,
   *   left, or are another result's or newly made under the same key (a result presented in the place of an
   *   element an earlier save wrote, or leaving it, is one under that element's key), each as the root presents it (a modality's per-cell element by the name of the cells': `{slot: 'obs', key: 'rna:total_counts',
   *   modality: null}`); `results`: each result's
   *   `{id, made, code, reason, bytes, path, noRoom, waits, againMs, elements: [{slot, key, modality, digest}]}`, `code` the code
   *   behind its values here (null while it stands in), how long they last (`computed-format.js` `lastsAs`), `reason` null when
   *   made, else `'never'`, `'evicted'`, `'other-code'` (another version of Cellucid laid it out) or `'damaged'`
   */
  mount(requests, { signal = null } = {}) {
    // One at a time: each applies its difference to what the one before left.
    const applied = this._mounting.then(() => this._mount(requests, signal));
    this._mounting = applied.then(() => {}, () => {});
    return applied;
  }

  /** @this {import('../reader.js').AnnDataReader} @private */
  async _mount(requests, signal) {
    this._ensureOpen();
    const generation = this._generation;
    if (!Array.isArray(requests)) throw new ContractError('mount-request', 'A mount names the results to present, in an array.');
    // The set asked for, checked whole before anything changes.
    const wanted = new Map();
    const ids = new Set();
    for (const request of requests) {
      if (typeof request?.id !== 'string' || request.id === '') throw new ContractError('mount-result-id', 'A mounted result is named by its id.');
      if (ids.has(request.id)) throw Object.assign(new RangeError(`The result ${request.id.slice(0, 12)} is named twice.`), { code: 'mount-result-twice' });
      ids.add(request.id);
      if (!Array.isArray(request.elements)) throw new ContractError('mount-elements', 'A mounted result names the elements of it to present.');
      for (const element of request.elements) {
        if (typeof element?.slot !== 'string' || !Object.hasOwn(ELEMENT_SLOTS, element.slot)) {
          throw new ContractError('mount-slot', `An element is mounted in one of ${Object.keys(ELEMENT_SLOTS).join(', ')}, not '${String(element?.slot)}'.`);
        }
        requireElementKey(element.key, `The ${element.slot} key`);
        const modality = element.modality ?? null;
        const own = slotOf(element.slot).modality;
        if (modality !== null && (!own || !this._modalities?.has(modality))) {
          throw Object.assign(new Error(`${element.slot}['${element.key}'] names the modality '${modality}', which this dataset ${own ? 'does not have' : `holds no ${element.slot} element under`}.`), { code: 'mount-modality' });
        }
        if (slotOf(element.slot).axis === 'genes' && modality === null && this._modalities !== null) throw Object.assign(new Error(`${element.slot}['${element.key}'] is of one modality of this dataset: say which.`), { code: 'mount-modality-needed' });
        const ref = refKey({ ...element, modality });
        if (wanted.has(ref)) throw Object.assign(new RangeError(`${element.slot}['${element.key}'] is named by two results: one element is presented under a key.`), { code: 'mount-element-twice' });
        // The form it was written in: what the request says, its slot's first when it says none.
        const form = formOf({ slot: element.slot, form: element.form ?? null });
        wanted.set(ref, { id: request.id, slot: element.slot, key: element.key, modality, form, about: element.about ?? {}, request });
      }
    }
    // The groups the elements join (and a gene-axis element's frame) are loaded in both bases; a key one already
    // has, where the element is or where the cells are shown it, is refused, and so is a reserved name.
    // A frame is indexed by the names of its axis's rows, and cells are named by them: the frame of those rows is
    // loaded too, its index whole (a modality's frame of the cells is indexed by the cells' names where the cells
    // are shown it), and so is the matrix one made of another is made of.
    const made = [...wanted.values()].filter(entry => entry.form === 'matrix').map(entry => matrixPath({ ...entry.about.value.of, modality: entry.modality }));
    const parents = [...new Set([...wanted.values()].flatMap(entry => [
      elementGroupPath(entry),
      ...(onModalityCells(entry) ? [entry.slot, ...(entry.form === 'frame' ? ['obs'] : [])] : []),
      ...(slotOf(entry.slot).axis === 'genes' ? [geneFrameOf(entry), ...(entry.modality === this._defaultModality ? [slotOf(entry.slot).path] : [])] : []),
      ...((entry.form === 'frame' && perCell(entry.slot)) || CELL_FORMS.has(entry.form) ? [cellFrameOf(entry)] : []),
    ]))];
    for (const base of new Set([this._baseFullRoot, this._baseRoot])) {
      await base.load([...parents, ...made].map(path => ({ path, depth: 1 })), { signal });
      await Promise.all(parents.map(path => loadFrameStructure(child(base, path), { signal })));
      for (const entry of wanted.values()) {
        const presented = presentedRef(entry);
        const at = [elementPath(entry), ...(onModalityCells(entry) ? [`${presented.slot}/${presented.key}`] : [])];
        if (!at.some(path => base.has(path))) continue;
        // An element a writer of Cellucid made from a computed result is presented under a result in its place,
        // which a save writes over it (`write/in-place.js` `writtenByCellucid`); every other stored element keeps
        // its key.
        if (!this._writtenByCellucid(entry)) {
          throw new ContractError('stored-key', `${presented.slot}['${presented.key}'] is part of the dataset as stored: a computed element never takes a stored one's key.`);
        }
        entry.over = true;
      }
    }
    for (const entry of wanted.values()) {
      const frame = slotOf(entry.slot).form === 'column' ? child(this._baseFullRoot, elementGroupPath(entry)) : null;
      const index = frame === null ? undefined : attributeValue(frame, '_index');
      const refusal = computedKeyRefusal(entry.slot, entry.key, typeof index === 'string' ? { frameIndex: index } : {});
      if (refusal !== null) throw new ContractError(refusal.code, refusal.words);
    }
    await this._originalsOfStoredRows({ signal });
    await this._readModalityRows(new Set([...wanted.values()].filter(onModalityRows).map(entry => entry.modality)), signal);
    // Each result: the one mounted and made, else opened now (one that stood in may have been made since, and the
    // values of the code asked for may be kept beside the mounted ones: made again, or gone back to).
    // Each scope: the one held for a mounted element, else its cells found now and held once the mount stands.
    const results = new Map();
    const scopes = new Map();
    const scopeOf = new Map();
    for (const request of requests) {
      const cells = await this._scopeCells(request.scope ?? {});
      const name = request.scope?.digest ?? EVERY_CELL;
      if (!scopeOf.has(name)) scopeOf.set(name, this._scopes.get(name) ?? { cells, placements: new Map() });
      scopes.set(request.id, name);
      const current = this._mountedResults.get(request.id);
      const code = request.code ?? null;
      let result = current;
      if (current?.made !== true || (code !== null && current.record.code !== code && await this.computed.record(request.id, code) !== null)) {
        result = await this._openResult(request.id, code, signal);
        // One that stood in and still does is the same stand-in, for the reason it has now.
        if (current?.made === false && !result.made) result = Object.assign(current, { reason: result.reason });
      }
      results.set(request.id, result);
    }
    this._assertGeneration(generation, 'mounting computed data');
    // The difference.
    const before = this._mounted;
    const added = [];
    const removed = [];
    const replaced = [];
    const table = new Map();
    for (const [ref, entry] of wanted) {
      const result = results.get(entry.id);
      const was = before.get(ref);
      const same = was !== undefined && was.id === entry.id && this._mountedResults.get(entry.id) === result;
      // Presented in the place of an element an earlier save wrote, it is another array under a key the dataset
      // had: replaced, not added (the page reads the key again); leaving, it puts that element back under the key.
      if (was === undefined) (entry.over === true ? replaced : added).push(refOf(entry));
      else if (!same) replaced.push(refOf(entry));
      const listed = result.made ? result.record.elements.find(item => item.slot === entry.slot && item.key === entry.key && (item.modality ?? null) === entry.modality) : null;
      if (listed === undefined) throw Object.assign(new Error(`The computed result ${entry.id.slice(0, 12)} holds no ${entry.slot}['${entry.key}'].`), { code: 'mount-element-missing' });
      if (listed !== null && listed.form !== entry.form) {
        throw Object.assign(new Error(`${entry.slot}['${entry.key}'] is kept as a ${listed.form} by the computed result ${entry.id.slice(0, 12)}, and is mounted as a ${entry.form}.`), { code: 'mount-form-differs' });
      }
      // A gene-axis element holds one row a gene of its frame, as its record (or the request, while it stands in) says.
      const rows = (listed ?? entry).about?.shape?.[0];
      if (slotOf(entry.slot).axis === 'genes' && rows !== undefined) {
        const genes = frameRows(child(this._baseFullRoot, geneFrameOf(entry)));
        if (Number(rows) !== genes) {
          throw Object.assign(new Error(`${entry.slot}['${entry.key}'] holds ${formatCountOf(Number(rows), 'row')} for the ${formatCountOf(Number(genes), 'gene')} of ${geneFrameOf(entry)}.`), { code: 'mount-genes-differ' });
        }
      }
      // A modality's per-cell element is placed on the modality's stored rows now: one computed on a cell the
      // modality did not measure is refused before anything changes.
      if (onModalityCells(entry)) this._placement(scopeOf.get(scopes.get(entry.id)), 'stored', entry.modality);
      table.set(ref, same ? was : {
        id: entry.id, slot: entry.slot, key: entry.key, modality: entry.modality, form: entry.form, about: entry.about, scope: scopes.get(entry.id),
        over: entry.over === true, ...NOTHING_READ(),
      });
    }
    for (const [ref, entry] of before) if (!wanted.has(ref)) (entry.over === true ? replaced : removed).push(refOf(entry));
    // Results that left are let go; a result opened anew replaces what stood in for it. The mount answers once
    // their holds are gone, so a removal asked after it (a holder that no longer refers to one) finds them unheld.
    const letGo = [];
    for (const [id, result] of this._mountedResults) {
      if (results.get(id) === result) continue;
      result.root?.close?.();
      if (result.made && results.get(id)?.record?.code !== result.record.code) letGo.push(this.computed?.release(id, result.record.code));
    }
    this._mountedResults = results;
    this._mounted = table;
    // The scopes held are those of the mounted elements: one no element is of lets its cells and its placements go
    // (the computed store keeps the cells for whoever asks for the scope again).
    const used = new Set([...table.values()].map(entry => entry.scope));
    this._scopes = new Map([...scopeOf].filter(([name]) => used.has(name)));
    // The rows of a modality no mounted element is placed on go likewise.
    const placed = new Set([...table.values()].filter(onModalityRows).map(entry => entry.modality));
    for (const name of [...this._modalityRows.keys()]) if (!placed.has(name)) this._modalityRows.delete(name);
    this._forgetElements([...added, ...removed, ...replaced]);
    this._mountGeneration++;
    this._buildRoots();
    this._noteMapsHeld();
    await Promise.all(letGo);
    return this._mountSnapshot({ added: added.map(presentedRef), removed: removed.map(presentedRef), replaced: replaced.map(presentedRef) });
  }

  /**
   * The mount after a save into the folder (`AnnDataReader.adoptFolderChanges`,
   * its bases the folder as it is now): the elements `written` are the
   * file's own and leave the mount, and a result none of whose elements is
   * left is let go, as a mount lets it go (answered once its hold is gone);
   * every other element is made again
   * over the new bases when first reached; what was read of an element
   * `removed` goes. Answers the mount as it is now, `removed` naming those
   * that left the dataset.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{written: ReadonlyArray<{slot: string, key: string, modality?: string|null}>,
   *   removed: ReadonlyArray<{slot: string, key: string, modality?: string|null}>}} saved
   * @returns {Promise<Object>} A `MountSnapshot`
   */
  async _mountAfterSave({ written, removed }) {
    const writtenRefs = new Set(written.map(element => refKey(element)));
    const table = new Map();
    for (const [ref, entry] of this._mounted) {
      if (writtenRefs.has(ref)) continue;
      // Presented in an element's place only while the folder holds that element.
      table.set(ref, { ...entry, over: entry.over === true && this._baseFullRoot.has(elementPath(entry)), ...NOTHING_READ() });
    }
    const kept = new Set([...table.values()].map(entry => entry.id));
    const letGo = [];
    for (const [id, result] of this._mountedResults) {
      if (kept.has(id)) continue;
      result.root?.close?.();
      if (result.made) letGo.push(this.computed?.release(id, result.record.code));
    }
    this._mountedResults = new Map([...this._mountedResults].filter(([id]) => kept.has(id)));
    this._mounted = table;
    const used = new Set([...table.values()].map(entry => entry.scope));
    this._scopes = new Map([...this._scopes].filter(([name]) => used.has(name)));
    const placed = new Set([...table.values()].filter(onModalityRows).map(entry => entry.modality));
    for (const name of [...this._modalityRows.keys()]) if (!placed.has(name)) this._modalityRows.delete(name);
    this._forgetElements(removed.map(refOf));
    this._mountGeneration++;
    this._buildRoots();
    this._noteMapsHeld();
    await Promise.all(letGo);
    return this._mountSnapshot({ removed: removed.map(element => presentedRef(refOf(element))) });
  }

  /**
   * What a mount left: the keys, the probes and each result.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  async _mountSnapshot({ added = [], removed = [], replaced = [] } = {}) {
    const byResult = new Map();
    for (const entry of this._mounted.values()) {
      if (!byResult.has(entry.id)) byResult.set(entry.id, []);
      const listed = this._mountedResults.get(entry.id).record?.elements.find(item => item.slot === entry.slot && item.key === entry.key && (item.modality ?? null) === entry.modality);
      byResult.get(entry.id).push({ ...refOf(entry), digest: listed?.digest ?? null });
    }
    return {
      generation: this._mountGeneration,
      obsKeys: this.obsKeys,
      obsmFields: this.obsmFields,
      notes: [...this._notes],
      probes: await this.probeMapping({ counts: false }),
      added,
      removed,
      replaced,
      results: [...this._mountedResults].map(([id, result]) => ({
        id,
        made: result.made,
        code: result.record?.code ?? null,
        reason: result.reason,
        bytes: result.record?.bytes ?? 0,
        // Where its bytes are kept (the name of the lock this reader's store holds on it); null in memory, or not made.
        path: result.record?.path ?? null,
        ...lastsAs(result.record),
        elements: byResult.get(id) ?? [],
      })),
    };
  }

  /**
   * The mount as it is, with nothing changed: what an opening read again
   * with other cells presents of the mount it took over.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @returns {Promise<Object>} A `MountSnapshot` without a difference
   */
  mounted() {
    this._ensureOpen();
    return this._mountSnapshot();
  }

  /**
   * Take over the mount of `opening` (an earlier opening of the same
   * store, about to close): its results stay open under this reader, its
   * elements are placed on this opening's cells (a cell it adds is outside
   * a scope it was not in), and what was placed on the file's rows stays.
   * Called once this opening's bases are made, before it is adopted. The
   * mount is with whichever reader holds it now: the rows of a matrix may
   * have arrived while this opening read (`open`'s `carryMatrices`).
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _carryMounted(opening) {
    const previous = opening._mountOwner.reader ?? opening;
    this.computed = previous.computed;
    this._mountOwner = previous._mountOwner;
    this._resultsSeen = previous._resultsSeen;
    this._resultsDamaged = previous._resultsDamaged;
    this._storedOriginals = previous._storedOriginals;
    this._mountGeneration = previous._mountGeneration + (previous._mounted.size > 0 ? 1 : 0);
    // What is placed on the stored rows (the file's, and each modality's) stays; what is on the open cells is made again.
    const onStored = name => name === 'stored' || name.endsWith(':stored');
    for (const [name, scope] of previous._scopes) {
      this._scopes.set(name, { cells: scope.cells, placements: new Map([...scope.placements].filter(([which]) => onStored(which))) });
    }
    for (const [name, held] of previous._modalityRows) this._modalityRows.set(name, { stored: held.stored, open: null });
    this._mountedResults = previous._mountedResults;
    previous._mountedResults = new Map();
    for (const [ref, entry] of previous._mounted) {
      const nodes = entry.nodes.stored === undefined ? {} : { stored: entry.nodes.stored };
      const presented = entry.presented.stored === undefined ? {} : { stored: entry.presented.stored };
      this._mounted.set(ref, { ...entry, ...NOTHING_READ(), nodes: entry.form === 'matrix' ? {} : nodes, presented });
    }
    previous._mounted = new Map();
    // Its roots are built by the reader that adopts this opening (`_adopt`): their nodes are made by it.
  }

  /**
   * Let every mounted result go (the dataset is closed, or replaced).
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _releaseMounted() {
    for (const [id, result] of this._mountedResults) {
      try {
        result.root?.close?.();
      } catch {
        // A store closed already.
      }
      if (result.made) void this.computed?.release(id, result.record.code);
    }
    this._mountedResults = new Map();
    this._mounted = new Map();
    this._scopes = new Map();
    this._modalityRows = new Map();
    this._storedOriginals = undefined;
    this._baseRoot = null;
    this._baseFullRoot = null;
    this._baseObsKeys = [];
    setWorkingSet(this._computedMapsPart, 0);
  }

  /**
   * The store as stored with the mounted elements on its rows, for a copy
   * of the whole dataset (`storedRoot`), leaving out the elements
   * `without` names (what a copy's plan does not write). An element whose
   * values are not here refuses before anything is read: a copy is not
   * begun and then found short of a part.
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _storedWithMounted(without) {
    const left = new Set((without ?? []).map(ref => refKey(ref)));
    for (const entry of this._mounted.values()) {
      if (!left.has(refKey(entry)) && !this._mountedResults.get(entry.id).made) throw new ComputedNotMade(entry);
    }
    if (left.size === 0) return this._fullRoot ?? this._root;
    return mountedRoot(this._baseFullRoot, this._additions('stored', this._baseFullRoot, left));
  }
}
