/**
 * The highlighted cells' `.h5ad` export (`app/exports/cell-exports.js`
 * `highlightsH5ad`, the matrix's `cell-export` writer) as a person's page
 * makes it, with no browser:
 *
 * - the input opened as the page opens a file or a folder
 *   (`AnnDataFileSource`, made the active source, so the page's `anndata://`
 *   reads reach it);
 * - staged and published into a `DataState` as `app/dataset/publication.js`
 *   stages and publishes a dataset: its generation and data mapping, its
 *   positions, its obs fields, its cell identity, and the gene list read
 *   after the first view;
 * - the session's step put back by the owners of the domains the export
 *   reads (`computed`, `mapping`, `field-overlays`, `highlights`), in the
 *   history's order, each as the history restores it, the carried computed
 *   results kept first as a session's restore keeps them;
 * - Compute installed on the page as the app installs it
 *   (`app/compute/actions.js`, on the page's worker pool, its threads real:
 *   `node-pool-workers.mjs`), so a result the session holds the recipe of
 *   and not the values is made again when the export reads it, as a page
 *   makes it;
 * - the page holding the case's highlight exported, by the adapter the
 *   export menu passes (`getAdapter()` of the active source).
 *
 * A viewer with no GPU stands in: every method the state calls on it
 * exists and draws nothing.
 */
import { DOMAIN_IDS } from '../../assets/js/app/actions/domains.js';
import { computeActions } from '../../assets/js/app/actions/definitions/compute.js';
import { installCompute } from '../../assets/js/app/compute/actions.js';
import { createComputedData } from '../../assets/js/app/compute/computed-data.js';
import { forgetMeasured } from '../../assets/js/app/compute/price.js';
import { highlightsH5ad } from '../../assets/js/app/exports/cell-exports.js';
import { stageDatasetPositionPayload } from '../../assets/js/app/dataset-reload-outcome.js';
import { highlightColumn } from '../../assets/js/app/history/exports/anndata-copy.js';
import { CancellableJob } from '../../assets/js/app/jobs/cancellable-job.js';
import { keepCarried } from '../../assets/js/app/session/session-serializer.js';
import { DataState } from '../../assets/js/app/state/core/data-state.js';
import { createComputedDomain } from '../../assets/js/app/state/domains/computed.js';
import { createFieldOverlaysDomain } from '../../assets/js/app/state/domains/field-overlays.js';
import { createHighlightsDomain } from '../../assets/js/app/state/domains/highlights.js';
import { readingRecords } from '../../assets/js/app/state/domains/index.js';
import { createMappingDomain } from '../../assets/js/app/state/domains/mapping.js';
import { RECORDS } from '../../assets/js/app/state/domains/records.js';
import { createMappingLayoutProvider } from '../../assets/js/app/state/managers/mapping-manager.js';
import { AnnDataFileSource } from '../../assets/js/data/anndata-file-source.js';
import { anndataCellIdentity, anndataCellPriority } from '../../assets/js/data/anndata-provider.js';
import {
  createObsFieldLoader, createVarFieldLoader, getEmbeddingsMetadata, loadDatasetGeneration, loadMappingCandidates, varLoaderMappingOf,
} from '../../assets/js/data/data-loaders.js';
import { getDataSourceManager } from '../../assets/js/data/data-source-manager.js';
import { MAPPING_CANDIDATES_ROUTE, resolveAnnDataMapping } from '../../assets/js/data/dataset-mapping.js';
import { DimensionManager } from '../../assets/js/data/dimension-manager.js';
import { forgetGangWorkers } from '../../assets/js/app/worker-pool/frame-watch.js';
import { forgetKernelRuns } from '../../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../../assets/js/app/worker-pool/worker-pool.js';
import { resetMemoryModel } from '../../assets/js/data/memory-budget.js';
import { holdMachine } from '../../assets/js/utils/machine.js';
import { makePage } from '../history-fake-page.mjs';
import { installPoolWorkers } from './node-pool-workers.mjs';
import './anndata-reader-in-process.mjs';

/** The owners of the domains the export reads, each as `installStateDomains` provides it. */
const EXPORT_DOMAINS = Object.freeze({
  computed: ({ computed, viewer }) => createComputedDomain({ computed, viewer }),
  mapping: ({ state, refreshUi }) => createMappingDomain({ state, refreshUi }),
  'field-overlays': ({ state, viewer, refreshUi }) => createFieldOverlaysDomain({ state, viewer, refreshUi }),
  highlights: ({ state, refreshUi }) => createHighlightsDomain({ state, refreshUi }),
});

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
async function openActive(t, source, datasetId) {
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
async function publish(opened) {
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
  state.setVarFieldLoader(genes ? createVarFieldLoader(`${base}var`, { pointCount: n, mapping: varLoaderMappingOf(mapping.mapping) }) : null);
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
 * values a read asks for and this browser does not hold.
 */
async function installComputeOn(t, { state, computed, adapter, datasetKey }) {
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
    owners: () => ({ computed: createComputedDomain({ computed, viewer: state.viewer }) }),
    extra: computeActions,
    reapplyMs: type => compute.reapplyMs(type),
    provide: dispatcher => {
      compute = installCompute({
        actions: dispatcher, state, viewer: state.viewer, computed,
        getAdapter: () => adapter, getHistory: () => history, datasetKey: () => datasetKey, references: null,
        onDatasetChange: () => () => {},
        // No document: the job shows no notification.
        makeJob: options => new CancellableJob({ ...options, notifyAfterMs: Infinity, failureNotice: false, notifications: { success: () => null } }),
      });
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
}

/**
 * The highlighted cells of `input` exported as `.h5ad`, the page put back at
 * a session's step first: `values` holds each domain's value there (null: no
 * session; `carried`, the session's computed results), and `highlight` names
 * the group (`cellucid_highlight__<page>__<group>`) whose page is exported.
 * With no session the cells `cells` (original positions) are highlighted as a
 * person's lasso does, on a page and a group so named.
 *
 * @returns {Promise<{bytes: Uint8Array, cells: number, renamed: Array<{key: string, name: string}>, pageId: string}>}
 */
export async function exportHighlighted(t, source, { values = null, carried = null, said = null, highlight, cells }) {
  const opened = await openActive(t, source, 'round-trip-export');
  const state = await publish(opened);
  const adapter = opened.getAdapter();
  const computed = createComputedData({ state, getAdapter: () => adapter });
  await installComputeOn(t, { state, computed, adapter, datasetKey: opened.datasetId });
  const context = { state, viewer: state.viewer, computed, refreshUi: () => {} };
  const owners = Object.fromEntries(Object.entries(EXPORT_DOMAINS).map(([id, create]) => {
    const owner = create(context);
    return [id, RECORDS[id] === undefined ? owner : readingRecords(owner, RECORDS[id], id)];
  }));
  const [, page, group] = /^cellucid_highlight__(.+)__(.+)$/.exec(highlight) ?? [];
  const put = values ?? {
    highlights: {
      active: 'page_1',
      pages: [{ id: 'page_1', name: page, color: '#ff0000', groups: [{ id: 'highlight_1', type: 'lasso', label: group, enabled: true, cells: Uint32Array.from(cells) }] }],
    },
  };
  if (carried !== null) await keepCarried(adapter, carried, said, null);
  const restored = DOMAIN_IDS.filter(id => owners[id] !== undefined && put[id] !== undefined);
  for (const id of restored) await owners[id].restore(put[id], { signal: null, heavy: null, target: domain => put[domain] });
  for (const id of restored) await owners[id].settle?.();
  const shown = state.getHighlightPages().find(each => each.highlightedGroups.some(entry => highlightColumn(each.name, each.id, entry.label, entry.id) === highlight));
  if (shown === undefined) throw new Error(`No page holds the highlight ${highlight}.`);
  const made = await highlightsH5ad({ state, adapter, pageId: shown.id });
  return { bytes: new Uint8Array(await made.blob.arrayBuffer()), cells: made.cells, renamed: made.renamed, pageId: shown.id };
}
