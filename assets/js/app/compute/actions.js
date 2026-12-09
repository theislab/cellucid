/**
 * @fileoverview Compute on the page: the implementations of the `compute.*`
 * actions (`app/actions/definitions/compute.js`), and the one handle the
 * Compute rows, the Computed list and a session's load work through.
 *
 * `installCompute` makes the page's queue (`queue.js`), what resolves and
 * runs a method (`resolve.js`, `run.js`), what a landed result shows
 * (`landing.js`) and the list of results (`results.js`), provides every
 * `compute.<method>` with its stages and its estimate (the run's price,
 * `price.js`), and gives the computed data its maker and its landing
 * (`computed-data.js` `provide`). The other actions are short:
 *
 * - `compute.remove`: a result leaves the dataset, named by an element it
 *   wrote; one others were computed from is refused with their names
 *   unless they are to go too;
 * - `compute.make`: a result's values made here from its recipe, as its
 *   Make button has them made (`computed-data.js` `make`), asked as heavy
 *   work with the run's own price; no step, the result being the step that
 *   made it;
 * - `compute.list`, `compute.result`: the results and one result, as plain
 *   data, with the history's word on which are out of date and why, and a
 *   result's diagnostics' tables (`diagnostics.js`, the numbers its plots
 *   are drawn from) and the diagnostics it draws; with `by`, each column of
 *   the cells it wrote by the categories of a field (`diagnostics.js`
 *   `tableBy`);
 * - `compute.options`: every option of a method (`methods/index.js`
 *   `optionAnswers`), those its agent tool leaves out among them;
 * - `compute.price`: what a method would cost here, never a refusal for
 *   its size, and the stored latent spaces Automatic passed over, so an
 *   agent can name one instead of having them computed;
 * - `compute.cancel`: stop the running computation, or one that waits.
 *
 * A result's diagnostic is also a plot an agent names (`diagnosticTarget`,
 * for `analysis.picture` and `analysis.export`): resolved here to its
 * drawing, as its Computed details draw it.
 *
 * @module app/compute/actions
 */

import { reportActionFailure } from '../actions/control-dispatch.js';
import { formatCountOf } from '../../utils/format-units.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { ELEMENT_SLOTS, geneAxisOfSlot, presentedRef, slotOnGeneAxis } from '../../data/anndata/element-slots.js';
import { specOfRead } from '../../data/kept/computed-format.js';
import { wholeDownloadWhat } from '../../data/whole-download.js';
import { readHandoff } from '../../numerics/engine/handoff.js';
import { geneNamesColumn, labelingCandidates } from './candidates.js';
import { indexOf } from './computed-value.js';
import { DIAGNOSTIC_BUILDERS, diagnosticFileName, diagnosticOf, diagnosticsOf, rankedGenes, tableBy } from './diagnostics.js';
import { TARGET_SUM, outputsOf, referenceName, referenceOf, resolvedParams, withheldParams } from './methods/define-method.js';
import { recipeRows } from './describe.js';
import { createLanding, dispatchShowAction } from './landing.js';
import { METHODS, citeLines, methodOf, optionAnswers, resultMethodOf } from './methods/index.js';
import { inputsRead } from './methods/lines.js';
import { landingKindOf, landingMs, priceRun as priceOf } from './price.js';
import { createComputeQueue } from './queue.js';
import { createPushes } from './pushes.js';
import { createResolver } from './resolve.js';
import { createResultReads, resultName } from './results.js';
import { createComputeRun } from './run.js';
import { createComputeSearch } from './search.js';
import { referenceResultsOf } from './refs.js';
import { STRUCTURES } from './structures.js';

/**
 * What `compute.result` says of one element, from what its record keeps about it.
 *
 * @returns {{slot: string, key: string, modality: string|null, axis: 'cells'|'genes'|null, final: boolean, encoding: string, shape: number[],
 *   categories?: Array<{name: string, cells: number}>, cellsWithoutValue?: number, entries?: number}}
 */
function elementAbout(element) {
  const about = element.about ?? {};
  /** @type {ReturnType<typeof elementAbout>} */
  const out = {
    slot: element.slot, key: element.key, modality: element.modality ?? null, axis: ELEMENT_SLOTS[element.slot].axis,
    final: element.role === 'final', encoding: String(about.encoding ?? ''), shape: Array.isArray(about.shape) ? about.shape.map(Number) : [],
  };
  // A labeling's categories with their cells; a graph of groups names its categories with no cells of its own.
  if (Array.isArray(about.categories) && Array.isArray(about.sizes)) out.categories = about.categories.map((name, at) => ({ name: String(name), cells: Number(about.sizes[at]) }));
  if (Number.isSafeInteger(about.missing)) out.cellsWithoutValue = about.missing;
  if (Number.isSafeInteger(about.nnz)) out.entries = about.nnz;
  return out;
}

/** A record without one of its keys. */
function withoutKey(record, key) {
  const { [key]: _left, ...rest } = record;
  return rest;
}

/** An element's facts as `compute.result` answers them (the catalog's snake case). */
function snakeElement(/** @type {ReturnType<typeof elementAbout>} */ said) {
  const { cellsWithoutValue, ...rest } = said;
  return cellsWithoutValue === undefined ? rest : { ...rest, cells_without_value: cellsWithoutValue };
}

/**
 * @param {{
 *   actions: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   state: object,
 *   viewer: object,
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   getAdapter: () => (object|null),
 *   getHistory: () => (object|null),
 *   datasetKey: () => string,
 *   overlay?: {show: (element: {key: string, modality: string|null}, options: {signal: AbortSignal|null}) => Promise<void>}|null,
 *   makeJob?: (options: object) => import('../jobs/cancellable-job.js').CancellableJob,
 *   references?: ReturnType<typeof import('./reference.js').createReferences>|null,
 *   addressSeen?: (address: string) => Promise<boolean>,
 *   onDatasetChange?: ((listener: () => void) => () => void)|null,
 * }} owners - `makeJob`: makes the running computation's job (a page without notifications gives its own); `getAdapter()`: the adapter of the dataset shown; `getHistory()`: its history; `datasetKey()`:
 *   what names the dataset shown in a result's recipe; `overlay`: what draws a graph of groups landed with Show (the
 *   PAGA graph's controls), null on a page that draws none; `references`: the datasets a method reads beside the one
 *   open (`reference.js`; null: a method that reads one is refused); `addressSeen(address)`: whether the person has
 *   seen an address in this tab (`seen-addresses.js`: what an agent may open a reference at without asking);
 *   `onDatasetChange(listener)`: hears each dataset the page opens (its unsubscriber returned): the reference the page
 *   keeps for a later mapping is let go once another dataset is open (`reference.js` `forDataset`)
 * @returns {Readonly<{queue: object, priceRun: Function, search: ReturnType<typeof createComputeSearch>, results: Function, result: Function, diagnostic: Function,
 *   diagnosticTarget: (params: {result: string, diagnostic?: string, pick?: Array<{key: string, value: string}>}, options?: {meta?: object|null, type?: string})
 *     => Promise<import('../reads/pictures.js').PlotTarget>, geneNames: Function,
 *   fileResultKeys: Function, showActions: Function, make: Function, reapplyMs: Function, remove: () => void}>}
 */
export function installCompute({
  actions, state, viewer, computed, getAdapter, getHistory, datasetKey, overlay = null, makeJob = undefined,
  references = null, addressSeen = async () => false, onDatasetChange = null,
}) {
  const queue = createComputeQueue(makeJob === undefined ? {} : { makeJob });
  const leases = references;
  const reads = createResultReads({ computed, getHistory });
  const resolver = createResolver({ state, computed, getAdapter, datasetKey, stateOf: reads.stateOf });
  // An embedding or a neighbor graph a notebook pushes: stored and landed as a computed result is, and made
  // again by the same maker (`pushes.js`).
  const pushes = createPushes({ state, computed, getAdapter, getHistory, catalog: actions.catalog });
  const landing = createLanding({ state, viewer, statusOf: id => computed.statusOf(id), getHistory, catalog: actions.catalog, overlay });

  /**
   * Show the result `id` now, as the buttons of its row do: each element by
   * the action that shows it (`dispatchShowAction`). What the notification
   * of a run whose result was not shown offers.
   *
   * @param {string} id
   */
  function showLater(id) {
    const row = reads.rows().find(each => each.id === id);
    if (row === undefined) return;
    void (async () => {
      for (const shows of landing.showActions(row)) await dispatchShowAction(shows, actions.dispatch, getHistory());
    })().catch(error => reportActionFailure(error, { category: 'analysis' }));
  }

  /**
   * What a making of a result asks before it opens its reference's link
   * (`confirmLink`) and before a file of it is downloaded whole
   * (`confirmWhole`), from `compute.make`'s questions (a dispatch's `ctx`,
   * or `askersOf` for a read's making). The making hands each the signal it
   * opens the reference under (`{signal}`), under which `askersOf`'s ask; a
   * dispatch's asks under its own.
   */
  const makingAsks = ({ confirm, confirmLink }) => ({ confirmLink, confirmWhole: (download, asking) => confirm(`It ${wholeDownloadWhat(download)}.`, asking) });

  const run = createComputeRun({
    actions, computed, queue, resolver, getAdapter, getHistory, pushes, landing, showLater,
    references: leases, addressSeen, datasetKey, referenceResultsOf,
  });
  // What the plot's gestures ask before they dispatch a step (`search.js`).
  const search = createComputeSearch({ queue, resolver, state, run });
  // A result made because a read asked for its values (a session opened: its recipe, maybe written elsewhere) asks
  // what it fetches as a session's work, as its Make button does (`compute.make`, origin `session`).
  computed.provide({
    make: run.make, lands: landing.lands,
    asks: ({ id, slot, key }) => makingAsks(actions.askersOf('compute.make', {
      result: reads.rows().find(each => each.id === id)?.result ?? `${slot}/${key}`,
    }, { origin: 'session' })),
  });

  /**
   * What a run of `compute.<method>` would cost here (`price.js` `priceRun`).
   *
   * @param {string} type - `compute.<method>`
   * @param {Object} [params] - The options that are not at their default
   * @param {{signal?: AbortSignal|null, estimate?: boolean}} [options] - `estimate`: for the dispatcher's estimate,
   *   null for a method whose reference is not open (its plan opens it, and asks about its download there)
   */
  const priceRun = async (type, params = {}, { estimate = false, ...options } = {}) => {
    const method = METHODS.find(each => each.action === type);
    // A method that reads a reference is priced against it where it is open (a form naming it holds it): never opened for a price.
    if (method === undefined || leases === null || !method.options.entries.some(entry => entry.kind === 'dataset')) return priceOf(resolver, type, params, options);
    const lease = await leases.peek({ ...method.options.defaults(), ...params, type }).catch(() => null);
    if (lease === null && estimate) return null;
    try {
      return await priceOf(resolver, type, params, { ...options, reference: lease });
    } finally {
      lease?.release();
    }
  };

  /**
   * One result with everything its details show, what it stands for named
   * from the params its line is written from, so the title and the line
   * agree. `withheld`: said for an agent while the dataset is set to names
   * and summaries only, its recipe and its line without a median target's
   * sum (`withheldParams`: scanpy's own `target_sum=None` is the median),
   * and the steps its stale reasons quote as the data guard lets them out.
   */
  function details(name, { withheld = false } = {}) {
    const row = reads.row(name, { withheld });
    const { byId } = indexOf(computed.value());
    const result = byId.get(row.id);
    const method = resultMethodOf(result.method);
    const summary = result.summary ?? {};
    const recipe = withheld ? withheldParams(result.recipe.params) : result.recipe.params;
    // What the recipe that ran says: what a run resolved (an Automatic choice, a target) over what was asked.
    const params = resolvedParams(method, result.asked.params, recipe);
    const reference = referenceOf(method, params);
    const diagnostics = diagnosticsOf(method, result.recipe.params);
    // A list a plot of its details draws (a divergence by iteration) is read there, in its plot and its table, and is
    // no list of its own among the numbers.
    const drawnLists = new Set(diagnostics.flatMap(each => each.reads.summary));
    return {
      ...row,
      // A target withheld is no row of the recipe.
      recipe: recipeRows(recipe === result.recipe.params ? result.recipe : { ...result.recipe, params: withoutKey(recipe, TARGET_SUM) }),
      summary,
      summaryRows: method.summary.filter(entry => Object.hasOwn(summary, entry.key) && !(entry.type === 'numbers' && drawnLists.has(entry.key))).map(entry => ({ key: entry.key, label: entry.label, value: summary[entry.key], unit: entry.unit })),
      notes: result.summary === null ? [] : method.notes(summary),
      // A pushed array stands for nothing: no name, no line.
      reference: reference === null ? null : referenceName(reference),
      referenceLine: method.code(params, inputsRead(result.recipe, id => byId.get(id))),
      differsFromReference: [...method.differsFromReference],
      cite: citeLines(method, params),
      elementsAbout: result.elements.map(elementAbout),
      // The plots its details draw (each says whether it reads the results computed from it), and whether its values
      // are here to draw them from.
      diagnostics: diagnostics.map(each => ({ id: each.id, title: each.title, dependants: each.reads.dependants })),
      made: computed.statusOf(result.id)?.made === true,
    };
  }

  const removers = [pushes.provide(actions)];
  // The reference kept for a later mapping is the open dataset's: another dataset open, it is let go.
  if (leases !== null && onDatasetChange !== null) removers.push(onDatasetChange(() => leases.forDataset(datasetKey())));
  for (const method of METHODS) {
    const { handler, ...stages } = run.implementationOf(method);
    removers.push(actions.provide(method.action, (params, ctx) => handler(params, /** @type {any} */ (ctx)), stages));
    removers.push(actions.provideEstimate(method.action, async (params, { signal, meta }) => {
      // A step applied again in its place computes nothing: it costs what landing its result does.
      if (meta?.rewrite !== null && meta?.rewrite !== undefined) {
        const outputs = outputsOf(method, { ...method.options.defaults(), ...params });
        return { ms: landingMs(landingKindOf(method, outputs), outputs.length), bytes: null, what: `lands ${method.title} again` };
      }
      const price = await priceRun(method.action, params, { signal, estimate: true });
      return price === null ? null : { ms: price.ms, bytes: price.downloadBytes, what: price.words };
    }));
  }

  removers.push(actions.provide('compute.remove', async ({ result: name, with_dependents: withDependents }, { signal, heavy }) => {
    const row = reads.row(name);
    if (row.dependants.length > 0 && withDependents !== true) {
      throw new ActionRefused(`${quoteName(row.result)} is what ${listNames(row.dependants)} ${row.dependants.length === 1 ? 'was' : 'were'} computed from: remove ${row.dependants.length === 1 ? 'it' : 'them'} too (with_dependents), or keep it.`, { code: 'has-dependents', type: 'compute.remove' });
    }
    const value = computed.value();
    const ids = [row.id, ...row.dependants.map(dependant => indexOf(value).byKey.get(dependant).result.id)];
    const { removed } = await computed.remove(ids, { signal, heavy });
    return { removed: removed.length, results: [row.result, ...row.dependants].join(', ') };
  }));

  removers.push(actions.provide('compute.make', async ({ result: name }, { signal, heavy, confirm, confirmLink }) => {
    const row = reads.row(name);
    if (computed.statusOf(row.id)?.made === true) {
      throw new ActionRefused(`${quoteName(row.result)} is already made: its values are in this browser.`, { code: 'already-made', type: 'compute.make' });
    }
    const started = performance.now();
    await computed.make(row.id, { signal, heavy, ...makingAsks({ confirm, confirmLink }) });
    return { result: row.result, made: true, seconds: (performance.now() - started) / 1000 };
  }));

  removers.push(actions.provide('compute.list', (params, { meta }) => ({
    results: reads.rows({ withheld: meta?.summariesOnly === true }).map(row => ({ result: row.result, method: row.method, keys: row.keys, cells: row.cells, state: row.state, stale: row.stale, stale_reasons: row.staleReasons })),
    queue: queue.state().runs.map(each => ({ run: each.place, method: each.method, state: each.state, progress: each.progress, remaining_ms: each.remainingMs })),
  })));

  /**
   * The mounted element of a result's output `role`, on whichever gene axis
   * the result read; null for a role its recipe writes none of.
   */
  function elementOfRole(result, method, role) {
    const output = outputsOf(method, result.recipe.params).find(each => each.role === role);
    const slots = output === undefined ? [] : [output.slot, slotOnGeneAxis(output.slot, 'raw')];
    return result.elements.find(element => slots.includes(element.slot) && element.key === result.recipe.keys[role]) ?? null;
  }

  /** One element of a result whole, as the computed store holds it (`specOfRead`); null for a role it writes none of. */
  async function readRole(result, method, role, signal = null) {
    const element = elementOfRole(result, method, role);
    if (element === null) return null;
    const at = { slot: element.slot, key: element.key, modality: element.modality ?? null };
    return specOfRead({ ...at, role }, await getAdapter().computedRead(result.id, at, { signal }));
  }

  /**
   * The names of the gene axis a result's element of `role` is on (its
   * modality's, its raw axis's), as the data mapping names the genes there.
   */
  function geneNamesOfRole(result, method, role) {
    const element = elementOfRole(result, method, role);
    if (element === null) throw new RangeError(`${quoteName(resultName(result))} wrote no element of '${role}' to name the genes of.`);
    return geneNames({ axis: geneAxisOfSlot(element.slot), modality: element.modality ?? null });
  }

  /**
   * The names of one gene axis of a modality: by the gene names column the
   * data mapping names where it maps that axis, else the axis's index
   * (`candidates.js` `geneNamesColumn`, the names a run's gene families
   * are matched against).
   *
   * @param {{axis: 'var'|'raw', modality: string|null}} at
   * @returns {Promise<string[]>}
   */
  function geneNames(at) {
    return getAdapter().geneNamesOf(at.axis, { modality: at.modality, column: geneNamesColumn(state, at) });
  }

  /**
   * One obs column at a result's cells (its scope's rows), read as the
   * dataset presents it now: its codes and categories, or its values.
   */
  async function obsAtScope(result, key, as, signal) {
    const channel = new MessageChannel();
    const shape = { type: as === 'codes' ? 'i32' : 'f32', length: result.recipe.scope.n, row: 1 };
    try {
      const [values, said] = await Promise.all([
        readHandoff({ ...shape, port: channel.port2 }, signal),
        getAdapter().fillObsValues(key, { scope: result.recipe.scope.cells, as, target: { ...shape, port: channel.port1 }, signal }),
      ]);
      return as === 'codes' ? { codes: values, categories: said.categories ?? [] } : values;
    } finally {
      channel.port2.close();
    }
  }

  /**
   * What a diagnostic of `result` reads (`diagnostics.js`): its elements by
   * role, the inputs its recipe names at its cells as the dataset presents
   * them now (a grouping no longer there is said gone), and the names of the
   * genes an element of it is on; each stopped by `signal`.
   */
  function diagnosticReads(result, method, signal) {
    return {
      made: computed.statusOf(result.id)?.made === true,
      method,
      signal,
      results: computed.value().results,
      read: role => readRole(result, method, role, signal),
      readInput: async role => {
        const input = result.recipe.inputs.find(each => each.role === role);
        const kind = method.inputs.find(each => each.role === role)?.kind;
        if (input === undefined || input.key === null) return null;
        // A root's field is read as the labeling it is: the root's category among its categories.
        if (kind === 'labeling' || kind === 'cell') {
          if (!labelingCandidates(state).some(field => field.key === input.key)) return { gone: true };
          return obsAtScope(result, input.key, 'codes', signal);
        }
        if (kind === 'result') {
          const out = {};
          for (const [part, key] of Object.entries(input.keys)) out[part] = await obsAtScope(result, key, 'values', signal);
          return out;
        }
        throw new TypeError(`A diagnostic of ${method.id} reads its input '${role}', of kind '${kind}', which no diagnostic reads.`);
      },
      geneNames: role => geneNamesOfRole(result, method, role),
    };
  }

  /**
   * One diagnostic of the result `name` (`diagnostics.js` `diagnosticOf`):
   * its plot, its table, what can be chosen above it and its notes; null
   * while its values are not in this browser (nothing is computed).
   *
   * @param {string} name - The result, as `compute.result` names it
   * @param {string} id - The diagnostic's id
   * @param {{choice?: Record<string, string>, signal?: AbortSignal|null}} [options]
   */
  async function diagnostic(name, id, { choice = {}, signal = null } = {}) {
    const row = reads.row(name);
    const result = indexOf(computed.value()).byId.get(row.id);
    const method = resultMethodOf(result.method);
    const found = diagnosticsOf(method, result.recipe.params).find(each => each.id === id);
    if (found === undefined) throw new RangeError(`${quoteName(row.result)} draws no diagnostic '${id}'.`);
    return diagnosticOf(result, found, { ...diagnosticReads(result, method, signal), choice });
  }
  /** The fields of the cells a result's groups are of: the labelings and the root's field its recipe names. */
  function groupingFields(result, method) {
    return method.inputs
      .filter(input => input.kind === 'labeling' || input.kind === 'cell')
      .map(input => result.recipe.inputs.find(each => each.role === input.role)?.key ?? null)
      .filter(key => typeof key === 'string');
  }

  /**
   * A computed result's diagnostic where an agent names it (`analysis.picture`,
   * `analysis.export`), as a plot to draw (`app/reads/pictures.js`
   * `PlotTarget`): what one of its marks stands for is its builder's, known
   * before any value is read; its drawing is drawn as its Computed details
   * draw it, with `pick` chosen above it. Refused, saying what to call, for a
   * result that draws no diagnostic, a diagnostic it does not draw, values
   * not in this browser (`compute.make`), and a pick it does not offer.
   *
   * @param {{result: string, diagnostic?: string, pick?: Array<{key: string, value: string}>}} params
   * @param {{meta?: object|null, type?: string}} [options] - `type`: the action asking, which its refusals name
   * @returns {Promise<import('../reads/pictures.js').PlotTarget>}
   */
  async function diagnosticTarget({ result: name, diagnostic: id, pick = [] }, { meta = null, type = 'analysis.picture' } = {}) {
    const row = reads.row(name, { withheld: meta?.summariesOnly === true });
    const result = indexOf(computed.value()).byId.get(row.id);
    const method = resultMethodOf(result.method);
    const entries = diagnosticsOf(method, result.recipe.params);
    if (entries.length === 0) {
      throw new ActionRefused(`${quoteName(row.result)} draws no diagnostic (compute_result reads its numbers).`, { code: 'no-plot', type });
    }
    const entry = id === undefined ? entries[0] : entries.find(each => each.id === id);
    if (entry === undefined) {
      throw new ActionRefused(`${quoteName(row.result)} draws no diagnostic ${quoteName(id)}; it draws ${listNames(entries.map(each => each.id))}.`, { code: 'no-target', type });
    }
    const notMade = () => new ActionRefused(`${quoteName(row.result)}'s values are not in this browser: make them first (compute_make).`, { code: 'not-made', type });
    if (computed.statusOf(result.id)?.made !== true) throw notMade();
    return {
      title: entry.title,
      of: {
        kind: 'diagnostic', result: row.result, method: method.id, diagnostic: entry.id, pick: [], fields: groupingFields(result, method),
        label: `${entry.title} of ${row.result}`,
      },
      stale: row.stale,
      reasons: row.staleReasons,
      notes: row.stale ? [`Out of date: ${row.staleReasons.join(' ')}`] : [],
      marks: DIAGNOSTIC_BUILDERS[entry.id].marks,
      numbers: 'compute_result',
      file: diagnosticFileName(row.result, entry.id),
      drawing: async signal => {
        const choice = Object.fromEntries(pick.map(each => [each.key, each.value]));
        const drawn = await diagnosticOf(result, entry, { ...diagnosticReads(result, method, signal), choice });
        if (drawn === null) throw notMade();
        for (const { key, value } of pick) {
          const offered = drawn.picks.find(each => each.key === key);
          if (offered === undefined) {
            throw new ActionRefused(drawn.picks.length === 0
              ? `${entry.title} offers no pick; leave pick out.`
              : `${entry.title} offers no pick ${quoteName(key)}; its picks are ${listNames(drawn.picks.map(each => each.key))}.`, { code: 'bad-params', type });
          }
          if (!offered.options.some(option => option.value === value)) {
            throw new ActionRefused(`${quoteName(value)} is not one of ${entry.title}'s ${offered.label.toLowerCase()} choices; they are ${listNames(offered.options.map(option => option.value))}.`, { code: 'bad-params', type });
          }
        }
        const offeredMore = drawn.picks.filter(each => each.options.length > 1)
          .map(each => `Other picks of ${each.key}: ${listNames(each.options.map(option => option.value).filter(value => value !== each.value))}.`);
        return {
          drawing: drawn.plot,
          notes: [...drawn.notes, ...offeredMore],
          of: { pick: drawn.picks.map(each => ({ key: each.key, value: String(each.value) })) },
          table: drawn.table,
        };
      },
    };
  }


  /**
   * The genes a result ranks first, at most `top`, with how many it ranks
   * in all: the genes its gene selection marks, by the statistics its
   * method ranks them by (`ranked`, the order `diagnostics.js`
   * `rankedGenes` gives its tables too); with `component`, those of a
   * component of its loadings by absolute loading. Read from the result's
   * own elements; null for a result that ranks none, or whose values are
   * not here (reading never computes).
   *
   * @returns {Promise<{names: string[], of: number}|null>}
   */
  async function genesOf(result, method, { top, component }) {
    if (component === undefined && method.ranked === null) return null;
    if (computed.statusOf(result.id)?.made !== true) return null;
    const params = result.recipe.params;
    let order;
    let role;
    if (component !== undefined) {
      const loadings = method.outputs.find(output => output.structure === 'varm.loadings');
      const element = loadings === undefined ? null : elementOfRole(result, method, loadings.role);
      if (element === null) throw new ActionRefused(`${quoteName(resultName(result))} has no loadings: component names a component of a principal components result.`, { code: 'bad-params', type: 'compute.result' });
      const width = element.about?.shape?.[1];
      if (!Number.isSafeInteger(width) || component > width) throw new ActionRefused(`${quoteName(resultName(result))} has ${formatCountOf(width, 'component')}; component ${component} is not one of them.`, { code: 'bad-params', type: 'compute.result' });
      const values = /** @type {Float32Array} */ ((await readRole(result, method, loadings.role)).array.values);
      const genes = values.length / width;
      const loading = gene => Math.abs(values[gene * width + component - 1]);
      order = Array.from({ length: genes }, (_, gene) => gene).sort((a, b) => loading(b) - loading(a) || a - b);
      role = loadings.role;
    } else {
      const { flag, by, order: directions } = method.ranked(params);
      const marked = await readRole(result, method, flag);
      if (marked === null) return null;
      const statistics = await Promise.all(by.map(async each => (await readRole(result, method, each))?.column.values ?? null));
      order = rankedGenes(marked.column.values, statistics, directions);
      role = flag;
    }
    const names = await geneNamesOfRole(result, method, role);
    return { names: order.slice(0, top).map(gene => names[gene]), of: order.length };
  }

  /**
   * The tables of a result's diagnostics, at most `top` rows each in each
   * table's order, with how many rows it has in all; a table of several
   * pages (gene trends' lineages, `diagnostics.js` `table.page`) one table
   * a page, in its order. None for a result whose values are not here.
   */
  async function tablesOf(result, method, top) {
    const out = [];
    const readsOf = diagnosticReads(result, method, null);
    if (!readsOf.made) return out;
    for (const each of diagnosticsOf(method, result.recipe.params)) {
      const drawn = await diagnosticOf(result, each, readsOf);
      if (drawn === null || drawn.table === null) continue;
      const pages = drawn.table.page ?? null;
      for (const page of pages === null ? [null] : pages.values) {
        const { table } = page === null || page === pages.value ? drawn : await diagnosticOf(result, each, { ...readsOf, choice: { [pages.key]: page } });
        out.push({ id: each.id, page, columns: table.columns, rows: table.rows.slice(0, top), of: table.rows.length });
      }
    }
    return out;
  }

  /**
   * Each column of the cells a result wrote by the categories of the field
   * `by` (`diagnostics.js` `tableBy`), at most `top` rows each with how many
   * it has in all: both read at the result's cells, a labeling's and the
   * field's categories as the dataset presents them now, a column of
   * numbers as the result holds it. Refused for a field that is no labeling
   * a computation reads, and for a result that wrote no column of the
   * cells; none for a result whose values are not here (reading never
   * computes).
   */
  async function tablesBy(result, method, by, top, signal) {
    const fields = labelingCandidates(state).map(field => field.key);
    if (!fields.includes(by)) {
      throw new ActionRefused(`${quoteName(by)} is no categorical field of the dataset or its computed results; by names one of ${listNames(fields)}.`, { code: 'bad-params', type: 'compute.result' });
    }
    const columns = outputsOf(method, result.recipe.params).filter(output => STRUCTURES[output.structure].slot === 'obs');
    if (columns.length === 0) {
      throw new ActionRefused(`${quoteName(resultName(result))} wrote no column of the cells to table by ${quoteName(by)}; its numbers and tables are its own.`, { code: 'bad-params', type: 'compute.result' });
    }
    if (computed.statusOf(result.id)?.made !== true) return [];
    const groups = await obsAtScope(result, by, 'codes', signal);
    const out = [];
    for (const output of columns) {
      // Every output the recipe writes is mounted with it.
      const { key } = presentedRef(/** @type {NonNullable<ReturnType<typeof elementOfRole>>} */ (elementOfRole(result, method, output.role)));
      const column = STRUCTURES[output.structure].encoding === 'categorical'
        ? { key, ...(await obsAtScope(result, key, 'codes', signal)) }
        : { key, read: await readRole(result, method, output.role, signal) };
      const table = await tableBy(column, groups, signal);
      out.push({ column: key, columns: table.columns, rows: table.rows.slice(0, top), of: table.rows.length });
    }
    return out;
  }

  removers.push(actions.provide('compute.result', async ({ result: name, top = 20, component, by }, { meta, signal }) => {
    const all = details(name, { withheld: meta?.summariesOnly === true });
    const result = indexOf(computed.value()).byId.get(all.id);
    const method = resultMethodOf(result.method);
    return {
      result: all.result, method: all.method, state: all.state, recipe: all.recipe, elements: all.elementsAbout.map(snakeElement), summary: all.summary,
      genes: await genesOf(result, method, { top, component }),
      tables: await tablesOf(result, method, top),
      diagnostics: all.diagnostics.map(each => ({ id: each.id, title: each.title })),
      ...(by === undefined ? {} : { by: await tablesBy(result, method, by, top, signal) }),
      notes: all.notes, reference: all.reference, reference_line: all.referenceLine, differs_from_reference: all.differsFromReference, cite: all.cite, stale: all.stale, stale_reasons: all.staleReasons,
    };
  }));

  removers.push(actions.provide('compute.options', ({ method: id }) => ({ method: id, options: optionAnswers(methodOf(id)) })));

  removers.push(actions.provide('compute.price', async ({ method: id, cells, options = [] }, { signal }) => {
    const method = methodOf(id);
    const params = { cells };
    for (const { option, value } of options) {
      if (!method.options.keys.includes(option)) {
        throw new ActionRefused(`${quoteName(option)} is no option of ${method.title}; its options are ${listNames(method.options.keys)}.`, { code: 'bad-params', type: 'compute.price' });
      }
      params[option] = value;
    }
    const price = await priceRun(method.action, params, { signal });
    return {
      ms: price.ms, peak_bytes: price.peakBytes, download_bytes: price.downloadBytes, workers: price.workers, transport: price.transport, estimated: price.estimated,
      passes: price.passes, matrix_reads: price.matrixReads, kept_bytes: price.keptBytes, keeps_bytes: price.keepsBytes, resident_bytes: price.residentBytes, reads: price.reads,
      steps: price.steps, limit: price.limit, smaller: price.smaller === null ? null : { cells: price.smaller.cells, ms: price.smaller.ms, peak_bytes: price.smaller.peakBytes },
      passed_over: price.passedOver.map(({ method: of, option, keys, instead }) => ({ method: of, option, keys, instead_of: instead })),
      words: price.words,
    };
  }));

  removers.push(actions.provide('compute.cancel', ({ run: place }) => ({ stopped: queue.cancel(place ?? null) })));

  return Object.freeze({
    queue,
    priceRun,
    /** The page's references (`reference.js`): the form opens the one it names, to offer its fields and price the run. */
    references: leases,
    /** A search on the queue that answers numbers and makes no step (`search.js`): `search(type, params, asked)`, `price(…)`. */
    search,
    /** The mounted results as rows (`results.js`). */
    results: () => reads.rows(),
    /** One result with its recipe in words, its numbers, the scanpy line and the differences. */
    result: details,
    /** One diagnostic of a result: its plot, its table, its picks and notes (`diagnostics.js`); null while it is not made. */
    diagnostic,
    /** A result's diagnostic where an agent names it, as a plot to draw (`analysis.picture`, `analysis.export`). */
    diagnosticTarget,
    /** The names of one gene axis of a modality, as the data mapping names the genes there. */
    geneNames,
    /** The file's own set of the keys a `result` input reads, as a run finds it (`candidates.js` `storedResultKeys`); null for none. */
    fileResultKeys: (input, params) => resolver.fileResultKeys(input, params),
    /** The actions that show a row's elements (`landing.js`). */
    showActions: row => landing.showActions(row),
    /**
     * Have the mounted result `id` made now (its values are not in this browser), as its Make button does: the work
     * of a recipe, maybe written elsewhere (a session's), so asked what it fetches (`compute.make`, origin `session`).
     */
    make: id => actions.dispatch('compute.make', { result: reads.rows().find(each => each.id === id).result }, { origin: 'session' }),
    /**
     * What applying a recorded step of `type` again in its place costs, in milliseconds: for a method's
     * action the landing of its result (it computes nothing there); null for any other action.
     * @param {string} type
     */
    reapplyMs: type => {
      const method = run.methodOfAction(type);
      // Its recipe is not known here: the elements its defaults write.
      if (method === null) return null;
      const outputs = outputsOf(method, method.options.defaults());
      return landingMs(landingKindOf(method, outputs), outputs.length);
    },
    remove() {
      for (const remove of removers.splice(0)) remove();
      leases?.letGo();
      computed.provide({ make: null, lands: null });
      run.close();
      queue.close();
    },
  });
}
