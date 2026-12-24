/**
 * The matrix pass: an expression matrix read start to end, in blocks, while
 * a kernel program runs (its stream, `numerics/engine/README.md`), at a
 * scope's cells and a gene selection, in the one block form every program
 * of a pass reads (`numerics/pass/README.md`).
 *
 * Like the other reads of a computation (`compute-reads.js`) it reads the
 * store as stored (`_fullRoot`), at the stored rows of the scope's cells
 * (`scopeRows`), whichever cells are open, and never through the gene
 * sample or the open view's gene index: a scope may hold cells the
 * opening has not opened. Functions of the reader, not a method group; the
 * reader worker calls each from one line of its method table.
 *
 * **Pass rows** are the scope's cells in ascending stored row of the matrix
 * read: the dataset's stored rows, or a modality's own rows. Where that is
 * not the scope's order the pass is *permuted*, and `fillPassOrder` hands a
 * program the scope row of each pass row.
 *
 * **How a block is read**, by how the matrix is stored:
 *
 * - by cells (CSR, dense; a 10x feature type is a column window of its
 *   CSR): the block's pass rows through the matrix's row access
 *   (`matrix-access.js` `openMatrixRows`, its `passBlock`), nearby rows one
 *   range, the stored row pointers read once and held with the reader's;
 * - by genes (CSC): the block's selected genes in runs of genes stored one
 *   after another, kept at the pass rows on the decode workers
 *   (`passGenes`), the pass rows held there for the pass's life; a scope
 *   that is exactly the first `k` stored rows of a priority-ordered file
 *   reads each gene's counted entries alone (`varm['cellucid_prefix_counts']`).
 *
 * Every entry is a canonical entry (`numerics/pass/entries.js`), so a
 * stored matrix gives the same blocks whichever way it is stored, and the
 * same values a gene column read for an analysis gives.
 *
 * **One block ahead.** A pass reads two blocks at once, each into a block of
 * its own (`numerics/engine/handoff.js` `READ_AHEAD`): the next block's requests go out while this one is
 * decoded, cut to its pass rows, waits for its slot and is posted. A block
 * asks for every chunk it touches at once, so the link runs as many
 * requests as it runs at once for background work from the pass's first
 * block to its last, and a pass over a source whose time is its requests
 * takes its requests times the host's answer time over those
 * (`formats/io/link.js` `backgroundConcurrency`; measured:
 * developer doc 40, the matrix pass). A block read alone leaves the link idle while
 * it is made and posted. Which block is read when changes no entry of a
 * block.
 *
 * **A pass the run holds** (`streamMatrix`'s `hold`, `held-passes.js`): each
 * block is packed as its first reading makes it, and every later traversal
 * of the pass, of this stream or of a later step's, is handed the same
 * block from there. A block that did not fit is read again.
 *
 * **A MatrixMarket folder whose matrix is read after its map** holds no
 * entry in the dataset's store: the pass reads a store that holds the
 * scope's rows, held for the call (`matrixRows.hold`, the reader worker's:
 * `transcode/matrix-market.js` `hold`), never the page's reader swapped.
 *
 * **What it holds** while it runs is counted in the working set
 * (`compute read matrix <n>`, by `fill-held.js` `passHeldBytes`: its pass
 * rows of its own, the blocks being made and what their reads hold, each
 * bounded by what the matrix stores, and the blocks posted that have not
 * landed), 0 once it ends however it ends; the scope's rows it shares with
 * the other reads of the scope are counted apart (`compute-reads.js`
 * `scopeRows`). A pass decodes on every decode worker the reader runs, and
 * holds the pass rows retained on them for its life only.
 *
 * **Generations and stores.** Every block asserts the reader's generation:
 * a reading again of the cells, a cache cleared or the file closed
 * supersedes the pass. A plan is made from one store's majors (`storeKey`)
 * and filled from that store only: a pass whose store changed is
 * superseded (`cancelled('superseded')`), and its run ends with it, saying
 * so (`app/compute/run.js` `ended`); nothing plans it again.
 *
 * @module data/anndata/reader/matrix-pass
 */

import { setWorkingSet } from '../../memory-budget.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { openTarget } from '../../kept/handoff.js';
import { isArrayNode, isGroup } from '../../../formats/store.js';
import { decodePoolStats } from '../../../formats/io/decode-pool.js';
import { keptWriteBytesPerMs } from '../../kept/kept-parts.js';
import { pricingLink } from '../../host-link-memory.js';
import { READ_AHEAD, openStreamWriter, pieceLength } from '../../../numerics/engine/handoff.js';
import { decodedValueBytes, fillHeldBytes, passHeldBytes } from './fill-held.js';
import { STREAM_HEAD_LENGTH } from '../../../numerics/program.js';
import { BY_CELLS, BY_GENES } from '../../../numerics/pass/cuts.js';
import { CELL_GRAIN, grainsOf } from '../../../numerics/pass/grain.js';
import { majorsOf as passMajors } from '../../../numerics/pass/majors.js';
import { cancelled, sharedOnce, throwIfAborted } from '../../../utils/abort.js';
import { isHeld } from '../../../utils/machine.js';
import { orderByKey } from '../../../utils/radix-order.js';
import { ContractError, InternalError } from '../../../utils/errors.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { AnnDataFormatError, child, elementBytes, shapeOf } from '../elements.js';
import { openMatrixColumns, openMatrixRows, passGenes, retainPassRows } from '../matrix-access.js';
import { columnsBelowLevel, readPrefixCounts, readPriorityLayout } from '../priority-layout.js';
import { PREFIX_COUNTS_KEY } from '../reserved-names.js';
import { sparseContract } from '../sparse.js';
import { decodingRate } from '../progressive-open.js';
import { STATED_KEPT_READ_MS, STATED_MEMORY_READ_MS, matrixPassCost } from '../subsample-plan.js';
import { cellMapOf } from '../views/modalities.js';
import { readRowPointers } from '../prefix-column-index.js';
import { scopeRows, storedModality } from './compute-reads.js';
import { CORRECTED_ROW_BYTES } from './corrected.js';
import { NORMALIZED_ROW_BYTES } from './normalized.js';
import { matrixValueFacts } from './mapping-probe.js';
import { heldPassOf } from './held-passes.js';
import { unpackBlock } from '../../../numerics/pass/packed.js';

/**
 * @typedef {import('../reader.js').AnnDataReader} AnnDataReader
 * @typedef {import('../../../numerics/engine/handoff.js').StreamWire} StreamWire
 * @typedef {import('../../../numerics/engine/handoff.js').ArrayHandoff} ArrayHandoff
 */

/**
 * What the reader worker hands a pass of a matrix read after its map (a
 * MatrixMarket folder): the stream's facts and a hold of a store holding a
 * scope's rows. Null for every other file.
 *
 * @typedef {Object} MatrixRows
 * @property {number} nObs - The cells (the store's rows)
 * @property {number} held - Rows `[0, held)` of the store kept now
 * @property {number} bytes - The matrix file's size, as stored: what holding more rows reads again
 * @property {number} entries - The matrix's stored entries
 * @property {boolean} whole - Read whole or not at all, and one of the dataset's own store then (a layer read when
 *   it is first asked for: `transcode/later-matrix.js`), not in shares of its rows
 * @property {(rows: number, options?: {signal?: AbortSignal|null}) => Promise<{root: Object|null, storeKey: string, release: () => void}>} hold -
 *   A store whose first `rows` rows hold their matrix rows, held until released (`root` null: the dataset's own)
 */

/** Calls made in this thread, naming each one's part of the working set. */
let calls = 0;

/** What a pass reads before its matrix is open: nothing. @type {Readonly<import('./fill-held.js').BlockRead>} */
const NOTHING_READ = Object.freeze({ inFlightEntries: 0, largestEntries: 0, entryBytes: 0, storedEntries: 0, besideBytes: 0 });

/**
 * The streams being filled, by their wire's id: each one's writer, which the
 * page's release (`streamFree`, `streamLanded`) reaches.
 * @type {Map<string, ReturnType<typeof openStreamWriter>>}
 */
const writers = new Map();

/**
 * How fast this reader's traversals of each matrix delivered its entries,
 * by reader and by the matrix's element and store (`deliveryKey`): the
 * nanoseconds an entry took to read, from asking for a block to holding it
 * (`streamMatrix`'s `readMs`), apart for traversals that fetched (most of
 * their bytes, at least: the page's memory or this browser may hold the
 * others) and those that read this machine's bytes alone. What the next pass over the same matrix
 * is priced by (`matrixPassFacts`' `cost.readNs`): the link, the decoders,
 * the source's requests and the reader's own work, as they were.
 * @type {WeakMap<Object, Map<string, {fetching?: number, local?: number}>>}
 */
const delivered = new WeakMap();

/** The key of a matrix's deliveries: its element and the store it is read from. */
const deliveryKey = (element, storeKey) => `${storeKey}\u0000${element}`;

/**
 * What a pass held whole took (`held-passes.js`), by reader, by its
 * matrix's `deliveryKey` and its scope, and by how many genes it is of: the
 * genes (null: every one), the blocks it was cut in and the bytes. The next
 * price of the same pass says these in place of the most it can hold
 * (`matrixPassFacts`' `packed`).
 * @type {WeakMap<Object, Map<string, Map<number, {genes: Int32Array|null, blocks: number, bytes: number}>>>}
 */
const packedSizes = new WeakMap();

/** The key of the passes over a matrix at one scope (`packedSizes`). */
const scopedKey = (element, storeKey, scope) => `${deliveryKey(element, storeKey)}\u0000${scope ?? ''}`;

/** What the pass over `selected` (`selectedOf`) took when it was held whole, or null: it was not yet. */
function packedOf(reader, key, G, selected) {
  const known = packedSizes.get(reader)?.get(key)?.get(G);
  if (known === undefined || (known.genes === null) !== (selected === null)) return null;
  return selected === null || selected.every((gene, k) => gene === known.genes[k]) ? { blocks: known.blocks, bytes: known.bytes } : null;
}

/**
 * The entries of each gene of a matrix read by cells, as traversals that
 * read every gene of it counted them (`counts`), by reader and by
 * `deliveryKey`: the last over every row (`everyRow`), and the last over a
 * scope's own rows with that scope (`ofScope`). Its stored rows say how many
 * entries a scope's cells hold and nothing of how they spread over the genes:
 * a selection's share of them is the share its genes held in such a traversal
 * (`matrixPassFacts`), not their share of the genes (a selection of highly
 * variable genes holds far more than its count's share). A traversal of
 * every row bounds what any scope holds of a gene, and one of a scope says
 * what that scope does. `stored`: of a window of the genes (a feature type of
 * a 10x file), what the rows read store of every gene, which its counts say
 * nothing of; null of a whole matrix.
 * @typedef {{counts: Float64Array, stored: number|null}} CountedEntries
 * @type {WeakMap<Object, Map<string, {everyRow: CountedEntries|null, ofScope: (CountedEntries & {scope: string|null})|null}>>}
 */
const geneEntries = new WeakMap();

/**
 * The stored entries of each grain of the pass rows of a CSR matrix, as its
 * row pointers gave them last, by reader and by `deliveryKey`: of every row
 * (`everyRow`) and of the last scope (`ofScope`). A run that needs the
 * memory lets go of the row pointers (`reader.js` `trimResident`), and over
 * a link a price reads none: these few numbers say what the pointers did.
 * They are copied in and out: an answer's arrays are transferred to the page.
 * @type {WeakMap<Object, Map<string, {everyRow: Float64Array|null, ofScope: {scope: string, entries: Float64Array}|null}>>}
 */
const grainEntries = new WeakMap();

/** The entries of each grain of `pass`, of `scope` (`grainEntries`), or null: no row pointers gave them yet. */
function knownGrainEntries(reader, element, storeKey, pass, scope) {
  const { everyRow = null, ofScope = null } = grainEntries.get(reader)?.get(deliveryKey(element, storeKey)) ?? {};
  const held = pass.storedRows === null ? everyRow : ofScope !== null && ofScope.scope === scope ? ofScope.entries : null;
  return held?.slice() ?? null;
}

/** Keep them (`grainEntries`): of every row, or of a scope with a name. */
function keepGrainEntries(reader, element, storeKey, pass, scope, entries) {
  if (pass.storedRows !== null && typeof scope !== 'string') return;
  let byMatrix = grainEntries.get(reader);
  if (byMatrix === undefined) grainEntries.set(reader, byMatrix = new Map());
  const key = deliveryKey(element, storeKey);
  const { everyRow = null, ofScope = null } = byMatrix.get(key) ?? {};
  const kept = entries.slice();
  byMatrix.set(key, pass.storedRows === null ? { everyRow: kept, ofScope } : { everyRow, ofScope: { scope, entries: kept } });
}

/**
 * The entries each gene of a matrix read by cells holds, by var position of
 * the stored matrix (`matrix`, `passMatrixOf`), as far as the reader knows
 * without reading it, of every row: as the last traversal by cells that
 * read every gene and row of it counted them (its canonical entries,
 * `geneEntries`); else as the matrix's gene index counted them once its
 * first pass has (`sparse-column-index.js` `entryCount`: its stored entries,
 * built ahead of need after the opening or kept in this browser), where the
 * index is of every stored row of the matrix (not of a subsample's open
 * rows). Either bounds what any scope's cells hold of a gene (a stored zero
 * or a duplicate the index counts only makes it larger); a traversal of
 * the rows of `scope` itself, which comes first with `bound`, says what
 * they do. Without `bound`, a traversal of fewer rows comes last: it says
 * how the entries spread over the genes, not which genes a larger scope
 * holds. Null while nothing is known, and of normalized proteins, of which
 * an index says the counts' entries. Reading it costs no request.
 *
 * @param {AnnDataReader} reader
 * @param {string} element
 * @param {string} storeKey
 * @param {ReturnType<typeof passMatrixOf>} matrix
 * @param {{bound: boolean, scope?: string|null}} options - `scope`: of the pass asked for (null: every cell; undefined:
 *   cells no scope names)
 * @returns {{of: (gene: number) => number, stored: number|null}|null} `stored`: the entries of every gene where `of` counts only those of the matrix's window
 */
function knownGeneEntries(reader, element, storeKey, matrix, { bound, scope }) {
  if (matrix.normalized !== null) return null;
  const { everyRow = null, ofScope = null } = geneEntries.get(reader)?.get(deliveryKey(element, storeKey)) ?? {};
  /** @param {CountedEntries} traversed */
  const known = ({ counts, stored }) => ({ of: gene => counts[gene], stored });
  if (bound && ofScope !== null && ofScope.scope === scope) return known(ofScope);
  if (everyRow !== null) return known(everyRow);
  const indexed = indexedGeneEntries(reader, element, storeKey, matrix);
  if (indexed !== null) return { of: indexed, stored: null };
  return bound || ofScope === null ? null : known(ofScope);
}

/**
 * The entries of each gene of `matrix` as its gene index counted them
 * (`knownGeneEntries`), or null: the index is not of the dataset's store,
 * not of every stored row of the matrix, or has not counted them yet.
 */
function indexedGeneEntries(reader, element, storeKey, matrix) {
  // A gene index is of the dataset's store as the reader opened it.
  if (storeKey !== 'stored') return null;
  let indexed;
  try {
    indexed = reader._requireMatrixElement(element);
  } catch {
    return null;
  }
  if (indexed.node !== matrix.node || indexed.nRows !== matrix.rows) return null;
  const columns = reader._matrices.get(indexed.key)?.columns ?? null;
  if (typeof columns?.countedEntries !== 'function' || columns.countedEntries(matrix.start) === null) return null;
  return gene => /** @type {number} */ (columns.countedEntries(gene));
}

/**
 * The share of a matrix's entries its genes `selected` hold (var positions
 * from `start`; null: its `geneCount` genes from `start`) by the counts the
 * reader knows (`known`, `knownGeneEntries`: `of` a var position of its
 * `sourceVars`), or null: it knows none.
 */
function selectedEntryShare(known, { start, geneCount, sourceVars }, selected) {
  if (known === null) return null;
  const count = known.of;
  let total = known.stored ?? 0;
  if (known.stored === null) for (let gene = 0; gene < sourceVars; gene++) total += count(gene);
  if (!(total > 0)) return null;
  let held = 0;
  if (selected === null) for (let k = 0; k < geneCount; k++) held += count(start + k);
  else for (let k = 0; k < selected.length; k++) held += count(start + selected[k]);
  return held / total;
}

/**
 * How many of a matrix's genes `selected` (as `selectedEntryShare`) hold an
 * entry by the counts the reader knows (`known`, `knownGeneEntries`), or null: it
 * knows none. A bound of those a scope's cells hold.
 */
function selectedGenesWithEntries(known, { start, geneCount }, selected) {
  if (known === null) return null;
  const count = known.of;
  let held = 0;
  const genes = selected === null ? geneCount : selected.length;
  for (let k = 0; k < genes; k++) if (count(start + (selected === null ? k : selected[k])) > 0) held++;
  return held;
}

/**
 * The most each of a matrix's genes `selected` (as `selectedEntryShare`)
 * holds over `rows` pass rows by the counts the reader knows (`known`,
 * `knownGeneEntries`, of a bound), or null: it knows none.
 */
function selectedGeneMost(known, { start, geneCount }, selected, rows) {
  if (known === null) return null;
  const count = known.of;
  const most = allocateTypedArray(Float64Array, selected === null ? geneCount : selected.length, 'Pass gene entries');
  for (let k = 0; k < most.length; k++) most[k] = Math.min(rows, count(start + (selected === null ? k : selected[k])));
  return most;
}

/** The fractions of a scope a pass's cost is said at (`costAt`): what a smaller run would read. */
const COST_SHARES = Object.freeze([0.1, 0.25, 0.5, 1]);

/** How a person reads an expression matrix's path: `X`, `raw.X`, `layers['counts']`, each of a modality's. */
function labelOf(element, modality) {
  const rest = modality === null ? element : element.slice(`mod/${modality}/`.length);
  const what = rest === 'raw/X' ? 'raw.X' : rest.startsWith('layers/') ? `layers['${rest.slice('layers/'.length)}']` : rest;
  return modality === null ? what : `${what} of modality '${modality}'`;
}

/**
 * The matrix `element` (`X`, `raw/X`, `layers/<name>`, of the root or of a
 * modality: `matrixPath`) of `root`, as a pass reads it: the stored matrix
 * (`node`; a column window's whole matrix, `start` its first gene),
 * how it is stored, its rows and the genes of its axis. A corrected matrix is
 * the one it is made of, with what its blocks are corrected by (`corrected`,
 * `corrected.js`; null for any other), and one of normalized proteins the
 * counts, with what its blocks are made by (`normalized`, `normalized.js`): of
 * these every selected gene has a value in every pass row.
 *
 * @returns {{node: any, label: string, layout: string, rows: number, sourceVars: number, start: number, geneCount: number,
 *   varAxis: 'var'|'raw', modality: any, path: string, prefixGroup: any, corrected: any, normalized: any}}
 */
function passMatrixOf(reader, element, root) {
  if (typeof element !== 'string') throw new ContractError('pass-matrix-name', `A matrix is named by its path, not ${String(element)}.`);
  const { modality: open, rest } = reader._splitModality(element);
  // As it is stored: a pass reads the stored rows, of which an opening of some cells presents some.
  const modality = open === null ? null : storedModality(reader, open.modality.name).modality;
  if (rest !== 'X' && rest !== 'raw/X' && !(rest.startsWith('layers/') && rest.length > 'layers/'.length && !rest.slice('layers/'.length).includes('/'))) {
    throw new ContractError('matrix-spelling', `Unknown expression matrix '${element}'`);
  }
  const label = labelOf(element, modality?.name ?? null);
  const made = reader._madeMatrixAt(element);
  if (made !== null) return { ...passMatrixOf(reader, made.of, root), label, [made.kind]: made.entry };
  let node = root;
  for (const name of element.split('/')) node = child(node, name);
  if (node === null || node === undefined) throw Object.assign(new Error(`This file has no ${label}`), { code: 'pass-matrix-missing' });
  const window = node.columnWindow ?? null;
  const source = window === null ? node : window.matrix;
  const format = reader._format;
  let layout;
  let shape;
  if (isGroup(source)) {
    const sparse = sparseContract(source, format, label);
    layout = sparse.format;
    shape = sparse.shape;
  } else if (isArrayNode(source)) {
    layout = 'dense';
    shape = shapeOf(source, label, 2);
  } else {
    throw new AnnDataFormatError('anndata-matrix-kind', `${label} is neither a sparse matrix nor an array`);
  }
  const rows = modality === null ? (reader._cellSubset?.nObs ?? reader._nObs) : modality.nCells;
  if (shape[0] !== rows) throw new AnnDataFormatError('anndata-matrix-rows', `${label} has ${formatCountOf(shape[0], 'row')} for ${formatCountOf(rows, 'cell')}`);
  return {
    node: source,
    label,
    layout,
    rows,
    sourceVars: shape[1],
    start: window === null ? 0 : window.start,
    geneCount: window === null ? shape[1] : window.count,
    varAxis: /** @type {'var'|'raw'} */ (rest === 'raw/X' ? 'raw' : 'var'),
    modality,
    path: source.path.replace(/^\/+/, ''),
    // The counts of a priority-ordered file's prefixes are the dataset's own X's.
    prefixGroup: element === 'X' ? root : null,
    corrected: null,
    normalized: null,
  };
}

/**
 * The selected genes, checked: ascending distinct positions of the axis's `geneCount` genes (null: every gene).
 *
 * @param {ArrayLike<number>|null|undefined} genes
 * @param {number} geneCount
 * @param {string} label
 * @returns {Int32Array|null}
 */
function selectedOf(genes, geneCount, label) {
  if (genes === null || genes === undefined) return null;
  if (!(ArrayBuffer.isView(genes) || Array.isArray(genes)) || typeof genes.length !== 'number') throw new ContractError('pass-genes-type', `The genes a pass of ${label} reads are their var positions, or null for every gene.`);
  const selected = allocateTypedArray(Int32Array, genes.length, 'Selected genes');
  for (let k = 0; k < genes.length; k++) {
    const gene = Number(genes[k]);
    if (!Number.isSafeInteger(gene) || gene < 0 || gene >= geneCount || (k > 0 && gene <= selected[k - 1])) {
      throw Object.assign(new RangeError(`The genes a pass of ${label} reads are distinct var positions, ascending, of its ${formatCountOf(geneCount, 'gene')}: ${String(genes[k])} is not.`), { code: 'pass-genes-ascending' });
    }
    selected[k] = gene;
  }
  return selected;
}

/**
 * The pass rows of a scope on `matrix`: `n` scope cells, `storedRows` each
 * pass row's stored row of the matrix ascending (null: every stored row in
 * order), `scopeRow` each pass row's scope row where the pass is
 * `permuted` (else null), and `prefix` (k) where the pass rows are exactly
 * the matrix's first `k` stored rows and fewer than all of them.
 *
 * Every cell (no scope) of a modality's matrix is every cell the modality
 * measured, in ascending original position: what a computation on it runs
 * on at most (`resolve.js` `scopeOf`), and what a price is worked out from.
 * Any other scope cell a modality has no row of is a defect of the
 * resolver, which cuts a modality's scope to the cells it measured.
 *
 * The scope's rows are held with the reads of the scope under way
 * (`compute-reads.js` `scopeRows`, counted apart) until `release()`;
 * `onHeld(bytes)` is told what the pass rows of its own hold (a modality's
 * matrix's). `given`: the cells of a scope the reader was not told of, in
 * `scope`'s place.
 */
async function passRowsOf(reader, matrix, scope, readOptions, onHeld, given = null) {
  const scoped = await scopeRows(reader, scope, readOptions, given);
  try {
    const { n, nRows, release } = scoped;
    if (matrix.modality === null) {
      if (scoped.rows === null) return { n, storedRows: null, scopeRow: null, permuted: false, prefix: null, release };
      const ascending = scoped.rows.ascending();
      const permuted = ascending !== scoped.rows;
      // Every stored row (distinct, ascending): the matrix's rows in order, in another order than the scope's.
      const storedRows = n === matrix.rows ? null : ascending.kept;
      return { n, storedRows, scopeRow: permuted ? scoped.rows.byRow().order : null, permuted, prefix: storedRows === null ? null : prefixOf(storedRows, matrix.rows), release };
    }
    const map = await cellMapOf(matrix.modality, nRows)(readOptions);
    const everyCell = scope === null && given === null;
    const measured = allocateTypedArray(Uint32Array, n, `Rows of modality '${matrix.modality.name}'`);
    let m = 0;
    for (let s = 0; s < n; s++) {
      const row = scoped.rows === null ? s : scoped.rows.kept[s];
      const at = map.identity ? row : map.rows[row];
      if (!(at >= 0)) {
        if (everyCell) continue;
        throw new InternalError('anndata-scope-row-unmeasured', `matrixPass: scope row ${s} (stored row ${row}) has no row in modality '${matrix.modality.name}'; a modality's scope is the cells it measured.`);
      }
      measured[m++] = at;
    }
    const own = m === n ? measured : measured.subarray(0, m);
    const pass = modalityPassRows(matrix, own);
    let held = 0;
    for (const buffer of new Set([measured.buffer, pass.storedRows?.buffer, pass.scopeRow?.buffer])) held += buffer?.byteLength ?? 0;
    onHeld(held);
    // A modality's pass rows are its own: the scope's rows are let go of at once.
    release();
    return { ...pass, release: () => {} };
  } catch (error) {
    scoped.release();
    throw error;
  }
}

/** The pass rows of a modality's matrix whose scope cells, in scope order, are at its rows `own` (`passRowsOf`). */
function modalityPassRows(matrix, own) {
  const n = own.length;
  let permuted = false;
  for (let s = 1; s < n && !permuted; s++) permuted = own[s] < own[s - 1];
  // The scope's rows by their stored row, equal ones in scope order: a radix order, no comparator a row.
  const order = permuted ? orderByKey(own) : null;
  const storedRows = permuted ? Uint32Array.from(order, s => own[s]) : own;
  const every = n === matrix.rows && storedRows.every((row, p) => row === p);
  return { n, storedRows: every ? null : storedRows, scopeRow: permuted ? order : null, permuted, prefix: every ? null : prefixOf(storedRows, matrix.rows) };
}

/** `k` when ascending distinct `storedRows` are exactly rows `[0, k)` of a matrix of more rows, else null. */
function prefixOf(storedRows, rows) {
  const k = storedRows.length;
  return k < rows && (k === 0 || storedRows[k - 1] === k - 1) ? k : null;
}

/** The stored row of pass row `p`. */
const storedRowOf = (pass, p) => (pass.storedRows === null ? p : pass.storedRows[p]);

/**
 * Read `operation(readOptions)` as one activity of the job `owner`, its
 * chunks decoded behind the page's reads (`background`: a pass shares every
 * decode worker with what the page waits for, `formats/io/decode-pool.js`).
 */
function trackPass(reader, label, operation, signal, owner) {
  return reader._track('matrix', label, readOptions => {
    if (readOptions.activity) readOptions.activity.background = true;
    return operation(readOptions);
  }, signal, owner);
}

/**
 * A CSR matrix's stored row pointers: held with the reader's
 * (`_storedPointersOf`, kept across readings of the store) where the matrix
 * is of the dataset's store, else read for this call (a held MatrixMarket
 * store's).
 */
function rowPointersOf(reader, matrix, root, readOptions) {
  return root === reader._fullRoot ? reader._storedPointersOf(matrix.node) : readRowPointers(matrix.node, readOptions);
}

/** Held stored row pointers of a CSR matrix of the dataset's store, or null where none are held (no request). */
function heldRowPointers(reader, matrix, root) {
  if (matrix.layout !== 'csr' || root !== reader._fullRoot) return null;
  return reader._indptrs.get(matrix.node.path) ?? null;
}

/**
 * The column access of a CSC matrix of a pass, opened once a node (its
 * pointers read once), by node: one piece of work every pass and price of
 * the node shares (`utils/abort.js` `sharedOnce`), run on a signal of its
 * own and waited for on each asker's, so a price stopped while it opens
 * never fails a run that waits for the same access. One that failed or
 * that every asker left is opened again by the next.
 * @type {WeakMap<Object, ReturnType<typeof sharedOnce>>}
 */
const columnAccess = new WeakMap();

function columnsOf(reader, matrix, readOptions) {
  let open = columnAccess.get(matrix.node);
  if (open === undefined) {
    open = sharedOnce(options => openMatrixColumns(matrix.node, {
      format: reader._format,
      label: matrix.label,
      nObs: matrix.rows,
      nVars: matrix.sourceVars,
      decodedChunkBytes: reader._decodedChunkBytes,
      indexOptions: reader._indexOptions(),
      readOptions: { signal: options.signal, activity: options.activity ?? null },
    }));
    columnAccess.set(matrix.node, open);
  }
  return open({ signal: readOptions.signal ?? null, activity: readOptions.activity ?? null });
}

/**
 * The counts of each priority level a price or a pass read, once a node
 * and level (`columnAccess`' rule).
 * @type {WeakMap<Object, Map<number, ReturnType<typeof sharedOnce>>>}
 */
const prefixCounts = new WeakMap();

/** The entries of each gene below priority level `level` (`priority-layout.js` `readPrefixCounts`), read once. */
function prefixCountsOf(matrix, columns, level, levelRows, readOptions) {
  let byLevel = prefixCounts.get(matrix.node);
  if (byLevel === undefined) prefixCounts.set(matrix.node, byLevel = new Map());
  let counts = byLevel.get(level);
  if (counts === undefined) {
    counts = sharedOnce(options => readPrefixCounts(matrix.prefixGroup, level, matrix.sourceVars, { signal: options.signal, activity: options.activity ?? null }, { levelRows, entryCounts: gene => columns.entryCount(gene) }));
    byLevel.set(level, counts);
  }
  return counts({ signal: readOptions.signal ?? null, activity: readOptions.activity ?? null });
}

/**
 * The column access of a prefix scope's read: each gene's entries below
 * the smallest priority level holding the prefix, as many as
 * `varm['cellucid_prefix_counts']` counts and the next (its row shows the
 * count holds every value below the level, `requirePrefixRows`); null when
 * the file stores no counts, and every gene is read whole.
 */
async function prefixColumnsOf(reader, matrix, columns, k, readOptions) {
  if (matrix.prefixGroup === null || child(child(matrix.prefixGroup, 'varm'), PREFIX_COUNTS_KEY) === null) return null;
  const { layout } = await readPriorityLayout(reader._baseFullRoot ?? reader._fullRoot, matrix.rows, readOptions);
  const levels = layout?.levels ?? null;
  const level = Array.isArray(levels) ? levels.findIndex(size => size >= k) : -1;
  if (level < 0 || levels[level] >= matrix.rows) return null;
  const counts = await prefixCountsOf(matrix, columns, level, levels[level], readOptions);
  return counts === null ? null : columnsBelowLevel(columns, counts, levels[level], matrix.label);
}

/**
 * Whether the matrix holds counts, and estimated ones, as its first stored values say: the
 * data-mapping catalog's own answer (`mapping-probe.js` `matrixValueFacts`),
 * so a run reads what the form says. A read that fails fails the facts: a
 * price and a run say so, and never guess. `corrected`: counts without their
 * ambient RNA, which need not be whole numbers.
 */
async function countsOf(reader, matrix, readOptions) {
  if (matrix.corrected !== null) return { holdsCounts: true, estimated: true, corrected: true };
  if (matrix.normalized !== null) return { holdsCounts: false, estimated: false, corrected: false };
  const facts = await matrixValueFacts(matrix.node, { label: matrix.label, cellucid: reader._cellucid, signal: readOptions.signal ?? null });
  return { holdsCounts: facts?.counts ?? null, estimated: facts?.estimated === true, corrected: facts?.corrected ?? false };
}

/**
 * The store a pass reads and the key of it: the dataset's as stored, or,
 * for a matrix read after its map, a store held for the call that holds the
 * matrix rows of the first `rows` stored rows.
 */
async function storeOf(reader, matrixRows, rows, signal) {
  if (matrixRows === null) return { root: reader._fullRoot, storeKey: 'stored', release: () => {} };
  const held = await matrixRows.hold(rows, { signal });
  return { root: held.root ?? reader._fullRoot, storeKey: held.storeKey, release: held.release };
}

/**
 * Whether `reader`'s traversals read this machine's bytes as a disk is
 * read: a file of this machine, or one whose host on this machine delivers
 * as fast as a disk. Such a traversal fetches nothing over a link
 * (`matrixPassFacts`' `cost.fetchBytes` is 0), and what one took an entry
 * is kept apart from what one that fetched took (`delivered`): the price
 * of the next one asks for it by the same rule.
 */
function readsThisMachine(reader) {
  return reader._readsAhead() && reader._link?.snapshot?.()?.onThisMachine !== false;
}

/**
 * The link a traversal's fetches are priced over, in plain data: as the
 * reader prices any read of this source (`host-link-memory.js`
 * `pricingLink`): a remote host at the round trip under load its reads
 * measured, a host on this machine at rest (`thisMachinePricing`); either
 * at the time the host took a request of the last pass over it at the
 * background concurrency, once one has, in this visit or an earlier one
 * this browser kept (`formats/io/link.js` `passRequestMs`,
 * `host-link-memory.js` `rememberedPassPace`): a server answering one
 * request at a time takes a pass of many small requests at that pace, not
 * at its round trips. `passRequestMs` says it, null where no pass has
 * measured the host: the price is then at its round trips, no request at
 * less than the browser itself takes for one, and says it is estimated
 * (`app/compute/price.js` `passLink`). What a
 * host on this machine's reads measure past its rest is this machine's
 * load at that moment (the opening's own reads and work, anything else
 * running), not what a pass's reads will take: a first traversal priced
 * from it would follow the moment the file opened in (measured:
 * developer doc 40, the matrix pass). A later traversal is priced from what the first
 * took (`readNs`). Null where a traversal fetches nothing (`local`: a
 * source of this machine, or one whose bytes this browser keeps) or the
 * link is not measured yet.
 */
function passLinkOf(reader, local) {
  if (local) return null;
  const link = pricingLink(reader._link?.snapshot?.() ?? null, reader._hostLink ?? null);
  if (link === null) return null;
  const { latencyMs, loadedLatencyMs = null, bytesPerMs, requestCostMs = 0, passRequestMs = null, backgroundConcurrency = null, concurrency = null } = link;
  // A pass's requests run behind the page's own (`streamMatrix`): at the background concurrency, never more, and each
  // at no less than the host took a request of the last pass (`passRequestMs`, a host of this machine's too).
  return {
    latencyMs, loadedLatencyMs, bytesPerMs, requestCostMs: Math.max(requestCostMs, passRequestMs ?? 0), passRequestMs,
    concurrency: backgroundConcurrency ?? concurrency ?? 1,
  };
}

/**
 * Measure the round trip to the dataset's host while the page rests
 * (`formats/io/link.js` `measureAtRest`), where the next traversal is priced
 * at it (`passLinkOf`): a host on this machine whose own pace no pass has
 * measured. Any other host is priced at its round trip under load, and a
 * file of this machine at none; while the link is held it is priced as held.
 *
 * @param {import('../reader.js').AnnDataReader} reader
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<boolean>} Whether the round trip is shorter than it was, and so a price said before worth asking again
 */
export async function measureLinkAtRest(reader, { signal = null } = {}) {
  if (reader._hostLink?.thisMachine !== true || reader._link === null || isHeld('link')) return false;
  const priced = pricingLink(reader._link.snapshot(), reader._hostLink);
  return priced.passRequestMs === null && reader._link.measureAtRest({ signal });
}

/**
 * What a pass over `pass`'s rows and the genes `selected` reads: the one
 * rule of the entries a price and the run it is of are planned by.
 *
 * - `majors` (`numerics/pass/majors.js`): what its cut is made from. By
 *   genes each selected gene's stored entries (a prefix's counted ones), at
 *   most one a pass row, as a block holds them once put together; by cells
 *   the stored entries of each grain of pass rows, every gene's, as a block
 *   holds them until they are cut to the selected ones (of normalized
 *   proteins every selected gene in every pass row), and beside them the
 *   most each selected gene holds (`geneMost`, `knownGeneEntries`). Where a CSR's row
 *   pointers were never read (`grainEntries`) and `reads` does not ask for them, or the matrix
 *   is a MatrixMarket folder's (`matrixPassFacts`), no major is known: what
 *   the matrix stores in as large a part of it, and the longest a row can be;
 * - `entries`, `exact`: the entries it is expected to read, by the share of the
 *   rows (and, by cells, of the genes: `selectedEntryShare`) where they are not counted.
 *
 * @param {AnnDataReader} reader
 * @param {string} element
 * @param {ReturnType<typeof passMatrixOf>} matrix
 * @param {{root: Object, storeKey: string}} store - The store `matrix` is of
 * @param {Awaited<ReturnType<typeof passRowsOf>>} pass
 * @param {Int32Array|null} selected
 * @param {Object} readOptions
 * @param {{reads: boolean, scope: string|null|undefined, onHeld?: (bytes: number) => void}} options - `reads`: read a
 *   CSR's row pointers, which the reader keeps, where it holds none; `scope`: whose rows `pass` is (`knownGeneEntries`)
 * @returns {Promise<{entries: number, exact: boolean, majors: import('../../../numerics/pass/majors.js').PassMajors}>}
 */
async function passSizeOf(reader, element, matrix, { root, storeKey }, pass, selected, readOptions, { reads, scope, onHeld = () => {} }) {
  const { n } = pass;
  const G = selected?.length ?? matrix.geneCount;
  const share = matrix.rows === 0 ? 0 : n / matrix.rows;
  const answer = (expected, exact, majors) => ({ entries: Math.min(Math.ceil(expected), majors.entriesMost), exact, majors });
  if (matrix.layout === 'csc') {
    const columns = await columnsOf(reader, matrix, readOptions);
    const counted = pass.prefix === null ? columns : (await prefixColumnsOf(reader, matrix, columns, pass.prefix, readOptions)) ?? columns;
    const majorEntries = allocateTypedArray(Float64Array, G, 'Pass majors');
    if (matrix.normalized !== null) return answer(n * G, false, passMajors(n, majorEntries.fill(n)));
    let stored = 0;
    for (let k = 0; k < G; k++) {
      const gene = matrix.start + (selected === null ? k : selected[k]);
      stored += columns.entryCount(gene);
      majorEntries[k] = Math.min(n, counted.entryCount(gene));
    }
    return answer(stored * share, pass.storedRows === null, passMajors(n, majorEntries));
  }
  if (matrix.layout === 'dense' || matrix.normalized !== null) {
    const majorEntries = allocateTypedArray(Float64Array, grainsOf(n), 'Pass majors');
    onHeld(majorEntries.byteLength);
    for (let g = 0; g < majorEntries.length; g++) majorEntries[g] = (Math.min(n, (g + 1) * CELL_GRAIN) - g * CELL_GRAIN) * G;
    return answer(n * G, false, passMajors(n, majorEntries));
  }
  const geneShare = selectedEntryShare(knownGeneEntries(reader, element, storeKey, matrix, { bound: false }), matrix, selected)
    ?? (matrix.sourceVars === 0 ? 0 : G / matrix.sourceVars);
  const geneMost = selectedGeneMost(knownGeneEntries(reader, element, storeKey, matrix, { bound: true, scope }), matrix, selected, n);
  /** Of these majors: what they hold, exact where every gene is read. */
  const known = majorEntries => {
    const majors = passMajors(n, majorEntries, geneMost);
    return answer(majors.entriesMost * geneShare, selected === null && matrix.start === 0 && matrix.geneCount === matrix.sourceVars, majors);
  };
  const pointers = heldRowPointers(reader, matrix, root) ?? (reads ? await rowPointersOf(reader, matrix, root, readOptions) : null);
  if (pointers === null) {
    const held = knownGrainEntries(reader, element, storeKey, pass, scope);
    if (held !== null) return known(held);
    const stored = Math.ceil(sparseContract(matrix.node, reader._format, matrix.label).dataLength * share);
    return answer(stored * geneShare, false, { rows: n, majorEntries: null, entriesMost: stored, largestMajor: Math.min(stored, Math.min(n, CELL_GRAIN) * matrix.sourceVars), geneMost });
  }
  const majorEntries = allocateTypedArray(Float64Array, grainsOf(n), 'Pass majors');
  onHeld(majorEntries.byteLength);
  for (let g = 0; g < majorEntries.length; g++) {
    let grain = 0;
    for (let p = g * CELL_GRAIN; p < Math.min(n, (g + 1) * CELL_GRAIN); p++) {
      const row = storedRowOf(pass, p);
      grain += pointers[row + 1] - pointers[row];
    }
    majorEntries[g] = grain;
  }
  keepGrainEntries(reader, element, storeKey, pass, scope, majorEntries);
  return known(majorEntries);
}

/**
 * What a run is planned and priced by, before any entry is read: reads the
 * matrix's metadata and what is held already (the price asks it whenever a
 * form changes), and once what a run would read first and the reader keeps:
 * a CSC's column pointers, a priority level's counts, and of a source of
 * this machine a CSR's row pointers. Never those over a link, nor a
 * MatrixMarket matrix.
 *
 * - `orientation`: how the pass reads (`cells` for CSR and dense, `genes`
 *   for CSC); `rows`: pass rows; `varAxis`, `geneCount`, `selected`: the
 *   gene axis read, its genes, the genes selected; `genesWithEntries`: the
 *   selected genes that hold an entry, as far as the reader knows without a
 *   read (a CSC's stored columns; a CSR's as the last traversal of every
 *   gene or its gene index counted them, `knownGeneEntries`), a bound of
 *   those the scope's cells hold, which a program's work over the genes it
 *   finds entries of is stated by; null where it knows none (a CSR before
 *   either has counted them, a dense matrix before one, a MatrixMarket folder's): the
 *   pass is then cut and priced over every selected gene, and the price says
 *   it is estimated where that changes it (`app/compute/price.js`);
 * - `storedEntries`, `storedRows`: the whole matrix's (a row unit is sized
 *   by them); `entries`, `entriesExact`: the pass's (exact where every
 *   pointer the count needs is held and every gene is read, else the
 *   stored entries by the share read: of a CSR's genes, the share of its
 *   entries they hold by the counts the reader knows, `knownGeneEntries`,
 *   or before any their share of the genes); `majors`: what its cut is made
 *   from (`passSizeOf`), and `everyMajors` the same over every row, whose
 *   plan bounds a share's;
 * - `given`: for the cells `cells` a price names without telling the
 *   reader of them, `{rows, entries, majors, permuted, prefix}` of a pass
 *   over those, beside the facts of every cell (null: none named);
 * - `permuted`, `prefix`; `holdsCounts` and `estimated`: what the data-mapping
 *   catalog says of the matrix (`countsOf`), which a run verifies on every
 *   entry; `corrected`: those counts are without their ambient RNA;
 * - `cost` of one traversal (`storedBytes`, `fetchBytes`, `requests`,
 *   `decodedBytes`, `keptBytes`, `keepsBytes`: what the first writes
 *   through to this browser's kept parts, `keptReads`: the reads it makes of what
 *   this browser holds already, `laterKeptReads`: a later traversal's, `keptReadMs`: what one takes (of `inMemory`; elsewhere `STATED_KEPT_READ_MS`), `keepsBytesPerMs`: the rate the
 *   reader writes them at (`data/kept/kept-parts.js`
 *   `keptWriteBytesPerMs`; null where it keeps none, or before its first
 *   write), `decodeBytesPerMs`: how fast this reader's decoders decode,
 *   every one together (`progressive-open.js` `decodingRate`; null before
 *   a chunk was decoded), `readNs`: what this reader's last traversal of
 *   the matrix took an entry, `{fetching, local}` by whether it fetched
 *   (null before one: `delivered`), `repeats`: whether a traversal after the first
 *   reads this machine's disk (`local`) or fetches again, `inMemory`: what of these is another where the page's
 *   memory keeps all a traversal fetches (null: it keeps nothing of this source), which the run decides
 *   (`app/compute/price.js` `costOf`)), and `costAt` the
 *   same at shares of the scope's pass rows (its first ones: never more
 *   than the whole); `link`: what a traversal's fetches are priced over
 *   (`passLinkOf`);
 * - `held`: a MatrixMarket folder's rows held now, the rows the scope needs
 *   and what holding them reads; `storeKey`: the store described;
 * - `blockRead`: how a pass reads one block (`fill-held.js` `BlockRead`,
 *   `blockReadOf`), what a price counts the reader's reads by;
 * - `packed`: `{blocks, bytes}`, what this pass took when a run held it
 *   whole (`held-passes.js`), by the blocks it was cut in; null before one
 *   did.
 *
 * @param {AnnDataReader} reader
 * @param {string} element - `X`, `raw/X`, `layers/<name>`, `mod/<m>/…`
 * @param {{scope?: string|null, cells?: Uint32Array|null, genes?: ArrayLike<number>|null, signal?: AbortSignal|null, owner?: string|null,
 *   matrixRows?: MatrixRows|null, repeats?: 'local'|'fetch'}} [options] - `cells`: the cells of a price, as ascending
 *   original positions (with no `scope`); `repeats`: what the reader worker knows of the source
 */
export function matrixPassFacts(reader, element, { scope = null, cells = null, genes = null, signal = null, owner = null, matrixRows = null, repeats = 'local' } = {}) {
  reader._ensureOpen();
  return trackPass(reader, `the size of a pass over ${element}`, async readOptions => {
    const part = `compute read matrix ${++calls}`;
    let pass = null;
    try {
      const generation = reader._generation;
      const root = reader._fullRoot;
      const matrix = passMatrixOf(reader, element, root);
      const selected = selectedOf(genes, matrix.geneCount, matrix.label);
      const G = selected?.length ?? matrix.geneCount;
      pass = await passRowsOf(reader, matrix, scope, readOptions, bytes => setWorkingSet(part, bytes));
      const n = pass.n;
      const local = readsThisMachine(reader);
      /** What `sizeOf` says of a pass over the price's own cells, their rows held while it counts them. */
      const givenOf = async sizeOf => {
        if (cells === null) return null;
        const of = await passRowsOf(reader, matrix, null, readOptions, bytes => setWorkingSet(`${part} given`, bytes), cells);
        try {
          const { entries, majors } = await sizeOf(of, undefined);
          return { rows: of.n, entries, majors, permuted: of.permuted, prefix: matrix.layout === 'csc' ? of.prefix : null };
        } finally {
          of.release();
          setWorkingSet(`${part} given`, 0);
        }
      };
      if (matrixRows !== null) {
        // The map holds no entry: the folder's own count, the rows the scope's first stored rows need.
        const storeKey = matrixRows.whole ? 'stored' : 'share';
        const needed = matrixRows.whole || pass.storedRows === null ? matrixRows.nObs : (n === 0 ? 0 : pass.storedRows[n - 1] + 1);
        const orientation = needed >= matrixRows.nObs ? 'genes' : 'cells';
        const sizeOf = ({ n: rows }) => {
          // By cells a block holds every gene's entries until it is cut to the selected ones.
          const stored = Math.ceil((matrixRows.entries * rows) / Math.max(1, matrix.rows));
          const largestMajor = orientation === 'genes' ? rows : Math.min(rows, CELL_GRAIN) * matrix.sourceVars;
          return {
            entries: Math.ceil(stored * (G / Math.max(1, matrix.geneCount))),
            majors: { rows, majorEntries: null, entriesMost: orientation === 'genes' ? Math.min(stored, rows * G) : stored, largestMajor: Math.min(stored, largestMajor) },
          };
        };
        const { entries, majors } = sizeOf(pass);
        const storedBytes = Math.ceil(matrixRows.entries * (needed / Math.max(1, matrixRows.nObs)) * 8);
        const cost = {
          storedBytes, fetchBytes: 0, requests: 0, decodedBytes: storedBytes, keptBytes: storedBytes, keepsBytes: 0, keepsBytesPerMs: null, decodeBytesPerMs: null,
          readNs: delivered.get(reader)?.get(deliveryKey(element, storeKey)) ?? null, repeats: /** @type {'local'} */ ('local'), inMemory: null,
        };
        reader._assertGeneration(generation, `pricing a pass over ${matrix.label}`);
        return {
          orientation, rows: n, varAxis: matrix.varAxis, geneCount: matrix.geneCount, selected: G, genesWithEntries: null,
          storedEntries: matrixRows.entries, storedRows: matrixRows.nObs, entries, entriesExact: false,
          majors, everyMajors: sizeOf({ n: matrix.rows }).majors, given: await givenOf(sizeOf),
          permuted: pass.permuted, prefix: null, ...await countsOf(reader, matrix, readOptions),
          cost, costAt: COST_SHARES.map(fraction => ({ cells: Math.ceil(n * fraction), storedBytes: Math.ceil(storedBytes * fraction), fetchBytes: 0, decodedBytes: Math.ceil(storedBytes * fraction) })),
          link: null,
          held: { rows: matrixRows.held, needed, ensureBytes: matrixRows.held >= needed ? 0 : matrixRows.bytes },
          storeKey,
          // The store held for the pass is the folder's transcode, its entries as it writes them at their widest.
          blockRead: {
            inFlightEntries: reader._inFlightEntries(), largestEntries: matrix.sourceVars, entryBytes: SHARE_ENTRY_BYTES_MOST,
            storedEntries: matrixRows.entries, besideBytes: matrix.sourceVars * PASS_ROW_ENTRY_BYTES,
            madeBytes: madeBytesOf(reader, matrix, G),
          },
          packed: packedOf(reader, scopedKey(element, storeKey, scope), G, selected),
        };
      }
      const storedEntries = matrix.layout === 'dense' ? matrix.rows * matrix.sourceVars : sparseContract(matrix.node, reader._format, matrix.label).dataLength;
      const sizeOf = (of, ofScope) => passSizeOf(reader, element, matrix, { root, storeKey: 'stored' }, of, selected, readOptions, { reads: local, scope: ofScope });
      const { entries, exact: entriesExact, majors } = await sizeOf(pass, scope);
      const everyMajors = pass.storedRows === null ? majors : (await sizeOf({ ...pass, n: matrix.rows, storedRows: null, prefix: null }, null)).majors;
      // The selected genes that hold an entry, as far as the reader knows (a bound of those the scope's cells hold), or
      // null: it knows none.
      /** @type {number|null} */
      let genesWithEntries = null;
      let largestGene = 0;
      /** The units one traversal reads, for the price: stored rows ascending (cell-major), entry ranges (gene-major). */
      let unitsAt;
      const rowPointers = heldRowPointers(reader, matrix, root);
      const firstRows = count => {
        if (pass.storedRows === null) return { count: count > 0 ? 1 : 0, starts: [0], ends: [count] };
        return pass.storedRows.subarray(0, count);
      };
      if (matrix.layout === 'csc') {
        const columns = await columnsOf(reader, matrix, readOptions);
        const genesOf = k => matrix.start + (selected === null ? k : selected[k]);
        genesWithEntries = 0;
        for (let k = 0; k < G; k++) {
          const count = columns.entryCount(genesOf(k));
          if (count > largestGene) largestGene = count;
          if (count > 0) genesWithEntries++;
        }
        // The scope's first pass rows of a prefix (or of every cell) are a prefix: a priority-ordered file's
        // counts read about their share of each gene; any other scope reads every selected gene whole.
        const counted = matrix.prefixGroup !== null && child(child(matrix.prefixGroup, 'varm'), PREFIX_COUNTS_KEY) !== null &&
          (pass.prefix !== null || pass.storedRows === null);
        unitsAt = fraction => {
          const part = counted ? Math.min(1, Math.ceil(n * fraction) / matrix.rows) : 1;
          const starts = [];
          const ends = [];
          for (let k = 0; k < G; k++) {
            const start = columns.entryStart(genesOf(k));
            const end = start + Math.ceil(columns.entryCount(genesOf(k)) * part);
            if (starts.length > 0 && ends[ends.length - 1] === start) ends[ends.length - 1] = end;
            else {
              starts.push(start);
              ends.push(end);
            }
          }
          return { count: starts.length, starts, ends };
        };
      } else {
        genesWithEntries = selectedGenesWithEntries(knownGeneEntries(reader, element, 'stored', matrix, { bound: true, scope }), matrix, selected);
        unitsAt = fraction => firstRows(Math.ceil(n * fraction));
      }
      const price = await matrixPassCost(root, matrix.rows, {
        expression: matrix.node, rowPointers, readOptions, mergeGapBytes: reader._mergeGapBytes(), pageMemory: !local,
      });
      const costOf = fraction => {
        const read = price === null ? { bytes: 0, requests: 0, keptBytes: 0, keptReads: 0, decodedBytes: 0, inMemory: null } : price(unitsAt(fraction));
        const said = each => ({ fetchBytes: each.bytes, requests: each.requests, keptBytes: each.keptBytes, keptReads: local ? 0 : each.keptReads });
        return {
          read: { storedBytes: read.bytes + read.keptBytes, decodedBytes: read.decodedBytes, ...said(read) },
          inMemory: read.inMemory === null ? null : said(read.inMemory),
        };
      };
      const { read: whole, inMemory } = costOf(1);
      // What is fetched is kept for the later traversals where the source keeps what it reads.
      const keeps = repeats === 'local' && !local;
      const cost = {
        ...whole, fetchBytes: local ? 0 : whole.fetchBytes, keepsBytes: keeps ? whole.fetchBytes : 0, keepsBytesPerMs: keeps ? keptWriteBytesPerMs() : null,
        decodeBytesPerMs: decodingRate(), readNs: delivered.get(reader)?.get(deliveryKey(element, 'stored')) ?? null,
        laterKeptReads: keeps ? whole.requests + whole.keptReads : 0, repeats,
        inMemory: inMemory === null ? null : { ...inMemory, keepsBytes: keeps ? inMemory.fetchBytes : 0, laterKeptReads: inMemory.requests + inMemory.keptReads, keptReadMs: keeps ? STATED_KEPT_READ_MS : STATED_MEMORY_READ_MS, repeats: /** @type {'local'} */ ('local') },
      };
      const costAt = COST_SHARES.map(fraction => {
        const at = fraction === 1 ? { read: whole, inMemory } : costOf(fraction);
        return {
          cells: Math.ceil(n * fraction), storedBytes: at.read.storedBytes, fetchBytes: local ? 0 : at.read.fetchBytes, decodedBytes: at.read.decodedBytes,
          inMemoryFetchBytes: at.inMemory?.fetchBytes ?? 0,
        };
      });
      const counts = await countsOf(reader, matrix, readOptions);
      reader._assertGeneration(generation, `pricing a pass over ${matrix.label}`);
      return {
        orientation: matrix.layout === 'csc' ? 'genes' : 'cells',
        rows: n, varAxis: matrix.varAxis, geneCount: matrix.geneCount, selected: G, genesWithEntries,
        storedEntries, storedRows: matrix.rows, entries, entriesExact,
        majors, everyMajors, given: await givenOf(sizeOf), permuted: pass.permuted, prefix: matrix.layout === 'csc' ? pass.prefix : null, ...counts,
        cost, costAt, link: passLinkOf(reader, local), held: null, storeKey: 'stored',
        blockRead: {
          ...blockReadOf(reader, matrix, { genes: G, inFlightEntries: reader._inFlightEntries(), largestEntries: largestReadOf(matrix, { rowPointers, largestGene }) }),
          madeBytes: madeBytesOf(reader, matrix, G),
        },
        packed: packedOf(reader, scopedKey(element, 'stored', scope), G, selected),
      };
    } finally {
      pass?.release();
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/** What a pass's read of a row by cells makes of it beside the block, an entry of the row: its selected gene (`i32`) and its stored value (`f64`). */
const PASS_ROW_ENTRY_BYTES = Int32Array.BYTES_PER_ELEMENT + Float64Array.BYTES_PER_ELEMENT;

/** An entry of a MatrixMarket folder's transcode at its widest: a gene (`i32`) and a value (`f64`). */
const SHARE_ENTRY_BYTES_MOST = Int32Array.BYTES_PER_ELEMENT + Float64Array.BYTES_PER_ELEMENT;

/** A JavaScript array's element, at most: what a dense block read lists each selected gene in. */
const LISTED_GENE_BYTES = 8;

/**
 * The most one read of a pass over `matrix` holds past the entries its
 * reads keep asked for (`fill-held.js` `BlockRead`'s `largestEntries`): by
 * genes the largest selected gene (`largestGene`); a CSR's longest stored
 * row where its pointers are held, else a row of every gene; a dense
 * matrix's row of every gene.
 *
 * @param {ReturnType<typeof passMatrixOf>} matrix
 * @param {{rowPointers?: ArrayLike<number>|null, largestGene?: number}} known
 */
function largestReadOf(matrix, { rowPointers = null, largestGene = 0 }) {
  if (matrix.layout === 'csc') return largestGene;
  if (matrix.layout === 'dense' || rowPointers === null) return matrix.sourceVars;
  let longest = 0;
  for (let row = 0; row < rowPointers.length - 1; row++) longest = Math.max(longest, rowPointers[row + 1] - rowPointers[row]);
  return longest;
}

/**
 * What a pass over `genes` selected genes of a matrix made of another holds
 * to make its values, at most: of a corrected one those genes' ratios and
 * what each stored row is corrected by (`corrected.js`), of normalized
 * proteins each stored row's noise (`normalized.js`). 0 for any other matrix.
 */
function madeBytesOf(reader, matrix, genes) {
  if (matrix.normalized !== null) return matrix.rows * NORMALIZED_ROW_BYTES;
  return matrix.corrected === null ? 0 : genes * reader._correctedClusters(matrix.corrected) * Float32Array.BYTES_PER_ELEMENT + matrix.rows * CORRECTED_ROW_BYTES;
}

/**
 * How a pass reads a block of `matrix` (`fill-held.js` `BlockRead`), its
 * reads keeping `inFlightEntries` asked for: each entry as it is decoded
 * (a sparse matrix's index as stored and its value as `readNumbers` makes
 * it, a dense one's value as stored), every entry the matrix stores, and
 * what a read by cells makes beside the block (a CSR's longest row, cut to
 * the selected genes as `passBlock` cuts it; a dense block's selected
 * genes, listed).
 *
 * @param {AnnDataReader} reader
 * @param {ReturnType<typeof passMatrixOf>} matrix
 * @param {{genes: number, inFlightEntries: number, largestEntries: number}} read - `genes`: the selected
 * @returns {import('./fill-held.js').BlockRead}
 */
function blockReadOf(reader, matrix, { genes, inFlightEntries, largestEntries }) {
  if (matrix.layout === 'dense') {
    return { inFlightEntries, largestEntries, entryBytes: elementBytes(matrix.node), storedEntries: matrix.rows * matrix.sourceVars, besideBytes: genes * LISTED_GENE_BYTES };
  }
  const sparse = sparseContract(matrix.node, reader._format, matrix.label);
  return {
    inFlightEntries, largestEntries, entryBytes: elementBytes(sparse.indicesArray) + decodedValueBytes(sparse.dataArray), storedEntries: sparse.dataLength,
    besideBytes: matrix.layout === 'csr' ? largestEntries * PASS_ROW_ENTRY_BYTES : 0,
  };
}

/**
 * The entries of each major of a pass, which its cut is made from
 * (`numerics/pass/majors.js` `passCutOf`), and those it is expected to read:
 * as its price's facts count them (`passSizeOf`), but every major known.
 * Reads a CSR's stored row pointers, which the reader keeps, and holds a
 * MatrixMarket folder's rows first.
 *
 * @param {AnnDataReader} reader
 * @param {string} element
 * @param {{scope?: string|null, genes?: ArrayLike<number>|null, signal?: AbortSignal|null, owner?: string|null, matrixRows?: MatrixRows|null}} [options]
 * @returns {Promise<{orientation: 'cells'|'genes', rows: number, genes: number, majorEntries: Float64Array, geneMost: Float64Array|null, entries: number,
 *   genesWithEntries: number|null, exact: boolean, permuted: boolean, storeKey: string}>} `genesWithEntries`: by cells, the selected genes that hold an entry as the
 *   reader knows them without a read (`knownGeneEntries`: a traversal of every gene, or the matrix's gene index), null
 *   while it knows none; by genes null, the cut counting the majors that hold one
 */
export function matrixPassMajors(reader, element, { scope = null, genes = null, signal = null, owner = null, matrixRows = null } = {}) {
  reader._ensureOpen();
  return trackPass(reader, `the blocks of a pass over ${element}`, async readOptions => {
    const part = `compute read matrix ${++calls}`;
    let rowsHeld = 0;
    const count = extra => setWorkingSet(part, rowsHeld + extra);
    let store = null;
    let pass = null;
    try {
      const generation = reader._generation;
      const dataset = passMatrixOf(reader, element, reader._fullRoot);
      pass = await passRowsOf(reader, dataset, scope, readOptions, bytes => { rowsHeld = bytes; count(0); });
      store = await storeOf(reader, matrixRows, pass.storedRows === null ? dataset.rows : (pass.n === 0 ? 0 : pass.storedRows[pass.n - 1] + 1), signal);
      const matrix = store.root === reader._fullRoot ? dataset : passMatrixOf(reader, element, store.root);
      const selected = selectedOf(genes, matrix.geneCount, matrix.label);
      const G = selected?.length ?? matrix.geneCount;
      const n = pass.n;
      const { entries, exact, majors: { majorEntries, geneMost = null } } = await passSizeOf(reader, element, matrix, store, pass, selected, readOptions, { reads: true, scope, onHeld: count });
      // By genes the cut counts the majors that hold an entry; by cells, what the reader knows (`knownGeneEntries`).
      /** @type {number|null} */
      const genesWithEntries = matrix.layout === 'csc'
        ? null
        : selectedGenesWithEntries(knownGeneEntries(reader, element, store.storeKey, matrix, { bound: true, scope }), matrix, selected);
      reader._assertGeneration(generation, `planning a pass over ${matrix.label}`);
      return {
        orientation: matrix.layout === 'csc' ? 'genes' : 'cells',
        rows: n, genes: G, majorEntries, geneMost, entries, genesWithEntries, exact, permuted: pass.permuted, storeKey: store.storeKey,
      };
    } finally {
      store?.release();
      pass?.release();
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/**
 * Fill a computation's array with the scope row of each pass row (`u32`,
 * one a scope cell): what a permuted pass's program gathers its per-cell
 * inputs and scatters its outputs by. Each pass row's own scope row where
 * the pass is not permuted.
 *
 * @param {AnnDataReader} reader
 * @param {string} element
 * @param {{scope?: string|null, target: ArrayHandoff, signal?: AbortSignal|null, owner?: string|null}} options
 * @returns {Promise<{rows: number, permuted: boolean}>}
 */
export function fillPassOrder(reader, element, { scope = null, target, signal = null, owner = null }) {
  reader._ensureOpen();
  if (target?.type !== 'u32') throw new ContractError('handoff-type', `The order of a pass over ${element} is handed to a computation as u32 scope rows, not as '${String(target?.type)}'.`);
  return trackPass(reader, `the order of a pass over ${element}`, async readOptions => {
    const part = `compute read matrix ${++calls}`;
    let rowsHeld = 0;
    /** The array it hands over in pieces, once it does (`fill-held.js`): a `u32` a pass row, in order. */
    let handed = null;
    const count = () => setWorkingSet(part, fillHeldBytes({ rows: rowsHeld, handed }));
    let pass = null;
    try {
      const generation = reader._generation;
      const matrix = passMatrixOf(reader, element, reader._fullRoot);
      pass = await passRowsOf(reader, matrix, scope, readOptions, bytes => {
        rowsHeld = bytes;
        count();
      });
      const n = pass.n;
      if (target.length !== n || (target.row ?? 1) !== 1) {
        throw Object.assign(new RangeError(`The order of a pass over ${matrix.label} fills ${formatCountOf(n, 'value')}, one a pass row; the array given holds ${formatCountOf(target.length, 'value')} in rows of ${target.row ?? 1}.`), { code: 'handoff-length' });
      }
      const out = openTarget(target, signal);
      try {
        const piece = pieceLength(Uint32Array, 1);
        handed = { rows: n, rowBytes: Uint32Array.BYTES_PER_ELEMENT };
        count();
        for (let from = 0; from < n; from += piece) {
          const to = Math.min(n, from + piece);
          const values = allocateTypedArray(Uint32Array, to - from, 'Pass order');
          for (let p = from; p < to; p++) values[p - from] = pass.scopeRow === null ? p : pass.scopeRow[p];
          await out.write(from, values, { give: true });
          await reader.yieldToForeground();
          throwIfAborted(signal);
        }
        await out.end(n);
      } catch (error) {
        out.close();
        throw error;
      }
      reader._assertGeneration(generation, `ordering a pass over ${matrix.label}`);
      return { rows: n, permuted: pass.permuted };
    } finally {
      pass?.release();
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/** The parts of a matrix stream's block form in its wire: the head, and `ptr`, `minor`, `val` (prefixed by the stream's name beside a head so named). */
function blockPartsOf(wire) {
  const prefixed = wire.head !== 'head';
  const names = prefixed
    ? { ptr: `${wire.name}Ptr`, minor: `${wire.name}Minor`, val: `${wire.name}Val` }
    : { ptr: 'ptr', minor: 'minor', val: 'val' };
  const types = { ptr: 'i32', minor: 'i32', val: 'f32' };
  for (const [role, name] of Object.entries(names)) {
    if (wire.parts[name]?.type !== types[role]) {
      throw new ContractError('pass-stream-part-type', `Stream '${wire.name}' is read from a matrix in the block form: its part '${name}' is ${types[role]}.`);
    }
  }
  if (Object.keys(wire.parts).length !== 4) throw new ContractError('pass-stream-parts', `Stream '${wire.name}' is read from a matrix in the block form: a head, '${names.ptr}', '${names.minor}' and '${names.val}', nothing more.`);
  return names;
}

/**
 * Fill a run's stream with the matrix `element` at a scope's pass rows and
 * a gene selection, block by block, traversal after traversal, as the cut
 * `plan` (`passPlan`'s, from `matrixPassMajors`) says: block `t × B + j` is
 * block `j` of traversal `t`, its head `[first major, end major, entries,
 * t]`, posted in pieces (`post`) for the page to pass to the gang once the
 * gang freed its slot and few enough blocks are on their way
 * (`openStreamWriter`): the page's release (`streamFree`, `streamLanded`)
 * wakes it. Stops with `signal` (the run ended, failed or
 * stopped: an early end the plan made is a stop too), and leaves out the
 * blocks the run said it keeps (`streamKept`); refused when the
 * cut is not this pass's or the store it was made from was replaced.
 *
 * `hold`: the pass is held under a name, in `bytes` at most (`held-passes.js`): a block
 * held is handed over from there, and one read is held where it fits. The
 * run lets it go (`heldPassWithin`). Without it nothing is packed.
 *
 * @param {AnnDataReader} reader
 * @param {string} element
 * @param {{scope?: string|null, genes?: ArrayLike<number>|null, plan: {integers: Record<string, number>, plan: {cuts: Int32Array}},
 *   traversals: number, storeKey?: string, hold?: {name: string, bytes: number}|null, target: StreamWire,
 *   post: (message: Object, transfer: Transferable[]) => void, signal?: AbortSignal|null, owner?: string|null, matrixRows?: MatrixRows|null}} options
 * @returns {Promise<import('../../../numerics/engine/handoff.js').StreamFill>} `readerMs`: this thread's time making the
 *   blocks' entries (`passBlock`, `passGenes`); `intakeMs`: its time on the bytes they were made from (sending chunks to
 *   the decode workers and taking their answers, placing them, converting them, posting the blocks), apart, over
 *   `decodedBytes` (null without an activity to count it); `readMs`: from asking for each block to holding it. These and
 *   `entries` are of the blocks it read; `again`: the entries of those it handed over as held, and its time unpacking
 *   and posting them; `packed`: the entries it packed, and its time on it; `heldBytes`: what it holds of the pass now
 */
export function streamMatrix(reader, element, { scope = null, genes = null, plan, traversals, storeKey = 'stored', hold = null, target, post, signal = null, owner = null, matrixRows = null }) {
  reader._ensureOpen();
  const wire = target;
  if (wire === null || typeof wire !== 'object' || typeof wire.id !== 'string') throw new ContractError('pass-stream-wire', 'A pass fills a stream through its wire.');
  const parts = blockPartsOf(wire);
  const { integers } = plan;
  const cuts = plan.plan.cuts;
  if (!(Number.isSafeInteger(traversals) && traversals >= 1) || wire.blocks !== traversals * integers.blocks) {
    throw Object.assign(new RangeError(`A pass of ${formatCountOf(traversals, 'traversal')} of ${formatCountOf(integers.blocks, 'block')} fills ${formatCountOf(traversals * integers.blocks, 'block')}; the stream holds ${wire.blocks}.`), { code: 'pass-stream-blocks' });
  }
  return trackPass(reader, `the matrix ${element}, ${formatCountOf(traversals, 'pass', 'passes')}`, async readOptions => {
    const part = `compute read matrix ${++calls}`;
    let rowsHeld = 0;
    let blockHeld = 0;
    let retainedHeld = 0;
    /** How its blocks are read, once the matrix is open; nothing is read before. @type {import('./fill-held.js').BlockRead} */
    let blockRead = NOTHING_READ;
    let byGenes = false;
    // What it holds (`fill-held.js` `passHeldBytes`): its rows, the blocks it makes and what their reads hold, and the
    // pieces posted that have not reached the gang's slots yet.
    const count = () => setWorkingSet(part, passHeldBytes({
      rows: rowsHeld, blocks: blockHeld, retained: retainedHeld, read: blockRead, byGenes, slotEntries: wire.parts[parts.minor].length, posted: writer.inFlightBytes(),
    }));
    const writer = openStreamWriter(wire, { post, signal, onFlight: () => count() });
    writers.set(wire.id, writer);
    let retained = null;
    let store = null;
    let pass = null;
    /** The reads under way, by block: at most `READ_AHEAD`, each settled before the pass lets go of what it read from. */
    const reading = new Map();
    try {
      const generation = reader._generation;
      const dataset = passMatrixOf(reader, element, reader._fullRoot);
      pass = await passRowsOf(reader, dataset, scope, readOptions, bytes => { rowsHeld = bytes; count(); });
      const n = pass.n;
      store = await storeOf(reader, matrixRows, pass.storedRows === null ? dataset.rows : (n === 0 ? 0 : pass.storedRows[n - 1] + 1), signal);
      if (store.storeKey !== storeKey) {
        throw cancelled('superseded', `The matrix ${dataset.label} was read again since this pass was planned: the pass ends, and the run it fills with it.`);
      }
      const matrix = store.root === reader._fullRoot ? dataset : passMatrixOf(reader, element, store.root);
      const selected = selectedOf(genes, matrix.geneCount, matrix.label);
      const G = selected?.length ?? matrix.geneCount;
      byGenes = matrix.layout === 'csc';
      if (integers.orientation !== (byGenes ? BY_GENES : BY_CELLS) || integers.rows !== n || integers.genes !== G) {
        throw Object.assign(new RangeError(`A pass over ${matrix.label} reads ${formatCountOf(n, 'pass row')} and ${formatCountOf(G, 'gene')} ${byGenes ? 'by genes' : 'by cells'}; its cut was made for ${formatCountOf(integers.rows, 'row')} and ${formatCountOf(integers.genes, 'gene')} ${integers.orientation === BY_GENES ? 'by genes' : 'by cells'}.`), { code: 'pass-cut-differs' });
      }
      // The blocks being made, one a read under way: what each slot's parts hold at most.
      const slotEntries = wire.parts[parts.minor].length;
      const scratches = Array.from({ length: READ_AHEAD }, () => ({
        ptr: allocateTypedArray(Int32Array, wire.parts[parts.ptr].length, 'Pass block'),
        minor: allocateTypedArray(Int32Array, slotEntries, 'Pass block'),
        val: allocateTypedArray(Float32Array, slotEntries, 'Pass block'),
      }));
      blockHeld = scratches.reduce((sum, scratch) => sum + scratch.ptr.byteLength + scratch.minor.byteLength + scratch.val.byteLength, 0);
      count();
      const options = { signal: readOptions.signal ?? null, activity: readOptions.activity ?? null };
      let readBlock;
      /** What the pass rows store of every gene, where the matrix is a window of some (`geneEntries`). @type {number|null} */
      let storedOfRows = null;
      if (byGenes) {
        const columns = await columnsOf(reader, matrix, readOptions);
        const counted = pass.prefix === null ? columns : (await prefixColumnsOf(reader, matrix, columns, pass.prefix, readOptions)) ?? columns;
        retained = retainPassRows(pass.storedRows, matrix.rows);
        // The pass rows' lookup, here and on each decode worker a run of genes may be sent to.
        retainedHeld = retained.bytes * (1 + decodePoolStats().size);
        let largestGene = 0;
        for (let k = 0; k < G; k++) largestGene = Math.max(largestGene, counted.entryCount(matrix.start + (selected === null ? k : selected[k])));
        blockRead = blockReadOf(reader, matrix, { genes: G, inFlightEntries: reader._inFlightEntries(), largestEntries: largestGene });
        count();
        readBlock = async (from, to, out) => {
          const blockGenes = allocateTypedArray(Int32Array, to - from, 'Pass genes');
          for (let k = from; k < to; k++) blockGenes[k - from] = matrix.start + (selected === null ? k : selected[k]);
          // What its reads keep asked for follows the link as it measures it: counted at the most a block has asked.
          const inFlightEntries = reader._inFlightEntries();
          if (inFlightEntries > blockRead.inFlightEntries) {
            blockRead = { ...blockRead, inFlightEntries };
            count();
          }
          return passGenes(counted, blockGenes, out, {
            nObs: matrix.rows, label: matrix.label, inFlightEntries, readOptions: options,
            link: reader._link === null ? null : () => reader._link.snapshot(), retained,
          });
        };
      } else {
        const pointers = matrix.layout === 'csr' ? await rowPointersOf(reader, matrix, store.root, readOptions) : null;
        if (pointers !== null && matrix.geneCount < matrix.sourceVars) {
          storedOfRows = 0;
          for (let p = 0; p < n; p++) storedOfRows += pointers[storedRowOf(pass, p) + 1] - pointers[storedRowOf(pass, p)];
        }
        const inFlightEntries = reader._inFlightEntries();
        const rows = await openMatrixRows(matrix.node, {
          format: reader._format, label: matrix.label, nObs: matrix.rows, nVars: matrix.sourceVars,
          indexOptions: reader._indexOptions(), inFlightEntries, pointers,
        });
        blockRead = blockReadOf(reader, matrix, { genes: G, inFlightEntries, largestEntries: largestReadOf(matrix, { rowPointers: pointers }) });
        count();
        const slotOf = allocateTypedArray(Int32Array, matrix.sourceVars, 'Pass gene slots').fill(-1);
        for (let k = 0; k < G; k++) slotOf[matrix.start + (selected === null ? k : selected[k])] = k;
        readBlock = async (from, to, out) => {
          const fileRows = allocateTypedArray(Uint32Array, to - from, 'Pass rows');
          for (let p = from; p < to; p++) fileRows[p - from] = storedRowOf(pass, p);
          return rows.passBlock(fileRows, slotOf, out, options);
        };
      }
      if (matrix.corrected !== null) {
        const made = await reader._correctedPass(matrix.corrected, { byGenes, genes: selected, geneCount: G, storedRows: pass.storedRows }, options);
        const readStored = readBlock;
        blockRead = { ...blockRead, madeBytes: made.bytes };
        count();
        readBlock = async (from, to, out) => {
          const answer = await readStored(from, to, out);
          await made.correct(from, to, out);
          return answer;
        };
      }
      if (matrix.normalized !== null) {
        const normalize = await reader._normalizedPass(matrix.normalized, { byGenes, genes: selected, geneCount: G, rows: n, storedRows: pass.storedRows }, options);
        const readStored = readBlock;
        readBlock = async (from, to, out) => {
          const answer = await readStored(from, to, out);
          const started = performance.now();
          const entries = normalize(from, to, out);
          return { ...answer, entries, busyMs: answer.busyMs + performance.now() - started };
        };
      }
      let entries = 0;
      let rounded = 0;
      let readerMs = 0;
      let readMs = 0;
      // What this thread spends of its own on the bytes the traversals take in, and those bytes: counted into the
      // pass's activity where the time is spent (the decode pool's messages, the stores' placing of chunks, the
      // conversions, the posting below), from here.
      const activity = readOptions.activity ?? null;
      const counted = typeof activity?.threadMs === 'number';
      const intakeFrom = counted ? activity.threadMs : 0;
      const decodedFrom = activity?.decodedBytes ?? 0;
      const B = integers.blocks;
      const kept = hold === null ? null : heldPassOf(reader, hold, { blocks: B, of: `${matrix.label} (${storeKey}, ${scope ?? 'every cell'}, ${G} genes)` });
      const again = { entries: 0, ms: 0 };
      const packed = { entries: 0, ms: 0 };
      // A matrix read by cells at every gene: each gene's entries, counted in its first traversal (`geneEntries`); of
      // every row or not (a scope of fewer rows counts fewer, which bounds nothing of a larger one).
      const perGene = !byGenes && selected === null ? allocateTypedArray(Float64Array, matrix.sourceVars, 'Pass gene entries') : null;
      /** The majors of block `b` (traversal `b / B`). */
      const majorsOf = b => {
        const j = b % B;
        return byGenes ? [cuts[j], cuts[j + 1]] : [cuts[j] * CELL_GRAIN, Math.min(n, cuts[j + 1] * CELL_GRAIN)];
      };
      /** The next block to read, and the reads started: each takes the block of `scratches` the oldest one gave up. */
      let ahead = 0;
      let begun = 0;
      /** Start reading block `b` into its block of `scratches`, which no read or write holds now. */
      const startRead = b => {
        const scratch = scratches[begun++ % READ_AHEAD];
        const own = kept?.blocks[b % B] ?? null;
        if (own !== null) {
          reading.set(b, { own, scratch });
          return;
        }
        const started = performance.now();
        const read = readBlock(...majorsOf(b), scratch).then(answer => ({ answer, scratch, started, readAt: performance.now() }));
        // Awaited in order below, or settled once the pass ends however it ends.
        read.catch(() => {});
        reading.set(b, read);
      };
      /** Read ahead as far as there is room and it is known which blocks the run will name (`openStreamWriter` `nextKnown`). */
      const readAhead = () => {
        while (reading.size < READ_AHEAD) {
          const b = writer.nextKnown(ahead);
          if (b === null || b >= wire.blocks) return;
          startRead(b);
          ahead = b + 1;
        }
      };
      readAhead();
      let filled = 0;
      /** Where the reads counted so far end: reads under way at once count their time together once (`readMs`). */
      let readEnd = -Infinity;
      for (let b = await writer.next(0); b < wire.blocks; b = await writer.next(b + 1)) {
        readAhead();
        const t = Math.floor(b / B);
        const [from, to] = majorsOf(b);
        // A block held is unpacked here, when its turn comes; one read is made by now.
        const { answer, own = null, scratch, started, readAt } = await reading.get(b);
        reader._assertGeneration(generation, `reading the matrix ${matrix.label}`);
        throwIfAborted(signal);
        /** The entries of the block, and its values changed when stored as float32. */
        const read = own ?? answer;
        rounded += read.rounded ?? 0;
        if (own !== null) {
          const unpacking = performance.now();
          unpackBlock(own, scratch);
          again.entries += own.entries;
          again.ms += performance.now() - unpacking;
        } else {
          readMs += Math.max(0, readAt - Math.max(started, readEnd));
          readEnd = Math.max(readEnd, readAt);
          readerMs += read.busyMs ?? readAt - started;
          entries += read.entries;
          if (kept !== null) {
            const packing = performance.now();
            if (kept.add(b % B, scratch, { majors: to - from, entries: read.entries, minors: byGenes ? n : G, rounded: read.rounded ?? 0 })) packed.entries += read.entries;
            packed.ms += performance.now() - packing;
          }
        }
        if (perGene !== null && t === 0) {
          const { minor } = scratch;
          for (let e = 0; e < read.entries; e++) perGene[matrix.start + minor[e]]++;
        }
        const head = allocateTypedArray(Int32Array, STREAM_HEAD_LENGTH, 'Pass block head');
        head[0] = from;
        head[1] = to;
        head[2] = read.entries;
        head[3] = t;
        // Its posting is this thread's work from when it may go. The wait for the gang before that is not.
        await writer.ready(b);
        const writeFrom = performance.now();
        await writer.write(b, {
          [wire.head]: head,
          [parts.ptr]: scratch.ptr.subarray(0, to - from + 1),
          [parts.minor]: scratch.minor.subarray(0, read.entries),
          [parts.val]: scratch.val.subarray(0, read.entries),
        });
        // Posting a block read is of the bytes it was made from; posting one held, of handing it over again.
        if (own === null) activity?.spent?.(performance.now() - writeFrom);
        else again.ms += performance.now() - writeFrom;
        // Its pieces are posted (each a copy): its block takes the read after the next.
        reading.delete(b);
        filled++;
        readAhead();
        await reader.yieldToForeground();
      }
      if (kept?.whole === true) {
        let byScope = packedSizes.get(reader);
        if (byScope === undefined) packedSizes.set(reader, byScope = new Map());
        const key = scopedKey(element, storeKey, scope);
        if (!byScope.has(key)) byScope.set(key, new Map());
        byScope.get(key).set(G, { genes: selected, blocks: B, bytes: kept.bytes });
      }
      const fetchedBytes = activity?.bytesFetched ?? 0;
      const fetched = fetchedBytes > 0 && !readsThisMachine(reader);
      if (perGene !== null) {
        let byMatrix = geneEntries.get(reader);
        if (byMatrix === undefined) geneEntries.set(reader, byMatrix = new Map());
        // A traversal of fewer rows never takes the place of one of every row: those bound what any scope holds.
        const key = deliveryKey(element, storeKey);
        const { everyRow = null, ofScope = null } = byMatrix.get(key) ?? {};
        const counted = { counts: perGene, stored: storedOfRows };
        byMatrix.set(key, n === matrix.rows ? { everyRow: counted, ofScope } : { everyRow, ofScope: { ...counted, scope } });
      }
      // One that read most of its bytes here and fetched the rest took neither's time: it says nothing of the next.
      if (entries > 0 && readMs >= 0 && !(fetched && fetchedBytes <= (activity?.bytesHeld ?? 0))) {
        let byMatrix = delivered.get(reader);
        if (byMatrix === undefined) delivered.set(reader, byMatrix = new Map());
        const key = deliveryKey(element, storeKey);
        byMatrix.set(key, { ...byMatrix.get(key), [fetched ? 'fetching' : 'local']: (readMs * 1e6) / entries });
      }
      return {
        blocks: filled, entries, readerMs, readMs, fetchedBytes, rounded,
        intakeMs: counted ? activity.threadMs - intakeFrom : null, decodedBytes: (activity?.decodedBytes ?? 0) - decodedFrom,
        again, packed, heldBytes: kept?.bytes ?? 0,
      };
    } finally {
      // A read ahead of a pass that ended early or failed settles (stopped by the signal) before its store is let go.
      await Promise.allSettled(reading.values());
      writer.close();
      writers.delete(wire.id);
      retained?.release();
      store?.release();
      pass?.release();
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/** How many streams this thread fills now: each holds its pass rows on the decode workers and a store, until it ends. */
export function streamsFilling() {
  return writers.size;
}

/**
 * The page's release of a stream (`kernel-run.js` `StreamTarget.free`):
 * the gang freed every block up to `upTo`, so the fill of stream `id` may
 * write the slots they held. Nothing for a stream no longer filled.
 *
 * @param {string} id - The stream's wire id
 * @param {number} upTo
 */
export function streamFree(id, upTo) {
  writers.get(id)?.free(upTo);
}

/**
 * The page's word that every block of stream `id` up to `upTo` reached its
 * last slot (`kernel-run.js` `StreamTarget.landed`): its pieces are on their
 * way no longer, and the next block may go. Nothing for a stream no longer filled.
 *
 * @param {string} id - The stream's wire id
 * @param {number} upTo
 */
export function streamLanded(id, upTo) {
  writers.get(id)?.landed(upTo);
}

/**
 * The page's word that the run keeps the first `blocks` blocks of a
 * traversal of stream `id` (`kernel-run.js` `StreamTarget.kept`): it names
 * them in no later one, and its fill leaves them out. Nothing for a stream no
 * longer filled.
 *
 * @param {string} id - The stream's wire id
 * @param {number} blocks
 */
export function streamKept(id, blocks) {
  writers.get(id)?.kept(blocks);
}
