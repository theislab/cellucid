/**
 * @fileoverview Compute on the page: the implementations of the `compute.*`
 * actions (`app/actions/definitions/compute.js`), and the one handle the
 * Compute rows, the Computed list and a session's load work through.
 *
 * `installCompute` makes the page's queue (`queue.js`), what a landed
 * result shows (`landing.js`) and the list of results (`results.js`),
 * provides every `compute.<method>` with its stages and its estimate (the
 * run's price), and gives the computed data its maker and its landing
 * (`computed-data.js` `provide`). What resolves, prices and runs a method
 * is the engine (`engine.js`): its code, with every kernel and program, is
 * loaded beside the page's start (`loadComputeEngine`), and a stage, a
 * price or a search asked before it is here waits for it. The other
 * actions are short:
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
import { throwIfAborted } from '../../utils/abort.js';
import { formatCountOf } from '../../utils/format-units.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { schemaProblem, withDefaults } from '../actions/schema.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { ELEMENT_SLOTS, geneAxisOfSlot, matrixPath, presentedRef, slotOnGeneAxis } from '../../data/anndata/element-slots.js';
import { modalityNames } from '../../data/data-mapping-candidates.js';
import { specOfRead } from '../../data/kept/computed-format.js';
import { wholeDownloadWhat } from '../../data/whole-download.js';
import { askedNow, cellsHeld, columnOf, fieldNamed, geneNamesColumn, groupsNamedNow, labelingCandidates, recipeNow } from './candidates.js';
import { columnNow, columnsNow } from './own-groups.js';
import { datasetKeyOf, isDatasetField } from '../utils/field-identity.js';
import { loadAppCode } from '../app-code.js';
import { indexOf } from './computed-value.js';
import { DIAGNOSTIC_MARKS, diagnosticFileName, diagnosticsOf } from './diagnostic-marks.js';
import { TARGET_SUM, inputOfRole, outputsOf, referenceName, referenceOf, resolvedParams, withheldParams } from './methods/define-method.js';
import { filesNamed, heldForTheVisit, recipeRows } from './describe.js';
import { createCarryOver } from './carry-over.js';
import { createFollowUps } from './follow-ups.js';
import { geneAtCells, joinedAtCells, viewColorsAt } from './diagnostic-reads.js';
import { createLanding, dispatchShowAction, elementsToShow } from './landing.js';
import { obsColumnAt } from './obs-read.js';
import { ownLabelsOf } from './own-fields.js';
import { createCopyNumberReads } from './copy-number-reads.js';
import { inputApart } from './input-cells.js';
import { createInteractionReads } from './interaction-reads.js';
import { inputFormOf } from './recipe.js';
import { METHODS, citeLines, methodOf, optionAnswers, resultMethodOf } from './methods/index.js';
import { codeOnFile, inputsRead } from './methods/lines.js';
import { expectedMs, isLeast, timeSaid } from './price-said.js';
import { PROGRAMS_METHOD, createProgramReads } from './program-reads.js';
import { landingKindOf, landingMs } from './landing-cost.js';
import { createComputeQueue } from './queue.js';
import { createPushes } from './pushes.js';
import { VALUES_REFUSALS, createResultReads, resultName } from './results.js';
import { labelsAt } from './run-order.js';
import { labelsKeptOf, referenceResultsOf } from './refs.js';
import { STRUCTURES } from './structures.js';

/**
 * Load Compute's engine (`engine.js`): asked for at the page's start, beside
 * the dataset's opening, and again by whatever needs it, which waits for the
 * same load or, where that failed, says why it cannot be had.
 */
export const loadComputeEngine = () => loadAppCode(() => import('./engine.js'));

/** What draws the diagnostics (`diagnostics.js`): here once the first view stands, or loaded by the first read of one. */
const loadDiagnostics = () => loadAppCode(() => import('./diagnostics.js'));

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
 *   vectorField?: {show: (field: string) => Promise<void>}|null,
 *   makeJob?: (options: object) => import('../jobs/cancellable-job.js').CancellableJob,
 *   references?: ReturnType<typeof import('./reference.js').createReferences>|null,
 *   addressSeen?: (address: string) => Promise<boolean>,
 *   onDatasetChange?: ((listener: () => void) => () => void)|null,
 *   askCarryOver?: ((id: string) => void)|null,
 * }} owners - `makeJob`: makes the running computation's job (a page without notifications gives its own); `getAdapter()`: the adapter of the dataset shown; `getHistory()`: its history; `datasetKey()`:
 *   what names the dataset shown in a result's recipe; `overlay`: what draws a graph of groups landed with Show (the
 *   PAGA graph's controls), and `vectorField`: what draws landed arrows (the vector field overlay's), each null on a page
 *   that draws none; `references`: the datasets a method reads beside the one
 *   open (`reference.js`; null: a method that reads one is refused); `addressSeen(address)`: whether the person has
 *   seen an address in this tab (`seen-addresses.js`: what an agent may open a reference at without asking);
 *   `onDatasetChange(listener)`: hears each dataset the page opens (its unsubscriber returned): the reference the page
 *   keeps for a later mapping is let go once another dataset is open (`reference.js` `forDataset`); `askCarryOver(id)`:
 *   asks the person about Carry over to the correction `id` (`ui/carry-over.js`; null: a page that asks nothing)
 * @returns {Readonly<{queue: object, priceRun: Function, learnPace: () => Promise<boolean>, fieldsCaution: Function, search: ReturnType<typeof import('./engine.js').createComputeEngine>['search'], results: Function, otherCells: Function, result: Function, diagnostic: Function,
 *   diagnosticTarget: (params: {result: string, diagnostic?: string, pick?: Array<{key: string, value: string}>}, options?: {meta?: object|null, type?: string})
 *     => Promise<import('../reads/pictures.js').PlotTarget>, interactions: ReturnType<typeof createInteractionReads>,
 *   programs: ReturnType<typeof createProgramReads>, copyNumber: ReturnType<typeof createCopyNumberReads>, geneNames: Function,
 *   fileResultKeys: Function, referenceLatents: Function, showActions: Function, carryOver: ReturnType<typeof createCarryOver>, followUps: ReturnType<typeof createFollowUps>, make: Function, reapplyMs: Function, remove: () => void}>}
 */
export function installCompute({
  actions, state, viewer, computed, getAdapter, getHistory, datasetKey, overlay = null, vectorField = null, makeJob = undefined,
  references = null, addressSeen = async () => false, onDatasetChange = null, askCarryOver = null,
}) {
  const queue = createComputeQueue(makeJob === undefined ? {} : { makeJob });
  const leases = references;
  const reads = createResultReads({ state, computed, getHistory });
  /** The engine, made once its code is here (`loadComputeEngine`). @type {ReturnType<typeof import('./engine.js').createComputeEngine>|null} */
  let engine = null;
  async function engineHere() {
    const { createComputeEngine } = await loadComputeEngine();
    engine ??= createComputeEngine({
      actions, state, computed, queue, getAdapter, getHistory, datasetKey, pushes, landing, showLater,
      stateOf: reads.stateOf, labelsKept: (id, name) => labelsKeptOf(getHistory(), id, name),
      carryLater: id => (askCarryOver === null || carryOver.offered(id) === null ? null : () => askCarryOver(id)),
      references: leases, addressSeen, referenceResultsOf,
    });
    return engine;
  }
  /**
   * A function of the engine that waits for it.
   * @template {(...asked: any[]) => any} F
   * @param {(here: ReturnType<typeof import('./engine.js').createComputeEngine>) => F} part
   * @returns {(...asked: Parameters<F>) => Promise<Awaited<ReturnType<F>>>}
   */
  const ofEngine = part => async (...asked) => part(await engineHere())(...asked);
  /** What this module and what it makes ask of `resolve.js`. */
  const resolver = Object.freeze({
    readBeside: ofEngine(here => here.resolver.readBeside),
    keysFree: ofEngine(here => here.resolver.keysFree),
    neighborsOf: ofEngine(here => here.resolver.neighborsOf),
    fileResultKeys: ofEngine(here => here.resolver.fileResultKeys),
    referenceLatents: ofEngine(here => here.resolver.referenceLatents),
  });
  // An embedding or a neighbor graph a notebook pushes: stored and landed as a computed result is, and made
  // again by the same maker (`pushes.js`).
  const pushes = createPushes({ state, computed, getAdapter, getHistory, catalog: actions.catalog });
  const landing = createLanding({ state, viewer, statusOf: id => computed.statusOf(id), computedValue: () => computed.value(), readBeside: resolver.readBeside, getHistory, catalog: actions.catalog, overlay, vectorField });

  /**
   * Show the result `id` now, as its landing would have (`elementsToShow`):
   * each element by the action that shows it (`dispatchShowAction`). What
   * the notification of a run whose result was not shown offers.
   *
   * @param {string} id
   */
  function showLater(id) {
    const row = reads.rows().find(each => each.id === id);
    if (row === undefined) return;
    void (async () => {
      for (const shows of landing.showActions({ ...row, elements: elementsToShow(row.elements) })) await dispatchShowAction(shows, actions.dispatch, getHistory());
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

  // A result made because a read asked for its values (a session opened: its recipe, maybe written elsewhere) asks
  // what it fetches as a session's work, as its Make button does (`compute.make`, origin `session`).
  computed.provide({
    make: ofEngine(here => here.make), lands: landing.lands,
    asks: ({ id, slot, key }) => makingAsks(actions.askersOf('compute.make', {
      result: reads.rows().find(each => each.id === id)?.result ?? `${slot}/${key}`,
    }, { origin: 'session' })),
  });

  /**
   * What a run of `compute.<method>` would cost here (`price.js` `priceRun`), once the engine is here.
   *
   * @param {string} type - `compute.<method>`
   * @param {Object} [params] - The options that are not at their default
   * @param {{signal?: AbortSignal|null, estimate?: boolean}} [options] - `estimate`: for the dispatcher's estimate,
   *   null for a method whose reference is not open (its plan opens it, and asks about its download there)
   */
  const priceRun = async (type, params = {}, { estimate = false, ...options } = {}) => {
    const { priceRun: priceOf } = await engineHere();
    const method = METHODS.find(each => each.action === type);
    // A method that reads a reference is priced against it where it is open (a form naming it holds it): never opened for a price.
    if (method === undefined || leases === null || !method.options.entries.some(entry => entry.kind === 'dataset')) return priceOf(type, params, options);
    const lease = await leases.peek({ ...method.options.defaults(), ...params, type }).catch(() => null);
    if (lease === null && estimate) return null;
    try {
      return await priceOf(type, params, { ...options, reference: lease });
    } finally {
      lease?.release();
    }
  };

  /**
   * What the dataset's other fields say of a run of `compute.<method>`, to know before it is relied on
   * (`resolve.js` `fieldsCaution`): a line, and a sentence with each name marked (`targets/names.js`), or null. Asked
   * apart from the price, which waits for no field but those the run reads.
   *
   * @param {string} type - `compute.<method>`
   * @param {Object} params - Its options
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{line: string, sentence: string, tone: 'warning'|'info'}|null>}
   */
  const fieldsCaution = async (type, params, { signal = null } = {}) => {
    const method = METHODS.find(each => each.action === type);
    if (method === undefined || !method.inputs.some(input => input.batches || input.testedBetween !== null)) return null;
    const { resolver: planned } = await engineHere();
    const plans = await planned.runPlans(method, { ...method.options.defaults(), ...params }, { signal, pricing: true, sizing: false });
    return planned.fieldsCaution(plans.at(-1), { signal });
  };

  // What was computed before a correction, computed again on it (`carry-over.js`).
  const carryOver = createCarryOver({ state, computed, resolver, priceRun, getHistory });
  // The runs a result is computed for (`follow-ups.js`).
  const followUps = createFollowUps({ state, computed, resolver, priceRun, getHistory });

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
    const value = computed.value();
    const { byId, byKey } = indexOf(value);
    const result = byId.get(row.id);
    // Of a result replaced since, the recipe what read it keeps.
    const recipeOfResult = id => (byId.has(id) ? recipeNow(state, byId.get(id)) : value.inputs[id]?.recipe ?? null);
    const method = resultMethodOf(result.method);
    const summary = result.summary ?? {};
    const ran = filesNamed(method, recipeNow(state, result), result.asked?.params ?? null);
    const recipe = withheld ? withheldParams(ran.params) : ran.params;
    const here = computed.statusOf(result.id);
    const held = here?.made === true ? heldForTheVisit(here) : null;
    // What the recipe that ran says: what a run resolved (an Automatic choice, a target) over what was asked.
    const params = resolvedParams(method, askedNow(state, result), recipe);
    // A line compares a column with what it holds: the recipe says the categories of an option so, and the cells' are the note's.
    const lined = { ...params, cells: cellsHeld(state, result) };
    const reference = referenceOf(method, params);
    const diagnostics = diagnosticsOf(method, result.recipe.params);
    // A list a plot of its details draws (a divergence by iteration) is read there, in its plot and its table, and is
    // no list of its own among the numbers.
    const drawnLists = new Set(diagnostics.flatMap(each => each.reads.summary));
    const read = inputsRead(ran, id => byId.get(id));
    const modalities = modalityNames(state.getMappingCandidates());
    const runOf = id => (byId.has(id) ? { ...recipeNow(state, byId.get(id)), method: resultMethodOf(byId.get(id).method) } : null);
    return {
      ...row,
      // A target withheld is no row of the recipe.
      recipe: recipeRows(recipe === ran.params ? ran : { ...ran, params: withoutKey(recipe, TARGET_SUM) }, { recipeOfResult }),
      summary,
      summaryRows: method.summary.filter(entry => Object.hasOwn(summary, entry.key) && !(entry.type === 'numbers' && drawnLists.has(entry.key))).map(entry => ({ key: entry.key, label: entry.label, type: entry.type, value: summary[entry.key], unit: entry.unit })),
      notes: [...(held === null ? [] : [held.sentence]), ...(result.inputsApart ?? []).map(({ role, made }) => inputApart({
        role, kind: inputOfRole(method, role).kind, key: result.recipe.inputs.find(read => read.role === role || read.role.startsWith(`${role}.`)).key, made, cells: result.recipe.scope.n,
      }).sentence), ...(result.summary === null ? [] : method.notes(summary))],
      // A pushed array stands for nothing: no name, no line.
      reference: reference === null ? null : referenceName(reference),
      referenceLine: codeOnFile(method.code(lined, read, summary), { method, params: lined, inputs: Object.values(read) }, modalities === null ? null : { modalities, methodOf, runOf, madeBy: key => byKey.get(`obs/${key}`)?.result.id ?? null }),
      differsFromReference: [...method.differsFromReference],
      cite: citeLines(method, params),
      elementsAbout: result.elements.map(elementAbout),
      // The plots its details draw (each says whether it reads the results computed from it), and whether its values
      // are here to draw them from.
      diagnostics: diagnostics.map(each => ({ id: each.id, title: each.title, dependants: each.reads.dependants, colors: each.reads.colors })),
      made: computed.statusOf(result.id)?.made === true,
    };
  }

  const removers = [pushes.provide(actions)];
  // The reference kept for a later mapping is the open dataset's: another dataset open, it is let go.
  if (leases !== null && onDatasetChange !== null) removers.push(onDatasetChange(() => leases.forDataset(datasetKey())));
  for (const method of METHODS) {
    /**
     * A stage of the method's run (`run.js` `implementationOf`), once the engine is here; none of a run stopped
     * while it loaded.
     * @param {'requires'|'plan'|'prepare'|'handler'} name
     */
    const stage = name => async (asked, ctx) => {
      const { stagesOf } = await engineHere();
      throwIfAborted(ctx.signal);
      return stagesOf(method)[name](asked, /** @type {any} */ (ctx));
    };
    removers.push(actions.provide(method.action, stage('handler'), { requires: stage('requires'), plan: stage('plan'), prepare: stage('prepare') }));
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
      throw new ActionRefused(`${quoteName(row.result)} is what ${listNames(row.dependants)} ${row.dependants.length === 1 ? 'was' : 'were'} computed from: remove ${row.dependants.length === 1 ? 'it' : 'them'} too (with_dependents), or keep it.`, { code: 'result-has-dependents', type: 'compute.remove' });
    }
    const value = computed.value();
    const ids = [row.id, ...row.dependants.map(dependant => indexOf(value).byKey.get(dependant).result.id)];
    const { removed } = await computed.remove(ids, { signal, heavy });
    return { removed: removed.length, results: [row.result, ...row.dependants].join(', ') };
  }));

  // The ligand-receptor tables, for the page that draws them and the read that lists them.
  const interactions = createInteractionReads({ state, computed, getAdapter, results: reads });
  removers.push(actions.provide('compute.interactions', (params, ctx) => interactions.list(params, ctx)), () => interactions.remove());
  // The copy number tables, for the page that draws them along the genome.
  const copyNumber = createCopyNumberReads({ state, computed, getAdapter, results: reads });
  removers.push(() => copyNumber.remove());

  // The gene programs, for the analysis that tests their genes.
  const programs = createProgramReads({
    state, computed, results: reads,
    elementOf: (result, role) => /** @type {any} */ (elementOfRole(result, methodOf(PROGRAMS_METHOD), role)),
    readRole: (result, role, signal) => /** @type {any} */ (readRole(result, methodOf(PROGRAMS_METHOD), role, signal)),
    geneNamesOf: (result, role) => geneNamesOfRole(result, methodOf(PROGRAMS_METHOD), role),
  });
  removers.push(() => programs.remove());

  removers.push(actions.provide('compute.make', async ({ result: name }, { signal, heavy, confirm, confirmLink }) => {
    await computed.looked(signal);
    const row = reads.row(name);
    if (computed.statusOf(row.id)?.made === true) {
      throw new ActionRefused(`${quoteName(row.result)} is already made: its values are in this browser.`, { code: VALUES_REFUSALS.alreadyMade, type: 'compute.make' });
    }
    const started = performance.now();
    await computed.make(row.id, { signal, heavy, ...makingAsks({ confirm, confirmLink }) });
    return { result: row.result, made: true, seconds: (performance.now() - started) / 1000 };
  }));

  removers.push(actions.provide('compute.list', async (params, { meta, signal }) => {
    await computed.looked(signal);
    return {
      results: reads.rows({ withheld: meta?.summariesOnly === true }).map(row => ({ result: row.result, method: row.method, keys: row.keys, cells: row.cells, state: row.state, stale: row.stale, stale_reasons: row.staleReasons, other_cells: row.otherCells?.sentence ?? null })),
      queue: queue.state().runs.map(each => ({ run: each.place, method: each.method, state: each.state, progress: each.progress, remaining_ms: each.remainingMs })),
    };
  }));

  /**
   * The mounted element of a result's output `role`, on whichever gene axis
   * the result read; null for a role its recipe writes none of.
   */
  function elementOfRole(result, method, role) {
    const output = outputsOf(method, result.recipe.params).find(each => each.role === role);
    const slots = output === undefined ? [] : [output.slot, slotOnGeneAxis(output.slot, 'raw')];
    return result.elements.find(element => slots.includes(element.slot) && element.key === result.recipe.keys[role]) ?? null;
  }

  /**
   * One element of a result whole, as the computed store holds it
   * (`specOfRead`), its numbered columns by what they are called now
   * (`own-groups.js` `columnsNow`); null for a role it writes none of.
   */
  async function readRole(result, method, role, signal = null) {
    const element = elementOfRole(result, method, role);
    if (element === null) return null;
    const at = { slot: element.slot, key: element.key, modality: element.modality ?? null };
    const read = specOfRead({ ...at, role }, await getAdapter().computedRead(result.id, at, { code: computed.statusOf(result.id)?.code ?? null, signal }));
    const named = read.frame === undefined ? null : columnsNow(state, result);
    return named === null ? read : { ...read, frame: { ...read.frame, columns: read.frame.columns.map(name => named.get(String(name)) ?? name) } };
  }

  /**
   * The names of the gene axis a result's element of `role` is on (its
   * modality's, its raw axis's), as the data mapping names the genes there.
   */
  async function geneNamesOfRole(result, method, role) {
    const element = elementOfRole(result, method, role);
    if (element === null) throw new RangeError(`${quoteName(resultName(result))} wrote no element of '${role}' to name the genes of.`);
    return (await geneNames({ axis: geneAxisOfSlot(element.slot), modality: element.modality ?? null })).names;
  }

  /**
   * How the genes of one gene axis of a modality are named: by the gene
   * names column the data mapping names where it maps that axis, else the
   * axis's index (`candidates.js` `geneNamesColumn`): the names shown, and
   * the file's (`given`), which a run's gene families are matched against.
   *
   * @param {{axis: 'var'|'raw', modality: string|null}} at
   * @returns {Promise<import('../../data/gene-names.js').AxisGeneNames>}
   */
  function geneNames(at) {
    return getAdapter().geneNamesOf(at.axis, { modality: at.modality, column: geneNamesColumn(state, at) });
  }

  /**
   * One obs column at a result's cells (its scope's rows), read as the
   * dataset presents it now: its codes and categories, or its values.
   */
  async function obsAtScope(result, key, as, signal) {
    const { scope } = result.recipe;
    const { values, categories } = await obsColumnAt(getAdapter(), key, { scope: scope.cells, n: scope.n, as, signal });
    return as === 'codes' ? { codes: values, categories } : values;
  }

  /** The groups a field of the page puts a result's cells in now, with its categories: a column of the dataset's, or one of the person's own. */
  async function groupsAt(result, field, signal) {
    if (isDatasetField(field)) return obsAtScope(result, datasetKeyOf(field), 'codes', signal);
    const labels = ownLabelsOf(field, state.cellIdentity);
    return { codes: labelsAt(labels, { n: result.recipe.scope.n, originals: await originalsOf(result) }), categories: labels.categories };
  }

  /** The cells a result was computed on, ascending; null for every cell of the dataset. */
  async function originalsOf(result) {
    const { cells } = result.recipe.scope;
    const originals = cells === null ? null : await getAdapter().scopeCells(cells);
    if (cells !== null && originals === null) throw new ActionRefused(`The cells ${quoteName(resultName(result))} was computed on are no longer known.`, { code: 'rerun-cells-unknown' });
    return originals;
  }

  /**
   * The groups the field a result read by its input `input` puts its cells in, as they are called now and as the result has
   * them (`ran`); null where it is gone, or shows other groups than the result read (`own-groups.js`).
   */
  async function groupsNow(result, input, signal) {
    if (inputFormOf(input.from) === 'own') {
      const own = await computed.ownGroups(result, input.role, { signal });
      return own === null ? null : { codes: own.codes(), categories: own.categories, ran: own.ran };
    }
    if (columnNow(state, result, input.role) === null) return null;
    const { codes, categories: ran } = await obsAtScope(result, input.key, 'codes', signal);
    return { codes, categories: await computed.categoriesNow(result, input.role, ran, { signal }), ran };
  }

  /** A result as its diagnostics word it: a field of the person's own its recipe names is called what it is now. */
  const named = result => ({ ...result, recipe: recipeNow(state, result) });

  /**
   * What a diagnostic of `result` reads (`diagnostics.js`): its elements by
   * role, the inputs its recipe names at its cells as the dataset presents
   * them now (a grouping no longer there is said gone; of a matrix, a gene,
   * and of a graph, the cells it joins, each read when the diagnostic asks),
   * what the view in focus colors its cells by, and the names of the genes an
   * element of it is on; each stopped by `signal`.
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
        const kind = inputOfRole(method, role)?.kind;
        if (input === undefined || input.key === null) return null;
        // The field of a root, or of categories named, is read as the labeling it is.
        if (kind === 'labeling' || kind === 'cell' || kind === 'categories') {
          return await groupsNow(result, input, signal) ?? { gone: true, changed: inputFormOf(input.from) === 'own' || columnOf(state, input.key) !== undefined };
        }
        if (kind === 'result') {
          const out = {};
          for (const [part, key] of Object.entries(input.keys)) out[part] = await obsAtScope(result, key, 'values', signal);
          return out;
        }
        if (kind === 'expression') {
          return { gene: async position => geneAtCells({ state, adapter: getAdapter() }, { element: matrixPath(input), gene: position }, await originalsOf(result), signal) };
        }
        if (kind === 'graph') return { joined: () => joinedAtCells(getAdapter(), input.key, result.recipe.scope.cells, signal) };
        throw new TypeError(`A diagnostic of ${method.id} reads its input '${role}', of kind '${kind}', which no diagnostic reads.`);
      },
      readNames: (role, names) => computed.categoriesNow(result, role, names, { signal }),
      readKey: (role, names) => computed.categoryKeyNow(result, role, names, { signal }),
      geneNames: role => geneNamesOfRole(result, method, role),
      colors: async () => viewColorsAt(state, await originalsOf(result)),
      groupings: () => labelingCandidates(state).map(({ key, categories }) => ({ key, categoryCount: categories })),
      readGrouping: key => groupsAt(result, labelingCandidates(state).find(each => each.key === key).field, signal),
    };
  }

  /** The groups a result's numbers are of (`groupsNamedNow`), with the fields of the page its diagnostics are drawn by. */
  function groupsDrawn(result, by) {
    const of = groupsNamedNow(state, result);
    return { ...of, fields: [...new Set([...of.fields, ...by])] };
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
    const { diagnosticOf } = await loadDiagnostics();
    return diagnosticOf(named(result), found, { ...diagnosticReads(result, method, signal), choice });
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
    await computed.looked();
    const row = reads.row(name, { withheld: meta?.summariesOnly === true });
    const result = indexOf(computed.value()).byId.get(row.id);
    const method = resultMethodOf(result.method);
    const entries = diagnosticsOf(method, result.recipe.params);
    if (entries.length === 0) {
      throw new ActionRefused(`${quoteName(row.result)} draws no diagnostic (compute_result reads its numbers).`, { code: 'result-draws-no-diagnostic', type });
    }
    const entry = id === undefined ? entries[0] : entries.find(each => each.id === id);
    if (entry === undefined) {
      throw new ActionRefused(`${quoteName(row.result)} draws no diagnostic ${quoteName(id)}; it draws ${listNames(entries.map(each => each.id))}.`, { code: 'no-such-diagnostic', type });
    }
    const notMade = () => new ActionRefused(`${quoteName(row.result)}'s values are not in this browser: make them first (compute_make).`, { code: VALUES_REFUSALS.notMade, type });
    if (computed.statusOf(result.id)?.made !== true) throw notMade();
    return {
      title: entry.title,
      of: {
        kind: 'diagnostic', result: row.result, method: method.id, diagnostic: entry.id, pick: [], ...groupsNamedNow(state, result),
        label: `${entry.title} of ${row.result}`,
      },
      stale: row.stale,
      reasons: row.staleReasons,
      otherVersion: row.otherVersion,
      notes: [...(row.stale ? [`Out of date: ${row.staleReasons.join(' ')}`] : []), ...(row.otherCells === null ? [] : [row.otherCells.sentence])],
      marks: DIAGNOSTIC_MARKS[entry.id].marks,
      // Its groups are told apart by where they stand, not by their legend's colors.
      colors: [],
      numbers: 'compute_result',
      file: diagnosticFileName(row.result, entry.id),
      drawing: async signal => {
        const choice = Object.fromEntries(pick.map(each => [each.key, each.value]));
        const { diagnosticOf } = await loadDiagnostics();
        const drawn = await diagnosticOf(named(result), entry, { ...diagnosticReads(result, method, signal), choice });
        if (drawn === null) throw notMade();
        for (const { key, value } of pick) {
          const offered = drawn.picks.find(each => each.key === key);
          if (offered === undefined) {
            throw new ActionRefused(drawn.picks.length === 0
              ? `${entry.title} offers no pick; leave pick out.`
              : `${entry.title} offers no pick ${quoteName(key)}; its picks are ${listNames(drawn.picks.map(each => each.key))}.`, { code: 'diagnostic-no-such-pick', type });
          }
          if (!offered.options.some(option => option.value === value)) {
            throw new ActionRefused(`${quoteName(value)} is not one of ${entry.title}'s ${offered.label.toLowerCase()} choices; they are ${listNames(offered.options.map(option => option.value))}.`, { code: 'diagnostic-no-such-choice', type });
          }
        }
        const offeredMore = drawn.picks.filter(each => each.options.length > 1)
          .map(each => `Other picks of ${each.key}: ${listNames(each.options.map(option => option.value).filter(value => value !== each.value))}.`);
        return {
          drawing: drawn.plot,
          notes: [...drawn.notes, ...offeredMore],
          of: { pick: drawn.picks.map(each => ({ key: each.key, value: String(each.value) })), ...(drawn.by === null ? {} : { fields: groupsDrawn(result, [drawn.by]).fields }) },
          table: drawn.table,
        };
      },
    };
  }


  /**
   * The genes a result ranks first, at most `top`, with how many it ranks
   * in all: the genes its gene selection marks (or every gene its ranking
   * holds a number of), by the statistics its method ranks them by
   * (`ranked`, the order `diagnostics.js` `rankedGenes` gives its tables
   * too); with `component`, those of a component of its loadings by absolute
   * loading, with each one's loading,
   * whose sign says which end of the component it is at. Read from the
   * result's own elements; null for a result that
   * ranks none, or whose values are not here (reading never computes).
   *
   * @returns {Promise<{names: string[], loadings?: number[], of: number}|null>}
   */
  async function genesOf(result, method, { top, component }) {
    if (component === undefined && method.ranked === null) return null;
    if (computed.statusOf(result.id)?.made !== true) return null;
    const params = result.recipe.params;
    let order;
    let role;
    let loadingOf = null;
    if (component !== undefined) {
      const loadings = method.outputs.find(output => output.structure === 'varm.loadings');
      const element = loadings === undefined ? null : elementOfRole(result, method, loadings.role);
      if (element === null) throw new ActionRefused(`${quoteName(resultName(result))} has no loadings: component names a component of a principal components result.`, { code: 'result-no-loadings', type: 'compute.result' });
      const width = element.about?.shape?.[1];
      if (!Number.isSafeInteger(width) || component > width) throw new ActionRefused(`${quoteName(resultName(result))} has ${formatCountOf(width, 'component')}; component ${component} is not one of them.`, { code: 'result-no-such-component', type: 'compute.result' });
      const values = /** @type {Float32Array} */ ((await readRole(result, method, loadings.role)).array.values);
      const genes = values.length / width;
      loadingOf = gene => values[gene * width + component - 1];
      order = Array.from({ length: genes }, (_, gene) => gene).sort((a, b) => Math.abs(loadingOf(b)) - Math.abs(loadingOf(a)) || a - b);
      role = loadings.role;
    } else {
      const { flag, by, order: directions } = method.ranked(params);
      const marked = flag === null ? null : await readRole(result, method, flag);
      if (flag !== null && marked === null) return null;
      const { rankedGenes } = await loadDiagnostics();
      const statistics = await Promise.all(by.map(async each => (await readRole(result, method, each))?.column.values ?? null));
      order = rankedGenes(marked?.column.values ?? null, statistics, directions);
      role = flag ?? by[0];
    }
    const names = await geneNamesOfRole(result, method, role);
    const first = order.slice(0, top);
    return { names: first.map(gene => names[gene]), ...(loadingOf === null ? {} : { loadings: first.map(loadingOf) }), of: order.length };
  }

  /**
   * The tables of a result's diagnostics, at most `top` rows each in each
   * table's order, with how many rows it has in all; a table of several
   * pages (gene trends' lineages, `diagnostics.js` `table.page`) one table
   * a page, in its order. None for a result whose values are not here.
   * One drawn by a field of the page is drawn by `by` where it is given;
   * `fields`: those they were drawn by.
   */
  async function tablesOf(result, method, top, by) {
    const out = [];
    const fields = [];
    const readsOf = { ...diagnosticReads(result, method, null), choice: by === undefined ? {} : { by }, tableOnly: true };
    if (!readsOf.made) return { tables: out, fields };
    const { diagnosticOf } = await loadDiagnostics();
    for (const each of diagnosticsOf(method, result.recipe.params)) {
      const drawn = await diagnosticOf(named(result), each, readsOf);
      if (drawn === null || drawn.table === null) continue;
      if (drawn.by !== null) fields.push(drawn.by);
      const pages = drawn.table.page ?? null;
      for (const page of pages === null ? [null] : pages.values) {
        const { table } = page === null || page === pages.value ? drawn : await diagnosticOf(named(result), each, { ...readsOf, choice: { ...readsOf.choice, [pages.key]: page } });
        out.push({ id: each.id, page, columns: table.columns, rows: table.rows.slice(0, top), of: table.rows.length });
      }
    }
    return { tables: out, fields };
  }

  /**
   * Each column of the cells a result wrote, and each table of the cells
   * (its columns' means), by the categories of the field `by`
   * (`diagnostics.js` `tableBy`, `frameBy`), at most `top` rows each with how many
   * it has in all: both read at the result's cells, a labeling's and the
   * field's categories as the dataset presents them now, a column of
   * numbers as the result holds it. Refused for a field that is no labeling
   * a computation reads, and for a result that wrote neither; none for a result whose values are not here (reading never
   * computes).
   */
  async function tablesBy(result, method, by, top, signal) {
    const fields = labelingCandidates(state);
    const named = fieldNamed(state, by);
    const grouping = fields.find(({ field }) => field === named);
    if (grouping === undefined) {
      throw new ActionRefused(`${quoteName(by)} is no categorical field here; by names one of ${listNames(fields.map(field => field.shown))}.`, { code: 'table-by-unknown', type: 'compute.result' });
    }
    const columns = outputsOf(method, result.recipe.params).filter(output => STRUCTURES[output.structure].slot === 'obs' || output.structure === 'obsm.table');
    if (columns.length === 0) {
      throw new ActionRefused(`${quoteName(resultName(result))} wrote no column and no table of the cells to answer by ${quoteName(grouping.shown)}; its numbers and tables are its own.`, { code: 'table-by-unwritten', type: 'compute.result' });
    }
    if (computed.statusOf(result.id)?.made !== true) return [];
    const { frameBy, tableBy } = await loadDiagnostics();
    const groups = await groupsAt(result, grouping.field, signal);
    const out = [];
    for (const output of columns) {
      // Every output the recipe writes is mounted with it.
      const { key } = presentedRef(/** @type {NonNullable<ReturnType<typeof elementOfRole>>} */ (elementOfRole(result, method, output.role)));
      if (output.structure === 'obsm.table') {
        const table = await frameBy(/** @type {any} */ (await readRole(result, method, output.role, signal)).frame, groups, signal);
        out.push({ column: key, columns: table.columns, rows: table.rows.slice(0, top), of: table.rows.length });
        continue;
      }
      const column = STRUCTURES[output.structure].encoding === 'categorical'
        ? { key, ...(await obsAtScope(result, key, 'codes', signal)) }
        : { key, read: await readRole(result, method, output.role, signal) };
      const table = await tableBy(column, groups, signal);
      out.push({ column: key, columns: table.columns, rows: table.rows.slice(0, top), of: table.rows.length });
    }
    return out;
  }

  removers.push(actions.provide('compute.result', async ({ result: name, top = 20, component, by }, { meta, signal }) => {
    await computed.looked(signal);
    const all = details(name, { withheld: meta?.summariesOnly === true });
    const result = indexOf(computed.value()).byId.get(all.id);
    const method = resultMethodOf(result.method);
    const byField = by === undefined ? {} : { by: await tablesBy(result, method, by, top, signal) };
    const { tables, fields } = await tablesOf(result, method, top, by);
    return {
      result: all.result, method: all.method, state: all.state, recipe: all.recipe, elements: all.elementsAbout.map(snakeElement), summary: all.summary,
      genes: await genesOf(result, method, { top, component }),
      tables,
      diagnostics: all.diagnostics.map(each => ({ id: each.id, title: each.title })),
      ...byField,
      of: groupsDrawn(result, fields),
      notes: all.notes, reference: all.reference, reference_line: all.referenceLine, differs_from_reference: all.differsFromReference, cite: all.cite, stale: all.stale, stale_reasons: all.staleReasons, other_cells: all.otherCells?.sentence ?? null,
    };
  }));

  removers.push(actions.provide('compute.options', ({ method: id }) => ({ method: id, options: optionAnswers(methodOf(id)) })));

  /**
   * A price's time by name: `ms`, what the run is expected to take, and `most_ms`, the most it can where only the run
   * shows how much it does (`price-said.js` `timeSaid`), else null.
   */
  const timesNamed = time => {
    const { kind } = timeSaid({ ...time, atLeast: isLeast(time) });
    return { ms: expectedMs(time), most_ms: kind === 'usual' || kind === 'ceiling' ? time.ms : null };
  };

  removers.push(actions.provide('compute.price', async ({ method: id, cells, options = [] }, { signal }) => {
    const method = methodOf(id);
    const params = { cells };
    for (const { option, value } of options) {
      if (!method.options.keys.includes(option)) {
        throw new ActionRefused(`${quoteName(option)} is no option of ${method.title}; its options are ${listNames(method.options.keys)}.`, { code: 'method-no-such-option', type: 'compute.price' });
      }
      params[option] = value;
    }
    // Priced with the values its run takes: checked and given their defaults by the run's own schema, as the
    // dispatcher does for the run (a root names its category alone, its cell then null).
    const definition = actions.catalog.get(method.action);
    const problem = schemaProblem(definition.params, params, method.action);
    if (problem !== null) throw new ActionRefused(problem.message, { code: 'method-option-value', type: 'compute.price' });
    const price = await priceRun(method.action, withDefaults(definition.params, params), { signal });
    return {
      cells: price.cells, open_cells: state.pointCount,
      ...timesNamed(price), most_why: price.mostWhy, peak_bytes: price.peakBytes, download_bytes: price.downloadBytes, workers: price.workers, transport: price.transport, estimated: price.estimated,
      passes: price.passes, matrix_reads: price.matrixReads, kept_bytes: price.keptBytes, keeps_bytes: price.keepsBytes, resident_bytes: price.residentBytes, reads: price.reads,
      steps: price.steps.map(step => ({ method: step.method, title: step.title, ...timesNamed(step), why: step.why, reuse: step.reuse })),
      limit: price.limit, smaller: price.smaller === null ? null : { cells: price.smaller.cells, ...timesNamed(price.smaller), peak_bytes: price.smaller.peakBytes },
      downloads: price.downloads.map(({ name, bytes }) => ({ name, bytes })), result_bytes: price.resultBytes,
      passed_over: price.passedOver.map(({ method: of, option, keys, instead }) => ({ method: of, option, keys, instead_of: instead })),
      inputs_of_other_cells: price.inputsApart.map(({ sentence }) => sentence),
      words: price.words,
    };
  }));

  removers.push(actions.provide('compute.cancel', ({ run: place }) => ({ stopped: queue.cancel(place ?? null) })));

  return Object.freeze({
    queue,
    priceRun,
    /**
     * Learn, once the page is idle, what a price before this machine's first runs rests on: the round trip to a host on
     * this machine whose pace no pass measured (`data/anndata/reader/matrix-pass.js` `measureLinkAtRest`), then, as it
     * takes every core, the machine's own pace where none was measured here yet (`../worker-pool/pace-measure.js`).
     * Whether a price said before it is worth asking again.
     */
    learnPace: ofEngine(here => here.learnPace),
    fieldsCaution,
    /** The page's references (`reference.js`): the form opens the one it names, to offer its fields and price the run. */
    references: leases,
    /** A search on the queue that answers numbers and makes no step (`search.js`): `search(type, params, asked)`, `price(…)`. */
    search: Object.freeze({
      price: ofEngine(here => here.search.price),
      search: ofEngine(here => here.search.search),
    }),
    /** The mounted results as rows (`results.js`). */
    results: () => reads.rows(),
    /** What is said of one of them, by its id, where it is of other cells than the view shows now; null of any other. */
    otherCells: reads.otherCells,
    /** One result with its recipe in words, its numbers, the scanpy line and the differences. */
    result: details,
    /** One diagnostic of a result: its plot, its table, its picks and notes (`diagnostics.js`); null while it is not made. */
    diagnostic,
    /** The ligand-receptor results as tables of interactions (`interaction-reads.js`), which Communication draws. */
    interactions,
    /** The copy number results as tables along the genome (`copy-number-reads.js`), which the Genome heatmap draws. */
    copyNumber,
    /** The gene programs as each gene's score in each (`program-reads.js`), which Enrichment tests. */
    programs,
    /** A result's diagnostic where an agent names it, as a plot to draw (`analysis.picture`, `analysis.export`). */
    diagnosticTarget,
    /** How the genes of one gene axis of a modality are named, by the data mapping: the names shown, and the file's. */
    geneNames,
    /** The file's own set of the keys a `result` input reads, as a run finds it (`candidates.js` `storedResultKeys`); null for none. */
    fileResultKeys: resolver.fileResultKeys,
    /** The latent spaces of a reference held open that cells can be projected onto, Automatic's first (`resolve.js` `projectableLatents`). */
    referenceLatents: resolver.referenceLatents,
    /** The actions that show a row's elements (`landing.js`). */
    showActions: row => landing.showActions(row),
    /** The actions on the cells a row's elements tell apart: the unsure highlighted, the flagged hidden (`landing.js`). */
    cellActions: row => landing.cellActions(row),
    /** What a correction carries over: whether there is anything, its actions with one price, and their run (`carry-over.js`). */
    carryOver,
    /** What Run again of a step of the history asks now, and why it cannot be asked (`results.js`). */
    stepAgain: (step, params) => reads.stepAgain(step, params),
    /** The runs that follow a result: whether there are any left, their actions with one price, and their run (`follow-ups.js`). */
    followUps,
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
      const method = METHODS.find(each => each.action === type);
      // Its recipe is not known here: the elements its defaults write.
      if (method === undefined) return null;
      const outputs = outputsOf(method, method.options.defaults());
      return landingMs(landingKindOf(method, outputs), outputs.length);
    },
    remove() {
      for (const remove of removers.splice(0)) remove();
      leases?.letGo();
      computed.provide({ make: null, lands: null });
      engine?.close();
      queue.close();
    },
  });
}
