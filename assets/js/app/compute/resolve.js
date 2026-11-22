/**
 * @fileoverview What a run of a method reads and writes, resolved against
 * the state shown now: the cells it is computed on, the array each input
 * names, the methods to run first for an input the dataset lacks, every
 * value its numbers depend on, the keys it writes and its recipe.
 *
 * One function says it (`runPlans`), and everything that needs to know
 * asks it: what a method requires first (`run.js`), its plan as a step, the
 * queue's forecast of the steps a run will take, and the price before Run
 * (`price.js`). A plan changes nothing: it reads the state, names the scope
 * to the reader (`defineScope`; a price names none) and asks it the size
 * of what it reads.
 *
 * **The modality** of a plan is decided first (`planModality`): the mapped
 * modality for a method that reads the expression matrix, else the
 * modality of the result it reads, else none. Its elements of a slot a
 * modality has its own of are that modality's (`element-slots.js`).
 *
 * **Cells** (`cells`, the option every method has): every open cell, the
 * cells the view in focus shows, a highlight page, or categories of a
 * field, as ascending original positions (`data/cell-identity.js`); null
 * when they are every cell of the file. A plan of a modality's matrix runs
 * on those its modality measured (`adapter.modalityCells`), so no element
 * holds a value for a cell its matrix has no row of.
 *
 * **Inputs**, each by its kind (`INPUT_KINDS`):
 *
 * - **expression**: the matrix the option names; left to automatic, the
 *   counts (`candidates.js` `matrixRead`), else the mapped matrix
 *   read as stored. Its facts are the reader's (`matrixPassFacts`); the
 *   cells' totals are found by the one totals rule (`data/library-sizes.js`
 *   `totalsSourceOf`).
 * - **latent**, **graph**: the one the option names; left to automatic, the
 *   one the data mapping names, and for a latent space with none mapped
 *   the best one by its name (stored first, the owner's rule).
 * - **labeling**: a categorical obs field the option names; left to
 *   automatic, the sample field by its name where the option says so; none
 *   (every cell together) where its option is hidden.
 * - **genes**: a boolean var column of the gene axis the matrix read is on;
 *   left to automatic, the newest computed gene selection on that axis,
 *   else the mapping's, else one made first, else every gene where the
 *   input reads every gene with none. Every gene too where its option is
 *   hidden (PCA with Only the selected genes off). For a method that reads
 *   the matrix the selection is a pass of its own (`MethodPlan.selection`):
 *   its genes' entries, exact where its genes can be read now, else by
 *   their share of the genes.
 * - **families**: the gene families the option holds, by the gene names
 *   the data mapping names on that axis.
 * - **result**: a result of another method; left to automatic, the newest
 *   one holding every element read, else the file's own set of its keys,
 *   else one made first with the newest one's options and what is read.
 *
 * What another method makes (`makes`) is made first when it is missing, or
 * made again when a computation made it and it no longer matches what it
 * was made from; it is read where the run makes it (`feeds`), a latent
 * space two plans back too (a UMAP's latent space, PCA's, through the
 * neighbors between). One helper holds that shape (`madeOrStored`).
 *
 * **A result made again from its recipe** (`recipePlans`) reads the same
 * arrays by the keys its recipe names; a result it was computed from that
 * is mounted no more is computed first, in the same run.
 *
 * @module app/compute/resolve
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { visibleCellsFollow } from '../actions/definitions/params.js';
import { resolveCategory, resolveLoadedField } from '../actions/targets/fields.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { resolvePage } from '../actions/targets/pages.js';
import { GENE_FAMILIES, QC_FAMILY_KEYS } from '../analysis/shared/gene-sets.js';
import { captureViewFilters } from '../state/domains/filters.js';
import { unrankedLatents } from '../utils/field-roles.js';
import { cellSetDigest } from '../../data/cell-identity.js';
import { expressionAxisRoute, latentCandidateReason, obsmWidth } from '../../data/data-mapping-candidates.js';
import { expressionMatrixName } from '../../data/data-mapping.js';
import { ELEMENT_SLOTS, geneAxisOfSlot, matrixPath, matrixRef, matrixValue, presentedRef, slotOnGeneAxis, varAxisOf } from '../../data/anndata/element-slots.js';
import { totalsSourceOf } from '../../data/library-sizes.js';
import { readHandoff } from '../../numerics/engine/handoff.js';
import {
  automaticGeneColumn, automaticGraphKey, automaticLabelingKey, automaticLatentKey, geneAxisColumns, geneNamesColumn,
  geneColumnCandidates, labelingCandidates, latentCandidates, matrixCandidates, matrixRead, resultCandidates, storedResultKeys,
} from './candidates.js';
import { SharedWorks } from '../../utils/abort.js';
import { sayFailure } from '../../utils/errors.js';
import { upperFirst } from '../../utils/text-case.js';
import { indexOf, pageKey } from './computed-value.js';
import { decideKeys, takenKeys } from './keys.js';
import { INPUT_KINDS, outputsOf, refusalSentence } from './methods/define-method.js';
import { KernelRefusal } from './kernels/refusal.js';
import { PUSHED_METHOD, methodOf } from './methods/index.js';
import { neighborsNameOf } from './methods/shared.js';
import { recipeId, recipeOf } from './recipe.js';
import { STATES } from './results.js';

/** scanpy's names of a neighbors result that was given none: its record, and its connectivities. */
const USUAL_NEIGHBORS = Object.freeze({ record: 'neighbors', connectivities: 'connectivities' });
/** The latent space scanpy computes neighbors in when told none. */
const USUAL_LATENT = 'X_pca';

/** The bytes of one element of an array handed to a kernel (float32 values, int32 indices and codes). */
const ELEMENT_BYTES = 4;

/**
 * The order a plan resolves its inputs in: the matrix first (a gene
 * column, the gene families and the modality are of its axis), the
 * graph's latent space after the graph.
 */
const KIND_ORDER = Object.freeze(['expression', 'latent', 'graph', 'labeling', 'genes', 'families', 'result']);

/** The states of a computed result that is made again before it is read. */
/** @type {ReadonlyArray<string>} */
const REMADE_STATES = Object.freeze([STATES.outOfDate, STATES.inputChanged, STATES.valuesChanged]);

/**
 * What a kernel reads of a matrix's facts (the reader's `matrixPassFacts`):
 * the one projection of them a plan's shape holds, for every reader of a
 * shape.
 *
 * @param {{geneCount: number, selected: number, entries: number, orientation: 'cells'|'genes', holdsCounts: boolean|null,
 *   varAxis: 'var'|'raw'}} facts
 * @returns {{genes: number, selected: number, entries: number, orientation: 'cells'|'genes', holdsCounts: boolean|null, varAxis: 'var'|'raw'}}
 */
function expressionShape(facts) {
  return {
    genes: facts.geneCount, selected: facts.selected, entries: facts.entries, orientation: facts.orientation,
    holdsCounts: facts.holdsCounts, varAxis: facts.varAxis,
  };
}

/**
 * @typedef {Object} MethodPlan - One method of a run, resolved
 * @property {Object} method - `methods/index.js`
 * @property {Object|null} params - Its options, every one (null for a result made again from its recipe)
 * @property {'asked'|'needs'|'out of date'} why
 * @property {{digest: string|null, n: number, datasetCells: number}} scope - Its cells: their digest (null: every cell),
 *   how many, and the dataset's cells (every cell of the file: the rows an element read for it stores)
 * @property {string|null} modality - The modality its elements of a modality's slot are of
 * @property {'var'|'raw'} varAxis - The gene axis of the matrix it reads (`var` for a method that reads none)
 * @property {string[]} reads - The state domains the plan read (a step records them)
 * @property {string[]} followed - The data mapping's roles it read: what an input was left to, the matrix it reads and
 *   its modality, and what its cells follow (a step is compared by these)
 * @property {string[]} notes - What to know of how its inputs were resolved before relying on its result
 * @property {Record<string, {slot: string, key: string|null, modality: string|null, from: {file: string}|{result: string},
 *   columns: [number, number]|null, keys?: Record<string, string>, patterns?: Array<Object>, ownRows?: boolean}>} inputs -
 *   `ownRows` (set on the plan): the reader reads it on its result's own rows (`readsOwnRows`), a fill of it looking up none
 * @property {Record<string, {method: number, output: string}>} feeds - The inputs an earlier plan of the run makes
 * @property {Object} shape - What the kernel reads of the data's size
 * @property {Object} resolved - The kernel's `resolve`
 * @property {ReadonlyArray<{role: string, slot: string, structure: string, final: boolean}>} outputs - What its
 *   recipe writes, each in its slot (`outputsOf`)
 * @property {Record<string, number>} widths - The columns of each output that is an array of rows
 * @property {Array<{role: string, keys: string[]}>} passedOver - The latent spaces the dataset stores that the name
 *   rule passed over (`field-roles.js` `unrankedLatents`), by the input left to Automatic that found none and so has its
 *   maker planned: naming one of them reads it instead
 * @property {Object|null} facts - The reader's facts of the matrix it reads
 * @property {{role: string, facts: Object, fed: boolean}|null} selection - Of a method that reads the matrix and a gene
 *   selection: the reader's facts of a pass over the selected genes (every gene's facts where none is read); `fed`:
 *   an earlier plan of the run makes the selection, so its facts are the matrix's by the share it marks
 * @property {string|null} name
 * @property {Record<string, string>} keys
 * @property {Array<{slot: string, key: string, modality: string|null, result: string}>} replaces
 * @property {Object} recipe
 * @property {string} id
 * @property {boolean} reuse - Its result is mounted and its values are here: it computes nothing
 * @property {boolean} [kept] - In a plan made for a price: its result is kept in this browser and not mounted, so its
 *   turn finds it and computes nothing
 * @property {number} readBytes - The bytes of the arrays it is handed from the dataset
 * @property {number} checkBytes - What the reader holds while it hands a graph over
 */

const refuse = (words, code = 'refused', missing = null) => new ActionRefused(words, { code, missing });

/** The input kinds an option of a method may hide (`when`): read as nothing then (every gene, every cell together). */
const HIDEABLE_KINDS = Object.freeze(['genes', 'labeling']);

/**
 * The var positions a boolean var column marks, ascending: the column of
 * a gene axis of `genes` genes read whole (`adapter.fillVarFlags`, over a
 * port of this page's own).
 *
 * @param {{fillVarFlags: Function}} adapter
 * @param {{slot: string, key: string, modality: string|null}} input - A `genes` input
 * @param {number} genes - The genes of its axis
 * @param {AbortSignal|null} signal
 * @returns {Promise<Int32Array>}
 */
export async function selectedGenes(adapter, input, genes, signal) {
  const channel = new MessageChannel();
  const shape = { type: 'u8', length: genes, row: 1 };
  try {
    const [flags] = await Promise.all([
      readHandoff({ ...shape, port: channel.port2 }, signal),
      adapter.fillVarFlags(input.key, { modality: input.modality, axis: geneAxisOfSlot(input.slot), target: { ...shape, port: channel.port1 }, signal }),
    ]);
    let marked = 0;
    for (let gene = 0; gene < flags.length; gene++) marked += flags[gene];
    const positions = new Int32Array(marked);
    for (let gene = 0, at = 0; gene < flags.length; gene++) if (flags[gene] === 1) positions[at++] = gene;
    return positions;
  } finally {
    channel.port2.close();
  }
}

/**
 * The keys each group of an opening's file stores (`adapter.storedKeys`), asked once a group: they do not change while
 * it is open.
 * @type {WeakMap<Object, SharedWorks>}
 */
const storedByAdapter = new WeakMap();

/** Two ascending lists of original positions, the cells in both (null: every cell). */
function bothCells(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  const out = new Uint32Array(Math.min(a.length, b.length));
  let n = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] < b[j]) i++;
    else if (a[i] > b[j]) j++;
    else {
      out[n++] = a[i];
      i++;
      j++;
    }
  }
  return out.slice(0, n);
}

/**
 * @param {{
 *   state: object,
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   getAdapter: () => (object|null),
 *   datasetKey: () => string,
 *   stateOf: (id: string) => (string|null),
 * }} owners - `datasetKey()`: what names the dataset shown in a recipe; `stateOf(id)`: a mounted result's
 *   state (`results.js`)
 */
export function createResolver({ state, computed, getAdapter, datasetKey, stateOf }) {
  /** The scopes told to the reader for plans of runs and not said to be over yet (`takeToldScopes`), one entry a telling. */
  let toldScopes = [];

  function requireAdapter() {
    const adapter = getAdapter();
    if (adapter === null || state.getMappingCandidates() === null) throw refuse('Nothing can be computed before a dataset is open.', 'unavailable');
    return adapter;
  }

  /**
   * The keys the file stores in a group, of a modality's own (`adapter.storedKeys`), once an opening: one read
   * every plan shares (a price's and a run's), run on a signal of its own and waited for on each asker's, so a
   * price stopped while it reads never fails a run that waits for the same keys; read again after a failure.
   */
  function storedKeysOf(adapter, slot, modality, signal) {
    let held = storedByAdapter.get(adapter);
    if (held === undefined) {
      held = new SharedWorks({ keep: true });
      storedByAdapter.set(adapter, held);
    }
    return held.run(`${modality ?? ''}\u0000${slot}`, options => adapter.storedKeys(slot, { modality, signal: options.signal }), { signal });
  }

  /**
   * The open cells a `cells` value names, as subset positions (ascending;
   * null: every open cell), and what says which they are: the state
   * domains (`reads`), the data mapping's roles they follow (`followed`)
   * and the stored arrays they are read through (`arrays`). The cells the
   * view in focus shows are read through what its filters hide cells by
   * (`visibleCellsFollow`: of `VISIBLE_CELLS_READS`, the domains those are
   * in); the categories of a field, through the field's name and its
   * values.
   *
   * @returns {Promise<{positions: Uint32Array|null, reads: ReadonlyArray<string>, followed: ReadonlyArray<string>,
   *   arrays: ReadonlyArray<{slot: string, key: string}>}>}
   */
  async function positionsOf(cells, signal) {
    const count = state.pointCount;
    const where = mask => {
      let n = 0;
      for (let i = 0; i < count; i++) if (mask[i] !== 0) n++;
      const out = new Uint32Array(n);
      for (let i = 0, at = 0; i < count; i++) if (mask[i] !== 0) out[at++] = i;
      return out;
    };
    if (cells === 'all') return { positions: null, reads: [], followed: [], arrays: [] };
    if (cells === 'visible') {
      const visibility = state.categoryTransparency;
      if (!(visibility instanceof Uint8Array) || visibility.length !== count) throw refuse('The view in focus does not say which cells it shows yet.', 'unavailable');
      // The view in focus is the state's own (`view-list.js` `viewOwner`): its filters as the `filters` domain holds them.
      const { roles, arrays, reads } = visibleCellsFollow(state.getDataMapping(), captureViewFilters(state));
      return { positions: where(visibility), reads, followed: roles, arrays };
    }
    if (typeof cells === 'string') {
      const page = resolvePage(state, cells.slice('page:'.length));
      const mask = new Uint8Array(count);
      for (const group of page.highlightedGroups) {
        if (group.enabled === false || group.cellIndices === null || group.cellIndices === undefined) continue;
        for (const index of group.cellIndices) mask[index] = 1;
      }
      return { positions: where(mask), reads: ['highlights'], followed: [], arrays: [] };
    }
    const { field } = await resolveLoadedField(state, { source: 'obs', key: cells.field }, { kind: 'category', signal });
    const wanted = new Set(cells.categories.map(label => resolveCategory(field, label)));
    const mask = new Uint8Array(count);
    const codes = field.codes;
    for (let i = 0; i < count; i++) if (wanted.has(codes[i])) mask[i] = 1;
    return { positions: where(mask), reads: ['field-overlays'], followed: [], arrays: [{ slot: 'obs', key: field._originalKey ?? field.key }] };
  }

  /**
   * The scope a `cells` value names, on a modality's measured cells when
   * the plan is of one: told to the reader, which answers its digest and
   * hands its cells to the computed store for the run (kept there until the
   * run has its result, or `run.js` says it ended without one:
   * `takeToldScopes`). `pricing`: nothing is told (a price is asked on
   * every change of a form): the digest is worked out here, the same one.
   * With what says which cells they are (`positionsOf`).
   */
  async function scopeOf(cells, signal, pricing, modality) {
    const adapter = requireAdapter();
    const identity = state.cellIdentity;
    const { positions, reads, followed, arrays } = await positionsOf(cells, signal);
    let originals;
    if (positions === null) {
      // Every open cell, by ascending original position: what `kept` is (null: every cell of the file).
      originals = identity.kept;
    } else {
      if (positions.length === 0) throw refuse('No cell is in scope: there is nothing to compute on.', 'no-cells');
      originals = identity.toOriginal(positions).slice().sort();
    }
    if (modality !== null) {
      const measured = await adapter.modalityCells(modality, { signal });
      originals = bothCells(originals, measured);
      if (originals !== null && originals.length === 0) throw refuse(`The modality ${quoteName(modality)} measured none of these cells.`, 'no-cells');
    }
    if (!pricing) {
      const scope = await adapter.defineScope(originals);
      if (scope.digest !== null) toldScopes.push(scope.digest);
      return { ...scope, reads, followed, arrays, told: true };
    }
    const every = originals === null || originals.length === identity.nOriginal;
    return { digest: every ? null : cellSetDigest(identity.nOriginal, originals), n: every ? identity.nOriginal : originals.length, reads, followed, arrays, told: every };
  }

  /**
   * The most entries the graph `key` holds among a scope's cells, and what
   * the reader holds while it hands it over. For a scope the reader was not
   * told of (a price), the whole graph's, by the scope's share of the cells.
   */
  async function graphSize(adapter, key, scope, signal) {
    if (scope.told) return adapter.graphShape(key, { scope: scope.digest, signal });
    const whole = await adapter.graphShape(key, { scope: null, signal });
    const share = scope.n / whole.n;
    return { nnzBound: Math.ceil(whole.nnzBound * share), checkBytes: Math.ceil(whole.checkBytes * share) };
  }

  /**
   * The reader's facts of the matrix at `path` among a scope's cells, at
   * the genes `genes` (var positions; null: every gene). For a scope the
   * reader was not told of (a price), every cell's, its entries by the
   * scope's share of the cells.
   */
  async function passFacts(adapter, path, scope, signal, genes = null) {
    if (scope.told) return adapter.matrixPassFacts(path, { scope: scope.digest, genes, signal });
    const whole = await adapter.matrixPassFacts(path, { scope: null, genes, signal });
    const share = scope.n / whole.rows;
    return { ...whole, rows: scope.n, entries: Math.ceil(whole.entries * share), entriesExact: false };
  }

  /**
   * The pass a plan makes over the genes of its `genes` input `role`
   * (`MethodPlan.selection`): every gene's facts where the input reads every
   * gene; the facts at the genes a column marks where it can be read now (a
   * stored column, a computed one whose values are here); else (made by an
   * earlier plan of the run, or not made in this browser) the matrix's by
   * the share of the genes it marks at most.
   *
   * @returns {Promise<{selection: {role: string, facts: Object, fed: boolean}, marked: number}>}
   */
  async function selectionOf(adapter, { role, input, facts, path, scope, signal, fed = false, marked = null }) {
    if (input.key === null) return { selection: { role, facts, fed: false }, marked: facts.geneCount };
    if (!fed && marked === null) {
      const positions = await selectedGenes(adapter, input, facts.geneCount, signal);
      return { selection: { role, facts: await passFacts(adapter, path, scope, signal, positions), fed: false }, marked: positions.length };
    }
    const share = facts.geneCount === 0 ? 0 : marked / facts.geneCount;
    return { selection: { role, facts: { ...facts, selected: marked, entries: Math.ceil(facts.entries * share), entriesExact: false }, fed }, marked };
  }

  /**
   * Whether the reader reads `input` on its result's own rows
   * (`data/anndata/reader/compute-reads.js` `elementRows`): an element of a
   * result whose values are here, computed on the cells `digest` names
   * (null: every cell), so a fill of it looks up no row (`price.js`).
   */
  function readsOwnRows(input, digest) {
    if (!('result' in input.from) || computed.statusOf(input.from.result)?.made !== true) return false;
    return (indexOf(computed.value()).byId.get(input.from.result)?.recipe.scope.cells ?? null) === digest;
  }

  /** Where the element `ref` (as the page names it) is from: a mounted result, or the file. */
  function arrayFrom(ref) {
    const held = indexOf(computed.value()).byKey.get(pageKey(ref));
    return held === undefined ? { file: datasetKey() } : { result: held.result.id };
  }

  /** The latent spaces a computation can read, each with its width. */
  const latents = () => latentCandidates(state);

  function latentNamed(key) {
    const item = state.getMappingCandidates().obsm.find(candidate => candidate.key === key);
    if (item === undefined) {
      throw refuse(`There is no obsm array ${quoteName(key)} in this dataset; its latent spaces are ${listNames(latents().map(latent => latent.key))}.`, 'no-target', { kind: 'latent', name: key, field: null });
    }
    const reason = latentCandidateReason(item);
    if (reason !== null) throw refuse(`${quoteName(key)} cannot be read as a latent space: ${reason}.`, 'unusable');
    return { key, width: /** @type {number} */ (obsmWidth(item)) };
  }

  function graphNamed(key) {
    const graphs = state.getMappingCandidates().obsp;
    if (!graphs.some(candidate => candidate.key === key)) {
      throw refuse(graphs.length === 0
        ? `There is no obsp graph ${quoteName(key)}: this dataset has no neighbor graph.`
        : `There is no obsp graph ${quoteName(key)} in this dataset; its graphs are ${listNames(graphs.map(candidate => candidate.key))}.`,
      'no-target', { kind: 'graph', name: key, field: null });
    }
    return key;
  }

  /** The words of a refusal for the latent spaces stored that no name rule recognized (`unrankedLatents`): '' for none. */
  const unrecognized = keys => (keys.length === 0 ? '' : ` (it stores ${listNames(keys)}, named nothing Cellucid recognizes)`);

  /** The latent space a method reads when it is told none: the mapped one, else the best by its name; null when there is none. */
  function automaticLatent() {
    const key = automaticLatentKey(state);
    return key === null ? null : latentNamed(key);
  }

  /** The categorical field `key` names (the key the dataset gives it), refused with why when it is none. */
  function labelingNamed(key) {
    const field = (state.obsData?.fields ?? []).find(each => each !== null && (each._originalKey ?? each.key) === key);
    if (field === undefined) {
      throw refuse(`There is no obs field ${quoteName(key)} in this dataset; its categorical fields are ${listNames(labelingCandidates(state).map(each => each.key))}.`, 'no-target', { kind: 'field', name: key, field: null });
    }
    if (field._isUserDefined === true) throw refuse(`${quoteName(key)} is a field of your own; a computation reads the dataset's fields and its results.`, 'unusable');
    if (field.kind !== 'category') throw refuse(`${quoteName(key)} is not categorical: it does not group the cells.`, 'unusable');
    return field;
  }

  /** How many categories a field has, from what is known of it without its values. */
  const categoryCountOf = field => (Array.isArray(field.categories) ? field.categories.length : field.categoryCount ?? null);

  /**
   * How many categories the labeling `key` names has: from what is known of it, else read for the open cells first.
   * A kernel sizes its per-group state by it (a gene selection's per-batch moments), so it is never left unknown.
   */
  async function labelingCategories(key, signal) {
    const named = labelingNamed(key);
    const known = categoryCountOf(named);
    if (known !== null) return known;
    // Read by the key the field is shown under (a file's key as the page names it).
    await resolveLoadedField(state, { source: 'obs', key: named.key }, { kind: 'category', signal });
    const read = categoryCountOf(labelingNamed(key));
    if (read === null) throw new TypeError(`The obs field "${named.key}" was read and names no categories.`);
    return read;
  }

  /** The options refused for what they are (a value out of its range, two that do not go together). */
  function requireOptions(method, params) {
    const { valid, errors } = method.options.validate(params);
    if (!valid) throw refuse(`${upperFirst(method.title)}: ${errors[0]}.`.replace(/\.\.$/, '.'), 'bad-params');
  }

  /**
   * The latent space the graph `key` was made from, when the file says it:
   * its neighbors record names the array and how many of its columns.
   */
  async function latentOfStoredGraph(adapter, key, signal) {
    const record = key === USUAL_NEIGHBORS.connectivities ? USUAL_NEIGHBORS.record : neighborsNameOf(key);
    let said = null;
    if (record !== null) {
      try {
        said = await adapter.readUns([record, 'params'], { signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        // A record that cannot be read says nothing: the latent space is found as when none is named.
      }
    }
    const known = latents();
    const named = typeof said?.use_rep === 'string' ? known.find(latent => latent.key === said.use_rep) : undefined;
    const usual = named ?? known.find(latent => latent.key === USUAL_LATENT);
    if (usual === undefined) return null;
    const columns = Number(said?.n_pcs);
    return { ...usual, columns: Number.isSafeInteger(columns) && columns >= 1 && columns < usual.width ? /** @type {[number, number]} */ ([0, columns]) : null };
  }

  // -------------------------------------------------------------------------
  // The matrix, its gene axis and the modality

  /** The modality the data mapping maps (null for a dataset of one feature space): its role `modality`. */
  const mappedModality = () => state.getDataMapping()?.modality ?? null;

  /**
   * The matrix an `expression` option names (`X`, `raw`, `layer:<name>`);
   * left to Automatic (null), the counts, else the mapped matrix read as
   * stored (`candidates.js` `matrixRead`, the answer the form says too).
   * It is taken once the catalog has said what the matrices' values tell:
   * while a completion of the catalog is under way it waits for it
   * (`whenMappingCompleted`), so a run asked as the dataset opens reads what
   * one asked a moment later reads (Automatic's counts, and the data
   * mapping's log1p the completion may find refuted). A completion that
   * failed leaves the counts not known: Automatic goes on with what is
   * known, and its note says what it read and why. Read of the data
   * mapping: the mapped matrix (`mapped`: a stored total is the mapped
   * matrix's alone) and modality. Refused when the dataset has no such
   * matrix.
   *
   * @returns {Promise<{ref: import('../../data/anndata/element-slots.js').MatrixRef, mapped: boolean, notes: string[]}>}
   */
  async function matrixNamed(method, value, signal) {
    await state.whenMappingCompleted(signal);
    const matrices = matrixCandidates(state);
    const notes = [];
    let chosen = value;
    if (chosen === null) {
      chosen = matrixRead(state, null)?.key ?? null;
      if (chosen === null) throw refuse(`${upperFirst(method.title)} reads an expression matrix, and this dataset has none.`, 'no-input');
      const failed = state.mappingCompletionFailure();
      const unknown = matrices.filter(matrix => matrix.counts === null && matrix.key !== chosen);
      if (failed !== null && unknown.length > 0) notes.push(automaticMatrixNote(chosen, unknown.map(matrix => matrix.key), failed.error));
    } else if (!matrices.some(matrix => matrix.key === chosen)) {
      throw refuse(`This dataset has no expression matrix ${quoteName(chosen)}; its matrices are ${listNames(matrices.map(matrix => matrix.key))}.`, 'no-target', { kind: 'matrix', name: chosen, field: null });
    }
    const mapped = state.getDataMapping()?.expression ?? null;
    return { ref: matrixRef(chosen, mappedModality()), mapped: chosen === mapped, notes };
  }

  /**
   * What a run left to Automatic says when it read `chosen` without knowing
   * whether the matrices `unknown` hold counts: the catalog's completion
   * failed (`error`), so none of them was taken as counts (`countsMatrix`
   * ranks only what is known).
   */
  function automaticMatrixNote(chosen, unknown, error) {
    const mapped = chosen === (state.getDataMapping()?.expression ?? null) ? ', the mapped matrix' : '';
    const words = unknown.map(expressionMatrixName);
    const named = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
    return `Automatic read ${expressionMatrixName(chosen)}${mapped}, without knowing whether ${named} ${unknown.length === 1 ? 'holds' : 'hold'} counts: ${sayFailure(error)} Name a matrix to read instead.`;
  }

  /**
   * The modality of a plan, decided before its scope (`scopeOf`): the
   * mapped modality for a method that reads the expression matrix (or
   * whose result read is made first by one); else the modality of the
   * result a `result` input reads (`resultFound`'s, handed on); else none.
   * `mapped`: it is the data mapping's (its role `modality`).
   *
   * @returns {{modality: string|null, mapped: boolean}}
   */
  function planModality(method, found) {
    if (method.inputs.some(input => input.kind === 'expression')) return { modality: mappedModality(), mapped: true };
    for (const input of method.inputs.filter(each => each.kind === 'result')) {
      const read = found.get(input.role);
      if (read?.result !== undefined) return { modality: read.result.elements[0]?.modality ?? null, mapped: false };
      if (read === null && methodOf(input.of).inputs.some(each => each.kind === 'expression')) return { modality: mappedModality(), mapped: true };
    }
    return { modality: null, mapped: false };
  }

  /**
   * The genes a gene selection read by a plan marks: of a computed one, the
   * column itself when its values are here, else the most its recipe marks
   * (`kernel.marked`); of a stored one, the column.
   */
  async function genesMarked(adapter, ref, held, signal) {
    if (held !== undefined && computed.statusOf(held.result.id)?.made !== true) {
      const maker = methodOf(held.result.method);
      const output = outputsOf(maker, held.result.recipe.params).find(each => held.result.recipe.keys[each.role] === held.element.key);
      // The most genes it marks may be every gene of the axis it is on (a selection by cut-offs).
      const genes = geneAxisColumns(state, { modality: ref.modality ?? null, axis: geneAxisOfSlot(ref.slot) }).genes;
      return maker.kernel.marked({ params: held.result.recipe.params, seed: held.result.recipe.seed, columns: {} }, { expression: { genes } })[output.role];
    }
    return adapter.varFlagCount(ref.key, { modality: ref.modality, axis: geneAxisOfSlot(ref.slot), signal });
  }

  // -------------------------------------------------------------------------
  // A result read

  /**
   * The result a `result` input reads, before any scope: a named one (by an
   * element it wrote, as the page names it), else the newest mounted
   * result of `input.of` that holds every element read, else the file's
   * own set of the method's usual keys. `{result, keys}` (computed) or
   * `{keys}` (the file's); null when there is none (it is made first, or
   * refused).
   *
   * @returns {{result?: Object, keys: Record<string, {slot: string, key: string, modality: string|null}>}|null}
   */
  function resultFound(input, params) {
    const of = methodOf(input.of);
    const { required } = input.reads(params);
    const held = resultCandidates(computed.value(), input, params);
    const named = params[input.option];
    if (named !== null) {
      const found = indexOf(computed.value()).byKey.get(named);
      if (found === undefined || found.result.method !== of.id) {
        throw refuse(held.length === 0
          ? `There is no computed ${of.title} result ${quoteName(named)}: none was computed on this dataset.`
          : `There is no computed ${of.title} result ${quoteName(named)}; the ${of.title} results are ${listNames(held.map(({ result }) => pageKey(result.elements[0])))}.`,
        'no-target', { kind: 'result', name: named, field: null });
      }
      const { keys } = held.find(({ result }) => result === found.result);
      if (keys === null) throw refuse(`${quoteName(named)} holds no ${required.join(', ')}: ${upperFirst(of.title)} computed with other options.`, 'unusable');
      return { result: found.result, keys };
    }
    const newest = held.filter(({ keys }) => keys !== null).at(-1);
    if (newest !== undefined) return { result: newest.result, keys: newest.keys };
    const stored = storedResultKeys(state, computed.value(), input, params);
    return stored === null ? null : { keys: stored };
  }

  /**
   * The params a result's maker runs with when the result read is made
   * first: the newest result of it's asked params (else its defaults), the
   * options passed on, and every value an instance role read names added
   * to its flags option (in its choices' order), so a person's QC is
   * never replaced by defaults that drop what they asked.
   */
  function resultMakerParams(input, params) {
    const of = methodOf(input.of);
    const newest = computed.value().results.filter(result => result.method === of.id).at(-1);
    const made = { ...of.options.defaults(), ...(newest?.asked.params ?? {}), ...Object.fromEntries(input.makes.pass.map(option => [option, params[option]])) };
    for (const role of input.reads(params).required) {
      const cut = role.indexOf('.');
      if (cut < 0) continue;
      const output = of.outputs.find(each => each.role === role.slice(0, cut));
      if (output === undefined || output.each === null) continue;
      const value = role.slice(cut + 1);
      const asked = new Set([...(made[output.each] ?? []), value]);
      made[output.each] = of.options.entry(output.each).choices.map(choice => choice.value).filter(choice => asked.has(choice));
    }
    return made;
  }

  // -------------------------------------------------------------------------
  // One plan

  /**
   * Plan `method` with `params` into `plans` (after what it needs first),
   * and answer its plan. `asIs`: read a computed input as it is, also one
   * that is out of date (what a step does once what it requires was done).
   * `pricing`: the plan is for a price alone (`scopeOf`).
   *
   * @param {MethodPlan[]} plans
   * @returns {Promise<MethodPlan>}
   */
  async function planInto(plans, method, params, why, signal, { asIs = false, pricing = false } = {}) {
    const adapter = requireAdapter();
    requireOptions(method, params);
    /** What each `result` input reads, found before the scope (its modality decides the scope). */
    const found = new Map(method.inputs.filter(input => input.kind === 'result').map(input => [input.role, resultFound(input, params)]));
    const { modality, mapped: modalityMapped } = planModality(method, found);
    const scope = await scopeOf(params.cells, signal, pricing, modality);
    const reads = new Set(['cells', ...scope.reads]);
    /**
     * The data mapping's roles the plan read (`state/domains/mapping.js` `MAPPING_ROLES`): each read of the mapping
     * says its roles here, and the step is compared by these alone (its `followed`). A plan that followed none read
     * none of the mapping.
     */
    const followed = new Set(scope.followed);
    const follow = (...roles) => {
      for (const role of roles) followed.add(role);
    };
    if (modalityMapped) follow('modality');
    // The arrays its cells are read through: one a computation made is read from the computed data.
    if (scope.arrays.some(ref => 'result' in arrayFrom(ref))) reads.add('computed');
    /** What to know of how its inputs were resolved, before relying on its result (a step's `notes`). */
    const notes = [];
    /** @type {MethodPlan['inputs']} */
    const inputs = {};
    /** @type {MethodPlan['feeds']} */
    const feeds = {};
    const shape = { cells: scope.n };
    /** @type {MethodPlan['passedOver']} */
    const passedOver = [];
    let readBytes = 0;
    let checkBytes = 0;
    let varAxis = /** @type {'var'|'raw'} */ ('var');
    let facts = null;
    /** The path of the matrix read, and the pass over the genes a selection marks (`MethodPlan.selection`). */
    let matrixAt = null;
    /** @type {MethodPlan['selection']} */
    let selection = null;
    /** The modality of the matrix read: its gene columns and families are that modality's. */
    let geneModality = modality;

    /** @typedef {{ref: {slot: string, key: string, modality: string|null}|null, made?: MethodPlan, fed?: true}} Read */

    /** The params an input's maker runs with when nothing was found: its defaults, the options passed on. */
    const defaultsOf = input => () => ({ ...methodOf(input.makes.method).options.defaults(), ...Object.fromEntries(input.makes.pass.map(option => [option, params[option]])) });

    /** The input `role` is the element `ref` (as the page names it), from where it is. */
    const taken = (role, ref, extra = {}) => {
      inputs[role] = { slot: ref.slot, key: ref.key, modality: ref.modality ?? null, from: arrayFrom(ref), columns: null, ...extra };
      if ('result' in inputs[role].from) reads.add('computed');
    };
    /** The input `role` is read where the plan `index` of this run makes its output `output`. */
    const fedBy = (role, ref, index, output, extra = {}) => {
      inputs[role] = { slot: ref.slot, key: ref.key, modality: ref.modality ?? null, from: { result: plans[index].id }, columns: null, ...extra };
      feeds[role] = { method: index, output };
      reads.add('computed');
    };
    /** Where the plan `made` writes its output `role`, as the page names it. */
    const madeRef = (made, role) => {
      const output = made.outputs.find(each => each.role === role);
      if (output === undefined) throw new TypeError(`Method '${made.method.id}' writes no output '${role}' for this recipe.`);
      return presentedRef({ slot: output.slot, key: made.keys[role], modality: ELEMENT_SLOTS[output.slot].modality ? made.modality : null });
    };

    /**
     * What an input reads when what was found is to be made first or again:
     * the maker of `input.makes` when nothing was found (with `needsParams`),
     * or again as it was asked when a computation made what was found and it
     * no longer matches what it was made from (not `asIs`). `{ref}`: read
     * where it is (found, or made already and kept); `{fed}`: read where
     * this run makes it (`made` its plan); `{ref: null}`: nothing found and
     * nothing makes it.
     *
     * @param {Object} input
     * @param {{slot: string, key: string, modality: string|null}|null} ref - What the rule found
     * @param {() => Object} needsParams
     * @returns {Promise<Read>}
     */
    async function madeOrStored(input, ref, needsParams) {
      let make = null;
      const held = ref === null ? undefined : indexOf(computed.value()).byKey.get(pageKey(ref));
      if (ref === null && input.makes !== null) {
        make = { maker: methodOf(input.makes.method), params: needsParams(), why: 'needs' };
      } else if (!asIs && held !== undefined && input.makes !== null && held.result.method === input.makes.method && REMADE_STATES.includes(stateOf(held.result.id))) {
        // What a computation made and no longer matches what it was made from is made again as it was asked.
        const maker = methodOf(held.result.method);
        make = { maker, params: { ...maker.options.defaults(), ...held.result.asked.params }, why: 'out of date' };
      }
      if (make === null) return { ref };
      const made = await planInto(plans, make.maker, make.params, make.why, signal, { pricing });
      const at = madeRef(made, input.makes.output);
      // One whose result is here already is read like any stored array; else it is read where the run makes it.
      return made.reuse ? { ref: at, made } : { ref: at, made, fed: true };
    }

    const ordered = [...method.inputs].filter(input => input.option !== null).sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    for (const input of ordered) {
      const named = params[input.option];
      // An input whose option these params hide reads nothing: every gene, or every cell together.
      const hidden = !method.options.isVisible(input.option, params);
      if (hidden && !HIDEABLE_KINDS.includes(input.kind)) throw new TypeError(`Method '${method.id}': its option '${input.option}' is hidden by its params, and a ${input.kind} input is always read.`);
      if (input.kind === 'expression') {
        const { ref, mapped, notes: said } = await matrixNamed(method, named, signal);
        follow('modality', 'expression');
        notes.push(...said);
        varAxis = varAxisOf(ref);
        geneModality = ref.modality;
        matrixAt = matrixPath(ref);
        facts = await passFacts(adapter, matrixAt, scope, signal);
        shape.expression = expressionShape(facts);
        // The total the Expression values normalize to (fixed or a frozen median: the one setting the values
        // shown, the analyses and Compute share; its switches do not apply here), and where the cells' totals
        // come from: never a computed column (`libraryTotalCandidates`).
        shape.target_sum = state.getExpressionTransform().target.sum;
        const { positions, candidates } = state.libraryTotalCandidates();
        shape.totals = await totalsSourceOf({ mapped }, {
          stored: mapped ? state.storedCellTotals?.() ?? null : null,
          candidates,
          holds: key => positions.has(key),
        });
        // Whether the data mapping marks the matrix log1p, with its base: a method on counts' scale reads it back.
        const mapping = state.getDataMapping();
        follow('log1p');
        shape.log1p = (mapping?.modality ?? null) === ref.modality ? mapping?.log1p?.[matrixValue(ref)] ?? null : null;
        inputs[input.role] = { slot: ref.slot, key: ref.key, modality: ref.modality, from: { file: datasetKey() }, columns: null };
      } else if (input.kind === 'latent') {
        let ref = null;
        let width = null;
        if (named === null) {
          follow('latent');
          const latent = automaticLatent();
          if (latent !== null) {
            ref = { slot: 'obsm', key: latent.key, modality: null };
            width = latent.width;
          }
        } else {
          width = latentNamed(named).width;
          ref = { slot: 'obsm', key: named, modality: null };
        }
        // What the name rule passed over is offered as the choice of the option: named, it is read as it is.
        const unranked = ref === null ? unrankedLatents(latents()) : [];
        if (unranked.length > 0) passedOver.push({ role: input.role, keys: unranked });
        /** @type {Read} */
        const read = named === null ? await madeOrStored(input, ref, defaultsOf(input)) : { ref };
        if (read.ref === null) {
          throw refuse(`${upperFirst(method.title)} needs a latent space, and this dataset has none Cellucid recognizes by its name${unrecognized(unranked)}: name the obsm array to read (${method.options.entry(input.option).label}).`, 'no-input');
        }
        if (read.fed === true) {
          fedBy(input.role, read.ref, plans.length - 1, input.makes.output);
          width = read.made.widths[input.makes.output];
        } else {
          if (read.made !== undefined) width = latentNamed(read.ref.key).width;
          taken(input.role, read.ref);
        }
        // The kernel is told the columns the array stores, and says which of them it reads.
        shape.width = width;
      } else if (input.kind === 'graph') {
        let ref = named === null ? null : { slot: 'obsp', key: graphNamed(named), modality: null };
        if (named === null) {
          follow('knn');
          const key = automaticGraphKey(state);
          ref = key === null ? null : { slot: 'obsp', key, modality: null };
        }
        /** @type {Read} */
        const read = named === null
          ? await madeOrStored(input, ref, defaultsOf(input))
          : { ref };
        if (read.ref === null) {
          throw refuse(`${upperFirst(method.title)} needs a ${INPUT_KINDS[input.kind].words}, and this dataset has none: name the obsp matrix to read (${method.options.entry(input.option).label}).`, 'no-input');
        }
        if (read.fed === true) {
          // Linked in the run's chain: nothing is handed over.
          fedBy(input.role, read.ref, plans.length - 1, input.makes.output);
        } else {
          taken(input.role, read.ref);
          const size = await graphSize(adapter, read.ref.key, scope, signal);
          shape.entriesMost = size.nnzBound;
          checkBytes += size.checkBytes;
          readBytes += (2 * size.nnzBound + scope.n + 1) * ELEMENT_BYTES;
        }
      } else if (input.kind === 'labeling') {
        let key = null;
        if (hidden) key = null;
        else if (named !== null) key = labelingNamed(named)._originalKey ?? named;
        else if (method.options.entry(input.option).automatic === 'sample') {
          key = automaticLabelingKey(state, 'sample');
        }
        if (key === null) {
          // Every cell together: nothing is read.
          inputs[input.role] = { slot: 'obs', key: null, modality: null, from: { file: datasetKey() }, columns: null };
          shape.labeling = null;
        } else {
          taken(input.role, { slot: 'obs', key, modality: null });
          shape.labeling = { categories: await labelingCategories(key, signal) };
          readBytes += scope.n * ELEMENT_BYTES;
        }
      } else if (input.kind === 'genes') {
        const slot = slotOnGeneAxis('var', varAxis);
        const at = { modality: geneModality, axis: varAxis };
        const axis = geneAxisColumns(state, at);
        const index = indexOf(computed.value()).byKey;
        /** The pass over the genes the input reads, where the method reads the matrix. */
        const passOver = async options => (facts === null ? null : (await selectionOf(adapter, { role: input.role, input: inputs[input.role], facts, path: matrixAt, scope, signal, ...options })));
        if (hidden) {
          inputs[input.role] = { slot, key: null, modality: geneModality, from: { file: datasetKey() }, columns: null };
          shape.genesSelected = shape.expression?.genes ?? axis.genes;
          selection = (await passOver())?.selection ?? null;
          continue;
        }
        let ref = null;
        if (named !== null) {
          ref = { slot, key: named, modality: geneModality };
          const computedOne = index.get(pageKey(ref));
          const stored = axis.columns.find(column => column.key === named);
          if (computedOne === undefined && (stored === undefined || (stored.dtype !== 'bool' && stored.dtype !== 'boolean'))) {
            const usable = geneColumnCandidates(state, computed.value(), at).map(column => column.key);
            throw refuse(stored === undefined
              ? `There is no gene column ${quoteName(named)} in ${slot}; its true/false columns are ${listNames(usable)}.`
              : `${slot}['${named}'] is not a true/false column: it does not mark genes.`, stored === undefined ? 'no-target' : 'unusable', stored === undefined ? { kind: 'gene-column', name: named, field: null } : null);
          }
        } else {
          // Computed first (what the person just computed is what they meant), then the mapping's.
          const automatic = automaticGeneColumn(state, computed.value(), at);
          if (automatic !== null) ref = { slot, key: automatic.key, modality: geneModality };
          // With no computed selection, the mapping's highly variable genes where it maps this gene axis (none
          // there makes one first, or reads every gene): read whatever it names.
          if (automatic?.from !== 'computed') follow('highlyVariable', 'expression', 'modality');
        }
        /** @type {Read} */
        const read = named === null
          ? await madeOrStored(input, ref, defaultsOf(input))
          : { ref };
        if (read.fed === true) {
          fedBy(input.role, read.ref, plans.length - 1, input.makes.output);
          shape.genesSelected = read.made.method.kernel.marked(read.made.resolved, read.made.shape)[input.makes.output];
          selection = (await passOver({ fed: true, marked: shape.genesSelected }))?.selection ?? null;
        } else if (read.ref === null) {
          if (!input.orAll) throw refuse(`${upperFirst(method.title)} reads a gene selection, and this dataset has none: name the true/false var column to read (${method.options.entry(input.option).label}).`, 'no-input');
          // Every gene of the axis.
          inputs[input.role] = { slot, key: null, modality: geneModality, from: { file: datasetKey() }, columns: null };
          shape.genesSelected = shape.expression?.genes ?? axis.genes;
          selection = (await passOver())?.selection ?? null;
        } else {
          taken(input.role, read.ref);
          const held = indexOf(computed.value()).byKey.get(pageKey(read.ref));
          // A column whose values are here is read for its genes; one a computation has not made here is sized by its recipe.
          const readable = held === undefined || computed.statusOf(held.result.id)?.made === true;
          const passed = readable ? await passOver() : null;
          shape.genesSelected = passed?.marked ?? await genesMarked(adapter, read.ref, held, signal);
          selection = passed?.selection ?? (await passOver({ marked: shape.genesSelected }))?.selection ?? null;
          readBytes += shape.expression?.genes ?? axis.genes ?? 0;
        }
      } else if (input.kind === 'families') {
        const slot = slotOnGeneAxis('var', varAxis);
        // The gene names the data mapping names, on the axis it maps; the axis's index on any other.
        const names = geneNamesColumn(state, { modality: geneModality, axis: varAxis });
        follow('geneNames', 'expression', 'modality');
        const patterns = named.map(value => {
          const family = GENE_FAMILIES[QC_FAMILY_KEYS[value]];
          if (family === undefined) throw new TypeError(`Method '${method.id}': '${value}' names no gene family (gene-sets.js QC_FAMILY_KEYS).`);
          return { family: value, source: family.pattern.source, flags: family.pattern.flags };
        });
        inputs[input.role] = { slot, key: names, modality: geneModality, from: { file: datasetKey() }, columns: null, patterns };
        shape.families = patterns.length;
        readBytes += shape.expression?.genes ?? geneAxisColumns(state, { modality: geneModality, axis: varAxis }).genes ?? 0;
      } else if (input.kind === 'result') {
        const read = found.get(input.role);
        const of = methodOf(input.of);
        let keys;
        let from;
        if (read !== null) {
          keys = read.keys;
          from = read.result === undefined ? { file: datasetKey() } : { result: read.result.id };
        } else {
          if (input.makes === null) throw refuse(`${upperFirst(method.title)} reads ${of.title}, and none was computed on this dataset.`, 'no-input');
          const made = await madeOrStored(input, null, () => resultMakerParams(input, params));
          const { required, optional } = input.reads(params);
          keys = Object.fromEntries([...required, ...optional].filter(role => made.made.outputs.some(output => output.role === role)).map(role => [role, madeRef(made.made, role)]));
          from = { result: made.made.id };
          if (made.fed === true) feeds[input.role] = { method: plans.length - 1, output: input.makes.output };
        }
        const naming = keys[input.makes?.output ?? Object.keys(keys)[0]] ?? Object.values(keys)[0];
        inputs[input.role] = {
          slot: naming.slot, key: naming.key, modality: null, from, columns: null,
          keys: Object.fromEntries(Object.entries(keys).map(([role, ref]) => [role, ref.key])),
        };
        if ('result' in from) reads.add('computed');
        shape.result = { roles: Object.keys(keys) };
        readBytes += Object.keys(keys).length * scope.n * ELEMENT_BYTES;
      } else {
        throw new TypeError(`Method '${method.id}': an input of kind '${input.kind}' is not one the resolver reads.`);
      }
    }

    for (const input of method.inputs.filter(each => each.from !== null)) {
      const graph = inputs[input.from];
      const fed = feeds[input.from];
      /** The latent input of the recipe a graph was computed by. */
      const latentOf = recipe => recipe.inputs.find(each => each.slot === input.slot) ?? null;
      let latent = null;
      if (fed !== undefined) {
        const maker = plans[fed.method];
        const role = maker.method.inputs.find(each => each.kind === 'latent')?.role;
        const twoBack = role === undefined ? undefined : maker.feeds[role];
        if (twoBack !== undefined) {
          // The latent space the graph's maker reads is made by this run too: it is read where the run makes it.
          fedBy(input.role, maker.inputs[role], twoBack.method, twoBack.output, { columns: maker.inputs[role].columns });
          shape.width = maker.inputs[role].columns === null ? plans[twoBack.method].widths[twoBack.output] : maker.inputs[role].columns[1] - maker.inputs[role].columns[0];
          continue;
        }
        const from = latentOf(maker.recipe);
        if (from !== null) latent = { key: from.key, width: latentNamed(from.key).width, columns: from.columns };
      } else if ('result' in graph.from) {
        const from = latentOf(indexOf(computed.value()).byId.get(graph.from.result).recipe);
        if (from !== null && latents().some(each => each.key === from.key)) latent = { key: from.key, width: latentNamed(from.key).width, columns: from.columns };
      } else {
        latent = await latentOfStoredGraph(adapter, graph.key, signal);
      }
      if (latent === null) {
        follow('latent');
        const automatic = automaticLatent();
        if (automatic === null) {
          throw refuse(`${upperFirst(method.title)} starts from the latent space its graph was made from, and this dataset has none Cellucid recognizes by its name${unrecognized(unrankedLatents(latents()))}: compute neighbors of a latent space first.`, 'no-input');
        }
        latent = { ...automatic, columns: null };
      }
      taken(input.role, { slot: input.slot, key: latent.key, modality: null }, { columns: latent.columns });
      // The kernel is told the columns it is handed.
      shape.width = latent.columns === null ? latent.width : latent.columns[1] - latent.columns[0];
    }

    let resolved;
    try {
      resolved = method.kernel.resolve(params, shape);
    } catch (error) {
      // A kernel refuses by a code; the words are its method's.
      if (error instanceof KernelRefusal) throw refuse(refusalSentence(method, error), 'bad-params');
      if (error instanceof RangeError || error instanceof TypeError) throw refuse(error.message, 'bad-params');
      throw error;
    }
    // A step reads the expression domain only where its values normalise to the target it holds.
    if (resolved.params.target_sum !== undefined) reads.add('expression');
    for (const [role, input] of Object.entries(inputs)) {
      const columns = resolved.columns[role] ?? input.columns;
      if (input.slot === 'obsm' && feeds[role] === undefined) {
        const width = columns === null ? latentNamed(input.key).width : columns[1] - columns[0];
        readBytes += scope.n * width * ELEMENT_BYTES;
      }
    }
    const outputs = outputsOf(method, resolved.params, { varAxis });
    const widths = method.kernel.widths?.(resolved, shape) ?? {};

    const { name, keys, replaces } = await keysOf(adapter, method, { ...params, ...resolved.params }, { modality, varAxis }, plans, signal);
    if (replaces.length > 0) reads.add('computed');
    // The mapping is read by its roles: one the plan followed none of (the visible cells with no filter by it) is not read.
    if (followed.size > 0) reads.add('mapping');
    else reads.delete('mapping');
    const recipe = recipeOf({ method, resolved, inputs, scope: { cells: scope.digest, n: scope.n }, keys });
    const id = await recipeId(recipe);
    /** @type {MethodPlan} */
    const plan = {
      method, params, why, scope: { digest: scope.digest, n: scope.n, datasetCells: state.cellIdentity.nOriginal }, modality, varAxis, reads: [...reads], followed: [...followed], notes,
      inputs: Object.fromEntries(recipe.inputs.map(input => [input.role, { ...inputs[input.role], columns: input.columns, ownRows: readsOwnRows(inputs[input.role], scope.digest) }])),
      feeds, shape, resolved, outputs, widths, passedOver, facts, selection, name, keys, replaces, recipe, id,
      reuse: computed.statusOf(id)?.made === true,
      // For a price: the result is kept in this browser though the state does not show it, so its turn computes nothing.
      kept: pricing && computed.statusOf(id)?.made !== true && (await adapter.computedRecord(id)) !== null,
      readBytes, checkBytes,
    };
    plans.push(plan);
    return plan;
  }

  /**
   * The name and keys of a run (`keys.js` `decideKeys`) on the dataset
   * shown: the keys the file stores in each group the method writes in
   * (`adapter.storedKeys`) with the person's own fields', and the computed
   * ones mounted or planned by an earlier method of the run.
   */
  async function keysOf(adapter, method, params, { modality, varAxis }, plans, signal) {
    /** The groups the method can write in, each as `[slot, modality]`, with the dataset's own group of a modality's per-cell slot. */
    const groups = new Map();
    for (const output of method.superset) {
      const slot = slotOnGeneAxis(output.slot, varAxis);
      const of = ELEMENT_SLOTS[slot].modality ? modality : null;
      groups.set(`${of ?? ''}\u0000${slot}`, [slot, of]);
      if (of !== null && ELEMENT_SLOTS[slot].axis === 'cells') groups.set(`\u0000${slot}`, [slot, null]);
    }
    const stored = new Map();
    await Promise.all([...groups].map(async ([at, [slot, of]]) => stored.set(at, await storedKeysOf(adapter, slot, of, signal))));
    const own = (state.obsData?.fields ?? []).filter(field => field?._isUserDefined === true).map(field => field.key);
    const taken = takenKeys({
      stored: (slot, of) => [...(stored.get(`${of ?? ''}\u0000${slot}`) ?? []), ...(slot === 'obs' && of === null ? own : [])],
      computed: (slot, of) => [
        ...computed.value().results.flatMap(result => result.elements
          .filter(element => element.slot === slot && (element.modality ?? null) === of).map(element => ({ key: element.key, result: result.id }))),
        ...plans.flatMap(plan => plan.outputs
          .filter(output => output.slot === slot && (ELEMENT_SLOTS[slot].modality ? plan.modality : null) === of).map(output => ({ key: plan.keys[output.role], result: plan.id }))),
      ],
    });
    const decided = decideKeys({ method, params, modality, varAxis, taken });
    if (!('name' in decided)) throw refuse(decided.refusal, 'key-taken');
    return { name: decided.name, keys: decided.keys, replaces: decided.replaces };
  }

  /**
   * What of the array a recipe's file input (of `kind`) read the file open
   * now does not hold, as the data mapping's catalog and the obs fields
   * list it (nothing is read): the words that name it and what is missing
   * (`ActionRefused`'s), or null when it is held. A session applied by
   * names to another file of the same cells, or a file opened again with
   * fewer arrays, holds less than the recipe read.
   *
   * @returns {{words: string, missing: {kind: string, name: string, field: null}|null}|null}
   */
  function fileInputMissing(kind, input) {
    const candidates = state.getMappingCandidates();
    const ownFields = new Set((state.obsData?.fields ?? []).filter(field => field !== null && field._isUserDefined !== true).map(field => field._originalKey ?? field.key));
    const named = `${input.slot}[${quoteName(input.key)}]`;
    switch (kind) {
      case 'expression': {
        const value = matrixValue(input);
        if (expressionAxisRoute(candidates, value, input.modality ?? null) !== null) return null;
        const of = input.modality === null || input.modality === undefined ? '' : ` of modality ${quoteName(input.modality)}`;
        return { words: `the expression matrix ${quoteName(value)}${of}`, missing: { kind: 'matrix', name: value, field: null } };
      }
      case 'latent':
        return candidates.obsm.some(item => item.key === input.key) ? null : { words: named, missing: { kind: 'latent', name: input.key, field: null } };
      case 'graph':
        return candidates.obsp.some(item => item.key === input.key) ? null : { words: named, missing: { kind: 'graph', name: input.key, field: null } };
      case 'labeling':
        return input.key === null || ownFields.has(input.key) ? null : { words: named, missing: { kind: 'field', name: input.key, field: null } };
      case 'genes': {
        if (input.key === null) return null;
        const { columns } = geneAxisColumns(state, { modality: input.modality ?? null, axis: geneAxisOfSlot(input.slot) });
        return columns.some(column => column.key === input.key) ? null : { words: named, missing: null };
      }
      case 'result': {
        const gone = Object.values(input.keys ?? {}).filter(key => !ownFields.has(key));
        return gone.length === 0 ? null : { words: `${input.slot} ${listNames(gone)}`, missing: null };
      }
      default:
        return null;
    }
  }

  /**
   * The plans of making the result of `recipe` again (`id`), after the
   * results it was computed from that are mounted no more.
   *
   * @param {MethodPlan[]} plans
   * @param {{id: string, recipe: Object}} target
   * @param {(id: string) => (Object|null)} recipeKnown - The recipe of a result mounted no more
   * @returns {Promise<MethodPlan>}
   */
  async function planRecipe(plans, { id, recipe }, recipeKnown, signal) {
    const adapter = requireAdapter();
    const method = methodOf(recipe.method);
    const mounted = indexOf(computed.mounted());
    /** @type {MethodPlan['inputs']} */
    const inputs = {};
    /** @type {MethodPlan['feeds']} */
    const feeds = {};
    const shape = { cells: recipe.scope.n };
    const scope = { digest: recipe.scope.cells, n: recipe.scope.n, told: true };
    let readBytes = 0;
    let checkBytes = 0;
    let varAxis = /** @type {'var'|'raw'} */ ('var');
    let modality = null;
    let facts = null;
    let matrixAt = null;
    /** @type {MethodPlan['selection']} */
    let selection = null;
    const kindOf = role => method.inputs.find(input => input.role === role)?.kind;
    // Nothing is read before every array it read of the file is known to be held by the file open now.
    for (const input of recipe.inputs) {
      if (!('file' in input.from)) continue;
      const missing = fileInputMissing(kindOf(input.role), input);
      if (missing !== null) {
        throw refuse(`${upperFirst(method.title)} cannot be computed again: it read ${missing.words} of the file, which this file does not hold.`, 'no-input', missing.missing);
      }
    }
    /** The pass over the genes of the `genes` input `input`, where the method reads the matrix (`selectionOf`). */
    const passOver = async (input, options) => (facts === null ? null : (await selectionOf(adapter, { role: input.role, input, facts, path: matrixAt, scope, signal, ...options })));
    const ordered = [...recipe.inputs].sort((a, b) => KIND_ORDER.indexOf(kindOf(a.role)) - KIND_ORDER.indexOf(kindOf(b.role)));
    for (const input of ordered) {
      const kind = kindOf(input.role);
      inputs[input.role] = { ...input };
      if (kind === 'families') {
        // Patterns of the gene names: nothing a result makes.
        shape.families = input.patterns.length;
        continue;
      }
      if (kind === 'expression') {
        const ref = { slot: input.slot, key: input.key, modality: input.modality ?? null };
        varAxis = varAxisOf(ref);
        modality = ref.modality;
        matrixAt = matrixPath(ref);
        facts = await passFacts(adapter, matrixAt, scope, signal);
        shape.expression = expressionShape(facts);
        continue;
      }
      if (input.key === null) {
        // Nothing read (no labeling: every cell together), or every gene of the axis.
        if (kind === 'genes') {
          shape.genesSelected = shape.expression?.genes ?? geneAxisColumns(state, { modality: input.modality ?? null, axis: varAxis }).genes;
          selection = (await passOver(input))?.selection ?? null;
        }
        if (kind === 'labeling') shape.labeling = null;
        continue;
      }
      const from = input.from.result;
      const here = mounted.byKey.get(pageKey(input));
      if (typeof from === 'string' && here?.result.id !== from) {
        // Computed from a result that is mounted no more: that one first, in the same run.
        let index = plans.findIndex(plan => plan.id === from);
        if (index < 0) {
          const known = recipeKnown(from);
          // An array a notebook pushed is not computed: it is in the dataset, or it is pushed again.
          if (known !== null && known.method === PUSHED_METHOD.id) {
            throw refuse(`${upperFirst(method.title)} cannot be computed again: it was computed from ${input.slot}['${input.key}'], which a notebook pushed and which is no longer in the dataset. Push it again, then run it again.`, 'no-input');
          }
          if (known === null) throw refuse(`${upperFirst(method.title)} cannot be computed again: what its ${input.slot}['${input.key}'] was computed from is no longer known.`, 'no-input');
          await planRecipe(plans, { id: from, recipe: known }, recipeKnown, signal);
          index = plans.length - 1;
        }
        const maker = plans[index];
        const output = maker.outputs.find(each => pageKey(presentedRef({ slot: each.slot, key: maker.keys[each.role], modality: ELEMENT_SLOTS[each.slot].modality ? maker.modality : null })) === pageKey(input));
        if (output === undefined) throw new TypeError(`The result ${from} writes no ${input.slot}['${input.key}'].`);
        feeds[input.role] = { method: index, output: output.role };
        if (kind === 'result') modality = maker.modality;
        if (kind === 'latent') shape.width = input.columns === null ? maker.widths[output.role] : input.columns[1] - input.columns[0];
        if (kind === 'genes') {
          shape.genesSelected = maker.method.kernel.marked(maker.resolved, maker.shape)[output.role];
          selection = (await passOver(input, { fed: true, marked: shape.genesSelected }))?.selection ?? null;
        }
        if (kind === 'result') shape.result = { roles: Object.keys(input.keys) };
        continue;
      }
      if (typeof from !== 'string' && here !== undefined) {
        throw refuse(`${upperFirst(method.title)} cannot be computed again here: it read ${input.slot}['${input.key}'] of the file, and a computed array has that name now.`, 'no-input');
      }
      if (kind === 'graph') {
        const size = await adapter.graphShape(input.key, { scope: recipe.scope.cells, signal });
        shape.entriesMost = size.nnzBound;
        checkBytes += size.checkBytes;
        readBytes += (2 * size.nnzBound + recipe.scope.n + 1) * ELEMENT_BYTES;
      } else if (kind === 'latent') {
        const width = input.columns === null ? latentNamed(input.key).width : input.columns[1] - input.columns[0];
        shape.width = width;
        readBytes += recipe.scope.n * width * ELEMENT_BYTES;
      } else if (kind === 'labeling') {
        shape.labeling = { categories: await labelingCategories(input.key, signal) };
        readBytes += recipe.scope.n * ELEMENT_BYTES;
      } else if (kind === 'genes') {
        const readable = here === undefined || computed.statusOf(here.result.id)?.made === true;
        const passed = readable ? await passOver(input) : null;
        shape.genesSelected = passed?.marked ?? await genesMarked(adapter, input, here, signal);
        selection = passed?.selection ?? (await passOver(input, { marked: shape.genesSelected }))?.selection ?? null;
      } else if (kind === 'result') {
        if (here !== undefined) modality = here.element.modality ?? null;
        shape.result = { roles: Object.keys(input.keys) };
        readBytes += Object.keys(input.keys).length * recipe.scope.n * ELEMENT_BYTES;
      }
    }
    const resolved = { params: recipe.params, seed: recipe.seed, columns: Object.fromEntries(recipe.inputs.filter(input => input.columns !== null).map(input => [input.role, input.columns])) };
    for (const input of Object.values(inputs)) input.ownRows = readsOwnRows(input, recipe.scope.cells);
    /** @type {MethodPlan} */
    const plan = {
      method, params: null, why: 'needs', scope: { digest: recipe.scope.cells, n: recipe.scope.n, datasetCells: state.cellIdentity.nOriginal }, modality, varAxis,
      reads: [], followed: [], notes: [], inputs, feeds, shape, resolved,
      outputs: outputsOf(method, recipe.params, { varAxis }), widths: method.kernel.widths?.(resolved, shape) ?? {}, passedOver: [], facts, selection,
      name: '', keys: recipe.keys, replaces: [], recipe, id, reuse: false, readBytes, checkBytes,
    };
    plans.push(plan);
    return plan;
  }

  return Object.freeze({
    /**
     * The methods of a run of `method` with `params` (every option), in the
     * order they are computed: what it needs first, then itself (the last).
     *
     * @param {Object} method
     * @param {Object} params
     * @param {{signal?: AbortSignal|null, asIs?: boolean, pricing?: boolean}} [options] - `asIs`: a computed input
     *   that is out of date is read as it is, not made again first; `pricing`: the plans are for a price alone, and
     *   name no scope to the reader
     * @returns {Promise<MethodPlan[]>}
     */
    async runPlans(method, params, { signal = null, asIs = false, pricing = false } = {}) {
      const plans = [];
      await planInto(plans, method, params, 'asked', signal, { asIs, pricing });
      return plans;
    },
    /**
     * The methods of making a result again from its recipe, the last one
     * its own.
     *
     * @param {{id: string, recipe: Object}} target
     * @param {(id: string) => (Object|null)} recipeKnown
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<MethodPlan[]>}
     */
    async recipePlans(target, recipeKnown, { signal = null } = {}) {
      const plans = [];
      const last = await planRecipe(plans, target, recipeKnown, signal);
      last.why = 'asked';
      return plans;
    },
    /**
     * The scopes told to the reader for plans since this was last asked,
     * one entry a telling: whoever knows that every run they were told for
     * is over hands them back to the reader (`releaseScopes`).
     *
     * @returns {string[]}
     */
    takeToldScopes() {
      const told = toldScopes;
      toldScopes = [];
      return told;
    },
  });
}

/**
 * What two plans of one method must share to be one engine step: the
 * method, the values its numbers depend on, the size of what it is handed,
 * the modality it is of and where each input is from. A step the queue
 * forecast for a run is taken by the plan made when its turn comes only
 * when these agree.
 *
 * @param {MethodPlan} plan
 * @returns {string}
 */
export function planSignature(plan) {
  return JSON.stringify([plan.method.id, plan.resolved, plan.shape.cells, plan.scope.digest, plan.modality,
    Object.entries(plan.inputs).map(([role, input]) => [role, input.slot, input.key, input.modality, input.from, input.columns])]);
}
