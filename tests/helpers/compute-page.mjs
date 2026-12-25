/**
 * Compute on a page without a browser, for the contract tests of the run,
 * the queue and the price (`tests/compute-run-contract.test.mjs`,
 * `compute-run-paths-contract`) and of a computation's steps in the
 * history (`compute-history-contract`): the computed page of
 * `computed-page.mjs` (a dataset with a latent space open in a reader of
 * its own over a storage on disk, a real `DataState` and the page's
 * computed data), the page's worker pool on real threads
 * (`node-pool-workers.mjs`), a real dispatcher with the `compute.*`
 * definitions and Compute installed on it (`app/compute/actions.js`), and
 * a real history that records its steps. The kernels are the product's;
 * nothing of a run is faked. With what the files read of it: the steps
 * recorded, the queue's events, the results this browser keeps and a
 * result's elements. Counts to plant are `compute-counts.mjs`'s.
 */
import assert from 'node:assert/strict';

import { coloringActions } from '../../assets/js/app/actions/definitions/coloring.js';
import { computeActions } from '../../assets/js/app/actions/definitions/compute.js';
import { fieldActions } from '../../assets/js/app/actions/definitions/fields.js';
import { filterActions } from '../../assets/js/app/actions/definitions/filters.js';
import { mappingActions } from '../../assets/js/app/actions/definitions/mapping.js';
import { installCompute } from '../../assets/js/app/compute/actions.js';
import { CancellableJob } from '../../assets/js/app/jobs/cancellable-job.js';
import { forgetMeasured } from '../../assets/js/app/compute/price.js';
import { indexOf } from '../../assets/js/app/compute/computed-value.js';
import { provideAnnDataCopyAction } from '../../assets/js/app/history/anndata-copy-save.js';
import { getNotificationCenter } from '../../assets/js/app/notification-center.js';
import { referenceCellsRequestOf } from '../../assets/js/app/compute/reference.js';
import { installFieldActions } from '../../assets/js/app/state/actions/field-actions.js';
import { createComputedDomain } from '../../assets/js/app/state/domains/computed.js';
import { createFieldOverlaysDomain } from '../../assets/js/app/state/domains/field-overlays.js';
import { forgetGangWorkers } from '../../assets/js/app/worker-pool/frame-watch.js';
import { forgetKernelRuns } from '../../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../../assets/js/app/worker-pool/worker-pool.js';
import { AnnDataReaderClient } from '../../assets/js/data/anndata-reader-client.js';
import { BaseAnnDataAdapter } from '../../assets/js/data/base-anndata-adapter.js';
import { categoricalStorageForCount } from '../../assets/js/data/categorical-storage-contract.js';
import { createCellIdentity } from '../../assets/js/data/cell-identity.js';
import { removeComputedResults } from '../../assets/js/data/kept/computed-results.js';
import { keptCatalog } from '../../assets/js/data/kept/catalog.js';
import { memoryReport, resetMemoryModel, setWorkingSet } from '../../assets/js/data/memory-budget.js';
import { holdMachine } from '../../assets/js/utils/machine.js';
import { publicLink } from '../../assets/js/formats/io/link-credentials.js';
import { makePage } from '../history-fake-page.mjs';
import { annData, array, categorical, dense, group, mapping, minimalAnnData, sparse, stringFrame } from './anndata-store.mjs';
import { openComputedPage } from './computed-page.mjs';
import { pickedFolder } from './mounted-twins.mjs';
import { installPoolWorkers } from './node-pool-workers.mjs';
import { storedInPriority } from './stored-order.mjs';

/** What names the fixture in a recipe. */
export const DATASET_KEY = 'planted';

/** The latent space of the fixture, and its columns. */
export const LATENT = Object.freeze({ key: 'X_scVI', width: 8 });

/** The groups planted in the fixture's latent space. */
export const GROUPS = Object.freeze(['alpha', 'beta', 'gamma', 'delta']);

const groupOf = cell => cell % GROUPS.length;

/**
 * The fixture's latent space: `n` rows of `LATENT.width`, each group
 * planted apart on a column of its own; the same values for the same `n`.
 * `broken`: that many of its first rows hold a value that is not finite.
 *
 * @returns {Float32Array}
 */
export function plantedLatent({ n = 480, broken = 0 } = {}) {
  // A fixed stream of numbers in [0, 1): the fixture is the same on every run.
  let seed = 0x2545f491;
  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 2 ** 32;
  };
  const latent = new Float32Array(n * LATENT.width);
  for (let cell = 0; cell < n; cell++) {
    for (let column = 0; column < LATENT.width; column++) {
      const centre = column === groupOf(cell) ? 6 : 0;
      latent[cell * LATENT.width + column] = centre + (next() + next() + next() - 1.5);
    }
  }
  for (let cell = 0; cell < broken; cell++) latent[cell * LATENT.width + 1] = NaN;
  return latent;
}

/**
 * A dataset with a latent space a computation can read: `n` cells in four
 * groups planted apart in `X_scVI` (8 columns; the same values for the same
 * `n`), an embedding to open on, the group as `cell_type` (none with
 * `categorical: false`: then it stores no categorical column). `graph`: it
 * also stores a neighbor graph (`connectivities`, each cell joined to the two
 * before and after it in its group) with its scanpy record; `distances`
 * beside it, the record naming them: a directed graph of each cell to the
 * next cell and to the next of its group; `record`: what the graph's
 * record says it was made with (`{use_rep, n_pcs, n_neighbors}`, each left out where
 * scanpy was told none; the planted latent's key unless said), `false`
 * for a graph stored with no record; `obsm`: arrays stored in its `obsm`
 * beside the latent space and the embedding, by key; `labels`: it
 * also stores a column `leiden`; `broken`: that many of its first latent
 * rows hold a value that is not finite; `X` (with its `genes`): the
 * expression matrix it stores, else one of zeros over two genes; `layers`:
 * the matrices it stores beside it, by name; `uns`: entries of its `uns`
 * (beside a graph's record); `obs`: columns of its cells, by name, beside
 * the group; `vars`:
 * columns of its genes (`var`); `latent: false`: it stores no latent space
 * (its embedding alone), and a key: it stores the planted latent space under
 * that key instead; `adt` (a count of cells): a MuData of two
 * modalities, `adt` (counts of three proteins, `PROTEINS`, or of those `panel` names, on that many of
 * the cells, spread over them: `adtMeasured`), the one it opens with (the
 * first, neither named for gene expression), and `hto` (the expression
 * matrix, on every cell), the cells' own columns and arrays at its root;
 * `modalityGroups`: `hto` stores the groups as a column of its own too
 * (`hto:cell_type`, as the page presents it), and `adt` too, on the cells
 * it measured, where `modalityGroups` is `'adt'`; `modalityGraph`: the graph
 * (with its distances and record where those are asked) is `hto`'s, in its
 * `obsp` and `uns` (`hto:connectivities`), not the root's;
 * `modalityElements`: each modality's own `obsm` and `uns` entries, by
 * modality (`{hto: {obsm, uns}, adt: {obsm, uns}}`; `adt`'s on the cells it
 * measured, in its row order); `groups`: the categories the planted groups
 * are named by (`GROUPS` unless said); `priority`: a seed, for the same
 * cells stored in the priority order of that seed (`stored-order.mjs`), as
 * `prepare()` stores a dataset (one modality only); `stored`: what the
 * store's tree is made of before it is written (`rechunked`; one modality
 * only).
 *
 * @returns {{files: Map<string, File>, rootName: string}} A folder a person picked
 */
export function plantedDataset({
  n = 480, graph = false, distances = false, record = { use_rep: LATENT.key }, labels = false, categorical: types = true, broken = 0, X = undefined, genes = ['gene-a', 'gene-b'], layers = {},
  uns = {}, obs: cellColumns = {}, vars = {}, obsm: arrays = {}, latent: held = true, stored = tree => tree, adt = null, panel = PROTEINS, modalityGroups = false, modalityGraph = false, modalityElements = {}, groups = GROUPS, priority = null,
} = {}) {
  const latent = plantedLatent({ n, broken });
  const grouped = () => categorical(Int8Array.from({ length: n }, (_, cell) => groupOf(cell)), [...groups]);
  const obs = types ? { cell_type: grouped(), ...cellColumns } : { ...cellColumns };
  if (labels) obs.leiden = categorical(Int8Array.from({ length: n }, (_, cell) => cell % 2), ['0', '1']);
  const extra = Object.keys(layers).length === 0 ? {} : { layers: mapping(layers) };
  const unsEntries = { ...uns };
  if (graph) {
    // Within a group the cells are every fourth one: each is joined to the two before and after it there.
    const indptr = new Int32Array(n + 1);
    const indices = [];
    for (let cell = 0; cell < n; cell++) {
      const row = [-2, -1, 1, 2].map(step => cell + step * GROUPS.length).filter(other => other >= 0 && other < n);
      indices.push(...row);
      indptr[cell + 1] = indices.length;
    }
    const graphs = { connectivities: sparse({ indptr, indices: Int32Array.from(indices), data: new Float32Array(indices.length).fill(1), shape: [n, n] }) };
    const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
    const scalar = value => array([BigInt(value)], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
    const said = {
      method: text('umap'),
      ...(record.use_rep === undefined ? {} : { use_rep: text(record.use_rep) }),
      ...(record.n_pcs === undefined ? {} : { n_pcs: scalar(record.n_pcs) }),
      ...(record.n_neighbors === undefined ? {} : { n_neighbors: scalar(record.n_neighbors) }),
    };
    const neighbors = { connectivities_key: text('connectivities'), params: mapping(said) };
    if (distances) {
      // Each cell to the next cell and to the next of its group: directed, as a neighbor search's distances are.
      const after = new Int32Array(n + 1);
      const listed = [];
      for (let cell = 0; cell < n; cell++) {
        listed.push(...[1, GROUPS.length].map(step => cell + step).filter(other => other < n));
        after[cell + 1] = listed.length;
      }
      graphs.distances = sparse({ indptr: after, indices: Int32Array.from(listed), data: Float32Array.from(listed, (_, at) => 1 + at % 3), shape: [n, n] });
      neighbors.distances_key = text('distances');
    }
    extra.obsp = mapping(graphs);
    if (record !== false) unsEntries.neighbors = mapping(neighbors);
  }
  // A modality's graph is in its own obsp, its record in its own uns.
  const modalityGraphs = graph && modalityGraph ? { obsp: extra.obsp, neighbors: unsEntries.neighbors } : null;
  if (modalityGraphs !== null) {
    delete extra.obsp;
    delete unsEntries.neighbors;
  }
  if (Object.keys(unsEntries).length > 0) extra.uns = mapping(unsEntries);
  const obsm = mapping({
    X_umap_2d: dense(Float32Array.from({ length: n * 2 }, (_, at) => latent[(at >> 1) * LATENT.width + (at & 1)]), [n, 2]),
    ...(held === false ? {} : { [held === true ? LATENT.key : held]: dense(latent, [n, LATENT.width]) }),
    ...arrays,
  });
  const tree = minimalAnnData({
    nObs: n, genes, X, obs, obsm,
    extra: { ...extra, ...(Object.keys(vars).length === 0 ? {} : { var: stringFrame(genes, vars) }) },
  });
  if (adt === null) return pickedFolder(stored(priority === null ? tree : storedInPriority(tree, priority)), 'planted.zarr');
  // A MuData store: the cells' own columns and arrays at the root, each modality its matrix and genes.
  const measured = adtMeasured(n, adt);
  const rows = new Uint32Array(n);
  measured.forEach((cell, row) => { rows[cell] = row + 1; });
  const cellNames = cells => Array.from(cells, cell => `cell-${cell}`);
  const proteins = dense(Float32Array.from({ length: adt * panel.length }, (_, at) => (at * 5) % 7), [adt, panel.length]);
  const muData = group({
    obs: tree.children.obs,
    obsm,
    ...extra,
    obsmap: group({ adt: array(rows, { dtype: '<u4' }), hto: array(Uint32Array.from({ length: n }, (_, cell) => cell + 1), { dtype: '<u4' }) }),
    mod: group({
      adt: annData({
        X: proteins, var: stringFrame([...panel]),
        obs: stringFrame(cellNames(measured), modalityGroups === 'adt' ? { cell_type: categorical(Int8Array.from(measured, cell => groupOf(cell)), [...groups]) } : {}),
        ...ownElements(modalityElements.adt ?? {}),
      }),
      hto: annData({
        X: tree.children.X, obs: stringFrame(cellNames(Array.from({ length: n }, (_, cell) => cell)), modalityGroups ? { cell_type: grouped() } : {}), var: tree.children.var,
        ...(modalityGraphs === null ? {} : { obsp: modalityGraphs.obsp }),
        ...ownElements({ obsm: modalityElements.hto?.obsm, uns: { ...(modalityGraphs?.neighbors === undefined ? {} : { neighbors: modalityGraphs.neighbors }), ...(modalityElements.hto?.uns ?? {}) } }),
      }),
    }, { 'mod-order': ['adt', 'hto'] }),
  }, { 'encoding-type': 'MuData', 'encoding-version': '0.1.0', axis: 0 });
  return pickedFolder(muData, 'planted.zarr');
}

/** A modality's own `obsm` and `uns` groups, each where it holds an entry. */
function ownElements({ obsm = {}, uns = {} }) {
  return {
    ...(Object.keys(obsm).length === 0 ? {} : { obsm: mapping(obsm) }),
    ...(Object.keys(uns).length === 0 ? {} : { uns: mapping(uns) }),
  };
}

/** The proteins the `adt` modality of a two-modality fixture measures (`plantedDataset`'s `adt`). */
export const PROTEINS = Object.freeze(['CD3', 'CD4', 'CD8']);

/**
 * The cells the `adt` modality of a two-modality fixture of `n` cells measures, `count` of them spread over the cells
 * (a cell is measured where the running share `count / n` passes a whole number): ascending original positions.
 *
 * @param {number} n
 * @param {number} count
 * @returns {Uint32Array}
 */
export function adtMeasured(n, count) {
  return Uint32Array.from({ length: n }, (_, cell) => cell).filter(cell => Math.floor(((cell + 1) * count) / n) > Math.floor((cell * count) / n));
}

/**
 * @param {import('node:test').TestContext} t
 * @param {{isolated?: boolean, extra?: object[], provide?: Function, dataset?: object, source?: object|null, pool?: object, owners?: object|((page: object) => object), started?: boolean, cellSubset?: object|null, vectorField?: object|null}} [options] - `isolated`: whether
 *   the page shares memory with its workers (the first transport) or hands buffers over (the second); `dataset`:
 *   the fixture's options (`plantedDataset`); `vectorField`: what draws landed arrows (`compute/actions.js`), none unless said; `source`: the folder opened in its place (a fixture's files, one of
 *   them changed); `cellSubset`: the request of the cells to open (`cell-subset-policy.js`; every cell unless said); `pool`: the history's value pool (one that keeps arrays in storage);
 *   `owners`: what the owner of a toy domain says beyond capture and restore, and the owners of further domains
 *   (`history-fake-page.mjs`), or what gives them of the computed page and its viewer; `started`:
 *   whether the dataset's first history has started (not started, a test starts it, as a dataset's starts once its
 *   starting view is applied)
 * @returns {Promise<Object>} The computed page, with `dispatcher`, `history`, `compute`, `act` (an action's
 *   outcome), `step` (the step it made), `fake` (the fake page the history's other domains are held by,
 *   `history-fake-page.mjs`: what a toy action of a test changes), `offers` (what each finished run's
 *   notification offered: `{message, label, run}`), `told` (what one said that offered nothing, however short its
 *   run), `withdrawn` (the cards taken back, by id: `offer-1` the first of `offers`) and `openDataset(key)` (the data source says another dataset,
 *   named `key`, is open: what Compute hears of it)
 */
export async function openComputePage(t, { isolated = true, extra = [], provide = () => {}, dataset = {}, source = null, pool = undefined, owners = {}, started = true, references = null, addressSeen = undefined, askCarryOver = null, cellSubset = null, vectorField = null } = {}) {
  installPoolWorkers(t);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: isolated });
  // Three cores: the pool's two workers make every gang one of several members, and a page starts no more threads
  // than that. Each thread loads every module of the pool worker, which is most of what a page costs a test.
  holdMachine({ cores: 3, gangWorkers: null });
  forgetKernelRuns();
  forgetGangWorkers();
  forgetMeasured();
  resetMemoryModel();
  const page = await openComputedPage(t, { source: source ?? plantedDataset(dataset), cellSubset });
  // Which cells are open and in which order, as the reader opened them.
  const { nObs = page.n, kept = null, openOrder = null } = page.client.cellSubset ?? {};
  page.state.setCellIdentity(createCellIdentity({ nObs, kept, openOrder }));
  // Which arrays are a tissue is asked of the open dataset, as `main.js` has the state ask it.
  page.state.setTissueSource(() => page.adapter);
  // The data mapping's own stages of a neighbor graph, of the genes, of the highly variable ones and of the values' log1p read
  // them through the loaders of a published dataset, which this page has none of: a change of any is taken as it is,
  // with what is said of the matrices' log1p (and a mapped graph bound again reads nothing), every other group through the
  // state's own path: a vector field is bound with a manager of none, for nothing here draws its arrows.
  page.state.rebindMappedArrays = async () => {};
  page.state.setMappingRuntime({ resetGeneAnalysis: () => {}, getBaseUrl: () => 'x/', createVectorFieldManager: () => null, getConnectivityGraph: () => null, replaceConnectivityGraph: () => {} });
  const applyMapping = page.state.applyDataMapping.bind(page.state);
  page.state.applyDataMapping = async (next, how) => {
    for (const group of ['knn', 'expression', 'highlyVariable', 'log1p']) {
      if (JSON.stringify(next[group]) !== JSON.stringify(page.state.dataMapping[group])) page.state.dataMapping = Object.freeze({ ...page.state.dataMapping, [group]: next[group] });
    }
    if (how?.log1pSaid !== undefined) page.state._log1pSaid = Object.freeze({ ...how.log1pSaid });
    if (JSON.stringify(next) !== JSON.stringify(page.state.dataMapping)) return applyMapping(next, how);
    page.state.emit?.('mapping:changed', { mapping: page.state.dataMapping, cause: 'apply', origin: how?.origin });
    return { changed: true, dropped: [] };
  };
  const viewer = { getSnapshotViews: () => [], getLiveViewHidden: () => false, getViewLayout: () => ({ mode: 'grid', activeId: 'live', liveViewHidden: false }), isSelectionGestureActive: () => false };
  let history = null;
  let compute = null;
  const offers = [];
  const told = [];
  const toldLines = [];
  const withdrawn = [];
  // What names the dataset open, and who hears another opened (`openDataset`), as the page's data source tells them.
  let datasetKey = DATASET_KEY;
  const datasetListeners = new Set();
  const made = await makePage({
    pool,
    started,
    owners: () => ({ ...(typeof owners === 'function' ? owners({ ...page, viewer }) : owners), computed: createComputedDomain({ computed: page.computed, viewer }) }),
    extra: [...computeActions, ...extra],
    reapplyMs: type => compute.reapplyMs(type),
    provide: dispatcher => {
      compute = installCompute({
        actions: dispatcher, state: page.state, viewer, computed: page.computed,
        getAdapter: () => page.adapter, getHistory: () => history, datasetKey: () => datasetKey, references, addressSeen, askCarryOver, vectorField,
        onDatasetChange: listener => {
          datasetListeners.add(listener);
          return () => datasetListeners.delete(listener);
        },
        // A page without a document shows no notification: the job is the product's, told to show none. What a
        // finished run's notification offers (a result that was not shown: Show) is kept for a test to press, and
        // answered with its card's id, as the cards answer; what one tells with nothing to offer (what the next steps
        // read, after a correction) is kept too, and the one line its card shows (`toldLines`).
        makeJob: options => new CancellableJob({
          ...options, notifyAfterMs: Infinity, failureNotice: false,
          notifications: {
            success(message, { action = null, line }) {
              if (action !== null) return `offer-${offers.push({ message, label: action.label, run: action.run })}`;
              toldLines.push(line);
              return `told-${told.push(message)}`;
            },
            dismiss: id => { withdrawn.push(id); },
          },
        }),
      });
      provide(dispatcher, page);
    },
  });
  history = made.history;
  t.after(() => {
    compute.remove();
    getWorkerPool().terminate();
    holdMachine(null);
    resetMemoryModel();
    if (before === undefined) delete globalThis.crossOriginIsolated;
    else Object.defineProperty(globalThis, 'crossOriginIsolated', before);
  });
  /** The page's data source says the dataset `key` names is open now (its listeners told). */
  const openDataset = key => {
    datasetKey = key;
    for (const listener of datasetListeners) listener();
  };
  return { ...page, fake: made.page, dispatcher: made.dispatcher, history, compute, offers, told, toldLines, withdrawn, viewer, act: made.act, step: made.step, openDataset };
}

/**
 * Have `page` (`openComputePage`) load its columns as the page's loader does (`data-loaders.js`
 * `loadObsFieldData`): a numeric column's values, a categorical's codes and categories; the notices of a load kept in
 * place of cards no page here draws.
 *
 * @param {import('node:test').TestContext} t
 * @param {Object} page
 * @returns {string[]} The notices, as they are told
 */
export function loadFieldsOf(t, page) {
  const notifications = getNotificationCenter();
  const loaded = [];
  const kept = { loading: notifications.loading, complete: notifications.complete, fail: notifications.fail };
  notifications.loading = message => `loading-${loaded.push(message)}`;
  notifications.complete = () => {};
  notifications.fail = () => {};
  t.after(() => Object.assign(notifications, kept));
  page.state.setFieldLoader(async descriptor => {
    const read = await page.adapter.getObsFieldData(descriptor.key);
    if (read.kind === 'category') return { codes: new (categoricalStorageForCount(read.categories.length, descriptor.key).TypedArrayClass)(read.data), categories: read.categories };
    return { values: new (read.dtype === 'float64' ? Float64Array : Float32Array)(read.data) };
  });
  return loaded;
}

/**
 * A compute page whose fields a person changes (`openComputePage` with its options): the `field.*` and `category.*`
 * actions the state alone answers and `field.duplicate`, the domain that holds what they change, the domains
 * `owners` gives besides, and a loader of its columns (`loadFieldsOf`).
 */
export async function openFieldsPage(t, options = {}) {
  const page = await openComputePage(t, {
    ...options,
    extra: [...fieldActions, ...coloringActions, ...filterActions, ...mappingActions, ...(options.extra ?? [])],
    owners: ({ state, viewer }) => ({
      'field-overlays': createFieldOverlaysDomain({ state, viewer, refreshUi: () => {} }),
      // What a saved AnnData reads of the state besides: none is made here.
      'gene-sets': { capture: () => ({ sets: [] }), restore: () => {} },
      highlights: { capture: () => ({ active: null, pages: [] }), restore: () => {} },
      colors: { capture: () => ({ views: [[]] }), restore: () => {} },
      ...options.owners?.({ state, viewer }),
    }),
    provide: (dispatcher, { state }) => {
      installFieldActions({ state, actions: dispatcher });
      dispatcher.provide('field.duplicate', async ({ field, name }) => {
        const at = state.getFields().findIndex(each => each.key === field.key && each._isDeleted !== true);
        return { name: (await state.duplicateField(field.source, at, name === undefined ? {} : { newKey: name })).newKey };
      });
      options.provide?.(dispatcher, { state });
    },
  });
  loadFieldsOf(t, page);
  return page;
}

/**
 * A field of the person's own beside the column `key` of the cells: a categorical column duplicated
 * (`field.duplicate`), a numeric one's values pushed (`field.push`), a value a cell of `values`.
 *
 * @param {Object} page
 * @param {string} key
 * @param {{name?: string, values?: Float32Array|null}} [options]
 * @returns {Promise<any>} The field
 */
export async function ownCopyOf(page, key, { name = `${key} of mine`, values = null } = {}) {
  const { state } = page;
  const place = state.obsData.fields.findIndex(field => (field._originalKey ?? field.key) === key && field._isUserDefined !== true);
  const made = values === null ? (await state.duplicateField('obs', place, { newKey: name })).newFieldIndex
    : state.upsertUserDefinedContinuousField({ key: name, values, operation: { type: 'notebook-push' } }).fieldIndex;
  return state.obsData.fields[made];
}

/**
 * The dataset of `page` (`openFieldsPage`) saved as an AnnData with the state shown (`history.anndata.save`), as an
 * agent has it saved.
 *
 * @param {Object} page
 * @param {{overwrite?: boolean}} [asked] - What the action is asked besides
 * @returns {Promise<{rows: Array<{kind: string, name: string, status: string, note: string|null}>, bytes: Uint8Array}>}
 */
export async function savedAnnData({ state, adapter, computed, dispatcher, history }, asked = {}) {
  const parts = [];
  let saved = null;
  const quiet = new Proxy({}, { get: () => () => 'card' });
  const stop = provideAnnDataCopyAction({
    dispatcher, state, computed, notifications: quiet,
    histories: { current: () => history },
    serializer: { writeShare: async () => ({ blob: new Blob(['a state file']) }) },
    adapter: () => adapter,
    datasetFacts: () => ({ name: 'planted' }),
    createSpool: async () => ({ write: async part => { parts.push(part); }, finish: async () => new Blob(parts), discard: async () => {} }),
    version: () => '0.0.0',
  });
  try {
    const { outcome } = await dispatcher.dispatch('history.anndata.save', asked, {
      origin: 'host', host: 'python', saveFile: blob => { saved = blob; },
    });
    return { rows: outcome.rows, bytes: new Uint8Array(await saved.arrayBuffer()) };
  } finally {
    stop();
  }
}

/**
 * Palantir, a method in two parts, priced on a page of `n` cells, handed over, whose diffusion map is made and whose
 * root is the first group of `cell_type`: in all the room there is (`held`), and in the most room in which its price
 * still says a limit (`tight`, priced with `low` bytes left free), found by halving from four times `held`'s peak.
 * `room(bytes)` leaves that many bytes free again.
 *
 * @param {import('node:test').TestContext} t
 * @param {number} n - The cells of the page
 */
export async function palantirPricedTightest(t, n) {
  const page = await openComputePage(t, { isolated: false, dataset: { n } });
  const codes = Uint8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length);
  Object.assign(page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type'), { categories: [...GROUPS], codes, loaded: true });
  // A small room lets the page's fields go: the root's is loaded again, its loading said to no card here.
  const notifications = getNotificationCenter();
  const kept = { loading: notifications.loading, complete: notifications.complete, fail: notifications.fail };
  Object.assign(notifications, { loading: () => 'loading', complete: () => {}, fail: () => {} });
  t.after(() => Object.assign(notifications, kept));
  page.state.setFieldLoader(async () => ({ codes }));
  t.after(() => setWorkingSet('elsewhere', 0));
  const room = bytes => {
    setWorkingSet('elsewhere', 0);
    const { allowanceBytes, workingSetBytes } = memoryReport();
    setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - bytes));
  };
  const params = { root: { field: 'cell_type', category: GROUPS[0], cell: null }, knn: 10 };
  await page.act('compute.palantir-diffmap', {});
  const priceIn = bytes => {
    room(bytes);
    return page.compute.priceRun('compute.palantir', params);
  };
  const held = await priceIn(Number.MAX_SAFE_INTEGER);
  let low = 0;
  let high = 4 * held.peakBytes;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if ((await priceIn(middle)).limit !== null) low = middle;
    else high = middle;
  }
  return { page, params, room, held, low, tight: await priceIn(low) };
}

/** The steps of the history in use, oldest first, each as `[label, group's title or null, action type]`. */
export function stepsOf(history) {
  const tree = history.snapshot().histories.find(each => each.id === history.snapshot().activeHistory) ?? history.snapshot().histories[0];
  const groups = new Map(tree.groups.map(group => [group.id, group.name]));
  return tree.steps.filter(step => step.parent !== null).map(step => [step.label, groups.get(step.group) ?? null, step.type, step.sentence]);
}

/** The queue's events as short words, one a change of what a run is doing. */
export function heard(compute) {
  const events = [];
  compute.queue.subscribe(event => {
    const words = [event.kind, event.run.method, event.run.kind, event.outcome ?? ''].filter(word => word !== '').join(' ');
    // Progress is told many times a run; every other event once.
    if (event.kind !== 'progress' || events[events.length - 1] !== words) events.push(words);
  });
  return events;
}

/**
 * What a run answered (`ran`) gone from the page's state and from this browser: asked again, it is computed again.
 * (`compute.remove` alone keeps its values, for Undo, and the same recipe is then answered from them.)
 *
 * @param {Awaited<ReturnType<typeof openComputePage>>} page
 * @param {{result: string, arrays: Array<{slot: string, key: string}>}} ran
 */
export async function removeForGood(page, ran) {
  await page.act('compute.remove', { result: `${ran.arrays[0].slot}/${ran.arrays[0].key}` });
  const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === ran.result);
  assert.deepEqual(await removeComputedResults([`result:${record.path}`], page.disk.environment), { removed: 1, held: 0 });
}

/**
 * The values this browser keeps of every result but `except` gone, as when their room is taken: no result is shown
 * meanwhile (every step undone, and done again after). A scope lives while a result of it is kept: `except` names one
 * where a result is of some cells.
 *
 * @param {Awaited<ReturnType<typeof openComputePage>>} page
 * @param {string[]} [except]
 */
export async function removeValues({ history, disk }, except = []) {
  let undone = 0;
  for (; history.canUndo(); undone++) await history.undo();
  const records = (await keptCatalog(disk.environment).list()).filter(({ kind, id }) => kind === 'computed' && !except.includes(id));
  assert.deepEqual(await removeComputedResults(records.map(({ path }) => `result:${path}`), disk.environment), { removed: records.length, held: 0 });
  for (; undone > 0; undone--) await history.redo();
}

/** The computed results this browser keeps of the open dataset, by id. */
export const keptIds = async page => (await keptCatalog(page.disk.environment).list()).filter(record => record.kind === 'computed').map(record => record.id).sort();

/** The history of `page` as a file saves it: its trees and every value they name (a session of recipes: no values of a result). */
export function historyOf({ history }) {
  const saved = history.snapshot();
  const values = new Map();
  for (const tree of saved.histories) {
    for (const step of tree.steps) for (const hash of [...Object.values(step.before), ...Object.values(step.after)]) values.set(hash, history.pool.get(hash));
  }
  return { saved, values };
}

/** Open `historyOf`'s in `page`. */
export const openHistory = (page, { saved, values }) => page.history.load(saved, { values });

/** One element of a mounted result, read whole from the computed store. */
export const readElement = (page, id, slot, key, modality = null) => page.adapter.computedRead(id, { slot, key, modality });

/** The id of the mounted result that wrote the element `name` (`slot/key`). */
export const idOf = (page, name) => indexOf(page.computed.value()).byKey.get(name).result.id;

/** The link a reader measures of a file of this machine (`AnnDataReaderClient.linkMeasurement`). */
export const LOCAL_LINK = Object.freeze({ latencyMs: 0, bytesPerMs: null, backgroundConcurrency: 1, protocol: null });

/**
 * A planted dataset open as a reference is (`app/compute/reference.js`): in
 * a reader of its own at the share of its cells `cells` asks
 * (`reference_cells`), held by one holder of the lease's shape. `link`: what
 * its reader measured of its link (`LOCAL_LINK`: a file of this machine).
 *
 * @param {import('node:test').TestContext} t
 * @param {{dataset?: object, source?: object|null, cells?: number|null, key?: string, title?: string, link?: object|null}} [options] -
 *   `source`: a dataset of its own (a folder a person picked) instead of the planted one
 * @returns {Promise<Object>} The holder, with `opened`: how many holders were handed out
 */
export async function openReferenceLease(t, { dataset = {}, source = null, cells = null, key = 'sample:planted', title = 'Planted reference', link = LOCAL_LINK } = {}) {
  const client = new AnnDataReaderClient();
  t.after(() => client.close());
  await client.open(source ?? plantedDataset(dataset), { reference: { cellSubset: referenceCellsRequestOf(cells) } });
  const adapter = new BaseAnnDataAdapter(client);
  await adapter.initialize({ firstView: false });
  let released = false;
  return {
    key: `${key}|cells:${cells ?? 'all'}|modality:auto`,
    identity: Object.freeze({ id: key, version: null, persists: true }),
    digest: `digest-of-${key}`,
    title,
    description: Object.freeze({ nObs: client.nObs }),
    adapter,
    client,
    link: () => link,
    scopeOf: async subset => client.defineScope(subset),
    release() { released = true; },
    get released() { return released; },
  };
}

/**
 * References of planted datasets as a run takes them (`createReferences`'
 * `resolve`, `acquire`, `peek`): each name a planted dataset (`datasets`,
 * by the name `reference` gives; with `link`, one over a link), opened at
 * the share its params ask, and each acquired with what it was asked
 * (`acquired`). As `createReferences` holds them: the holders of one
 * reference share its reader while any holds it, and the page keeps the last
 * one a run mapped onto (`keepLast`, `letGo`, `forDataset`, `kept`), let go
 * when another is opened; once no one holds it, the next acquire opens it
 * again (`opened` counts the openings).
 *
 * @param {import('node:test').TestContext} t
 * @param {Record<string, {dataset?: object, source?: object|null, link?: object|null}>} datasets - `source`: a dataset of
 *   its own (a folder a person picked) instead of the planted one
 */
export function referencesOf(t, datasets) {
  /** Each acquired: `{params, options, lease}`. */
  const acquired = [];
  const kindOf = name => (datasets[name]?.link === undefined ? 'sample' : 'link');
  // A link is keyed and titled by its public form, as `createReferences` keys it.
  const where = name => `${kindOf(name)}:${kindOf(name) === 'link' ? publicLink(name) : name}`;
  const resolve = async params => {
    if (datasets[params.reference] === undefined) throw new Error(`No planted reference is named ${params.reference}.`);
    const kind = kindOf(params.reference);
    return { resolved: { kind, value: params.reference }, key: `${where(params.reference)}|cells:${params.reference_cells ?? 'all'}|modality:auto` };
  };
  const open = params => openReferenceLease(t, {
    dataset: datasets[params.reference].dataset ?? {}, source: datasets[params.reference].source ?? null, cells: params.reference_cells ?? null, key: where(params.reference),
    title: kindOf(params.reference) === 'link' ? publicLink(params.reference) : params.reference, link: datasets[params.reference].link ?? LOCAL_LINK,
  });
  /** Each reference open, by its key: its opening and how many hold it. */
  const readers = new Map();
  let opened = 0;
  /** A holder of the reader of `key`, released on its own; the last release lets the reader go. */
  const holderOn = async (key, reader) => {
    reader.holders += 1;
    const lease = await reader.lease;
    let released = false;
    return {
      ...lease,
      release() {
        if (released) return;
        released = true;
        reader.holders -= 1;
        if (reader.holders === 0 && readers.get(key) === reader) readers.delete(key);
      },
      get released() { return released; },
    };
  };
  /** The page's hold on the last reference a run mapped onto: `{lease, dataset}`. */
  let kept = null;
  const letGo = () => {
    const before = kept;
    kept = null;
    before?.lease.release();
  };
  const holderOf = async params => {
    const { key } = await resolve(params);
    let reader = readers.get(key);
    if (reader === undefined) {
      if (kept !== null && kept.lease.key !== key) letGo();
      reader = { lease: open(params), holders: 0 };
      opened += 1;
      readers.set(key, reader);
    }
    return holderOn(key, reader);
  };
  return {
    acquired,
    resolve,
    get opened() { return opened; },
    async acquire(params, options = {}) {
      const lease = await holderOf(params);
      acquired.push({ params, options, lease });
      return lease;
    },
    async peek(params) {
      const { key } = await resolve(params);
      const reader = readers.get(key);
      return reader === undefined ? null : holderOn(key, reader);
    },
    async keepLast(lease, { dataset }) {
      if (lease.released || (kept !== null && kept.lease.key === lease.key && kept.dataset === dataset)) return;
      const reader = readers.get(lease.key);
      if (reader === undefined) return;
      const before = kept;
      kept = { lease: await holderOn(lease.key, reader), dataset };
      before?.lease.release();
    },
    letGo,
    forDataset(dataset) {
      if (kept !== null && kept.dataset !== dataset) letGo();
    },
    kept: () => (kept === null ? null : { key: kept.lease.key, title: kept.lease.title, cells: kept.lease.description.nObs }),
    onChanged: () => () => {},
  };
}
