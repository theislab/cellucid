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
 * already has is refused.
 *
 * A result is opened from the computed store of the open dataset
 * (`this.computed`, `data/kept/computed-store.js`), which holds it until
 * it leaves the mount. One the store does not hold (never made here,
 * removed for room, written by other code, found damaged) is presented all
 * the same, from what the request says of it (`about`): its node refuses a
 * read of its values with `ComputedNotMade` (`data/kept/not-made.js`), and
 * whoever answers that refusal has it made and mounts again.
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
 * that base. The cells and the placements held are counted in the working
 * set (`computed maps`) and go with the scope's last mounted element.
 *
 * A method group of `AnnDataReader` (`reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes `_root`, `_fullRoot`,
 * `_obsKeys`, `_mounted`, `_mountedResults`, `_scopes`, `_mountGeneration`
 * and `_storedOriginals`, and forgets what the other groups cached of a
 * key whose element changed.
 *
 * @module data/anndata/reader/mounted
 */

import { isGroup } from '../../../formats/store.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { cellSetDigest, createCellIdentity, decodeCellSet, encodeCellSet } from '../../cell-identity.js';
import { ComputedNotMade } from '../../kept/not-made.js';
import { setWorkingSet } from '../../memory-budget.js';
import { child } from '../elements.js';
import { requireElementKey } from '../write/names.js';
import { readPriorityLayout } from '../priority-layout.js';
import {
  MOUNTED_SLOTS, mountedRoot, notMadeElement, placedColumn, placedGraph, placedRows, placementBytes, placementOf,
} from '../views/mounted.js';

/** The scope of every cell, as the table of scopes names it. */
const EVERY_CELL = '';

/** One element by where it is: its slot, its key and the modality a `var` or `varm` element is of. */
const refKey = ({ slot, key, modality = null }) => `${modality ?? ''}\u0000${slot}\u0000${key}`;
const refOf = ({ slot, key, modality = null }) => ({ slot, key, modality });

/** Where an element is in a result's store and where its node is presented: the path of its group and its key. */
const parentOf = ({ slot, modality = null }) => (modality === null ? slot : `mod/${modality}/${slot}`);

export class AnnDataReaderMountedMethods {
  /**
   * Yield to what the page waits for: resolves after a task, and once no
   * extraction someone waits for runs on this thread. What long work beside
   * the reader's own (a result being stored) awaits between its parts.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @returns {Promise<void>}
   */
  yieldToForeground() {
    return this._yieldToForeground(false);
  }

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
    if (!(cells instanceof Uint32Array)) throw new TypeError('The cells of a scope are a Uint32Array of original positions, ascending.');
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
    if (typeof digest !== 'string' || digest === '') throw new TypeError('A scope is named by the digest of its cells, or null for every cell.');
    const held = this._scopes.get(digest);
    if (held !== undefined) return held.cells;
    const nObs = this._cellSubset?.nObs ?? this._nObs;
    if (given !== null) {
      const noted = this._noteScope(given);
      if (noted.digest !== digest) throw new RangeError(`The cells given are not the scope ${digest}: their digest is ${noted.digest ?? 'that of every cell'}.`);
      return given.slice();
    }
    const kept = await this.computed?.scope(digest) ?? null;
    if (kept === null) {
      if (orNull) return undefined;
      throw new Error(`The cells of the scope ${digest} are not known here: give them with the request.`);
    }
    const { kept: cells } = decodeCellSet(kept.cells, nObs);
    if (cells === null || cellSetDigest(nObs, cells) !== digest) throw new Error(`The cells kept for the scope ${digest} are not its cells.`);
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
   * How the rows of a base (`'open'`: the open cells; `'stored'`: the
   * file's rows) lie on a scope's, made once a scope and base.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _placement(scope, base) {
    const subset = this._cellSubset;
    const nObs = subset?.nObs ?? this._nObs;
    // The open cells in file order are the stored rows: one placement.
    const which = base === 'open' && (subset === null || subset.fileRows === null) ? 'stored' : base;
    let placement = scope.placements.get(which);
    if (placement === undefined) {
      placement = which === 'stored'
        ? placementOf({ nObs, cells: scope.cells }, { rows: nObs, originals: this._storedOriginals })
        // An open cell's original position: its place in the open order, else its file row (a file in its own order).
        : placementOf({ nObs, cells: scope.cells }, { rows: this._nObs, originals: subset.openOrder ?? subset.fileRows, cellRows: subset.rows });
      scope.placements.set(which, placement);
    }
    return placement;
  }

  /** Count what the scopes of the mounted elements hold (their cells, and the placements made of them) in this thread's working set. @this {import('../reader.js').AnnDataReader} */
  _noteMapsHeld() {
    let bytes = 0;
    for (const scope of this._scopes.values()) {
      bytes += scope.cells?.byteLength ?? 0;
      for (const placement of scope.placements.values()) bytes += placementBytes(placement);
    }
    setWorkingSet(this._computedMapsPart, bytes);
  }

  /**
   * The node of one mounted element on a base, made once: the result's own
   * (or its stand-in) placed on the base's rows.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _mountedNode(entry, base) {
    const perCell = MOUNTED_SLOTS[entry.slot];
    // A graph is on the file's rows in both roots; what is not per cell is one node.
    const which = !perCell || entry.slot === 'obsp' ? 'stored' : base;
    if (entry.nodes[which] === undefined) {
      const path = `/${parentOf(entry)}/${entry.key}`;
      const result = this._mountedResults.get(entry.id);
      let node = result.made ? child(result.root, `${parentOf(entry)}/${entry.key}`) : notMadeElement(entry, path);
      if (node === null) throw new Error(`The computed result ${entry.id.slice(0, 12)} holds no ${entry.slot}['${entry.key}'].`);
      if (perCell) {
        const scope = this._scopes.get(entry.scope);
        const placement = this._placement(scope, which);
        const rows = entry.slot === 'obsp' ? node.attrs?.shape?.[0] : isGroup(node) ? (node.get('codes') ?? node.get('values'))?.shape?.[0] : node.shape?.[0];
        if (Number(rows) !== placement.nScope) {
          throw new Error(`${entry.slot}['${entry.key}'] holds ${formatCountOf(Number(rows), 'row')} for the ${formatCountOf(placement.nScope, 'cell')} it was computed on.`);
        }
        if (entry.slot === 'obs') node = placedColumn(node, placement, path);
        else if (entry.slot === 'obsm') node = placedRows(node, placement, path);
        else if (placement.kind !== 'same') node = placedGraph(node, placement, path);
        this._noteMapsHeld();
      }
      entry.nodes[which] = node;
    }
    return entry.nodes[which];
  }

  /**
   * Where each mounted element joins a base, as `mountedRoot` takes them: a
   * modality's `var` and `varm` under its group and, when the root
   * presents that modality's features, at the root too.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _additions(base, root, without = new Set()) {
    const additions = [];
    for (const entry of this._mounted.values()) {
      if (without.has(refKey(entry))) continue;
      const make = () => this._mountedNode(entry, base);
      additions.push({ parent: parentOf(entry), key: entry.key, make });
      if (entry.modality !== null && entry.modality === this._defaultModality && (entry.slot === 'var' || root.has('varm') || root.has('X'))) {
        additions.push({ parent: entry.slot, key: entry.key, make });
      }
    }
    return additions;
  }

  /**
   * Build the two roots from their bases and the mount table, and the obs
   * keys from the file's and the mounted ones.
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _buildRoots() {
    const sameBase = this._baseFullRoot === this._baseRoot;
    this._fullRoot = mountedRoot(this._baseFullRoot, this._additions('stored', this._baseFullRoot));
    this._root = sameBase ? this._fullRoot : mountedRoot(this._baseRoot, this._additions('open', this._baseRoot));
    const mounted = [...this._mounted.values()].filter(entry => entry.slot === 'obs' && entry.modality === null).map(entry => entry.key);
    this._obsKeys = [...this._baseObsKeys, ...mounted];
  }

  /**
   * Forget what the reader holds of the elements `refs` name (another
   * element, or none, is under each key from now on).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _forgetElements(refs) {
    for (const { slot, key } of refs) {
      if (slot === 'obs') {
        for (const prefix of ['obs', 'obs_info', 'obs_type', 'obs_categories', 'obs_counts', 'obs_representation']) this._cache.delete(`${prefix}:${key}`);
        this._categoryCodings.delete(key);
        this._identifierColumns.delete(key);
      } else if (slot === 'obsm') {
        this._payloads.forget(key);
      } else if (slot === 'obsp') {
        this._cache.delete(`connectivity:metadata:${key}`);
        this._graphShares.delete(key);
      } else if (slot === 'var') {
        for (const cached of [...this._cache.keys()]) if (cached.startsWith('var_names:') && cached.endsWith(`:column:${key}`)) this._cache.delete(cached);
      }
    }
  }

  /**
   * Open the result `id` in the computed store, or learn why it is not
   * there. A result found damaged while it is mounted stands in from then
   * on (`_resultDamaged`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  async _openResult(id, signal) {
    const store = this.computed ?? null;
    // Heard by whichever reader holds the mount then (an opening read again with other cells takes it over).
    const owner = this._mountOwner;
    const opened = store === null ? null : await store.open(id, { signal, onDamage: () => owner.reader?._resultDamaged(id) });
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
   * A page of a mounted result did not match its checksum: its values are
   * not here any more. Its elements stand in from now on, and what was
   * cached of them goes.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _resultDamaged(id) {
    this._resultsDamaged.add(id);
    const result = this._mountedResults.get(id);
    if (result === undefined || !result.made) return;
    // Its reads under way, the one that met the damage among them, end as a read of a result that is not here.
    result.root?.close?.(new ComputedNotMade({ id }));
    void this.computed?.release(id);
    this._mountedResults.set(id, { made: false, reason: 'damaged', record: null, root: null });
    const refs = [];
    for (const entry of this._mounted.values()) {
      if (entry.id !== id) continue;
      entry.nodes = {};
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
   * @param {Array<{id: string, scope?: {digest: string|null, cells?: Uint32Array|null}|null,
   *   elements: Array<{slot: string, key: string, modality?: string|null, about: Object}>}>} requests -
   *   One a result, in the order their keys are listed in: its id, the scope it was computed on (its
   *   cells given unless they are known here), and the elements of it to present, each with what its
   *   record says of it (`about`: what stands in while its values are not here)
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Object>} A `MountSnapshot`: `{generation, obsKeys, notes, probes, added, removed,
   *   replaced, results}`. `added`, `removed`, `replaced`: the elements (`{slot, key, modality}`) that
   *   joined, left, or are another result's or newly made under the same key; `results`: each result's
   *   `{id, made, reason, bytes, path, elements: [{slot, key, modality, digest}]}`, `reason` null when
   *   made, else `'never'`, `'evicted'`, `'other-code'` or `'damaged'`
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
    if (!Array.isArray(requests)) throw new TypeError('A mount names the results to present, in an array.');
    // The set asked for, checked whole before anything changes.
    const wanted = new Map();
    const ids = new Set();
    for (const request of requests) {
      if (typeof request?.id !== 'string' || request.id === '') throw new TypeError('A mounted result is named by its id.');
      if (ids.has(request.id)) throw new RangeError(`The result ${request.id.slice(0, 12)} is named twice.`);
      ids.add(request.id);
      if (!Array.isArray(request.elements)) throw new TypeError('A mounted result names the elements of it to present.');
      for (const element of request.elements) {
        if (!Object.hasOwn(MOUNTED_SLOTS, element?.slot)) throw new TypeError(`An element is mounted in one of ${Object.keys(MOUNTED_SLOTS).join(', ')}, not '${String(element?.slot)}'.`);
        requireElementKey(element.key, `The ${element.slot} key`);
        const modality = element.modality ?? null;
        const features = element.slot === 'var' || element.slot === 'varm';
        if (modality !== null && (!features || !this._modalities?.has(modality))) {
          throw new Error(`${element.slot}['${element.key}'] names the modality '${modality}', which this dataset ${features ? 'does not have' : 'holds no per-cell element under'}.`);
        }
        if (features && modality === null && this._modalities !== null) throw new Error(`${element.slot}['${element.key}'] is of one modality of this dataset: say which.`);
        const ref = refKey({ ...element, modality });
        if (wanted.has(ref)) throw new RangeError(`${element.slot}['${element.key}'] is named by two results: one element is presented under a key.`);
        wanted.set(ref, { id: request.id, slot: element.slot, key: element.key, modality, about: element.about ?? {}, request });
      }
    }
    // The groups the elements join are loaded in both bases; a key one already has is refused.
    const parents = [...new Set([...wanted.values()].flatMap(entry => (
      entry.modality !== null && entry.modality === this._defaultModality ? [parentOf(entry), entry.slot] : [parentOf(entry)]
    )))];
    for (const base of new Set([this._baseFullRoot, this._baseRoot])) {
      await base.load(parents.map(path => ({ path, depth: 1 })), { signal });
      for (const entry of wanted.values()) {
        if (base.has(`${parentOf(entry)}/${entry.key}`)) throw new Error(`${entry.slot}['${entry.key}'] is part of the dataset as stored: a computed element never takes a stored one's key.`);
      }
    }
    await this._originalsOfStoredRows({ signal });
    // Each result: the one mounted and made, else opened now (one that stood in may have been made since).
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
      let result = current;
      if (current?.made !== true) {
        result = await this._openResult(request.id, signal);
        // One that stood in and still does is the same stand-in, for the reason it has now.
        if (current !== undefined && !result.made) result = Object.assign(current, { reason: result.reason });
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
      if (was === undefined) added.push(refOf(entry));
      else if (!same) replaced.push(refOf(entry));
      if (result.made) {
        const listed = result.record.elements.find(item => item.slot === entry.slot && item.key === entry.key && (item.modality ?? null) === entry.modality);
        if (listed === undefined) throw new Error(`The computed result ${entry.id.slice(0, 12)} holds no ${entry.slot}['${entry.key}'].`);
      }
      table.set(ref, same ? was : { id: entry.id, slot: entry.slot, key: entry.key, modality: entry.modality, about: entry.about, scope: scopes.get(entry.id), nodes: {} });
    }
    for (const [ref, entry] of before) if (!wanted.has(ref)) removed.push(refOf(entry));
    // Results that left are let go; a result opened anew replaces what stood in for it.
    for (const [id, result] of this._mountedResults) {
      if (results.get(id) === result) continue;
      result.root?.close?.();
      if (!results.has(id)) void this.computed?.release(id);
    }
    this._mountedResults = results;
    this._mounted = table;
    // The scopes held are those of the mounted elements: one no element is of lets its cells and its placements go
    // (the computed store keeps the cells for whoever asks for the scope again).
    const used = new Set([...table.values()].map(entry => entry.scope));
    this._scopes = new Map([...scopeOf].filter(([name]) => used.has(name)));
    this._forgetElements([...added, ...removed, ...replaced]);
    this._mountGeneration++;
    this._buildRoots();
    this._noteMapsHeld();
    return this._mountSnapshot({ added, removed, replaced });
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
      notes: [...this._notes],
      probes: await this.probeMapping({ counts: false }),
      added,
      removed,
      replaced,
      results: [...this._mountedResults].map(([id, result]) => ({
        id,
        made: result.made,
        reason: result.reason,
        bytes: result.record?.bytes ?? 0,
        // Where its bytes are kept (the name of the lock this reader's store holds on it); null in memory, or not made.
        path: result.record?.path ?? null,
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
   * Take over the mount of `previous` (an earlier opening of the same
   * store, about to close): its results stay open under this reader, its
   * elements are placed on this opening's cells (a cell it adds is outside
   * a scope it was not in), and what was placed on the file's rows stays.
   * Called once this opening's bases are made, before it is adopted.
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _carryMounted(previous) {
    this.computed = previous.computed;
    this._mountOwner = previous._mountOwner;
    this._resultsSeen = previous._resultsSeen;
    this._resultsDamaged = previous._resultsDamaged;
    this._storedOriginals = previous._storedOriginals;
    this._mountGeneration = previous._mountGeneration + (previous._mounted.size > 0 ? 1 : 0);
    for (const [name, scope] of previous._scopes) {
      const placements = new Map();
      if (scope.placements.has('stored')) placements.set('stored', scope.placements.get('stored'));
      this._scopes.set(name, { cells: scope.cells, placements });
    }
    this._mountedResults = previous._mountedResults;
    previous._mountedResults = new Map();
    for (const [ref, entry] of previous._mounted) {
      const nodes = entry.nodes.stored === undefined ? {} : { stored: entry.nodes.stored };
      this._mounted.set(ref, { ...entry, nodes });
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
      if (result.made) void this.computed?.release(id);
    }
    this._mountedResults = new Map();
    this._mounted = new Map();
    this._scopes = new Map();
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
