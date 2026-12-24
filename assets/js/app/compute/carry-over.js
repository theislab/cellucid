/**
 * @fileoverview Carry over: what was computed before a correction for
 * batches, computed again on what the correction made and written beside it.
 *
 * A correction (a result of the family `integration`, or a graph that joins
 * two modalities, which stands in for the neighbors of one) changes what the next
 * steps read and nothing that is there: the neighbors, the UMAP and the
 * clusters of the uncorrected cells stay, to be compared with, and are out
 * of date where they followed the data mapping. Carry over asks for each of
 * them once more: by the action that made it, with the options it had, the
 * corrected latent space or graph named in place of the one it read, each
 * result carried before it named in place of its original, under its old
 * name with the correction's (`leiden_harmony`). It is no action of its own:
 * what it dispatches is what a person could run from the forms, so a
 * history, a session and a replay hold ordinary steps.
 *
 * - **What is carried** (`carriedOver`), of what was computed here: all that
 *   read the latent space the correction started from (`correctionMade`),
 *   directly or through another result; and, while the data mapping names
 *   the correction, all that read another latent space or graph because
 *   they were left to Automatic, which is what the correction put out of
 *   date (one that read the graph the mapping names now, another
 *   correction's say, is not). The graph such a one read is made anew too:
 *   by its own method where it was computed here, else as neighbors of the
 *   size its record in the file says.
 * - **What is not**: what reads nothing the correction changes (the
 *   expression matrix is as it was; trends of genes along a pseudotime are
 *   carried, for the pseudotime), components of the matrix (what a
 *   correction starts from), another correction, an array a notebook
 *   pushed, neighbors a method made for its own use (it makes them again
 *   itself, on the corrected cells; clusters so made are carried, for they
 *   read the mapped graph), and what is there already
 *   (`equalOf`: the same method and options on the corrected input), also
 *   when a person computed it. Any neighbors of the corrected space stand in
 *   for a graph of the file, and any of several alike for one computed, so
 *   what was carried is there whichever of them it read: once all of it is,
 *   nothing is offered.
 * - **What keeps its meaning stays named as it was**: a category (a root's, a
 *   terminal state's, a restriction's, one the cells are chosen by) is a
 *   group of the old labeling, which is still there; category 3 of the new
 *   clusters is another group. What names clusters that others stand in place
 *   of already has nothing to stay named by: it is not carried.
 *
 * What is carried is known at once from the state (whether a control offers
 * it); the names are chosen against the file (`carryRequests`), which takes a
 * read. `createCarryOver` is the page's: what it offers, its plan with one
 * price, and its run.
 *
 * @module app/compute/carry-over
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { ELEMENT_SLOTS, ownRef, presentedRef } from '../../data/anndata/element-slots.js';
import { askedNow, clustersReplaced, comparedLatentKey } from './candidates.js';
import { indexOf } from './computed-value.js';
import { dispatchAsOne } from './landing.js';
import { SHOW_OPTION, inputOfRole, keysAt, outputsOf } from './methods/define-method.js';
import { PUSHED_METHOD, correctedOutput, isOwnResult, methodOf, replacesMapped, resultMethodOf } from './methods/index.js';
import { SEED_OPTION, neighborsNameOf } from './methods/shared.js';
import { STRUCTURES, namingElement } from './structures.js';
import { usualOf } from '../../utils/measured-times.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { upperFirst } from '../../utils/text-case.js';

/** @typedef {import('./computed-value.js').ComputedValue} ComputedValue */
/** @typedef {import('./computed-value.js').MountedResult} MountedResult */

/** The kinds of input whose option names categories of a field, or fields to group cells by: they mean what they meant, and stay. */
const KEEPS_ITS_FIELD = Object.freeze(['cell', 'categories', 'labelings']);

/** The options that say which cells, under which name and how a result lands, not what is computed. */
const HOW_IT_LANDS = Object.freeze(['cells', 'key_added', 'if_exists', 'show']);

/** What a graph of the file that Automatic read is made by on the corrected cells. */
const NEIGHBORS = methodOf('neighbors');

/** The role of a neighbors result's graph, whose key names the result to a method that reads one. */
const GRAPH_ROLE = 'connectivities';

/** The slot of the element the next steps read of a correction, by its kind. */
const LANDS_IN = Object.freeze({ latent: 'obsm', graph: 'obsp' });

/** The option of neighbors a graph of the file says it was made with. */
const NEIGHBORS_COUNT = 'n_neighbors';

/** The usual name of a neighbors result, whose graph's key says none (`obsp['connectivities']`). */
const USUAL_NEIGHBORS = keysAt(NEIGHBORS, { params: NEIGHBORS.options.defaults() }).name;

/**
 * What a correction made and what it stands in for.
 *
 * @typedef {Object} Correction
 * @property {MountedResult} result
 * @property {'latent'|'graph'} kind - What the next steps read of it
 * @property {string} to - Its key, as the page names it (`X_pca_harmony`)
 * @property {string|null} from - The latent space it corrected (`X_pca`); of one that read the matrix, the one it
 *   stands in for (`comparedLatentKey`); null where there is none
 * @property {string} suffix - What a carried result's name takes (`harmony`)
 * @property {boolean} mapped - Whether the data mapping names it: the next steps read it
 * @property {string|null} modality
 */

/**
 * A result carried over, or one that is there already and stands for it.
 *
 * @typedef {Object} Carried
 * @property {string} id - Of the result it is computed again of; of a graph the file stores, its key
 * @property {Object} method
 * @property {{result: MountedResult|null, recipe: any}|null} was - What was computed; `result` null where another result
 *   took its place since (what read it still names its recipe); null for a graph the file stores
 * @property {Take[]} takes - Its inputs that read something else now
 * @property {string|null} graph - The file's graph it stands in for, by its obsp key
 * @property {any} cells - The cells it is computed on, as its action takes them
 * @property {MountedResult[]} alike - The results that are it already: what read any of them read it
 * @property {MountedResult|null} done - The one of them what is carried reads; null: it is computed
 */

/** @typedef {{role: string, option: string|null, by: 'correction'}|{role: string, option: string|null, by: 'own'}|{role: string, option: string|null, by: 'carried', of: Carried, key: string|null}} Take */

/**
 * What the name of a corrected latent space adds to the name of what it
 * corrected: `harmony` for `X_pca_harmony` of `X_pca`, and `combat` for
 * `X_pca_combat` of `pca_2`, whose number says only that a file holds the
 * name already. The whole name, without its `X_`, where it adds to neither.
 *
 * @param {string} key - The corrected one's
 * @param {string|null} from - The other's
 * @returns {string}
 */
function addedName(key, from) {
  const name = key.replace(/^X_/, '');
  const before = from?.replace(/^X_/, '') ?? null;
  const start = before === null ? undefined : [before, before.replace(/_\d+$/, '')].find(each => name.startsWith(`${each}_`));
  return start === undefined ? name : name.slice(start.length + 1);
}

/**
 * What the correction `result` made and stands in for; null for a result that corrects nothing.
 *
 * @param {any} state - The page's state
 * @param {ComputedValue} value - The `computed` value shown
 * @param {MountedResult|undefined} result
 * @returns {Correction|null}
 */
function correctionMade(state, value, result) {
  const element = result?.elements.find(each => replacesMapped(result, each));
  if (result === undefined || element === undefined) return null;
  const method = methodOf(result.method);
  const kind = /** @type {'latent'|'graph'} */ (STRUCTURES[element.structure].lands);
  const { key: to } = presentedRef(element);
  const modality = element.modality ?? null;
  const read = result.recipe.inputs.find(({ role }) => inputOfRole(method, role)?.kind === 'latent')?.key ?? null;
  const from = read ?? (kind === 'latent' ? comparedLatentKey(state, to, value) : null);
  const suffix = kind === 'graph' ? neighborsNameOf(element.key) ?? element.key
    : addedName(element.key, modality !== null && from?.startsWith(`${modality}:`) ? from.slice(modality.length + 1) : from);
  const mapping = state.getDataMapping() ?? {};
  return { result, kind, to, from, suffix: suffix === '' ? result.method : suffix, mapped: mapping[kind === 'latent' ? 'latent' : 'knn'] === to, modality };
}

/** The options a recipe records, as its run resolved them, and its seed. What else it holds follows from them and from what it read. */
function recordedOptions(method, recipe) {
  const { keys } = method.options;
  const recorded = Object.fromEntries(Object.entries(recipe.params).filter(([key]) => keys.includes(key)));
  return keys.includes(SEED_OPTION.key) && recipe.seed !== null ? { ...recorded, [SEED_OPTION.key]: recipe.seed } : recorded;
}

/** `params` with each option they hide at its default: it says nothing (the latent space of neighbors, once a graph is named). */
function saidOptions({ options }, params) {
  return Object.fromEntries(options.keys.map(key => [key, options.isVisible(key, params) ? params[key] : options.defaultOf(key)]));
}

/** Whether a method makes components of the expression matrix, which is what a correction starts from. */
const makesComponents = method => method.inputs.some(input => input.kind === 'expression') && method.outputs.some(output => output.structure === 'obsm.latent');

/**
 * What the correction `result` carries over: each result to compute again,
 * in an order in which each reads only what is before it. Empty for a result
 * that corrects nothing, and when all of it is there already; `there`: the
 * results that are one of them already, which nothing else may replace.
 *
 * @param {any} state - The page's state
 * @param {ComputedValue} value - The `computed` value shown
 * @param {MountedResult|undefined} result
 * @returns {{carried: Carried[], there: Set<string>}}
 */
function carriedOver(state, value, result) {
  const correction = correctionMade(state, value, result);
  if (correction === null) return { carried: [], there: new Set() };
  const { byId } = indexOf(value);
  /** A result by its id: mounted, or, replaced since, by the recipe what read it keeps. */
  const known = id => byId.get(id) ?? value.inputs[id] ?? null;
  /** The id of the result an input read, or null for one the file or the person holds. */
  const makerOf = input => (typeof input?.from?.result === 'string' ? input.from.result : null);

  /** Whether an input is, directly or through what made it, of this correction. */
  const ofCorrection = input => {
    const id = makerOf(input);
    if (id === correction.result.id) return true;
    const maker = id === null ? null : known(id);
    return maker !== null && maker.recipe.inputs.some(ofCorrection);
  };

  /** The neighbors of the corrected space that are there. */
  const correctedNeighbors = value.results.filter(each => each.method === NEIGHBORS.id && !isOwnResult(each) && each.recipe.inputs.some(read => makerOf(read) === correction.result.id));

  /** Results that must be made anew because one left to Automatic read them, though they named what they read. */
  const required = new Set();
  /** @type {Map<string, Carried|null>} */
  let visited;
  /** @type {Carried[]} */
  let order;

  /** The neighbors that stand in for a graph of the file, which is of every cell (or for one no method here makes anew), on the corrected cells. */
  function neighborsInPlaceOf(input) {
    const { key } = presentedRef({ slot: 'obsp', key: input.key, modality: input.modality ?? null });
    if (!visited.has(key)) {
      // Of those of every cell corrected, the mapped ones serve first.
      const { knn } = state.getDataMapping() ?? {};
      const whole = correctedNeighbors.filter(({ recipe }) => [null, correction.result.recipe.scope.cells].includes(recipe.scope.cells));
      const mapped = whole.find(each => presentedRef(each.elements.find(element => element.key === each.recipe.keys[GRAPH_ROLE])).key === knn);
      const rep = NEIGHBORS.inputs.find(each => each.kind === 'latent');
      const carried = { id: key, method: NEIGHBORS, was: null, takes: [{ role: rep.role, option: rep.option, by: /** @type {const} */ ('correction') }], graph: key, cells: 'all', alike: correctedNeighbors, done: mapped ?? whole.at(-1) ?? null };
      visited.set(key, carried);
      order.push(carried);
    }
    return visited.get(key);
  }

  /** What an input of `method` reads in place of what it read, or null where it reads the same. */
  function takeOf(method, asked, input, { all, cells }) {
    const declared = inputOfRole(method, input.role);
    if (declared === undefined || declared.source === 'reference') return null;
    const option = declared.option ?? null;
    const automatic = correction.mapped && option !== null && asked !== null && (asked[option] ?? null) === null;
    const at = { role: input.role, option };
    if (declared.kind === 'latent') {
      // The latent space a graph was made from follows the graph.
      if (option === null || declared.against !== null || correction.kind !== 'latent' || input.key === null || ofCorrection(input)) return null;
      return all || automatic || input.key === correction.from ? { ...at, by: 'correction' } : null;
    }
    if (declared.kind === 'graph') {
      if (input.key === null || ofCorrection(input)) return null;
      const outOfDate = automatic && presentedRef({ slot: 'obsp', key: input.key, modality: input.modality ?? null }).key !== (state.getDataMapping() ?? {}).knn;
      const id = makerOf(input);
      const read = (id === null ? null : known(id))?.recipe.inputs.find(({ role }) => inputOfRole(NEIGHBORS, role)?.kind === 'latent') ?? null;
      if (declared.makes?.sets !== undefined && asked !== null && asked[option] === null) {
        // Neighbors made for its own use: made again by it, in the latent space its own option names, else the mapped one.
        const named = declared.makes.pass.find(pass => method.options.keys.includes(pass) && method.options.entry(pass).kind === 'latent') ?? null;
        const follows = correction.mapped && (named === null || asked[named] === null);
        return correction.kind === 'latent' && read !== null && (follows || (named !== null && read.key === correction.from)) ? { role: input.role, option: named, by: 'own' } : null;
      }
      if (correction.kind === 'graph') return outOfDate || (read !== null && read.key === correction.from) ? { ...at, by: 'correction' } : null;
      const makes = id !== null && isMadeAnew(known(id));
      if (makes && outOfDate) required.add(id);
      const of = makes ? carriedOf(id, cells) : outOfDate ? neighborsInPlaceOf(input) : null;
      return of === null ? null : { ...at, by: 'carried', of, key: null };
    }
    if (option === null || KEEPS_ITS_FIELD.includes(declared.kind)) return null;
    const id = makerOf(input);
    const of = id === null ? null : carriedOf(id, cells);
    return of === null ? null : { ...at, by: 'carried', of, key: input.key };
  }

  /** Whether a result can be computed again on the corrected cells by its own method. */
  function isMadeAnew(entry) {
    if (entry === null) return false;
    const method = resultMethodOf(entry.method);
    return method !== PUSHED_METHOD && correctedOutput(method) === null && !makesComponents(method);
  }

  /** The result `id` as it is carried over; null when it reads nothing the correction changes. One replaced since says no longer which cells it was asked on: every cell where it was of all, else those of what read it (`readOn`). */
  function carriedOf(id, readOn = 'all') {
    if (visited.has(id)) return visited.get(id);
    visited.set(id, null);
    const entry = known(id);
    if (!isMadeAnew(entry)) return null;
    const mounted = byId.get(id) ?? null;
    if (mounted !== null && ((mounted.method === NEIGHBORS.id && isOwnResult(mounted)) || clustersReplaced(state, mounted).length > 0)) return null;
    const method = methodOf(entry.method);
    const asked = mounted === null ? null : askedNow(state, mounted);
    const cells = asked?.cells ?? (entry.recipe.scope.cells === null ? 'all' : readOn);
    const takes = entry.recipe.inputs.map(input => takeOf(method, asked, input, { all: required.has(id), cells })).filter(take => take !== null);
    if (takes.length === 0) return null;
    const carried = { id, method, was: { result: mounted, recipe: entry.recipe }, takes, graph: null, cells, alike: /** @type {MountedResult[]} */ ([]), done: null };
    carried.alike = value.results.filter(each => equalOf(carried, each));
    carried.done = carried.alike[0] ?? null;
    visited.set(id, carried);
    order.push(carried);
    return carried;
  }

  /** Whether the mounted result `other` is what `carried` would be: its method, options and cells, on what it takes. */
  function equalOf(carried, other) {
    const { method, takes, was } = carried;
    if (other.method !== method.id || other.id === carried.id || JSON.stringify(other.recipe.scope) !== JSON.stringify(was.recipe.scope)) return false;
    const free = new Set([...HOW_IT_LANDS, ...takes.map(take => take.option)]);
    for (const input of was.recipe.inputs) {
      const declared = inputOfRole(method, input.role);
      const read = other.recipe.inputs.find(each => each.role === input.role);
      if (declared?.against !== null && declared?.against !== undefined) {
        free.add(declared.option);
        continue;
      }
      if (declared?.kind === 'latent' && (declared.option ?? null) === null) continue;
      const take = takes.find(each => each.role === input.role) ?? null;
      const id = makerOf(read);
      // How the neighbors it reads were made is said by them, but for those made for its own use.
      if (take?.by !== 'own') for (const passed of declared?.makes?.pass ?? []) free.add(passed);
      if (take === null ? JSON.stringify(read) !== JSON.stringify(input)
        : take.by === 'correction' ? id !== correction.result.id
          : take.by === 'carried' ? !take.of.alike.some(each => each.id === id)
            : id === null || !(known(id)?.recipe.inputs.some(each => makerOf(each) === correction.result.id) ?? false)) return false;
    }
    // By what was asked and how it resolved, never by what follows from the input: a corrected space may have fewer columns.
    const asked = (result, recipe) => ({ ...method.options.defaults(), ...(result === null ? {} : askedNow(state, result)), ...recordedOptions(method, recipe) });
    const there = asked(other, other.recipe);
    const wanted = Object.fromEntries(Object.entries(asked(was.result, was.recipe)).map(([key, held]) => [key, free.has(key) ? there[key] : held]));
    return JSON.stringify(saidOptions(method, wanted)) === JSON.stringify(saidOptions(method, there));
  }

  for (let before = -1; before !== required.size;) {
    before = required.size;
    visited = new Map();
    order = [];
    for (const each of value.results) carriedOf(each.id);
  }
  // What is no result here itself (a graph of the file, one replaced since) is made only for what reads it.
  const needed = new Set();
  for (const each of [...order].reverse()) {
    if (each.done !== null || (!needed.has(each) && (each.was?.result ?? null) === null)) continue;
    needed.add(each);
    for (const take of each.takes) if (take.by === 'carried') needed.add(take.of);
  }
  return {
    carried: order.filter(each => each.done === null && needed.has(each)),
    there: new Set(order.flatMap(each => (each.graph === null ? each.alike : each.done ?? [])).map(({ id }) => id)),
  };
}

/**
 * One action that carries a result over.
 *
 * @typedef {Object} CarryRequest
 * @property {string} type - `compute.<method>`
 * @property {Record<string, any>} params
 * @property {string} was - What it is computed again of, as a person knows it (`X_umap`, `neighbors`)
 * @property {string} name - What it will be called (`X_umap_harmony`)
 * @property {string[]} replaces - The results under that name now, whose place it takes
 * @property {{params: Record<string, any>, own: boolean}|null} like - The same run on what is there now, which is
 *   what it is priced by: a result carried before it is not there yet, and its original is as large. `own`: it makes
 *   neighbors of its own, which are its price too. Null where an original left
 */

/** A result by the name a person knows it by: a neighbors result's own, else the key of the element it is named by. */
function nameOfKeys(method, params, keys) {
  const element = namingElement(outputsOf(method, params).filter(output => Object.hasOwn(keys, output.role)));
  const key = keys[element.role];
  return element.slot === 'obsp' ? neighborsNameOf(key) ?? USUAL_NEIGHBORS : key;
}

/** What the option of an input of `kind` holds to name what a result wrote (its method, its options, its keys): `key`, what of it was read. */
function namedBy(kind, { method, params, keys }, { key, was }, modality) {
  const pageName = (slot, own) => presentedRef({ slot, key: own, modality: ELEMENT_SLOTS[slot].modality ? modality : null }).key;
  const outputs = outputsOf(method, params).filter(output => Object.hasOwn(keys, output.role));
  if (kind === 'graph') return pageName('obsp', keys[GRAPH_ROLE]);
  if (kind === 'result') {
    const element = namingElement(outputs);
    return `${element.slot}/${pageName(element.slot, keys[element.role])}`;
  }
  // A column or an array by its key: that of the output that wrote the one read.
  const output = outputs.find(each => was[each.role] === key);
  return pageName(output.slot, keys[output.role]);
}

/**
 * The actions that compute what is carried again, in order, each under its
 * name and naming what those before it make.
 *
 * A name is the old one with the correction's (`leiden_harmony`,
 * `X_diffmap_harmony`), or the method's usual one where that says already
 * what it is of (`leiden_harmony_purity`), numbered past what is held: by
 * the file, and by any result but one of an earlier run of this correction
 * that is none of what is carried (`givesWay`), so the old ones stay whatever
 * they are called, and so does what was carried before a stop.
 *
 * @param {{state: any, value: ComputedValue, correction: Correction, carried: Carried[], there: Set<string>,
 *   keysFree: (method: Object, params: Object, options: {modality: string|null, planned: Array<Object>}) => Promise<ReturnType<typeof import('./keys.js').decideKeys>>,
 *   neighborsOf: (graph: string) => Promise<number|null>}} owners - `keysFree`: what a run would write its result
 *   under, against the file, what is mounted and `planned`; `neighborsOf`: the neighbors a graph of the file was made
 *   with, as its record says them
 * @returns {Promise<CarryRequest[]>}
 */
async function carryRequests({ state, value, correction, carried, there: standing, keysFree, neighborsOf }) {
  const { byId } = indexOf(value);
  const { modality, suffix, to } = correction;
  const originals = new Set(carried.map(each => each.id));
  /** Whether a result reads, directly or through another, what stands under the correction's name or stood there before. */
  const readsCorrected = ({ method, recipe }) => recipe.inputs.some(input => {
    const kind = inputOfRole(resultMethodOf(method), input.role)?.kind;
    if (kind === correction.kind && input.key !== null && presentedRef({ slot: LANDS_IN[kind], key: input.key, modality: input.modality ?? null }).key === to) return true;
    const maker = typeof input.from?.result === 'string' ? byId.get(input.from.result) ?? value.inputs[input.from.result] : undefined;
    return maker !== undefined && readsCorrected(maker);
  });
  /** Whether the result `id` gives its name to one carried: computed on this correction as it was before, neither carried itself nor one that was. */
  const givesWay = id => !originals.has(id) && !standing.has(id) && byId.has(id) && readsCorrected(byId.get(id));
  /** What each one carried is written as. @type {Map<Carried, {method: Object, params: Object, keys: Record<string, string>}>} */
  const written = new Map();
  const planned = [];
  const requests = [];
  for (const each of carried) {
    const { method, was } = each;
    const { options } = method;
    const recorded = was === null ? {} : recordedOptions(method, was.recipe);
    const params = { ...options.defaults(), ...(was === null || was.result === null ? recorded : askedNow(state, was.result)), cells: each.cells, if_exists: 'replace', ...(options.keys.includes(SHOW_OPTION) ? { [SHOW_OPTION]: false } : {}) };
    if (was === null) {
      const count = await neighborsOf(/** @type {string} */ (each.graph));
      if (count !== null) params[NEIGHBORS_COUNT] = count;
    }
    const like = { ...params };
    let there = true;
    for (const take of each.takes) {
      if (take.option === null) continue;
      if (take.by !== 'carried') {
        params[take.option] = to;
        like[take.option] = to;
        continue;
      }
      const { of } = take;
      const { kind } = inputOfRole(method, take.role);
      const read = { key: take.key, was: of.was?.recipe.keys ?? {} };
      params[take.option] = namedBy(kind, of.done === null ? written.get(of) : { method: of.method, params: of.done.recipe.params, keys: of.done.recipe.keys }, read, modality);
      there &&= of.graph !== null || of.was.result !== null;
      if (there) like[take.option] = of.graph ?? namedBy(kind, { method: of.method, params: of.was.recipe.params, keys: of.was.recipe.keys }, read, modality);
    }
    Object.assign(params, saidOptions(method, params));

    const taken = new Set(each.takes.map(take => take.option));
    // What names a result is what its run resolved (a layout's dimensions, the lineages trends are written for: the
    // categories they are named by stay), but for what it reads anew.
    const ran = was?.recipe.params ?? {};
    const resolved = { ...params, ...Object.fromEntries(Object.entries(ran).filter(([key]) => !taken.has(key))) };
    const given = was === null ? neighborsNameOf(ownRef({ slot: 'obsp', key: each.graph }, modality === null ? null : [modality]).key) ?? USUAL_NEIGHBORS : params.key_added ?? null;
    // The usual name of a result says what it is of where it is another one than its original's.
    const usualName = read => keysAt(method, { params: { ...read, key_added: null } }).name;
    const usual = given === null && usualName(resolved) !== usualName({ ...resolved, ...ran });
    // A set of fixed keys takes a given name as the suffix of each (`X_diffmap_harmony`).
    const own = given ?? usualName(resolved);
    const base = usual ? own : own === null ? suffix : `${own}_${suffix}`;
    let decided = null;
    for (let number = 1; decided === null; number++) {
      params.key_added = number > 1 ? `${base}_${number}` : usual ? null : base;
      const answer = await keysFree(method, { ...resolved, key_added: params.key_added }, { modality, planned });
      // Accepted under the name asked for alone: the request says the name, so its run finds the same.
      if ('name' in answer) decided = answer.beside === null && answer.replaces.every(({ result }) => givesWay(result)) ? answer : null;
      else if (answer.reason !== 'held') throw new ActionRefused(answer.refusal, { code: 'compute-key-taken' });
    }
    written.set(each, { method, params: resolved, keys: decided.keys });
    planned.push({ id: `carried ${planned.length}`, method, outputs: outputsOf(method, resolved), keys: decided.keys, modality });
    requests.push({
      type: method.action,
      params,
      was: was === null ? given : nameOfKeys(method, was.recipe.params, was.recipe.keys),
      name: nameOfKeys(method, resolved, decided.keys),
      replaces: [...new Set(decided.replaces.map(({ result }) => result))].map(id => byId.get(id)).filter(result => result !== undefined)
        .map(result => nameOfKeys(resultMethodOf(result.method), result.recipe.params, result.recipe.keys)),
      // Under a name of its own: under the original's it would be the original, computed already.
      like: there ? { params: { ...like, key_added: base }, own: each.takes.some(take => take.by === 'own') } : null,
    });
  }
  return requests;
}

/**
 * Carry over as a page offers and runs it.
 *
 * @typedef {Object} CarryPlan
 * @property {string} title - The correction's method, as a person knows it ("Harmony")
 * @property {string} to - What it made (`X_pca_harmony`)
 * @property {CarryRequest[]} requests
 * @property {'under way'|'removed'|'carried'|null} nothing - Why there are none: one is being carried over now, the
 *   correction is no longer there, or all of it is there; null where there are some
 * @property {{ms: number|null, upTo: boolean, usualMs: number|null, atLeast: boolean}} time - Of all of them (`price-said.js` `timeSaid`)
 *
 * @param {{state: any, computed: {value: () => ComputedValue}, resolver: Pick<ReturnType<typeof import('./resolve.js').createResolver>, 'keysFree'|'neighborsOf'>,
 *   priceRun: (type: string, params: object, options: {signal?: AbortSignal|null, asIs: boolean}) => Promise<import('./price.js').RunPrice>,
 *   getHistory: () => (object|null)}} owners
 */
export function createCarryOver({ state, computed, resolver, priceRun, getHistory }) {
  const listeners = createListenerSet('what a correction carries over');
  let underWay = false;

  /** The correction `id`; null where there is none. */
  const correctionOf = id => correctionMade(state, computed.value(), indexOf(computed.value()).byId.get(id));

  /** The corrections the data mapping names, a latent space's and a graph's, the last computed first. */
  const mappedCorrections = () => [...computed.value().results].reverse().map(result => correctionMade(state, computed.value(), result)).filter(correction => correction?.mapped);

  return Object.freeze({
    /**
     * What Carry over would compute again now, or null: for nothing left to
     * carry, and while one is under way.
     *
     * @param {string|null} [id] - The correction; null: of those the data mapping names, the last one computed that
     *   leaves anything to carry
     * @returns {{id: string, title: string, to: string, ids: string[]}|null} `ids`: of the results carried (a graph the
     *   file stores by its key)
     */
    offered(id = null) {
      if (underWay) return null;
      for (const correction of id === null ? mappedCorrections() : [correctionOf(id)]) {
        const carried = correction === null ? [] : carriedOver(state, computed.value(), correction.result).carried;
        if (carried.length > 0) return { id: correction.result.id, title: upperFirst(methodOf(correction.result.method).title), to: correction.to, ids: carried.map(each => each.id) };
      }
      return null;
    },
    /**
     * The actions, named, with one price.
     *
     * @param {string} id - The correction
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<CarryPlan>}
     */
    async plan(id, { signal = null } = {}) {
      const correction = correctionOf(id);
      const value = computed.value();
      const busy = underWay;
      const requests = correction === null || busy ? [] : await carryRequests({
        state, value, correction, ...carriedOver(state, value, correction.result),
        keysFree: (method, params, options) => resolver.keysFree(method, params, { ...options, signal }),
        neighborsOf: graph => resolver.neighborsOf(graph, { signal }),
      });
      /** What each step to compute again takes (`price.js` `RunPrice`'s steps). */
      const times = [];
      for (const { type, like } of requests) {
        const steps = like === null ? null : await priceRun(type, like.params, { signal, asIs: true }).then(price => price.steps, error => {
          // Refused as it stands on what is there now (its original's field is gone): its run says why.
          if (error instanceof ActionRefused) return null;
          throw error;
        });
        times.push(...(steps?.filter(({ why }) => why === 'asked' || like?.own === true) ?? [{ ms: null, upTo: false, usualMs: null, atLeast: false }]));
      }
      const time = {
        ms: times.some(({ ms }) => ms === null) ? null : times.reduce((sum, { ms }) => sum + ms, 0),
        upTo: times.some(({ upTo }) => upTo), usualMs: usualOf(times), atLeast: times.some(({ atLeast }) => atLeast),
      };
      return { title: correction === null ? '' : upperFirst(methodOf(correction.result.method).title), to: correction?.to ?? '', requests, nothing: requests.length > 0 ? null : busy ? 'under way' : correction === null ? 'removed' : 'carried', time };
    },
    /**
     * Compute a plan's results one after another, as one group of the
     * history (`landing.js` `dispatchAsOne`): one refused, failed or
     * canceled stops the rest, as another dataset opened does. What landed
     * stays, and what is left is offered again.
     *
     * @param {CarryPlan} plan
     * @param {(type: string, params: object) => Promise<{outcome?: any, step: {id: string}|null}|null>} dispatch - Null for a refusal the caller has said
     * @returns {Promise<string[]>} The ids of the results made
     */
    async run(plan, dispatch) {
      const history = getHistory();
      underWay = true;
      listeners.notify();
      try {
        const done = await dispatchAsOne(plan.requests, {
          name: `Carry over to ${plan.title}`, history,
          dispatch: async (type, params) => (getHistory() === history ? dispatch(type, params) : null),
        });
        return done.map(({ outcome }) => outcome.result);
      } finally {
        underWay = false;
        listeners.notify();
      }
    },
    /** Be told when one starts and ends. */
    subscribe(listener) {
      return listeners.add(listener);
    },
  });
}
