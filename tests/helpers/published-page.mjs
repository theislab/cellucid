/**
 * A dataset opened and published as a person's page does it, with no
 * browser, for what reads the page whole (`cell-export-page.mjs`, the
 * analyses on awkward data):
 *
 * - the input opened as the page opens a file or a folder
 *   (`AnnDataFileSource`, made the active source, so the page's `anndata://`
 *   reads reach it: `openActive`);
 * - staged and published into a `DataState` as `app/dataset/publication.js`
 *   stages and publishes a dataset: its generation and data mapping, its
 *   positions, its obs fields, its cell identity, and the gene list read
 *   after the first view (`publish`);
 * - Compute installed on the page as the app installs it
 *   (`app/compute/actions.js`, on the page's worker pool, its threads real:
 *   `node-pool-workers.mjs`; `installComputeOn`).
 *
 * A viewer with no GPU stands in: every method the state calls on it
 * exists and draws nothing.
 */
import { computeActions } from '../../assets/js/app/actions/definitions/compute.js';
import { installCompute } from '../../assets/js/app/compute/actions.js';
import { forgetMeasured } from '../../assets/js/app/compute/price.js';
import { stageDatasetPositionPayload } from '../../assets/js/app/dataset-reload-outcome.js';
import { CancellableJob } from '../../assets/js/app/jobs/cancellable-job.js';
import { DataState } from '../../assets/js/app/state/core/data-state.js';
import { createComputedDomain } from '../../assets/js/app/state/domains/computed.js';
import { createMappingLayoutProvider } from '../../assets/js/app/state/managers/mapping-manager.js';
import { forgetGangWorkers } from '../../assets/js/app/worker-pool/frame-watch.js';
import { forgetKernelRuns } from '../../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../../assets/js/app/worker-pool/worker-pool.js';
import { AnnDataFileSource } from '../../assets/js/data/anndata-file-source.js';
import { anndataCellIdentity, anndataCellPriority } from '../../assets/js/data/anndata-provider.js';
import {
  createObsFieldLoader, createVarFieldLoader, getEmbeddingsMetadata, loadDatasetGeneration, loadMappingCandidates,
} from '../../assets/js/data/data-loaders.js';
import { getDataSourceManager } from '../../assets/js/data/data-source-manager.js';
import { MAPPING_CANDIDATES_ROUTE, resolveAnnDataMapping } from '../../assets/js/data/dataset-mapping.js';
import { DimensionManager } from '../../assets/js/data/dimension-manager.js';
import { resetMemoryModel } from '../../assets/js/data/memory-budget.js';
import { holdMachine } from '../../assets/js/utils/machine.js';
import { makePage } from '../history-fake-page.mjs';
import { installPoolWorkers } from './node-pool-workers.mjs';
import './anndata-reader-in-process.mjs';

/** A viewer with one view and no GPU: every method the state calls on it exists. */
function headlessViewer() {
  const own = {
    getSnapshotViews: () => [],
    getViewLayout: () => ({ mode: 'grid', activeId: 'live', liveViewHidden: false }),
    getCentroidFlags: () => ({ points: false, labels: false }),
    getCamerasLocked: () => true,
    getFocusedViewId: () => 'live',
    isDisposed: () => false,
  };
  return new Proxy(own, { get: (target, key) => (key in target ? target[key] : () => undefined) });
}

/** The input opened as the page opens a picked file or folder, the active source from now on. */
export async function openActive(t, source, datasetId) {
  const opened = new AnnDataFileSource();
  if (source.file !== undefined) {
    await opened.loadFile(source.file, { datasetId });
  } else {
    const files = [...source.files].map(([key, file]) => Object.defineProperty(file, 'webkitRelativePath', { value: `${source.rootName}/${key}` }));
    await opened.loadFolder(files, { datasetId });
  }
  const manager = getDataSourceManager();
  const previous = { activeSource: manager.activeSource, activeDatasetId: manager.activeDatasetId };
  manager.activeSource = opened;
  manager.activeDatasetId = opened.datasetId;
  t.after(() => {
    manager.activeSource = previous.activeSource;
    manager.activeDatasetId = previous.activeDatasetId;
    opened.clear();
  });
  return opened;
}

/** The dataset staged and published into a new `DataState`, its gene list read, as the page publishes one. */
export async function publish(opened) {
  const base = opened.getBaseUrl(opened.datasetId);
  const signal = new AbortController().signal;
  const generation = await loadDatasetGeneration(base, { expectedIdentityId: opened.datasetId, signal });
  const candidates = await loadMappingCandidates(`${base}${MAPPING_CANDIDATES_ROUTE}`, { signal });
  const mapping = { mapping: resolveAnnDataMapping(candidates, generation.identity), candidates, origin: 'default' };
  const n = generation.identity.stats.n_cells;
  const dimensionManager = new DimensionManager({ baseUrl: base });
  dimensionManager.initFromMetadata(getEmbeddingsMetadata(generation.identity));
  dimensionManager.setLayoutProvider(createMappingLayoutProvider(candidates));
  dimensionManager.publishCellCount(n);
  const { positions } = await stageDatasetPositionPayload({ generation, dimensionManager, signal });

  const state = new DataState(headlessViewer(), null);
  state.setDimensionManager(dimensionManager);
  state.setFieldLoader(createObsFieldLoader(`${base}obs`, {
    pointCount: generation.obsFields.n_points,
    outlierMinPoints: generation.obsFields.outlier_min_points,
    storedOutlierLatentKey: generation.obsFields.stored_outlier_latent_key,
  }));
  const genes = generation.identity.stats.n_genes > 0;
  state.setVarFieldLoader(genes ? createVarFieldLoader(`${base}var`, { pointCount: n, highlyVariable: mapping.mapping.highlyVariable }) : null);
  state.initVarData({ fields: [] });
  state.beginGeneListing(genes);
  state.initScene({ positions, pointCount: n }, generation.obsFields);
  const identity = anndataCellIdentity(base);
  if (identity !== null) state.setCellIdentity(identity);
  const priority = anndataCellPriority(base);
  if (priority !== null) state.setCellPriority(priority);
  state.publishDatasetMapping(mapping);
  // The graph the mapping shows is held as the connectivity owner holds it; nothing here draws its edges.
  let graph = { summary: generation.connectivitySummary ?? null, url: null };
  state.setMappingRuntime({
    getBaseUrl: () => base,
    createVectorFieldManager: () => null,
    getConnectivityGraph: () => ({ ...graph, edges: null }),
    replaceConnectivityGraph: next => { graph = { summary: next.summary, url: next.url }; },
    resetGeneAnalysis: () => {},
  });
  await state.listPublishedGenes();
  return state;
}

/**
 * Compute installed on the page (`installCompute`) over a dispatcher and a
 * history of its own, the pool's threads real: what makes a result whose
 * values a read asks for and this browser does not hold. Answers what
 * `makePage` does (`act`, the page's own dispatch).
 */
export async function installComputeOn(t, { state, computed, adapter, datasetKey, owners = {}, extra = [], provide = () => {} }) {
  installPoolWorkers(t);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: true });
  holdMachine({ cores: 3, gangWorkers: null });
  forgetKernelRuns();
  forgetGangWorkers();
  forgetMeasured();
  resetMemoryModel();
  let history = null;
  let compute = null;
  const made = await makePage({
    owners: () => ({ ...owners, computed: createComputedDomain({ computed, viewer: state.viewer }) }),
    extra: [...computeActions, ...extra],
    reapplyMs: type => compute.reapplyMs(type),
    provide: dispatcher => {
      compute = installCompute({
        actions: dispatcher, state, viewer: state.viewer, computed,
        getAdapter: () => adapter, getHistory: () => history, datasetKey: () => datasetKey, references: null,
        onDatasetChange: () => () => {},
        // No document: the job shows no notification.
        makeJob: options => new CancellableJob({ ...options, notifyAfterMs: Infinity, failureNotice: false, notifications: { success: () => null } }),
      });
      provide(dispatcher, compute);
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
  return { ...made, compute };
}
