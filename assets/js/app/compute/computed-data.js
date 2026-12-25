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
 * **An array leaves by one road** (`present`): what names it (the data
 * mapping, and with it the views) moves off it, then the reader presents
 * the rest, then the page follows. A removal, a landing that replaces a
 * result whose other keys the new one does not write, and the end of a
 * history move or of a session's restore all take it, so nothing goes on
 * naming what is gone.
 *
 * **Whose key it is.** A landed result takes the place of an earlier one of
 * its own method, never of another's (`keys.js`): `holders` is every
 * computed result that holds keys, the runs under way among them
 * (`expect`), and a landing that would take another's is refused (`land`).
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

import { ActionRefused } from '../actions/dispatcher.js';
import { checkObsFields } from '../../data/data-loaders.js';
import { mappingEmbeddingPath, mappingLatentOutlierPath, obsmIndexOf } from '../../data/data-mapping-candidates.js';
import { DIMENSION_SLOTS, canonicalEmbeddingId, compareEmbeddingRefs, defaultColumns, dimensionSlot } from '../../data/data-mapping.js';
import { valuesName } from '../../data/kept/computed-format.js';
import { ComputedNotMade } from '../../data/kept/not-made.js';
import { awaitWithSignal } from '../../utils/abort.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { adoptNumberedGroups } from '../state/domains/fields.js';
import { createMappingLayoutProvider } from '../state/managers/mapping-manager.js';
import { beginViewsChange } from '../state/managers/views-change.js';
import { isGeneColumnSlot, matrixValue, presentedRef } from '../../data/anndata/element-slots.js';
import { obsmColumnKey } from '../../data/obsm-column-fields.js';
import { mappedGeneSlot } from '../actions/param-names.js';
import { askedNow } from './candidates.js';
import { shownCategoryColors } from './carried-colors.js';
import { categoriesNow, categoryKeyNow, keptNames, ownGroupsNow } from './own-groups.js';
import { EMPTY_COMPUTED, codeOfStored, elementKey, indexOf, mountRequestsOf, outputOfElement, pageKey, unionOf, withResult, withoutResults } from './computed-value.js';
import { givesWay } from './keys.js';
import { METHODS, RESULT_METHODS, resultMethodOf } from './methods/index.js';
import { obsColumnAt } from './obs-read.js';
import { STRUCTURES } from './structures.js';
import { ContractError } from '../../utils/errors.js';

const sameRef = (a, b) => a !== null && b !== null && compareEmbeddingRefs(a, b) === 0;

/** The slots a recipe's input of an expression matrix is in (`element-slots.js` `matrixRef`). */
const MATRIX_SLOTS = Object.freeze(['X', 'raw', 'layers']);

/**
 * The computed columns of the cells' totals of a matrix among the results
 * of `value`: each by the key the page lists it under, the matrix it sums
 * as the data mapping names one (`expression`, `modality`) and the cells it
 * was computed on (its scope's). A column is one by its method's
 * declaration (an output with `cellTotals`, `methods/define-method.js`): of
 * the matrix the method read, or of one it made; a
 * result of a method the registry does not list declares none. What a
 * median target may be taken over (`DataState.adoptComputedTotals`), and of a
 * matrix made with it on every cell what that matrix is divided by
 * (`divides`): the totals of one read would feed back into what normalizes it.
 *
 * @param {ComputedValue} value
 * @param {(id: string) => ({outputs: ReadonlyArray<{role: string, cellTotals: boolean|string}>}|undefined)} [methodOf] - A result's method
 * @returns {Array<{key: string, expression: string, modality: string|null, cells: number, divides: boolean}>}
 */
export function computedTotalsOf(value, methodOf = id => RESULT_METHODS.find(method => method.id === id)) {
  return value.results.flatMap(result => (methodOf(result.method)?.outputs ?? []).filter(output => output.cellTotals !== false).flatMap(totals => {
    const elementOf = (slot, role) => result.elements.find(each => each.slot === slot && each.key === result.recipe?.keys?.[role]) ?? null;
    const made = totals.cellTotals !== true;
    const matrix = made ? elementOf('layers', totals.cellTotals) : result.recipe?.inputs?.find(input => MATRIX_SLOTS.includes(input.slot)) ?? null;
    const element = elementOf('obs', totals.role);
    if (matrix === null || element === null) return [];
    const { cells, n } = result.recipe.scope;
    return [{ key: presentedRef(element).key, expression: matrixValue(matrix), modality: matrix.modality ?? null, cells: n, divides: made && cells === null }];
  }));
}

/**
 * What the axes of each map among the results of `value` are, by the key
 * the page lists the map under: those whose method says (`axes`,
 * `methods/define-method.js`), two values of the cells.
 *
 * @param {ComputedValue} value
 * @returns {Array<[string, ReadonlyArray<string>]>}
 */
function mapAxesOf(value) {
  /** @type {Array<[string, ReadonlyArray<string>]>} */
  const named = value.results.flatMap(result => {
    const axes = METHODS.find(method => method.id === result.method)?.axes ?? null;
    const params = result.recipe?.params;
    if (axes === null || params === undefined) return [];
    return result.elements.filter(element => element.slot === 'obsm').map(element => /** @type {[string, ReadonlyArray<string>]} */ ([presentedRef(element).key, axes(params)]));
  });
  return named;
}

/**
 * The labelings among the results of `value` that a model gave, by the key
 * the page lists each under: the model's name and version, what weakens its
 * labels, and the keys of the fields that hold each cell's own label, the
 * confidence with the label it is of, and the label that came next with its
 * confidence. A labeling is one by its method's declaration
 * (an output's `predicts`, `methods/define-method.js`). What the legend and
 * the cell card say beside such a label (`DataState.predictionOf`).
 *
 * @param {ComputedValue} value
 * @returns {Map<string, import('../state/managers/field/dataset-fields.js').Prediction>}
 */
function predictionsOf(value) {
  const outputsOf = ({ method: id }) => RESULT_METHODS.find(method => method.id === id)?.outputs ?? [];
  return new Map(value.results.flatMap(result => outputsOf(result).filter(output => output.predicts !== null).flatMap(output => {
    const shown = role => {
      const element = result.elements.find(each => each.slot === 'obs' && each.key === result.recipe.keys[role]);
      return element === undefined ? null : presentedRef(element).key;
    };
    const key = shown(output.role);
    if (key === null) return [];
    // The model by the name its step gave it: a recipe holds the file's digest alone.
    const { by, version, own, label, confidence, second, second_confidence: secondConfidence, limit } = output.predicts({ ...result.asked?.params, ...result.recipe.params }, result.summary);
    return [[key, Object.freeze({ by, version, limit, own: shown(own), label: shown(label), confidence: shown(confidence), second: shown(second), secondConfidence: shown(secondConfidence) })]];
  })));
}

/**
 * The fields among the results of `value` whose sign says something, by the
 * key the page lists each under: a column of the cells, and every column of a
 * table of them (`columnsOf`: the fields of an `obsm` element). One is by its
 * method's declaration (an output's `signed`, `methods/define-method.js`).
 * The color map such a field opens in has 0 in its middle
 * (`DataState.colormapOf`). With each, what is above 0 and below it where it
 * is of two groups (`ends`), asked as it is shown: the groups by the names
 * they have then.
 *
 * @param {any} state
 * @param {ComputedValue} value
 * @param {ReadonlyMap<string, string[]>} columnsOf
 * @returns {Map<string, () => {above: string, below: string}|null>}
 */
function signedColumnsOf(state, value, columnsOf) {
  return new Map(value.results.flatMap(result => {
    const method = RESULT_METHODS.find(each => each.id === result.method);
    if (method === undefined) return [];
    return result.elements.flatMap(element => {
      const output = outputOfElement(method, result, element);
      if (output?.signed?.(result.recipe.params) !== true) return [];
      const { key } = presentedRef(element);
      const keys = element.slot === 'obsm' ? columnsOf.get(key) ?? [] : [key];
      return keys.map(each => [each, () => output.ends?.(askedNow(state, result)) ?? null]);
    });
  }));
}

/**
 * The labelings among the results of `value` whose categories are the
 * numbers of one run, and the columns of its tables of the cells that are
 * (an output's `groups`, `methods/define-method.js`), by
 * the key the page lists each under, with the digest `digestOf` gives of its
 * element's values here (null: none were here yet). One that carries the categories of
 * another computed labeling (`carries`: clusters spread to unlabeled cells)
 * is numbers where that one is. What a saved filter, color, name or
 * highlight is held to (`state/domains/fields.js` `adoptNumberedGroups`).
 *
 * @param {ComputedValue} value
 * @param {(element: import('./computed-value.js').MountedElement) => string|null} digestOf
 * @returns {Map<string, string|null>}
 */
function numberedGroupsOf(value, digestOf) {
  const { byId } = indexOf(value);
  const numbers = (method, recipe, output) => {
    if (output?.groups !== 'names') return output?.groups === 'numbers';
    const read = output.carries === null ? undefined : recipe.inputs.find(input => input.role === output.carries);
    const from = read?.from?.result;
    const source = from === undefined ? undefined : byId.get(from) ?? value.inputs[from];
    if (source === undefined) return false;
    const by = resultMethodOf(source.method);
    return numbers(by, source.recipe, outputOfElement(by, source, { key: read.key, structure: 'obs.labels' }));
  };
  return new Map(value.results.flatMap(result => result.elements.flatMap(element => {
    if (element.structure !== 'obs.labels' && element.structure !== 'obsm.table') return [];
    const method = resultMethodOf(result.method);
    if (!numbers(method, result.recipe, outputOfElement(method, result, element))) return [];
    const { key } = presentedRef(element);
    const digest = digestOf(element);
    return element.structure === 'obs.labels' ? [[key, digest]] : (element.about.columns ?? []).map(column => [obsmColumnKey(key, column), digest]);
  })));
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
 * A computed matrix as the data mapping names it.
 *
 * @param {{key: string, modality?: string|null}} element
 * @returns {{expression: string, modality: string|null}}
 */
const matrixNamed = ({ key, modality = null }) => ({ expression: matrixValue({ slot: 'layers', key, modality }), modality });

/** The matrix a computed one is made of, as the data mapping names it; null for one that says none (a stored layer). */
const matrixMadeOf = element => (element?.about?.value?.of === undefined ? null : matrixValue(element.about.value.of));

/** Whether a data mapping maps `matrix`. */
const maps = (mapping, matrix) => mapping.expression === matrix.expression && (mapping.modality ?? null) === matrix.modality;

/**
 * The elements `from` presents that `to` does not, by slot, each by the
 * name the page finds it by (`element-slots.js` `presentedRef`): what a mount of
 * `to` after `from` drops. A key another result is under in `to` is
 * replaced, not dropped. A gene-axis column is said with its slot and
 * modality; a matrix as the data mapping names it, with the one it is made
 * of (`of`).
 *
 * @param {ComputedValue} from
 * @param {ComputedValue} to
 * @returns {{obs: string[], obsm: string[], obsp: string[], var: Array<{slot: string, key: string, modality: string|null}>,
 *   layers: Array<{expression: string, modality: string|null, of: string|null}>}}
 */
export function leavingOf(from, to) {
  const stays = indexOf(to).byKey;
  const leaving = { obs: [], obsm: [], obsp: [], var: [], layers: [] };
  for (const [at, { element }] of indexOf(from).byKey) {
    if (stays.has(at)) continue;
    if (isGeneColumnSlot(element.slot)) leaving.var.push({ slot: element.slot, key: element.key, modality: element.modality ?? null });
    else if (element.slot === 'layers') leaving.layers.push({ ...matrixNamed(element), of: matrixMadeOf(element) });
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
 * highly variable genes' column likewise; an expression matrix gives way to
 * the one it is made of, which has its genes (to the dataset's own where it says none); a vector field drawn on it, or
 * read from it, is bound no more. A mapping left with no default takes the
 * embeddings the dataset opens with, else those still enabled. When no
 * embedding is left at all (a file that stores none, its computed one
 * leaving), none is enabled and no dimension has a default: the views are
 * emptied (`mapping-manager.js` `planRepresentationMoves`). One that enabled
 * none before stays so: showing none is a choice, and nothing of it leaves.
 *
 * @param {object} mapping - The canonical DataMapping shown
 * @param {object} defaults - The mapping the dataset opens with (`candidates.defaults`)
 * @param {{obsm: string[], obsp: string[], var: Array<{slot: string, key: string, modality: string|null}>,
 *   layers: Array<{expression: string, modality: string|null, of: string|null}>}} leaving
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
  const showsNone = () => DIMENSION_SLOTS.every(slot => slots[slot] === null);
  if (mapping.embeddings.enabled.length > 0 && showsNone()) {
    // What it showed leaves, and it has no other: the embeddings the dataset opens with.
    for (const ref of defaults.embeddings.enabled) if (!leaves(ref) && !enabled.some(other => sameRef(other, ref))) enabled.push(ref);
    for (const slot of DIMENSION_SLOTS) {
      const own = defaults.embeddings.defaults[slot];
      if (own !== null && !leaves(own)) slots[slot] = own;
    }
    // The dataset has none to open with: those still enabled, each dimension's first.
    if (showsNone()) for (const slot of DIMENSION_SLOTS) slots[slot] = enabled.find(ref => dimensionSlot(ref.columns.length) === slot) ?? null;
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
  const matrix = leaving.layers.find(layer => maps(mapping, layer));
  if (matrix !== undefined) next.expression = matrix.of ?? defaults.expression;
  return JSON.stringify(next) === JSON.stringify(mapping) ? null : next;
}

/** How a result the open file holds by `code` is found: its values are here, and no digest of them is asked for (the file's arrays are read as any stored array). */
const storedInFile = code => Object.freeze({ made: true, code, reason: null, bytes: null, noRoom: false, waits: false, againMs: 0, digests: Object.freeze({}), stored: true });

/** How long the values of a result last, as the reader says it (`data/kept/computed-format.js` `lastsAs`). */
const lastingOf = ({ noRoom = false, waits = false, againMs }) => ({ noRoom, waits, againMs });

/** @typedef {import('./keys.js').KeyHolder} KeyHolder */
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
    throw new ContractError('computed-data-owners', 'The computed data needs the page\'s state and the adapter of the dataset shown.');
  }
  /** The adapter the sets below are of: another one is another dataset, which starts with nothing computed. */
  let adapter = null;
  /** The state's set, and what the reader presents. @type {ComputedValue} */
  let value = EMPTY_COMPUTED;
  /** @type {ComputedValue} */
  let mounted = EMPTY_COMPUTED;
  /** Each mounted result as the reader found it at the last mount (`digests`: of each element's values here, by its key; null while they are not). @type {Map<string, {made: boolean, code: string|null, reason: string|null, bytes: number|null, noRoom: boolean, waits: boolean, againMs: number, digests: Readonly<Record<string, string|null>>}>} */
  const status = new Map();
  /** How long the values last of the results told of since the last mount that they no longer wait for the browser's storage, by their name (`valuesName`). @type {Map<string, ReturnType<typeof lastingOf>>} */
  const settled = new Map();
  /** What was under each key at the last mount: the result, and the digest of its values when they were here. @type {Map<string, {id: string, digest: string|null}>} */
  let under = new Map();
  /** Mounts take turns: each names the whole set, so the last one asked is the one that holds. */
  let turn = Promise.resolve();
  /** The makes under way, by result. @type {Map<string, Promise<void>>} */
  const making = new Map();
  /** The results runs under way will land (`expect`), one entry a run. @type {Set<ReadonlyArray<KeyHolder>>} */
  const expected = new Set();
  /** What the run provides: who makes a result, and what a landed result shows. */
  let provided = { make: null, lands: null, asks: null };
  /** The heavy-work asker of the restore under way, for a result made inside it. */
  let heavyNow = null;
  /** The person's own field keys the reader was last told, as one text (null: none told to this dataset's reader). */
  let toldOwn = null;
  const listeners = createListenerSet('the computed data');
  /** Told when only how long a result lasts changed: whoever reads the results has nothing to read or draw again. */
  const lastingListeners = createListenerSet('how long the computed results last');

  // A field the person made, renamed, deleted or restored: what is mounted is mounted again with their keys, so an
  // obsm column of a name they hold leaves the lists, and one of a name they let go joins them. A mount (or what
  // follows it) that fails here changes nothing the person asked for; the next mount tells the reader again.
  state.on?.('field:changed', () => {
    if (getAdapter() === null || JSON.stringify(state.ownFieldKeys()) === (toldOwn ?? '[]')) return;
    shownAsOneChange(async () => follow(await mountTo(null))).catch(() => {});
  });

  // An obs column read over every cell of the file, past the open cells (a cell no computed column covers holds
  // NaN): what a median target of a stored or computed total is taken over (`DataState.medianTarget`).
  state.provideFileObsValues?.(async (key, signal) => {
    const at = getAdapter();
    const n = state.cellIdentity?.nOriginal ?? null;
    if (at === null || n === null) throw Object.assign(new Error('No dataset is open to read an obs column of.'), { code: 'computed-no-dataset' });
    return (await obsColumnAt(at, key, { scope: null, n, as: 'values', type: 'f64', signal })).values;
  });

  /** What the open file holds of results by their values' name (`valuesName`), as its own record says (`uns['cellucid']['computed']`), an adapter each. @type {WeakMap<object, Map<string, Set<string>>>} */
  const storedBy = new WeakMap();
  /**
   * The results the open file holds, each with the keys it holds of it: a
   * copy of the dataset saved with its computed results, opened. A state
   * that names one of them, by its id and the code behind its values, finds
   * it in the file: those elements are the
   * file's own arrays, read as any stored array, and are not mounted (the
   * reader presents one array under a key, and the file's is there). Values
   * of another code are not the ones the state names: the reader presents
   * the state's in their place.
   */
  function storedIn(at) {
    let stored = storedBy.get(at);
    if (stored === undefined) {
      stored = new Map(at.getFileMetadata().computed.map(({ id, code, keys }) => [valuesName(id, code), new Set(keys)]));
      storedBy.set(at, stored);
    }
    return stored;
  }
  /** What the file `at` holds of the values of `result`: their keys (`storedIn`), or undefined. */
  const heldInFile = (stored, result) => stored.get(valuesName(result.id, result.code));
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
    if (stored === null || stored.size === 0 || !target.results.some(result => heldInFile(stored, result) !== undefined)) return target;
    const known = presentedOf.get(target);
    if (known !== undefined && known.stored === stored) return known.value;
    const results = target.results.flatMap(result => {
      const held = heldInFile(stored, result);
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
      expected.clear();
      heavyNow = null;
      toldOwn = null;
    }
    const kept = sameReader ? new Set(adapter.mountedIds()) : null;
    if (kept === null || !presentedBy(adapter, mounted).results.every(result => kept.has(result.id))) {
      mounted = EMPTY_COMPUTED;
      status.clear();
      under = new Map();
    }
    adapter?.setNotMadeHandler(onNotMade);
    adapter?.setSettledHandler(onSettled);
    adapter?.setAnsweredHandler(() => { onAnswered().catch(() => {}); });
    return adapter;
  }

  function requireAdapter() {
    const now = current();
    if (now === null) throw Object.assign(new RangeError('Computed data belongs to a dataset, and none is open.'), { code: 'computed-no-dataset' });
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
      if (error?.code === 'layout-state-unpublished') return false;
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
    // another result is under the key, or the same result holds other values than the last that were here, which
    // the page may have read. So a read that had the result made goes on as it started, also when other values
    // were made than the state names (by other code): the page has read none of those.
    // Each element by the name the page finds it by (a modality's per-cell one as the cells are shown it).
    const now = new Map(snapshot.results.flatMap(result => result.elements.map(element => {
      const key = pageKey(element);
      const was = under.get(key);
      return [key, { id: result.id, digest: element.digest ?? (was?.id === result.id ? was.digest : null) }];
    })));
    const another = ref => {
      const key = pageKey(ref);
      const was = under.get(key);
      const is = now.get(key);
      return was === undefined || is === undefined || was.id !== is.id || (was.digest !== null && was.digest !== is.digest);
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
      // The matrices that joined, left or are another one, as the data mapping names each.
      matrices: Object.fromEntries(['added', 'removed', 'replaced'].map(change => [
        change,
        snapshot[change].filter(ref => ref.slot === 'layers' && (change !== 'replaced' || another(ref))).map(matrixNamed),
      ])),
    };
    under = now;
    const candidates = at.getMappingCandidates();
    // What a computation made, as against what the file stores: the elements the reader presents.
    // Each by the key the page lists it under (`presentedRef`: a modality's own as the cells are shown it).
    const shown = presented(mounted);
    const madeOf = is => shown.results.flatMap(result => result.elements.filter(is).map(element => presentedRef(element).key));
    const made = slot => madeOf(element => element.slot === slot);
    // An obs column is a library size of no matrix but one made with it (`libraryTotalCandidates`).
    state.adoptComputedArrays({ obs: made('obs'), obsm: made('obsm'), obsp: made('obsp'), vectors: madeOf(element => element.structure === 'obsm.vectors'), axes: mapAxesOf(shown) });
    state.adoptComputedTotals?.(computedTotalsOf(shown));
    state.computedMatricesChanged?.([...changed.matrices.removed, ...changed.matrices.replaced]);
    state.adoptPredictions?.(predictionsOf(shown));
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
    state.dropLayoutCentroids(layouts.reread);
    const latent = state.getDataMapping()?.latent ?? null;
    const latentIndex = latent === null ? -1 : obsmIndexOf(candidates, latent);
    // A column of a computed obsm element is a computed field too, in its element's place among what was mounted.
    const columnsOf = new Map();
    for (const field of list.fields) {
      if (field.obsm === null) continue;
      if (!columnsOf.has(field.obsm.key)) columnsOf.set(field.obsm.key, []);
      columnsOf.get(field.obsm.key).push(field.key);
    }
    state.adoptSignedColumns?.(signedColumnsOf(state, shown, columnsOf));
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
    // One the open file holds is not presented: its values are the ones the state names.
    adoptNumberedGroups(state, numberedGroupsOf(mounted, element => {
      const here = under.get(pageKey(element));
      return here === undefined ? element.digest || null : here.digest;
    }));
    status.clear();
    // One this mount found waiting may have been told of since; what was told of any other is of a time before.
    const waited = new Set(snapshot.results.filter(result => result.waits).map(result => valuesName(result.id, result.code)));
    for (const name of [...settled.keys()]) if (!waited.has(name)) settled.delete(name);
    const lastingNow = result => settled.get(valuesName(result.id, result.code)) ?? lastingOf(result);
    for (const result of snapshot.results) {
      status.set(result.id, Object.freeze({
        made: result.made, code: result.code, reason: result.reason ?? null, bytes: result.bytes ?? null, ...lastingNow(result),
        digests: Object.freeze(Object.fromEntries(result.elements.map(element => [elementKey(element), element.digest ?? null]))),
      }));
    }
    return { changed, layouts, fields };
  }

  /** A mounted result that waited for the browser's storage no longer does (`result`: `computed-settled`). */
  function onSettled(result) {
    settled.set(valuesName(result.id, result.code), lastingOf(result));
    const found = status.get(result.id);
    if (found === undefined || found.code !== result.code) return;
    status.set(result.id, Object.freeze({ ...found, ...lastingOf(result) }));
    lastingListeners.notify();
  }

  /**
   * The browser's storage answers, after results were looked for while it did
   * not: where one that stands in is kept there, what is mounted is mounted
   * again, as after a make. The store is asked first, for a mount that finds
   * nothing more would have the page draw again what did not change. A mount
   * that fails here changes nothing: the next one looks again.
   */
  async function onAnswered() {
    // The mount that looked for them is applied first.
    await turn;
    const at = getAdapter();
    const missing = [...status].filter(([, { made }]) => !made);
    const records = await Promise.all(missing.map(([id]) => at.computedRecord(id, null)));
    if (getAdapter() === at && records.some(record => record !== null && record !== undefined)) await mountTo(null);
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
   * outlier quantiles of a latent space that was replaced, the genes of a
   * computed matrix that was, or whose place another one leaving moved, the
   * features beside them likewise, the highly
   * variable genes of a gene column another one is under now, and
   * (`recolor`) a view that was colored by a column another one is under
   * now.
   *
   * `shows(viewId, ref)`: whether the view is to go on showing the embedding
   * (a restore whose views move it elsewhere reads nothing for it).
   *
   * @param {{changed: any, layouts: {reread: string[]}, fields: {replaced: string[], uncolored: Array<{viewId: string, key: string}>}}|null} applied
   * @param {{signal?: AbortSignal|null, heavy?: Function|null, recolor?: boolean, shows?: (viewId: string, ref: {key: string, columns: number[]}) => boolean}} [options]
   */
  async function follow(applied, { signal = null, heavy = null, recolor = true, shows = () => true } = {}) {
    if (applied === null) return;
    const { changed, layouts, fields } = applied;
    const mapping = state.getDataMapping();
    if (mapping === null) return;
    const replaced = new Set(changed.obsm.replaced);
    await state.rebindMappedArrays({
      knn: mapping.knn !== null && (changed.obsp.removed.length > 0 || changed.obsp.replaced.includes(mapping.knn)),
      vectorFields: changed.obsm.removed.length > 0 || mapping.vectorFields.some(binding => replaced.has(binding.key) || replaced.has(binding.embedding.key)),
      latent: mapping.latent !== null && replaced.has(mapping.latent),
      expression: changed.matrices.replaced.some(matrix => maps(mapping, matrix))
        || (changed.matrices.removed.length > 0 && mounted.results.some(result => result.elements.some(element => element.slot === 'layers' && maps(mapping, matrixNamed(element))))),
    });
    await state.rebindFeatures(changed.matrices, { heavy });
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
        const index = state.getFields().findIndex(field => (field._originalKey || field.key) === key && field._isUserDefined !== true && field._isDeleted !== true);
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

  /**
   * `task`, a mount and what follows it in the views, as one change of what
   * they show: between the two a view draws an array the reader no longer has
   * under its name.
   */
  async function shownAsOneChange(task) {
    const end = beginViewsChange();
    try {
      return await task();
    } finally {
      end();
    }
  }

  /** `results` as the columns `keys` are about to show other groups, or to go: one that read their clusters keeps the names those have (`own-groups.js` `keptNames`). */
  function naming(results, keys) {
    const columns = new Set(keys);
    return columns.size === 0 ? results : results.map(result => keptNames(state, result, columns));
  }

  /** `of` with its results so named. */
  function leaving(of, keys) {
    const results = naming(of.results, keys);
    return results.every((result, at) => result === of.results[at]) ? of : Object.freeze({ results: Object.freeze(results), inputs: of.inputs });
  }

  /** Move the data mapping (and with it the views) off the arrays that leave. */
  async function withdraw(leaving, { signal = null, heavy = null, origin }) {
    const mapping = state.getDataMapping();
    const candidates = state.getMappingCandidates();
    if (mapping === null || candidates === null) return;
    const next = mappingWithout(mapping, candidates.defaults, leaving);
    // The values the proteins are shown in may be the ones of a matrix that leaves.
    const expression = leaving.layers.length === 0 ? undefined : state.valuesWithout(leaving.layers);
    if (next !== null) await state.applyDataMapping(next, { origin, heavy, expression, signal });
    // A mapping that keeps its genes takes no values with it.
    if (expression !== undefined) await state.setExpressionTransform(expression, { origin: 'session', heavy, signal });
  }

  /**
   * The state's set is `next` from now on, and the reader presents it
   * alone: what names an array that leaves is moved off it, then one mount,
   * then the page follows it. The mount failed, the set is as it was.
   *
   * @param {ComputedValue} next
   * @param {{signal?: AbortSignal|null, heavy?: Function|null, origin: string}} options
   */
  async function present(next, { signal = null, heavy = null, origin }) {
    const before = value;
    await withdraw(leavingOf(presented(mounted), presented(next)), { signal, heavy, origin });
    value = next;
    await shownAsOneChange(async () => {
      let applied;
      try {
        applied = await mountTo(next, { signal });
      } catch (error) {
        value = before;
        throw error;
      }
      await follow(applied, { signal, heavy });
    });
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
          const ends = await provided.make({
            id,
            method: known.method,
            recipe: known.recipe,
            asked: mountedResult?.asked ?? null,
            // What the state names of its values, and the code that made them: a making that gives others says so.
            elements: mountedResult?.elements ?? [],
            code: mountedResult?.code ?? '',
            // The numbered clusters it read, which it is made again with or not at all.
            clusters: mountedResult?.clusters ?? {},
            // The recipes of every result it may need first: the mounted ones, and those mounted no more.
            recipeOf: other => indexOf(mounted).byId.get(other)?.recipe ?? mounted.inputs[other]?.recipe ?? value.inputs[other]?.recipe ?? null,
          }, { heavy: heavy ?? heavyNow, confirmLink, confirmWhole });
          try {
            if (getAdapter() === at) await mountTo(mounted);
          } catch (error) {
            ends?.(error);
            throw error;
          }
          ends?.();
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
    /**
     * Every computed result that holds keys: those of the state's set, then
     * those runs under way will land. What a run's name is decided against
     * (`keys.js` `takenKeys`), and an array pushed.
     *
     * @returns {ReadonlyArray<KeyHolder>}
     */
    holders() {
      current();
      return [...value.results, ...[...expected].flat()];
    },
    /**
     * A run planned these results and will land them: their keys are held
     * until what this returns is called (the run landed or ended), so a run
     * planned meanwhile, waiting in the queue behind it, is named beside
     * them.
     *
     * @param {ReadonlyArray<KeyHolder>} results
     * @returns {() => void}
     */
    expect(results) {
      current();
      const held = [...results];
      expected.add(held);
      return () => { expected.delete(held); };
    },
    /** What the reader presents now (the state's set, and during a move what the state it left named). */
    mounted() {
      current();
      return mounted;
    },
    /**
     * Each mounted result as the reader found it at the last mount:
     * `{made, code, reason, bytes, noRoom, waits, againMs, digests}` (`noRoom`: held for
     * the visit only, the browser having no room to keep it; `waits`: held for the visit
     * until its storage answers; `againMs`: what
     * making it again takes once this opening ends, 0 where it lasts; `code`: the code behind the
     * values here, `data/kept/result-code.js`, which may be another than
     * the state names, null for one that is not made; `reason`: `never`, `evicted`,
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
      const result = at === null ? undefined : indexOf(mounted).byId.get(id);
      return result !== undefined && heldInFile(storedIn(at), result) !== undefined ? storedInFile(result.code) : null;
    },
    /**
     * Resolves once each result of the state's set was looked for here: a move that arrives names its results before its
     * mount has found their values, and until then `statusOf` says nothing of them. What an agent is told of a result, and
     * what it asks of one, waits for this. A mount that failed left the set as it was.
     *
     * @param {AbortSignal|null} [signal]
     */
    async looked(signal = null) {
      const unknown = () => { current(); return value.results.some(({ id }) => this.statusOf(id) === null); };
      for (let last = null; unknown() && turn !== last;) {
        last = turn;
        await (signal === null ? last : awaitWithSignal(last, signal));
      }
    },
    /** The results shown that go with the page until this browser's storage answers (`statusOf`'s `waits`). @returns {MountedResult[]} */
    waiting() {
      current();
      return value.results.filter(({ id }) => status.get(id)?.waits === true);
    },
    /** How long the results shown that go with this opening take to make again. */
    againMs() {
      current();
      return value.results.reduce((sum, { id }) => sum + (status.get(id)?.againMs ?? 0), 0);
    },
    /** The code behind the element `ref` (as the page names it; a matrix's `key` null) of the open file, as it is read now (`computed-value.js` `codeOfStored`). */
    codeInFile(ref) {
      const at = current();
      return at === null ? '' : codeOfStored(at, ref);
    },
    /** The mark of the open file's reading while parts of it are missing (`data/anndata/missing-parts.js`); null while none is known to be. */
    partsMissing: () => current()?.missingParts?.()?.mark ?? null,
    /**
     * What groups a mounted result by its input `role`, a field of the person's own, as the page has it now
     * (`own-groups.js`): the field, its codes at the result's cells and its categories' names, now and at the run; null
     * where nothing shown says the same of those cells, or no dataset is shown.
     *
     * @param {import('./computed-value.js').MountedResult} result
     * @param {string} role
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<import('./own-groups.js').OwnGroups|null>}
     */
    async ownGroups(result, role, { signal = null } = {}) {
      const reader = getAdapter();
      return reader === null ? null : ownGroupsNow({ state, adapter: reader }, result, role, signal);
    },
    /**
     * What the categories a mounted result read by its input `role` (`ran`, at its run) are called on the page now
     * (`own-groups.js` `categoriesNow`), by the same codes.
     *
     * @param {import('./computed-value.js').MountedResult} result
     * @param {string} role
     * @param {ReadonlyArray<string>} ran
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<ReadonlyArray<string>>}
     */
    async categoriesNow(result, role, ran, { signal = null } = {}) {
      const reader = getAdapter();
      return reader === null ? ran : categoriesNow({ state, adapter: reader }, result, role, ran, signal);
    },
    /**
     * The same categories with the color the view draws each in (`own-groups.js` `categoryKeyNow`).
     *
     * @param {import('./computed-value.js').MountedResult} result
     * @param {string} role
     * @param {ReadonlyArray<string>} ran
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<Array<{name: string, color: string}>>}
     */
    async categoryKeyNow(result, role, ran, { signal = null } = {}) {
      return categoryKeyNow({ state, adapter: getAdapter() }, result, role, ran, signal);
    },
    /** Be told after every mount. */
    subscribe(listener) {
      return listeners.add(listener);
    },
    /** Be told when a result shown no longer waits for this browser's storage (`waiting`): nothing else of it changed. */
    onLastingChange(listener) {
      return lastingListeners.add(listener);
    },
    /**
     * What the run provides, once: `make(result, {heavy})` stores the
     * result `result.id` in the dataset's computed store from its recipe
     * (`{id, method, recipe, asked, recipeOf}`; its inputs that are not
     * made first) and resolves when its record is kept, to what ends its
     * place in the queue once the page has its values (null: it had none);
     * it dispatches no action and records no step, and what stops it is its
     * own (the queue's). `lands(result, {show, signal, heavy, replaced, shownBefore})`
     * shows a landed result as its structures say (`shownBefore`: by the
     * key of each obs column it replaced, the colors each view showed its
     * categories in), and answers `{notes, shown, nextReads, column, offers?}`: why an
     * element asked to be shown is not, whether it was shown as asked, what the
     * next steps read now where the result takes the mapped one's place (a
     * correction for batches, a graph of two modalities), which column of
     * a table the view is colored by now, and how to see values it holds that
     * nothing shows yet.
     * `asks(missing)`: what a making a read asks for (`{id, slot, key}`)
     * asks before it opens a link and before a whole download
     * (`{confirmLink, confirmWhole}`, `make`'s), each under the signal the
     * making hands it (its own Stop's, not the read's: the read that
     * stops waiting leaves the making to whoever else waits).
     *
     * @param {{make?: Function|null, lands?: Function|null, asks?: Function|null}} run
     */
    provide({ make: maker = null, lands = null, asks = null }) {
      for (const each of [maker, lands, asks]) if (each !== null && typeof each !== 'function') throw new ContractError('computed-provides', 'What the run provides is a function, or null.');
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
     * The dataset shown was read again and what was made is not given back
     * by its domains (a saved state opened, which puts back only what
     * differs from what is shown): its fields, layouts and mapping are listed
     * anew and say nothing of what a computation made. What the reader still
     * presents is mounted again, so the page is told as after any mount.
     */
    async readAgain({ signal = null } = {}) {
      if (current() === null || mounted.results.length === 0) return;
      await shownAsOneChange(async () => follow(await mountTo(null, { signal }), { signal }));
    },
    /** The move is over: the reader presents the state's set alone (`present`: a second mount, when it presents more). */
    async settle({ signal = null } = {}) {
      if (current() === null) return;
      heavyNow = null;
      if (mounted === value || JSON.stringify(mountRequestsOf(presented(mounted))) === JSON.stringify(mountRequestsOf(presented(value)))) {
        mounted = value;
        return;
      }
      await present(value, { signal, origin: 'session' });
    },
    /**
     * Finished results join the state's set and are mounted, once; an
     * earlier result of the same method under one of their keys leaves
     * whole, and what named it moves off it (`present`). One of another
     * method, or one a run was asked to keep, stays: a key such a result
     * came back to since the landing one's name was decided (a history
     * move, while it was computed) refuses the landing. Callable from the
     * handler of any action that touches `computed`. Never computes: a result is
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
     * @returns {Promise<{results: Array<{result: string, replaced: string[]}>, notes: string[], shown: boolean, nextReads: string|null, column: {label: string, of: number}|null, offers?: string}>} Each
     *   result with the keys it took from another, why an element asked to be shown is not, whether it is shown,
     *   what the next steps read now where one of them is a correction, and which column of a table colors the view now
     *   (`landing.js` `lands`)
     */
    async land(prepared, { show = false, showResult = null, signal = null, heavy = null } = {}) {
      requireAdapter();
      const results = prepared?.results;
      if (!Array.isArray(results) || results.length === 0
        || results.some(result => typeof result?.id !== 'string' || !Array.isArray(result.elements) || result.elements.length === 0)) {
        throw new ContractError('computed-results-landing', 'Results land each with its id and the elements it presents.');
      }
      const shows = showResult ?? results[0].id;
      if (!results.some(result => result.id === shows)) throw new ContractError('computed-shown-not-landing', `The result shown, ${shows}, is none of those that land.`);
      const before = value;
      const held = indexOf(before).byKey;
      const landing = new Set(results.map(result => result.id));
      // A key another result holds (not one of these) is taken; a result landing again where it is takes none.
      const replacedBy = results.map(result => result.elements.map(pageKey).filter(at => held.has(at) && !landing.has(held.get(at).result.id)));
      const replaced = new Set(replacedBy.flat());
      for (const [at, result] of results.entries()) {
        const stays = replacedBy[at].map(key => held.get(key)).find(({ result: other }) => !givesWay(other.method, { method: result.method, keep: result.asked?.params?.if_exists === 'keep' }));
        if (stays === undefined) continue;
        const { slot, key } = presentedRef(stays.element);
        throw new ActionRefused(`${slot}['${key}'] is of ${resultMethodOf(stays.result.method).title} again, which came back while this was computed, and stays: nothing was added. Run it again: its result takes the next free name.`, { code: 'compute-key-taken' });
      }
      // The colors each view shows the categories of an obs column it replaces in, read while that column is listed: a
      // labeling that carries them may be refining the very column it replaces (`carried-colors.js`).
      const shownBefore = new Map(results.flatMap(result => result.elements).filter(element => element.slot === 'obs' && replaced.has(pageKey(element)))
        .map(element => presentedRef(element).key).map(key => [key, shownCategoryColors(state, { key })]));
      const columns = results.flatMap(result => result.elements.filter(({ slot }) => slot === 'obs').map(pageKey).filter(key => held.get(key)?.result.id !== result.id));
      await present(naming(results, columns).reduce((into, result) => withResult(into, result), leaving(before, columns)), { signal, heavy, origin: 'user' });
      const notes = [];
      let shown = false;
      let nextReads = null;
      let offers = {};
      let column = null;
      if (provided.lands !== null) {
        const colored = state.getActiveField();
        try {
          for (const [at, result] of results.entries()) {
            const asked = show && result.id === shows;
            const said = await provided.lands(indexOf(value).byId.get(result.id), { show: asked, signal, heavy, replaced: replacedBy[at], shownBefore });
            notes.push(...said.notes);
            nextReads = said.nextReads ?? nextReads;
            if (said.offers !== undefined) offers = { offers: said.offers };
            if (asked) ({ shown, column } = said);
          }
        } finally {
          if (state.getActiveField() !== colored) refreshView();
        }
      }
      return {
        results: results.map((result, at) => ({ result: result.id, replaced: replacedBy[at] })),
        notes,
        nextReads,
        column,
        shown: shown || results.some(showsEmbeddingOf),
        ...offers,
      };
    },
    /**
     * The results `ids` name leave the state's set and are mounted no more (`present`).
     *
     * @param {Iterable<string>} ids
     * @param {{signal?: AbortSignal|null, heavy?: Function|null}} [options]
     * @returns {Promise<{removed: string[]}>}
     */
    async remove(ids, { signal = null, heavy = null } = {}) {
      requireAdapter();
      const before = value;
      const gone = new Set(ids);
      const columns = before.results.filter(({ id }) => gone.has(id)).flatMap(({ elements }) => elements.filter(({ slot }) => slot === 'obs').map(pageKey));
      const next = withoutResults(leaving(before, columns), gone);
      if (next.results.length === before.results.length) return { removed: [] };
      await present(next, { signal, heavy, origin: 'user' });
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
      const leaving = { obs: [], obsm: [], obsp: [], var: [], layers: [] };
      const { byKey } = indexOf(mounted);
      for (const ref of snapshot.removed) {
        if (isGeneColumnSlot(ref.slot)) leaving.var.push({ slot: ref.slot, key: ref.key, modality: ref.modality ?? null });
        else if (ref.slot === 'layers') leaving.layers.push({ ...matrixNamed(ref), of: matrixMadeOf(byKey.get(pageKey(ref))?.element) });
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
      await shownAsOneChange(async () => follow(await run, { signal }));
    },
  });
}
