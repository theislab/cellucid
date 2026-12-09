/**
 * @fileoverview The computed data of the dataset shown: the state's set of
 * results (the `computed` state domain's value, `computed-value.js`), what
 * the reader presents of it (`AnnDataReaderClient.mount`), and the page's
 * side of every mount.
 *
 * **Two sets.** The state's set is what the domain's value names; the
 * mounted set is what the reader presents. They are the same except while
 * a history move is under way: the move first mounts both (`arrive`: what
 * the state it goes to names joins), puts every other domain back, and only
 * then mounts the state's set alone (`settle`: what the state it left named
 * goes). So the data mapping, the views, the colorings and the filters are
 * off an array before it leaves, and find the ones they name already
 * there.
 *
 * **After every mount** (`applyMounted`) the page follows the reader: the
 * data mapping's choices are the catalog's again, the layouts are bound to
 * their arrays again (`DimensionManager.rebind`), and the obs fields that
 * joined and left are in every view's lists (`adoptObsFields`), the
 * columns of an `obsm` element offered as fields among them (an element
 * that joins brings its columns, one that leaves takes them). An element
 * is told by the name the page finds it by (`element-slots.js` `presentedRef`:
 * a modality's per-cell one as the cells are shown it, `rna:total_counts`).
 * Nothing is read there. What reads comes after it, outside the turn mounts
 * take (`follow`): a view that shows an embedding another array is under
 * now reads it again, the mapped graph, vector fields and latent space are
 * bound to where their arrays are listed now, and the highly variable genes
 * are read again from a column another one is under now.
 *
 * **The person's own fields.** Every mount tells the reader the keys of
 * the fields the person made or renamed on the page
 * (`DataState.ownFieldKeys`): a column of `obsm` whose name one of them
 * holds is that field, and is not listed beside it. A change of those keys
 * is a mount of what is mounted, so the lists follow at once.
 *
 * **A coloring set here is drawn at once.** The state colors a view and
 * tells no control (`setActiveField`); the one who sets it has the page's
 * surfaces of the view in focus drawn again (`refreshView`: the legend, the
 * Color by menus). So a view colored again after a mount (`follow`) or by a
 * landed result (`land`) shows its legend and names its field before the
 * action that did it ends, as `color.by` does.
 *
 * **A result the open file holds.** A copy of the dataset saved with its
 * computed results records them (`uns['cellucid']['computed']`: each id
 * with the keys written). A state that names one of those results on that
 * file (a session restored onto the copy) finds it there: the elements the
 * file holds are its own arrays and are not mounted, the result is made,
 * and nothing of it leaves the page when the state names it no more.
 *
 * **A result that is not made.** A result the state names and this browser
 * does not hold is mounted all the same and listed as any other; a read of
 * its values is answered here and nowhere else (the reader's
 * `setNotMadeHandler`): `make(id)` has it made by the maker the run
 * provides (`provide`), then mounts again. A move, a restore and a landing
 * never compute: only a read of the values does. Such a making is a
 * session's work (its recipe may be written elsewhere): what it fetches, a
 * link not seen in this tab or a file downloaded whole, is asked about as
 * the run says (`provide`'s `asks`: by the dispatcher's one rule for
 * origin `session`) before anything is requested; declined, the result
 * stays not made and the read fails with the refusal.
 *
 * @module app/compute/computed-data
 */

import { checkObsFields } from '../../data/data-loaders.js';
import { mappingEmbeddingPath, mappingLatentOutlierPath, obsmIndexOf } from '../../data/data-mapping-candidates.js';
import { DIMENSION_SLOTS, canonicalEmbeddingId, compareEmbeddingRefs, defaultColumns, dimensionSlot } from '../../data/data-mapping.js';
import { ComputedNotMade } from '../../data/kept/not-made.js';
import { awaitWithSignal } from '../../utils/abort.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { createMappingLayoutProvider } from '../state/managers/mapping-manager.js';
import { isGeneColumnSlot, matrixValue, presentedRef } from '../../data/anndata/element-slots.js';
import { mappedGeneSlot } from '../actions/param-names.js';
import { readHandoff } from '../../numerics/engine/handoff.js';
import { shownCategoryColors } from './carried-colors.js';
import { EMPTY_COMPUTED, elementKey, indexOf, mountRequestsOf, pageKey, unionOf, withResult, withoutResults } from './computed-value.js';
import { RESULT_METHODS } from './methods/index.js';
import { STRUCTURES } from './structures.js';

const sameRef = (a, b) => a !== null && b !== null && compareEmbeddingRefs(a, b) === 0;

/** The slots a recipe's input of an expression matrix is in (`element-slots.js` `matrixRef`). */
const MATRIX_SLOTS = Object.freeze(['X', 'raw', 'layers']);

/**
 * The computed columns of the cells' totals of a matrix among the results
 * of `value`: each by the key the page lists it under, the matrix it sums
 * as the data mapping names one (`expression`, `modality`) and the cells it
 * was computed on (its scope's). A column is one by its method's
 * declaration (an output with `cellTotals`, `methods/define-method.js`); a
 * result of a method the registry does not list declares none. What a
 * median target may be taken over (`DataState.adoptComputedTotals`).
 *
 * @param {ComputedValue} value
 * @param {(id: string) => ({outputs: ReadonlyArray<{role: string, cellTotals: boolean}>}|undefined)} [methodOf] - A result's method
 * @returns {Array<{key: string, expression: string, modality: string|null, cells: number}>}
 */
export function computedTotalsOf(value, methodOf = id => RESULT_METHODS.find(method => method.id === id)) {
  return value.results.flatMap(result => {
    const totals = methodOf(result.method)?.outputs.find(output => output.cellTotals);
    if (totals === undefined) return [];
    const key = result.recipe?.keys?.[totals.role];
    const matrix = result.recipe?.inputs?.find(input => MATRIX_SLOTS.includes(input.slot)) ?? null;
    const element = result.elements.find(each => each.slot === 'obs' && each.key === key) ?? null;
    if (matrix === null || element === null) return [];
    return [{ key: presentedRef(element).key, expression: matrixValue(matrix), modality: matrix.modality ?? null, cells: result.recipe.scope.n }];
  });
}

/**
 * Whether a gene-axis column (`{slot, key, modality}`) is one the data
 * mapping's highly variable genes can name: of its modality, on the gene
 * axis of the matrix it maps.
 *
 * @param {{slot: string, modality?: string|null}} column
 * @param {{expression?: string|null, modality?: string|null}} mapping
 */
export function onMappedGenes(column, mapping) {
  const slot = mappedGeneSlot(mapping);
  return slot !== null && column.slot === slot && (column.modality ?? null) === (mapping.modality ?? null);
}

/**
 * The elements `from` presents that `to` does not, by slot, each by the
 * name the page finds it by (`element-slots.js` `presentedRef`): what a mount of
 * `to` after `from` drops. A key another result is under in `to` is
 * replaced, not dropped. A gene-axis column is said with its slot and
 * modality.
 *
 * @param {ComputedValue} from
 * @param {ComputedValue} to
 * @returns {{obs: string[], obsm: string[], obsp: string[], var: Array<{slot: string, key: string, modality: string|null}>}}
 */
export function leavingOf(from, to) {
  const stays = indexOf(to).byKey;
  const leaving = { obs: [], obsm: [], obsp: [], var: [] };
  for (const [at, { element }] of indexOf(from).byKey) {
    if (stays.has(at)) continue;
    if (isGeneColumnSlot(element.slot)) leaving.var.push({ slot: element.slot, key: element.key, modality: element.modality ?? null });
    else if (Object.hasOwn(leaving, element.slot)) leaving[element.slot].push(presentedRef(element).key);
  }
  return leaving;
}

/**
 * `mapping` with nothing of it naming an array that leaves, or null when it
 * names none. A group that named one takes the dataset's own choice
 * (`defaults`: the mapping it opens with) when that stays, else none: an
 * embedding that leaves is enabled no more, and a dimension it was the
 * default of takes the dataset's default, else the first embedding still
 * enabled of that dimension; the neighbor graph, the latent space and the
 * highly variable genes' column likewise; a vector field drawn on it, or
 * read from it, is bound no more. When no embedding is left at all (a file
 * that stores none, its computed one leaving), none is enabled and no
 * dimension has a default: the views are emptied
 * (`mapping-manager.js` `planRepresentationMoves`).
 *
 * @param {object} mapping - The canonical DataMapping shown
 * @param {object} defaults - The mapping the dataset opens with (`candidates.defaults`)
 * @param {{obsm: string[], obsp: string[], var: Array<{slot: string, key: string, modality: string|null}>}} leaving
 * @returns {object|null}
 */
export function mappingWithout(mapping, defaults, leaving) {
  const obsm = new Set(leaving.obsm);
  const obsp = new Set(leaving.obsp);
  const vars = new Set(leaving.var.filter(column => onMappedGenes(column, mapping)).map(column => column.key));
  const leaves = ref => ref !== null && obsm.has(ref.key);
  const enabled = mapping.embeddings.enabled.filter(ref => !leaves(ref));
  const slots = {};
  for (const slot of DIMENSION_SLOTS) {
    const shown = mapping.embeddings.defaults[slot];
    if (!leaves(shown)) {
      slots[slot] = shown;
      continue;
    }
    const own = defaults.embeddings.defaults[slot];
    if (own !== null && !leaves(own)) {
      slots[slot] = own;
      if (!enabled.some(ref => sameRef(ref, own))) enabled.push(own);
    } else {
      slots[slot] = enabled.find(ref => dimensionSlot(ref.columns.length) === slot) ?? null;
    }
  }
  if (enabled.length === 0 || DIMENSION_SLOTS.every(slot => slots[slot] === null)) {
    // Nothing of its own to show: the embeddings the dataset opens with.
    for (const ref of defaults.embeddings.enabled) if (!leaves(ref) && !enabled.some(other => sameRef(other, ref))) enabled.push(ref);
    for (const slot of DIMENSION_SLOTS) {
      const own = defaults.embeddings.defaults[slot];
      if (slots[slot] === null && own !== null && !leaves(own)) slots[slot] = own;
    }
  }
  enabled.sort(compareEmbeddingRefs);
  const ownOr = (shown, own, gone) => (shown === null || !gone.has(shown) ? shown : own !== null && !gone.has(own) ? own : null);
  const next = {
    ...mapping,
    embeddings: { enabled, defaults: slots },
    knn: ownOr(mapping.knn, defaults.knn, obsp),
    latent: ownOr(mapping.latent, defaults.latent, obsm),
    // The dataset's own column, when it is of the genes this mapping reads.
    highlyVariable: ownOr(mapping.highlyVariable, mappedGeneSlot(defaults) === mappedGeneSlot(mapping) && (defaults.modality ?? null) === (mapping.modality ?? null) ? defaults.highlyVariable : null, vars),
    vectorFields: mapping.vectorFields.filter(binding => !obsm.has(binding.key) && enabled.some(ref => sameRef(ref, binding.embedding))),
  };
  return JSON.stringify(next) === JSON.stringify(mapping) ? null : next;
}

/** How a result the open file holds is found: its values are here, and no digest of them is asked for (the file's arrays are read as any stored array). */
const STORED_IN_FILE = Object.freeze({ made: true, reason: null, bytes: null, digests: Object.freeze({}), stored: true });

/** @typedef {import('./computed-value.js').ComputedValue} ComputedValue */
/** @typedef {import('./computed-value.js').MountedResult} MountedResult */

/**
 * @param {{
 *   state: object,
 *   getAdapter: () => object|null,
 *   refreshView?: () => void,
 * }} options - `state`: the page's `DataState`; `getAdapter()`: the adapter of the dataset shown
 *   (`BaseAnnDataAdapter`), or null while none is; `refreshView()`: the page's surfaces of the view in focus are
 *   drawn again from the state (a page without an interface leaves it out)
 */
export function createComputedData({ state, getAdapter, refreshView = () => {} }) {
  if (state === null || typeof state !== 'object' || typeof getAdapter !== 'function') {
    throw new TypeError('The computed data needs the page\'s state and the adapter of the dataset shown.');
  }
  /** The adapter the sets below are of: another one is another dataset, which starts with nothing computed. */
  let adapter = null;
  /** The state's set, and what the reader presents. @type {ComputedValue} */
  let value = EMPTY_COMPUTED;
  /** @type {ComputedValue} */
  let mounted = EMPTY_COMPUTED;
  /** Each mounted result as the reader found it at the last mount (`digests`: of each element's values here, by its key; null while they are not). @type {Map<string, {made: boolean, reason: string|null, bytes: number|null, digests: Readonly<Record<string, string|null>>}>} */
  const status = new Map();
  /** What was under each key at the last mount: the result, and the digest of its values when they were here. @type {Map<string, {id: string, digest: string|null}>} */
  let under = new Map();
  /** Mounts take turns: each names the whole set, so the last one asked is the one that holds. */
  let turn = Promise.resolve();
  /** The makes under way, by result. @type {Map<string, Promise<void>>} */
  const making = new Map();
  /** What the run provides: who makes a result, and what a landed result shows. */
  let provided = { make: null, lands: null, asks: null };
  /** The heavy-work asker of the restore under way, for a result made inside it. */
  let heavyNow = null;
  /** The person's own field keys the reader was last told, as one text (null: none told to this dataset's reader). */
  let toldOwn = null;
  const listeners = createListenerSet('the computed data');

  // A field the person made, renamed, deleted or restored: what is mounted is mounted again with their keys, so an
  // obsm column of a name they hold leaves the lists, and one of a name they let go joins them. A mount (or what
  // follows it) that fails here changes nothing the person asked for; the next mount tells the reader again.
  state.on?.('field:changed', () => {
    if (getAdapter() === null || JSON.stringify(state.ownFieldKeys()) === (toldOwn ?? '[]')) return;
    mountTo(null).then(applied => (applied === null ? null : follow(applied))).catch(() => {});
  });

  // An obs column read over every cell of the file, past the open cells (a cell no computed column covers holds
  // NaN): what a median target of a stored or computed total is taken over (`DataState.medianTarget`).
  state.provideFileObsValues?.(async (key, signal) => {
    const at = getAdapter();
    const n = state.cellIdentity?.nOriginal ?? null;
    if (at === null || n === null) throw new Error('No dataset is open to read an obs column of.');
    const { port1, port2 } = new MessageChannel();
    const reading = readHandoff({ type: 'f64', length: n, row: 1, port: port2 }, signal);
    await at.fillObsValues(key, { scope: null, as: 'values', target: { type: 'f64', length: n, row: 1, port: port1 }, signal });
    return reading;
  });

  /** What the open file holds of results by their id, as its own record says (`uns['cellucid']['computed']`), an adapter each. @type {WeakMap<object, Map<string, Set<string>>>} */
  const storedBy = new WeakMap();
  /**
   * The results the open file holds, each with the keys it holds of it: a
   * copy of the dataset saved with its computed results, opened. A state
   * that names one of them finds it in the file: those elements are the
   * file's own arrays, read as any stored array, and are not mounted (the
   * reader presents one array under a key, and the file's is there).
   */
  function storedIn(at) {
    let stored = storedBy.get(at);
    if (stored === undefined) {
      stored = new Map(at.getFileMetadata().computed.map(({ id, keys }) => [id, new Set(keys)]));
      storedBy.set(at, stored);
    }
    return stored;
  }
  /** The values `presented` answered, by the value asked of. @type {WeakMap<object, {stored: Map<string, Set<string>>, value: ComputedValue}>} */
  const presentedOf = new WeakMap();
  /**
   * `target` as the reader is asked to present it: without the elements
   * the open file holds of the same result (`storedIn`); `target` itself
   * when it holds none of them.
   * @param {ComputedValue} target
   * @returns {ComputedValue}
   */
  function presented(target) {
    return presentedBy(current(), target);
  }
  /** `presented`, of the adapter `at` (null: no dataset, nothing held). */
  function presentedBy(at, target) {
    const stored = at === null ? null : storedIn(at);
    if (stored === null || stored.size === 0 || !target.results.some(result => stored.has(result.id))) return target;
    const known = presentedOf.get(target);
    if (known !== undefined && known.stored === stored) return known.value;
    const results = target.results.flatMap(result => {
      const held = stored.get(result.id);
      const rest = held === undefined ? result.elements : result.elements.filter(element => !held.has(elementKey(element)));
      if (rest.length === result.elements.length) return [result];
      return rest.length === 0 ? [] : [Object.freeze({ ...result, elements: Object.freeze(rest) })];
    });
    const value = Object.freeze({ results: Object.freeze(results), inputs: target.inputs });
    presentedOf.set(target, { stored, value });
    return value;
  }

  function onNotMade(missing, { signal = null } = {}) {
    // Made because a read asked for it: asked what it fetches as the run says (`provide`'s `asks`).
    return make(missing.id, { signal, slot: missing.slot, key: missing.key, ...(provided.asks?.(missing) ?? {}) });
  }

  /**
   * The adapter of the dataset shown. Another dataset (another reader)
   * starts with nothing computed. The same dataset read again with other
   * cells has a new adapter over the reader it had: the state's set is the
   * dataset's and stays, and what the reader presents is what it kept (all
   * of it through a reading of the same bytes, nothing once it opened
   * other bytes: the next mount presents the state's set again).
   */
  function current() {
    const now = getAdapter();
    if (now === adapter) return adapter;
    const sameReader = adapter !== null && now !== null && now.sharesReaderWith(adapter);
    adapter = now;
    if (!sameReader) {
      value = EMPTY_COMPUTED;
      making.clear();
      heavyNow = null;
      toldOwn = null;
    }
    const kept = sameReader ? new Set(adapter.mountedIds()) : null;
    if (kept === null || !presentedBy(adapter, mounted).results.every(result => kept.has(result.id))) {
      mounted = EMPTY_COMPUTED;
      status.clear();
      under = new Map();
    }
    if (adapter !== null) adapter.setNotMadeHandler(onNotMade);
    return adapter;
  }

  function requireAdapter() {
    const now = current();
    if (now === null) throw new RangeError('Computed data belongs to a dataset, and none is open.');
    return now;
  }

  /**
   * Whether the view in focus shows an embedding `result` wrote, at the
   * columns a landed embedding is shown at (its first ones): false while it
   * shows none, or no layout of it is published yet.
   *
   * @param {MountedResult} result
   */
  function showsEmbeddingOf(result) {
    let layout;
    try {
      layout = state.getViewLayoutKey(state.getActiveViewId());
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
    if (layout === null) return false;
    return result.elements.some(element => {
      if (STRUCTURES[element.structure]?.lands !== 'embedding') return false;
      const width = Number(element.about?.shape?.[1]);
      return Number.isSafeInteger(width) && canonicalEmbeddingId(presentedRef(element).key, defaultColumns(width), { width }) === layout;
    });
  }

  /**
   * The page's side of a mount: the catalog, the layouts and the fields
   * follow what the reader presents now. Reads nothing.
   */
  function applyMounted(at, { snapshot, changed: said }) {
    const list = checkObsFields(at.getObsFields());
    // An obsm column field is another one when its element is (the column of a result made since is the same one).
    const elementOf = new Map(list.fields.filter(field => field.obsm !== null).map(field => [field.key, field.obsm.key]));
    // The reader says a key is replaced whenever what reads it changed, also when the result under it was made
    // (it stood in, now its values are here). To the page that is the same array: it is another one only when
    // another result is under the key, or the same result holds other values than were presented or than the
    // state names (made again by other code). So a read that had the result made goes on as it started.
    // Each element by the name the page finds it by (a modality's per-cell one as the cells are shown it).
    const now = new Map(snapshot.results.flatMap(result => result.elements.map(element => [pageKey(element), { id: result.id, digest: element.digest ?? null }])));
    const named = indexOf(mounted).byKey;
    const another = ref => {
      const key = pageKey(ref);
      const was = under.get(key);
      const is = now.get(key);
      if (was === undefined || is === undefined || was.id !== is.id) return true;
      if (is.digest === null) return false;
      return was.digest !== null ? was.digest !== is.digest : is.digest !== (named.get(key)?.element.digest ?? is.digest);
    };
    const changed = {
      ...said,
      fields: { ...said.fields, replaced: said.fields.replaced.filter(key => another(elementOf.has(key) ? { slot: 'obsm', key: elementOf.get(key) } : { slot: 'obs', key })) },
      obsm: { ...said.obsm, replaced: said.obsm.replaced.filter(key => another({ slot: 'obsm', key })) },
      obsp: { ...said.obsp, replaced: said.obsp.replaced.filter(key => another({ slot: 'obsp', key })) },
      var: { ...said.var, replaced: said.var.replaced.filter(column => another({ slot: 'var', ...column })) },
      // The columns of either gene axis (`var`, `raw.var`) that joined, left or are another one: what the
      // highly variable genes the mapping names are read from.
      genes: Object.fromEntries(['added', 'removed', 'replaced'].map(change => [
        change,
        snapshot[change].filter(ref => isGeneColumnSlot(ref.slot) && (change !== 'replaced' || another(ref))),
      ])),
    };
    under = now;
    const candidates = at.getMappingCandidates();
    // What a computation made, as against what the file stores: the elements the reader presents.
    // Each by the key the page lists it under (`presentedRef`: a modality's own as the cells are shown it).
    const shown = presented(mounted);
    const made = slot => shown.results.flatMap(result => result.elements.filter(element => element.slot === slot).map(element => presentedRef(element).key));
    // An obs column is never a library size (`libraryTotalCandidates`).
    state.adoptComputedArrays({ obs: made('obs'), obsm: made('obsm'), obsp: made('obsp') });
    state.adoptComputedTotals?.(computedTotalsOf(shown));
    state.adoptMappingCandidates(candidates);
    const layouts = state.getDimensionManager().rebind({
      provider: createMappingLayoutProvider(candidates),
      pathOf: provenance => {
        const index = obsmIndexOf(candidates, provenance.key);
        return index < 0 ? null : mappingEmbeddingPath(index, [...provenance.columns]);
      },
      dropped: changed.obsm.removed,
      replaced: changed.obsm.replaced,
    });
    const latent = state.getDataMapping()?.latent ?? null;
    const latentIndex = latent === null ? -1 : obsmIndexOf(candidates, latent);
    // A column of a computed obsm element is a computed field too, in its element's place among what was mounted.
    const columnsOf = new Map();
    for (const field of list.fields) {
      if (field.obsm === null) continue;
      if (!columnsOf.has(field.obsm.key)) columnsOf.set(field.obsm.key, []);
      columnsOf.get(field.obsm.key).push(field.key);
    }
    const madeFields = shown.results.flatMap(result => result.elements.flatMap(element => {
      const key = presentedRef(element).key;
      if (element.slot === 'obs') return [key];
      return element.slot === 'obsm' ? columnsOf.get(key) ?? [] : [];
    }));
    const fields = state.adoptObsFields(list, {
      replaced: changed.fields.replaced,
      // A computed column stands after the file's fields, in the order of its mount, whatever order the reader lists in.
      computed: madeFields,
      outlierPathFor: fieldIndex => (latentIndex < 0 ? null : mappingLatentOutlierPath(latentIndex, fieldIndex)),
    });
    status.clear();
    for (const result of snapshot.results) {
      status.set(result.id, Object.freeze({
        made: result.made, reason: result.reason ?? null, bytes: result.bytes ?? null,
        digests: Object.freeze(Object.fromEntries(result.elements.map(element => [elementKey(element), element.digest ?? null]))),
      }));
    }
    return { changed, layouts, fields };
  }

  /**
   * Have the reader present exactly `target` (null: what it presents when
   * this mount's turn comes), with the person's own field keys, and the
   * page follow.
   */
  function mountTo(target, { signal = null } = {}) {
    const run = turn.then(async () => {
      const at = requireAdapter();
      const to = target ?? mounted;
      const own = state.ownFieldKeys();
      const answer = await at.mount(mountRequestsOf(presented(to)), { signal, ownFieldKeys: own });
      // Another dataset is shown: the mount was of the one that is gone.
      if (getAdapter() !== at) return null;
      toldOwn = JSON.stringify(own);
      mounted = to;
      const applied = applyMounted(at, answer);
      listeners.notify();
      return applied;
    });
    turn = run.then(() => {}, () => {});
    return run;
  }

  /**
   * What the views and the mapping show of arrays a mount changed, read
   * again: a view that shows an embedding another array is under now, the
   * mapped graph and vector fields where their arrays are listed now, the
   * outlier quantiles of a latent space that was replaced, the highly
   * variable genes of a gene column another one is under now, and
   * (`recolor`) a view that was colored by a column another one is under
   * now.
   *
   * `shows(viewId, ref)`: whether the view is to go on showing the embedding
   * (a restore whose views move it elsewhere reads nothing for it).
   *
   * @param {{changed: any, layouts: {reread: string[]}, fields: {replaced: string[], uncolored: Array<{viewId: string, key: string}>}}|null} applied
   * @param {{signal?: AbortSignal|null, recolor?: boolean, shows?: (viewId: string, ref: {key: string, columns: number[]}) => boolean}} [options]
   */
  async function follow(applied, { signal = null, recolor = true, shows = () => true } = {}) {
    if (applied === null) return;
    const { changed, layouts, fields } = applied;
    const mapping = state.getDataMapping();
    if (mapping === null) return;
    const replaced = new Set(changed.obsm.replaced);
    await state.rebindMappedArrays({
      knn: mapping.knn !== null && (changed.obsp.removed.length > 0 || changed.obsp.replaced.includes(mapping.knn)),
      vectorFields: changed.obsm.removed.length > 0 || mapping.vectorFields.some(binding => replaced.has(binding.key) || replaced.has(binding.embedding.key)),
      latent: mapping.latent !== null && replaced.has(mapping.latent),
    });
    // The highly variable genes the mapping names were read from the column another one is under now.
    const genes = mapping.highlyVariable;
    if (genes !== null && changed.genes.replaced.some(column => column.key === genes && onMappedGenes(column, mapping))) state.highlyVariableGenesChanged();
    const dimensionManager = state.getDimensionManager();
    for (const [viewId, layoutKey] of [...dimensionManager.viewLayouts]) {
      if (!layouts.reread.includes(layoutKey) || dimensionManager.getViewLayout(viewId) !== layoutKey) continue;
      if (!shows(viewId, state.getViewEmbeddingRef(viewId))) continue;
      await state.setViewRepresentation(viewId, layoutKey, { followsDefault: state.viewFollowsDefault(viewId), again: true, signal });
    }
    if (!recolor) return;
    const again = fields.uncolored.filter(({ key }) => fields.replaced.includes(key));
    if (again.length === 0) return;
    const focused = state.getActiveViewId();
    const colored = state.getActiveField();
    try {
      // The focused view last: it is the one left focused.
      for (const { viewId, key } of [...again].sort((a, b) => Number(a.viewId === focused) - Number(b.viewId === focused))) {
        if (!state.viewContexts.has(viewId)) continue;
        if (state.getActiveViewId() !== viewId) state.setActiveView(viewId);
        const index = state.getFields().findIndex(field => (field._originalKey || field.key) === key && field._isUserDefined !== true);
        if (index < 0 || state.getActiveField() !== null) continue;
        await state.ensureFieldLoaded(index, { silent: true, signal });
        // Colored by something else while the column was read: that stays.
        if (state.getActiveViewId() === viewId && state.getActiveField() === null) state.setActiveField(index);
      }
    } finally {
      if (state.viewContexts.has(focused) && state.getActiveViewId() !== focused) state.setActiveView(focused);
      if (state.getActiveField() !== colored) refreshView();
    }
  }

  /** Move the data mapping (and with it the views) off the arrays that leave. */
  async function withdraw(leaving, { signal = null, heavy = null, origin }) {
    const mapping = state.getDataMapping();
    const candidates = state.getMappingCandidates();
    if (mapping === null || candidates === null) return;
    const next = mappingWithout(mapping, candidates.defaults, leaving);
    if (next !== null) await state.applyDataMapping(next, { origin, heavy, signal });
  }

  /**
   * Have the result `id` made: its values are asked for and are not in this
   * browser. One make a result, whoever asks; then the mount is taken again,
   * so the reads that waited find it. `signal` is the asker's: stopped, it
   * waits no more, and the result is made all the same for whoever else
   * waits and for the next read (the maker has its own Stop). `heavy`: what
   * the maker asks its price with when it starts a make (an agent's
   * `compute.make`, `ctx.heavy`); a move's own while one arrives.
   * `confirmLink`: what it asks before it opens a link its recipe's
   * reference names, `confirmWhole` before a file of it is downloaded whole
   * (`compute.make`'s `ctx.confirmLink` and `ctx.confirm`, which ask an
   * agent's making and a session's); none for a read's.
   */
  function make(id, { signal = null, slot = null, key = null, heavy = null, confirmLink = null, confirmWhole = null } = {}) {
    const at = requireAdapter();
    let run = making.get(id);
    if (run === undefined) {
      const mountedResult = indexOf(mounted).byId.get(id) ?? indexOf(value).byId.get(id) ?? null;
      const known = mountedResult ?? value.inputs[id] ?? mounted.inputs[id] ?? null;
      if (provided.make === null || known === null) return Promise.reject(new ComputedNotMade({ id, slot, key }));
      run = (async () => {
        try {
          await provided.make({
            id,
            method: known.method,
            recipe: known.recipe,
            asked: mountedResult?.asked ?? null,
            // The recipes of every result it may need first: the mounted ones, and those mounted no more.
            recipeOf: other => indexOf(mounted).byId.get(other)?.recipe ?? mounted.inputs[other]?.recipe ?? value.inputs[other]?.recipe ?? null,
          }, { heavy: heavy ?? heavyNow, confirmLink, confirmWhole });
          if (getAdapter() === at) await mountTo(mounted);
        } finally {
          making.delete(id);
        }
      })();
      making.set(id, run);
      // An asker that stopped waiting leaves no failure of the make unheard.
      run.catch(() => {});
    }
    return signal === null ? run : awaitWithSignal(run, signal);
  }

  return Object.freeze({
    /** The state's set: the `computed` domain's value (the same object while nothing changed). */
    value() {
      current();
      return value;
    },
    /** What the reader presents now (the state's set, and during a move what the state it left named). */
    mounted() {
      current();
      return mounted;
    },
    /**
     * Each mounted result as the reader found it at the last mount:
     * `{made, reason, bytes, digests}` (`reason`: `never`, `evicted`,
     * `other-code`, `damaged`, or null for one that is made; `digests`:
     * of each element's values as they are here, by its key), or null for
     * a result that is not mounted. A result the open file holds whole
     * (`stored: true`) is made and names no digest.
     * @param {string} id
     */
    statusOf(id) {
      const at = current();
      const found = status.get(id);
      if (found !== undefined) return found;
      // A result the file holds whole is not mounted: its values are the file's, here as long as the file is.
      return at !== null && storedIn(at).has(id) && indexOf(mounted).byId.has(id) ? STORED_IN_FILE : null;
    },
    /** Be told after every mount. */
    subscribe(listener) {
      return listeners.add(listener);
    },
    /**
     * What the run provides, once: `make(result, {heavy})` stores the
     * result `result.id` in the dataset's computed store from its recipe
     * (`{id, method, recipe, asked, recipeOf}`; its inputs that are not
     * made first) and resolves when its record is kept; it dispatches no
     * action and records no step, and what stops it is its own (the
     * queue's). `lands(result, {show, signal, heavy, replaced, shownBefore})`
     * shows a landed result as its structures say (`shownBefore`: by the
     * key of each obs column it replaced, the colors each view showed its
     * categories in), and answers `{notes, shown}`: why an element asked to
     * be shown is not, and whether it was shown as asked.
     * `asks(missing)`: what a making a read asks for (`{id, slot, key}`)
     * asks before it opens a link and before a whole download
     * (`{confirmLink, confirmWhole}`, `make`'s), each under the signal the
     * making hands it (its own Stop's, not the read's: the read that
     * stops waiting leaves the making to whoever else waits).
     *
     * @param {{make?: Function|null, lands?: Function|null, asks?: Function|null}} run
     */
    provide({ make: maker = null, lands = null, asks = null }) {
      for (const each of [maker, lands, asks]) if (each !== null && typeof each !== 'function') throw new TypeError('What the run provides is a function, or null.');
      provided = { make: maker, lands, asks };
    },
    /**
     * A move arrives at `target`: it is the state's set from now on, and the
     * reader presents it with what it presented (one mount). Resolves to
     * what the mount changed, for `follow`.
     *
     * @param {ComputedValue} target
     * @param {{signal?: AbortSignal|null, heavy?: Function|null}} [options]
     */
    async arrive(target, { signal = null, heavy = null } = {}) {
      // A dataset no reader presents (none open) holds nothing computed, and is given nothing.
      if (current() === null && target.results.length === 0) return null;
      requireAdapter();
      const before = value;
      value = target;
      heavyNow = heavy;
      try {
        return await mountTo(unionOf(mounted, target), { signal });
      } catch (error) {
        value = before;
        throw error;
      }
    },
    follow,
    /**
     * The move is over: the reader presents the state's set alone (a second
     * mount, when it presents more). What still names an array that leaves
     * is moved off it first.
     */
    async settle({ signal = null } = {}) {
      if (current() === null) return;
      heavyNow = null;
      if (mounted === value || JSON.stringify(mountRequestsOf(presented(mounted))) === JSON.stringify(mountRequestsOf(presented(value)))) {
        mounted = value;
        return;
      }
      await withdraw(leavingOf(presented(mounted), presented(value)), { signal, origin: 'session' });
      await follow(await mountTo(value, { signal }), { signal });
    },
    /**
     * Finished results join the state's set and are mounted, once; a result
     * under one of their keys gives the key up. Callable from the handler of
     * any action that touches `computed`. Never computes: a result is
     * mounted as the reader finds it (made, or not made yet). Several land
     * together where one step made them (a ladder's rungs), in order, each
     * under its own keys (they were decided apart); one of them is shown
     * when asked (`showResult`, the first by default), the others land as
     * results not asked to be shown.
     *
     * `shown` is whether it was shown as asked (`landing.js` `lands`), and
     * true unasked when the view in focus shows an embedding one of them
     * wrote (a view that showed none shows the first embedding landed): what
     * every action that lands a result, a computation or a push, answers.
     *
     * @param {{results: ReadonlyArray<MountedResult>}} prepared
     * @param {{show?: boolean, showResult?: string|null, signal?: AbortSignal|null, heavy?: Function|null}} [options]
     * @returns {Promise<{results: Array<{result: string, replaced: string[]}>, notes: string[], shown: boolean}>} Each
     *   result with the keys it took from another, why an element asked to be shown is not, and whether it is shown
     */
    async land(prepared, { show = false, showResult = null, signal = null, heavy = null } = {}) {
      requireAdapter();
      const results = prepared?.results;
      if (!Array.isArray(results) || results.length === 0
        || results.some(result => typeof result?.id !== 'string' || !Array.isArray(result.elements) || result.elements.length === 0)) {
        throw new TypeError('Results land each with its id and the elements it presents.');
      }
      const shows = showResult ?? results[0].id;
      if (!results.some(result => result.id === shows)) throw new TypeError(`The result shown, ${shows}, is none of those that land.`);
      const before = value;
      const held = indexOf(before).byKey;
      const landing = new Set(results.map(result => result.id));
      // A key another result holds (not one of these) is taken; a result landing again where it is takes none.
      const replacedBy = results.map(result => result.elements.map(pageKey).filter(at => held.has(at) && !landing.has(held.get(at).result.id)));
      const replaced = new Set(replacedBy.flat());
      // The colors each view shows the categories of an obs column it replaces in, read while that column is listed: a
      // labeling that carries them may be refining the very column it replaces (`carried-colors.js`).
      const shownBefore = new Map(results.flatMap(result => result.elements).filter(element => element.slot === 'obs' && replaced.has(pageKey(element)))
        .map(element => presentedRef(element).key).map(key => [key, shownCategoryColors(state, key)]));
      value = results.reduce((into, result) => withResult(into, result), before);
      let applied;
      try {
        applied = await mountTo(value, { signal });
      } catch (error) {
        value = before;
        throw error;
      }
      await follow(applied, { signal });
      const notes = [];
      let shown = false;
      if (provided.lands !== null) {
        const colored = state.getActiveField();
        try {
          for (const [at, result] of results.entries()) {
            const asked = show && result.id === shows;
            const said = await provided.lands(indexOf(value).byId.get(result.id), { show: asked, signal, heavy, replaced: replacedBy[at], shownBefore });
            notes.push(...said.notes);
            if (asked) ({ shown } = said);
          }
        } finally {
          if (state.getActiveField() !== colored) refreshView();
        }
      }
      return {
        results: results.map((result, at) => ({ result: result.id, replaced: replacedBy[at] })),
        notes,
        shown: shown || results.some(showsEmbeddingOf),
      };
    },
    /**
     * The results `ids` name leave the state's set: the data mapping and
     * the views move off their arrays, then they are mounted no more.
     *
     * @param {Iterable<string>} ids
     * @param {{signal?: AbortSignal|null, heavy?: Function|null}} [options]
     * @returns {Promise<{removed: string[]}>}
     */
    async remove(ids, { signal = null, heavy = null } = {}) {
      requireAdapter();
      const before = value;
      const next = withoutResults(before, ids);
      if (next === before) return { removed: [] };
      await withdraw(leavingOf(presented(mounted), presented(next)), { signal, heavy, origin: 'user' });
      value = next;
      try {
        await follow(await mountTo(next, { signal }), { signal });
      } catch (error) {
        value = before;
        throw error;
      }
      const stays = indexOf(next).byId;
      return { removed: before.results.map(result => result.id).filter(id => !stays.has(id)) };
    },
    make,
    /**
     * The open file changed in place: a save into its folder
     * (`AnnDataReaderClient.writeInPlace`) wrote the elements of results,
     * which are the file's own from now on, and may have removed elements an
     * earlier save wrote. `snapshot` is the reader's mount as the save left
     * it (`writeInPlace`'s `mount`). What the file holds is read again (its
     * record of results, `storedIn`, which the adapter read again with the
     * save), so a result it holds is found in it and no longer mounted; the
     * data mapping and the views move off an element that left the dataset;
     * and the page follows the reader, as after a mount (taken in the turn
     * mounts take; what reads follows it). Reads nothing of what was
     * written: its values are those shown.
     *
     * @param {Object} snapshot - A `MountSnapshot`
     * @param {{signal?: AbortSignal|null}} [options]
     */
    async fileChanged(snapshot, { signal = null } = {}) {
      requireAdapter();
      const leaving = { obs: [], obsm: [], obsp: [], var: [] };
      for (const ref of snapshot.removed) {
        if (isGeneColumnSlot(ref.slot)) leaving.var.push({ slot: ref.slot, key: ref.key, modality: ref.modality ?? null });
        else if (Object.hasOwn(leaving, ref.slot)) leaving[ref.slot].push(ref.key);
      }
      await withdraw(leaving, { signal, origin: 'user' });
      const run = turn.then(async () => {
        const at = requireAdapter();
        // What the file holds is read again (the adapter read its record again with the save).
        storedBy.delete(at);
        const applied = applyMounted(at, { snapshot, changed: await at.applyMount(snapshot) });
        listeners.notify();
        return applied;
      });
      turn = run.then(() => {}, () => {});
      await follow(await run, { signal });
    },
  });
}
