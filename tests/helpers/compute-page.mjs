/**
 * Compute on a page without a browser, for the contract tests of the run,
 * the queue and the price (`tests/compute-run-contract.test.mjs`): the
 * computed page of `computed-page.mjs` (a dataset with a latent space open
 * in a reader of its own over a storage on disk, a real `DataState` and the
 * page's computed data), the page's worker pool on real threads
 * (`node-pool-workers.mjs`), a real dispatcher with the `compute.*`
 * definitions and Compute installed on it (`app/compute/actions.js`), and
 * a real history that records its steps. The kernels are the product's;
 * nothing of a run is faked.
 */
import { computeActions } from '../../assets/js/app/actions/definitions/compute.js';
import { installCompute } from '../../assets/js/app/compute/actions.js';
import { CancellableJob } from '../../assets/js/app/jobs/cancellable-job.js';
import { forgetMeasured } from '../../assets/js/app/compute/price.js';
import { createComputedDomain } from '../../assets/js/app/state/domains/computed.js';
import { forgetGangWorkers } from '../../assets/js/app/worker-pool/frame-watch.js';
import { forgetKernelNs } from '../../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../../assets/js/app/worker-pool/worker-pool.js';
import { createCellIdentity } from '../../assets/js/data/cell-identity.js';
import { resetMemoryModel } from '../../assets/js/data/memory-budget.js';
import { holdMachine } from '../../assets/js/utils/machine.js';
import { makePage } from '../history-fake-page.mjs';
import { array, categorical, dense, mapping, minimalAnnData, sparse } from './anndata-store.mjs';
import { openComputedPage } from './computed-page.mjs';
import { pickedFolder } from './mounted-twins.mjs';
import { installPoolWorkers } from './node-pool-workers.mjs';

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
 * `n`), an embedding to open on, the group as `cell_type`. `graph`: it also
 * stores a neighbor graph (`connectivities`, each cell joined to the two
 * before and after it in its group) with its scanpy record; `labels`: it
 * also stores a column `leiden`; `broken`: that many of its first latent
 * rows hold a value that is not finite.
 *
 * @returns {{files: Map<string, File>, rootName: string}} A folder a person picked
 */
export function plantedDataset({ n = 480, graph = false, labels = false, broken = 0 } = {}) {
  const latent = plantedLatent({ n, broken });
  const obs = { cell_type: categorical(Int8Array.from({ length: n }, (_, cell) => groupOf(cell)), [...GROUPS]) };
  if (labels) obs.leiden = categorical(Int8Array.from({ length: n }, (_, cell) => cell % 2), ['0', '1']);
  const extra = {};
  if (graph) {
    // Within a group the cells are every fourth one: each is joined to the two before and after it there.
    const indptr = new Int32Array(n + 1);
    const indices = [];
    for (let cell = 0; cell < n; cell++) {
      const row = [-2, -1, 1, 2].map(step => cell + step * GROUPS.length).filter(other => other >= 0 && other < n);
      indices.push(...row);
      indptr[cell + 1] = indices.length;
    }
    extra.obsp = mapping({ connectivities: sparse({ indptr, indices: Int32Array.from(indices), data: new Float32Array(indices.length).fill(1), shape: [n, n] }) });
    const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
    extra.uns = mapping({ neighbors: mapping({ connectivities_key: text('connectivities'), params: mapping({ use_rep: text(LATENT.key), method: text('umap') }) }) });
  }
  const tree = minimalAnnData({
    nObs: n, genes: ['gene-a', 'gene-b'], obs,
    obsm: mapping({
      X_umap_2d: dense(Float32Array.from({ length: n * 2 }, (_, at) => latent[(at >> 1) * LATENT.width + (at & 1)]), [n, 2]),
      [LATENT.key]: dense(latent, [n, LATENT.width]),
    }),
    extra,
  });
  return pickedFolder(tree, 'planted.zarr');
}

/**
 * @param {import('node:test').TestContext} t
 * @param {{isolated?: boolean, extra?: object[], provide?: Function, dataset?: object, pool?: object, owners?: object}} [options] - `isolated`: whether
 *   the page shares memory with its workers (the first transport) or hands buffers over (the second); `dataset`:
 *   the fixture's options (`plantedDataset`); `pool`: the history's value pool (one that keeps arrays in storage);
 *   `owners`: what the owner of a toy domain says beyond capture and restore (`history-fake-page.mjs`)
 * @returns {Promise<Object>} The computed page, with `dispatcher`, `history`, `compute`, `act` (an action's
 *   outcome), `step` (the step it made), `fake` (the fake page the history's other domains are held by,
 *   `history-fake-page.mjs`: what a toy action of a test changes) and `offers` (what each finished run's
 *   notification offered: `{message, label, run}`)
 */
export async function openComputePage(t, { isolated = true, extra = [], provide = () => {}, dataset = {}, pool = undefined, owners = {} } = {}) {
  installPoolWorkers(t);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: isolated });
  holdMachine({ cores: 5, gangWorkers: null });
  forgetKernelNs();
  forgetGangWorkers();
  forgetMeasured();
  resetMemoryModel();
  const page = await openComputedPage(t, { source: plantedDataset(dataset) });
  page.state.setCellIdentity(createCellIdentity({ nObs: page.n }));
  // The data mapping's own stage of a neighbor graph reads it through the loaders of a published dataset, which
  // this page has none of: a change of the graph is taken as it is (and a mapped graph bound again reads nothing),
  // every other group through the state's own path.
  page.state.rebindMappedArrays = async () => {};
  const applyMapping = page.state.applyDataMapping.bind(page.state);
  page.state.applyDataMapping = async (next, how) => {
    if (next.knn !== page.state.dataMapping.knn) page.state.dataMapping = Object.freeze({ ...page.state.dataMapping, knn: next.knn });
    if (JSON.stringify(next) !== JSON.stringify(page.state.dataMapping)) await applyMapping(next, how);
  };
  const viewer = { getSnapshotViews: () => [], getLiveViewHidden: () => false, getViewLayout: () => ({ mode: 'grid', activeId: 'live', liveViewHidden: false }), isSelectionGestureActive: () => false };
  let history = null;
  let compute = null;
  const offers = [];
  const made = await makePage({
    pool,
    owners: () => ({ ...owners, computed: createComputedDomain({ computed: page.computed, viewer }) }),
    extra: [...computeActions, ...extra],
    reapplyMs: type => compute.reapplyMs(type),
    provide: dispatcher => {
      compute = installCompute({
        actions: dispatcher, state: page.state, viewer, computed: page.computed,
        getAdapter: () => page.adapter, getHistory: () => history, datasetKey: () => DATASET_KEY,
        // A page without a document shows no notification: the job is the product's, told to show none. What a
        // finished run's notification offers (a result that was not shown: Show) is kept for a test to press.
        makeJob: options => new CancellableJob({
          ...options, notifyAfterMs: Infinity, failureNotice: false,
          notifications: { success: (message, { action }) => { offers.push({ message, label: action.label, run: action.run }); } },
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
  return { ...page, fake: made.page, dispatcher: made.dispatcher, history, compute, offers, viewer, act: made.act, step: made.step };
}
