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
 * of a graph.
 *
 * **Cells** (`cells`, the option every method has): every open cell, the
 * cells the view in focus shows, a highlight page, or categories of a
 * field, as ascending original positions (`data/cell-identity.js`); null
 * when they are every cell of the file.
 *
 * **Inputs.** An input named by an option is that array; left to automatic
 * (null) it is the one the data mapping names, and for a latent space with
 * none mapped the best one by its name (`utils/field-roles.js`). A graph
 * the dataset lacks, or one a computation made that is out of date, is made
 * first by the method the input names (`makes`). An input that follows
 * another (the latent space a graph was made from) is read from where that
 * one says: the graph's own recipe, else the neighbors record the file
 * stores beside it (`uns`), else as a latent space left to automatic.
 *
 * **A result made again from its recipe** (`recipePlans`) reads the same
 * arrays by the keys its recipe names; a result it was computed from that
 * is mounted no more is computed first, in the same run.
 *
 * @module app/compute/resolve
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { resolveCategory, resolveLoadedField } from '../actions/targets/fields.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { resolvePage } from '../actions/targets/pages.js';
import { cellSetDigest } from '../../data/cell-identity.js';
import { latentCandidateReason, obsmWidth } from '../../data/data-mapping-candidates.js';
import { automaticGraphKey, automaticLatentKey, latentCandidates } from './candidates.js';
import { upperFirst } from '../../utils/text-case.js';
import { indexOf } from './computed-value.js';
import { decideKeys } from './keys.js';
import { INPUT_KIND_WORDS } from './methods/define-method.js';
import { PUSHED_METHOD, methodOf } from './methods/index.js';
import { neighborsNameOf } from './methods/shared.js';
import { recipeId, recipeOf } from './recipe.js';
import { STATES } from './results.js';

/** scanpy's names of a neighbors result that was given none: its record, and its connectivities. */
const USUAL_NEIGHBORS = Object.freeze({ record: 'neighbors', connectivities: 'connectivities' });
/** The latent space scanpy computes neighbors in when told none. */
const USUAL_LATENT = 'X_pca';

/** The bytes of one element of an array handed to a kernel (float32 values, int32 indices). */
const ELEMENT_BYTES = 4;

/**
 * @typedef {Object} MethodPlan - One method of a run, resolved
 * @property {Object} method - `methods/index.js`
 * @property {Object|null} params - Its options, every one (null for a result made again from its recipe)
 * @property {'asked'|'needs'|'out of date'} why
 * @property {{digest: string|null, n: number}} scope
 * @property {string[]} reads - The state domains the plan read (a step records them)
 * @property {string[]} followed - The data mapping's roles an input was left to
 * @property {Record<string, {slot: string, key: string, modality: null, from: {file: string}|{result: string}, columns: [number, number]|null}>} inputs
 * @property {Record<string, {method: number, output: string}>} feeds - The inputs an earlier plan of the run makes
 * @property {Object} shape - What the kernel reads of the data's size
 * @property {Object} resolved - The kernel's `resolve`
 * @property {string} name
 * @property {Record<string, string>} keys
 * @property {Array<{slot: string, key: string, result: string}>} replaces
 * @property {Object} recipe
 * @property {string} id
 * @property {boolean} reuse - Its result is mounted and its values are here: it computes nothing
 * @property {boolean} [kept] - In a plan made for a price: its result is kept in this browser and not mounted, so its
 *   turn finds it and computes nothing
 * @property {number} readBytes - The bytes of the arrays it is handed from the dataset
 * @property {number} checkBytes - What the reader holds while it hands a graph over
 */

const refuse = (words, code = 'refused', missing = null) => new ActionRefused(words, { code, missing });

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

  /** The open cells a `cells` value names, as subset positions (ascending), and the domains that say them; null: every open cell. */
  async function positionsOf(cells, signal) {
    const count = state.pointCount;
    const where = mask => {
      let n = 0;
      for (let i = 0; i < count; i++) if (mask[i] !== 0) n++;
      const out = new Uint32Array(n);
      for (let i = 0, at = 0; i < count; i++) if (mask[i] !== 0) out[at++] = i;
      return out;
    };
    if (cells === 'all') return { positions: null, reads: [] };
    if (cells === 'visible') {
      const visibility = state.categoryTransparency;
      if (!(visibility instanceof Uint8Array) || visibility.length !== count) throw refuse('The view in focus does not say which cells it shows yet.', 'unavailable');
      return { positions: where(visibility), reads: ['filters', 'visibility', 'views'] };
    }
    if (typeof cells === 'string') {
      const page = resolvePage(state, cells.slice('page:'.length));
      const mask = new Uint8Array(count);
      for (const group of page.highlightedGroups) {
        if (group.enabled === false || group.cellIndices === null || group.cellIndices === undefined) continue;
        for (const index of group.cellIndices) mask[index] = 1;
      }
      return { positions: where(mask), reads: ['highlights'] };
    }
    const { field } = await resolveLoadedField(state, { source: 'obs', key: cells.field }, { kind: 'category', signal });
    const wanted = new Set(cells.categories.map(label => resolveCategory(field, label)));
    const mask = new Uint8Array(count);
    const codes = field.codes;
    for (let i = 0; i < count; i++) if (wanted.has(codes[i])) mask[i] = 1;
    return { positions: where(mask), reads: ['field-overlays'] };
  }

  /**
   * The scope a `cells` value names: told to the reader, which answers its
   * digest and hands its cells to the computed store for the run (kept
   * there until the run has its result, or `run.js` says it ended without
   * one: `takeToldScopes`). `pricing`: nothing is told (a price is asked on
   * every change of a form): the digest is worked out here, the same one.
   */
  async function scopeOf(cells, signal, pricing) {
    const adapter = requireAdapter();
    const identity = state.cellIdentity;
    const { positions, reads } = await positionsOf(cells, signal);
    let originals;
    if (positions === null) {
      // Every open cell, by ascending original position: what `kept` is (null: every cell of the file).
      originals = identity.kept;
    } else {
      if (positions.length === 0) throw refuse('No cell is in scope: there is nothing to compute on.', 'no-cells');
      originals = identity.toOriginal(positions).slice().sort();
    }
    if (!pricing) {
      const scope = await adapter.defineScope(originals);
      if (scope.digest !== null) toldScopes.push(scope.digest);
      return { ...scope, reads, told: true };
    }
    const every = originals === null || originals.length === identity.nOriginal;
    return { digest: every ? null : cellSetDigest(identity.nOriginal, originals), n: every ? identity.nOriginal : originals.length, reads, told: every };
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

  /** Where the array under `slot/key` is from: a mounted result, or the file. */
  function arrayFrom(slot, key) {
    const held = indexOf(computed.value()).byKey.get(`${slot}/${key}`);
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

  /** The latent space a method reads when it is told none: the mapped one, else the best by its name; null when there is none. */
  function automaticLatent() {
    const key = automaticLatentKey(state);
    return key === null ? null : latentNamed(key);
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
    const scope = await scopeOf(params.cells, signal, pricing);
    const value = computed.value();
    const reads = new Set(['cells', ...scope.reads]);
    const followed = new Set();
    /** @type {MethodPlan['inputs']} */
    const inputs = {};
    /** @type {MethodPlan['feeds']} */
    const feeds = {};
    const shape = { cells: scope.n };
    let readBytes = 0;
    let checkBytes = 0;

    const taken = (role, slot, key, columns = null) => {
      inputs[role] = { slot, key, modality: null, from: arrayFrom(slot, key), columns };
      if ('result' in inputs[role].from) reads.add('computed');
    };
    const fedBy = (role, slot, index, output) => {
      const maker = plans[index];
      inputs[role] = { slot, key: maker.keys[output], modality: null, from: { result: maker.id }, columns: null };
      feeds[role] = { method: index, output };
      reads.add('computed');
    };

    for (const input of method.inputs.filter(each => each.option !== null)) {
      const named = params[input.option];
      if (input.kind === 'latent') {
        let latent;
        if (named === null) {
          reads.add('mapping');
          followed.add('latent');
          latent = automaticLatent();
          if (latent === null) {
            throw refuse(`${upperFirst(method.title)} needs a latent space, and this dataset has none Cellucid recognizes by its name: name the obsm array to read (${method.options.entry(input.option).label}).`, 'no-input');
          }
        } else {
          latent = latentNamed(named);
        }
        taken(input.role, input.slot, latent.key);
        // The kernel is told the columns the array stores, and says which of them it reads.
        shape.width = latent.width;
      } else if (input.kind === 'graph') {
        let key = named === null ? null : graphNamed(named);
        let make = null;
        if (named === null) {
          reads.add('mapping');
          followed.add('knn');
          key = automaticGraphKey(state);
          const held = key === null ? undefined : indexOf(value).byKey.get(`${input.slot}/${key}`);
          const state_ = held === undefined ? null : stateOf(held.result.id);
          if (key === null && input.makes !== null) {
            const maker = methodOf(input.makes.method);
            make = { maker, params: { ...maker.options.defaults(), ...Object.fromEntries(input.makes.pass.map(option => [option, params[option]])) }, why: 'needs' };
          } else if (!asIs && held !== undefined && input.makes !== null && held.result.method === input.makes.method
            && (state_ === STATES.outOfDate || state_ === STATES.inputChanged || state_ === STATES.valuesChanged)) {
            // What a computation made and no longer matches what it was made from is made again as it was asked.
            const maker = methodOf(held.result.method);
            make = { maker, params: { ...maker.options.defaults(), ...held.result.asked.params }, why: 'out of date' };
          }
        }
        if (make !== null) {
          const made = await planInto(plans, make.maker, make.params, make.why, signal, { pricing });
          // One whose result is here already is read like any stored array; else it is read where the run makes it.
          if (made.reuse) key = made.keys[input.makes.output];
          else fedBy(input.role, input.slot, plans.length - 1, input.makes.output);
        }
        if (feeds[input.role] !== undefined) {
          // Linked in the run's chain: nothing is handed over.
        } else if (key === null) {
          throw refuse(`${upperFirst(method.title)} needs a ${INPUT_KIND_WORDS[input.kind]}, and this dataset has none: name the obsp matrix to read (${method.options.entry(input.option).label}).`, 'no-input');
        } else {
          taken(input.role, input.slot, key);
          const size = await graphSize(adapter, key, scope, signal);
          shape.entriesMost = size.nnzBound;
          checkBytes += size.checkBytes;
          readBytes += (2 * size.nnzBound + scope.n + 1) * ELEMENT_BYTES;
        }
      } else {
        throw new TypeError(`Method '${method.id}': an input of kind '${input.kind}' is not read yet.`);
      }
    }

    for (const input of method.inputs.filter(each => each.from !== null)) {
      if (input.kind !== 'latent') throw new TypeError(`Method '${method.id}': an input that follows another is the latent space a graph was made from.`);
      const graph = inputs[input.from];
      const fed = feeds[input.from];
      /** The latent input of the recipe a graph was computed by. */
      const latentOf = recipe => recipe.inputs.find(each => each.slot === input.slot) ?? null;
      let latent = null;
      if (fed !== undefined) {
        const from = latentOf(plans[fed.method].recipe);
        if (from !== null) latent = { key: from.key, width: latentNamed(from.key).width, columns: from.columns };
      } else if ('result' in graph.from) {
        const from = latentOf(indexOf(value).byId.get(graph.from.result).recipe);
        if (from !== null && latents().some(each => each.key === from.key)) latent = { key: from.key, width: latentNamed(from.key).width, columns: from.columns };
      } else {
        latent = await latentOfStoredGraph(adapter, graph.key, signal);
      }
      if (latent === null) {
        reads.add('mapping');
        followed.add('latent');
        const automatic = automaticLatent();
        if (automatic === null) {
          throw refuse(`${upperFirst(method.title)} starts from the latent space its graph was made from, and this dataset has none Cellucid recognizes by its name: compute neighbors of a latent space first.`, 'no-input');
        }
        latent = { ...automatic, columns: null };
      }
      taken(input.role, input.slot, latent.key, latent.columns);
      // The kernel is told the columns it is handed.
      shape.width = latent.columns === null ? latent.width : latent.columns[1] - latent.columns[0];
    }

    let resolved;
    try {
      resolved = method.kernel.resolve(params, shape);
    } catch (error) {
      if (error instanceof RangeError || error instanceof TypeError) throw refuse(error.message, 'bad-params');
      throw error;
    }
    for (const [role, input] of Object.entries(inputs)) {
      const columns = resolved.columns[role] ?? input.columns;
      if (input.slot === 'obsm' && feeds[role] === undefined) {
        const width = columns === null ? latentNamed(input.key).width : columns[1] - columns[0];
        readBytes += scope.n * width * ELEMENT_BYTES;
      }
    }

    const { name, keys, replaces } = await keysOf(adapter, method, params, plans, signal);
    if (replaces.length > 0) reads.add('computed');
    const recipe = recipeOf({ method, resolved, inputs, scope: { cells: scope.digest, n: scope.n }, keys });
    const id = await recipeId(recipe);
    /** @type {MethodPlan} */
    const plan = {
      method, params, why, scope: { digest: scope.digest, n: scope.n }, reads: [...reads], followed: [...followed],
      inputs: Object.fromEntries(recipe.inputs.map(input => [input.role, { slot: input.slot, key: input.key, modality: input.modality, from: input.from, columns: input.columns }])),
      feeds, shape, resolved, name, keys, replaces, recipe, id,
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
   * shown. What the file stores in `uns` is asked of the reader, a key at a
   * time, for the keys the rule asks about.
   */
  async function keysOf(adapter, method, params, plans, signal) {
    const candidates = state.getMappingCandidates();
    const mounted = indexOf(computed.value()).byKey;
    /** The keys an earlier method of the run will write. */
    const planned = new Map(plans.flatMap(plan => plan.method.outputs.map(output => [`${output.slot}/${plan.keys[output.role]}`, plan.id])));
    /** @type {Map<string, boolean>} */
    const unsStored = new Map();
    const listed = (slot, key) => {
      // A column of the file, also one the person deleted from the list, and a column of the person's own.
      if (slot === 'obs') return state.obsData.fields.some(field => (field._originalKey || field.key) === key);
      if (slot === 'obsm' || slot === 'obsp') return candidates[slot].some(item => item.key === key);
      return false;
    };
    for (;;) {
      const asked = [];
      const decided = decideKeys({
        method, params,
        taken: {
          file: (slot, key) => {
            if (mounted.has(`${slot}/${key}`)) return false;
            if (slot !== 'uns') return listed(slot, key);
            if (!unsStored.has(key)) asked.push(key);
            return unsStored.get(key) === true;
          },
          computed: (slot, key) => mounted.get(`${slot}/${key}`)?.result.id ?? planned.get(`${slot}/${key}`) ?? null,
        },
      });
      if (asked.length === 0) {
        if ('name' in decided) return { name: decided.name, keys: decided.keys, replaces: decided.replaces };
        throw refuse(decided.refusal, 'key-taken');
      }
      for (const key of new Set(asked)) unsStored.set(key, (await adapter.readUns([key], { signal })) !== null);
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
    let readBytes = 0;
    let checkBytes = 0;
    for (const input of recipe.inputs) {
      inputs[input.role] = { slot: input.slot, key: input.key, modality: input.modality, from: input.from, columns: input.columns };
      const from = input.from.result;
      const here = mounted.byKey.get(`${input.slot}/${input.key}`);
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
        const output = plans[index].method.outputs.find(each => each.slot === input.slot && plans[index].keys[each.role] === input.key);
        if (output === undefined) throw new TypeError(`The result ${from} writes no ${input.slot}['${input.key}'].`);
        feeds[input.role] = { method: index, output: output.role };
      } else if (typeof from !== 'string' && here !== undefined) {
        throw refuse(`${upperFirst(method.title)} cannot be computed again here: it read ${input.slot}['${input.key}'] of the file, and a computed array has that name now.`, 'no-input');
      } else if (input.slot === 'obsp') {
        const size = await adapter.graphShape(input.key, { scope: recipe.scope.cells, signal });
        shape.entriesMost = size.nnzBound;
        checkBytes += size.checkBytes;
        readBytes += (2 * size.nnzBound + recipe.scope.n + 1) * ELEMENT_BYTES;
      } else if (input.slot === 'obsm') {
        const width = input.columns === null ? latentNamed(input.key).width : input.columns[1] - input.columns[0];
        shape.width = width;
        readBytes += recipe.scope.n * width * ELEMENT_BYTES;
      }
    }
    const resolved = { params: recipe.params, seed: recipe.seed, columns: Object.fromEntries(recipe.inputs.filter(input => input.columns !== null).map(input => [input.role, input.columns])) };
    /** @type {MethodPlan} */
    const plan = {
      method, params: null, why: 'needs', scope: { digest: recipe.scope.cells, n: recipe.scope.n },
      reads: [], followed: [], inputs, feeds, shape, resolved, name: '', keys: recipe.keys, replaces: [], recipe, id,
      reuse: false, readBytes, checkBytes,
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
 * method, the values its numbers depend on, the size of what it is handed
 * and where each input is from. A step the queue forecast for a run is
 * taken by the plan made when its turn comes only when these agree.
 *
 * @param {MethodPlan} plan
 * @returns {string}
 */
export function planSignature(plan) {
  return JSON.stringify([plan.method.id, plan.resolved, plan.shape.cells, plan.scope.digest,
    Object.entries(plan.inputs).map(([role, input]) => [role, input.key, input.from, input.columns])]);
}
