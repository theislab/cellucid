/**
 * @fileoverview The publication of the runtime the page shows: a dataset, a
 * synthetic benchmark scene, or none. A dataset's runtime is staged from its
 * reads (`stageDatasetRuntime`), then committed in one synchronous step that
 * first retires everything of the dataset shown (kept views, the selection
 * under way, open field interactions, the edges, and the history unless the
 * same dataset is read again); a failed commit puts back the runtime that
 * was shown (`restorePreviousRuntime`); the interface settles on it after
 * (`synchronizePublishedDatasetUi`). Making it makes the connectivity owner
 * and the data mapping's runtime, then publishes the empty runtime.
 *
 * It owns the runtime shown: its base URL, dimension manager, stage and
 * publication, read by its clients through the getters it returns, and the
 * neighbor graph in use. A dataset change's transaction (`reload.js`), the
 * synthetic benchmark and the open cells resized in place are its clients;
 * the interface, the history, the host's results and the analysis module are
 * made after it and reached through getters.
 *
 * @module app/dataset/publication
 */

import {
  createObsFieldLoader,
  createVarFieldLoader,
  getEmbeddingsMetadata,
  loadCompleteMappingCandidates,
  loadDatasetGeneration,
  loadMappingCandidates
} from '../../data/data-loaders.js';
import { anndataCellIdentity, anndataCellPriority } from '../../data/anndata-provider.js';
import { DEFAULT_CELL_PRIORITY } from '../../data/cell-priority.js';
import { readersStarting } from '../../data/anndata-reader-client.js';
import { opensOnBestGuess } from '../../data/data-mapping.js';
import { MAPPING_CANDIDATES_ROUTE, resolveAnnDataMapping } from '../../data/dataset-mapping.js';
import { createDimensionManager } from '../../data/dimension-manager.js';
import { getReadActivityLog } from '../../data/read-activity-log.js';
import { getTransferLog } from '../../data/transfer-log.js';
import { createVectorFieldManager, resolveVectorFields } from '../../data/vector-field-manager.js';
import { abortReason, cancelled, isAbortSignal, isCancellation, onAbort, requireSignal } from '../../utils/abort.js';
import { debug } from '../../utils/debug.js';
import { ContractError, failureDetails, failureText, joinFailure, sayFailure, throwCombined } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import {
  createDatasetRuntimeRetirementOwner,
  settlePublishedDatasetUi,
  stageDatasetPositionPayload
} from '../dataset-reload-outcome.js';
import { createMappingLayoutProvider } from '../state/managers/mapping-manager.js';
import { NO_DATASET_OPEN } from '../../words/no-dataset.js';


// The parts of a dataset, as the data loaders address them under its base.
function getObsUrl(baseUrl) { return `${baseUrl}obs`; }
function getGeneListUrl(baseUrl) { return `${baseUrl}var`; }
function getConnectivityUrl(baseUrl) { return `${baseUrl}obsp`; }

/**
 * @param {{
 *   state: Object, viewer: Object, notifications: import('../../utils/notices.js').NoticeCards, statsEl: HTMLElement|null,
 *   datasetPublicationOwner: ReturnType<typeof import('../dataset-reload-outcome.js').createLatestDatasetPublicationContinuationOwner>,
 *   viewerHostSource: Object|null, shownAnnDataSource: () => Object|null,
 *   initializeConnectivityControls: (graph: Object) => Object,
 *   getUi: () => Object|null, getDatasetHistories: () => Object|null,
 *   getViewCarry: () => {end: () => void}|null,
 *   getViewerHostResults: () => Object|null, getComparisonModule: () => Object|null,
 *   initializePagaOverlayControls: () => {publishDataset: (abstractions: ReadonlyArray<Object>) => void},
 *   refreshEmptyViewer: () => void,
 * }} options - `datasetPublicationOwner` is made by the caller just before, so a teardown
 *   while this runs retires it; `initializeConnectivityControls` makes the connectivity owner
 *   from the graph's getters and setter; `refreshEmptyViewer` shows or withdraws the empty
 *   viewer's panel once a publication's cells came or went (the interface's,
 *   `app/opening-progress-view.js`); `initializePagaOverlayControls` makes the PAGA graph's
 *   controls (`ui/modules/paga-overlay-controls.js`), told each publication's stored graphs of
 *   groups.
 */
export function createDatasetPublication({
  state,
  viewer,
  notifications,
  statsEl,
  datasetPublicationOwner,
  viewerHostSource,
  shownAnnDataSource,
  initializeConnectivityControls,
  getUi,
  getDatasetHistories,
  getViewCarry,
  getViewerHostResults,
  getComparisonModule,
  initializePagaOverlayControls,
  refreshEmptyViewer
}) {
  if (typeof refreshEmptyViewer !== 'function') throw new ContractError('publication-empty-viewer', 'A dataset publication needs refreshEmptyViewer().');
  // The base URL of the dataset shown (`anndata://<id>/`):
  // the data loaders address its parts under it.
  let DATASET_BASE_URL = '';

  // The live manager is replaced only when a complete dataset generation and
  // its default position payload have been staged successfully.
  let dimensionManager = createDimensionManager({ baseUrl: DATASET_BASE_URL });
  let activeRuntimeStage = null;
  const runtimeRetirementOwner =
    createDatasetRuntimeRetirementOwner();
  let datasetPublicationGeneration = 0;
  let activeDatasetPublication = null;

  // The empty runtime publishes `{runtimeKind: 'empty'}`; a dataset or a
  // synthetic benchmark publishes the stage that carries its cells.
  function publicationHasCells(publication) {
    if (publication === null || typeof publication !== 'object') {
      throw new ContractError('publication-runtime', 'Cell presence requires one runtime publication.');
    }
    const runtimeKind = publication.stage?.runtimeKind
      ?? publication.runtimeKind;
    if (!['dataset', 'empty', 'synthetic'].includes(runtimeKind)) {
      throw new ContractError('publication-runtime-kind',
        `Runtime publication has unknown kind "${runtimeKind}".`
      );
    }
    return runtimeKind !== 'empty';
  }

  function publishRuntimeContinuation(details) {
    const publication = datasetPublicationOwner.publish(details);
    datasetPublicationGeneration = publication.generation;
    activeDatasetPublication = publication;
    getUi()?.publishCellPresence(publicationHasCells(publication));
    // The empty viewer says so, and stops saying it once cells are shown.
    refreshEmptyViewer();
    return publication;
  }

  // The dimension manager each publication replaced, retired once that
  // publication's interface has settled. It is kept beside the publication,
  // not in it: a publication lives as long as its dataset is shown, and
  // anything of the replaced dataset it held (its stage holds every
  // position) would stay in memory as long.
  const replacedDimensionManagers = new WeakMap();

  function publishDatasetReplacement(stage, previousDimensionManager) {
    const publication = publishRuntimeContinuation({ stage });
    replacedDimensionManagers.set(publication, previousDimensionManager);
    return publication;
  }

  function retireReplacedDimensionManager(publication) {
    const replaced = replacedDimensionManagers.get(publication);
    replacedDimensionManagers.delete(publication);
    if (replaced !== undefined) runtimeRetirementOwner.retire(replaced);
  }

  function requireRestorablePublication(expectedPublication) {
    if (
      expectedPublication === null ||
      typeof expectedPublication !== 'object' ||
      activeDatasetPublication !== expectedPublication ||
      expectedPublication.isCurrent() !== true
    ) {
      throw Object.assign(new Error(
        'Runtime restoration requires its exact current publication continuation.'
      ), { code: 'publication-restoration-current' });
    }
    return expectedPublication;
  }

  // An unconfirmed highlight selection is owned by the renderer (one unified
  // candidate set shared by the lasso, proximity, and KNN tools) and by the
  // highlight UI (the annotation candidate set plus every undo/redo stack).
  // Neither belongs to DataState, so `state.initScene()` cannot clear them:
  // a selection started on the outgoing dataset would survive replacement and
  // be intersected with candidates from the incoming one, saving a highlight
  // group of rows nobody ever selected. Every dataset replacement retires the
  // selection first. The per-tool cancels publish their exact cancelled-step
  // events, which is what resets the highlight UI's selection state, its step
  // controls, and the preview highlight; the unified cancel clears the shared
  // candidate set for the tool that is not currently active.
  function retireInProgressHighlightSelection() {
    const failures = [];
    for (const retire of [
      () => viewer.cancelAnnotationSelection(),
      () => viewer.cancelLassoSelection(),
      () => viewer.cancelProximitySelection(),
      () => viewer.cancelKnnSelection(),
      () => viewer.cancelUnifiedSelection()
    ]) {
      try {
        retire();
      } catch (error) {
        failures.push(error);
      }
    }
    throwCombined(failures, 'Dataset replacement failed to retire every in-progress highlight selection.');
  }

  // Everything that shows or acts on the shown cells outside the live
  // scene: the dataset's history, kept views, the in-progress selection,
  // open field interactions, and the connectivity edges. Each goes before
  // the replacement touches DataState or the viewer. The history goes
  // first: it stops recording, and a jump under way puts nothing more back
  // (its autosave finishes writing what changed). The same dataset read
  // again on other cells (`keepHistory`: Cells to open, or a history step
  // shown that reads them) keeps its history: the reading is a step of it,
  // or one of its steps shown. What an earlier reading was still giving back
  // stops: on other cells of the dataset the newer reading gives it back
  // (`session/view-carry.js`). Kept views go next, so the live view is the
  // focused one when the rest retire. The viewer drops its edge graph when
  // new points are loaded, so an edge owner retired any later still answers
  // the replacement's first visibility notification and asks the viewer
  // about a graph it no longer has.
  function retireDatasetInteractions({ keepHistory = false } = {}) {
    if (!keepHistory) void getDatasetHistories()?.retire();
    getViewCarry()?.end();
    retireKeptViews();
    retireInProgressHighlightSelection();
    getUi()?.prepareDatasetReplacement?.();
    connectivityRuntimeOwner.prepareDatasetReplacement();
  }

  function publishEmptyDatasetRuntime({
    restorationPublication = null
  } = {}) {
    if (
      restorationPublication !== null &&
      typeof restorationPublication !== 'object'
    ) {
      throw new ContractError('publication-restoration-optional',
        'Empty dataset runtime publication takes an optional restoration publication.'
      );
    }
    if (restorationPublication !== null) {
      requireRestorablePublication(restorationPublication);
    }
    retireDatasetInteractions();
    DATASET_BASE_URL = '';
    dimensionManager = createDimensionManager({ baseUrl: '' });
    connectivitySummary = null;
    connectivityUrl = null;
    state.setDimensionManager(dimensionManager);
    state.setFieldLoader(null);
    state.setVarFieldLoader(null);
    state.initVarData({ fields: [] });
    state.beginGeneListing(false);
    state.setVectorFieldManager(null);
    state.publishDatasetMapping({ mapping: null, candidates: null, origin: null });
    state.initScene({ positions: null, pointCount: 0 }, { fields: [], count: 0 });
    state.clearActiveField();
    state.clearActivePageHighlights();
    viewer.updateHighlight(new Uint8Array());
    if (statsEl) statsEl.textContent = NO_DATASET_OPEN;
    activeRuntimeStage = null;
    pagaOverlayControls.publishDataset([]);
    return restorationPublication !== null
      ? requireRestorablePublication(restorationPublication)
      : publishRuntimeContinuation({ runtimeKind: 'empty' });
  }

  // A reload is bounded by its own transaction signal and publishes no
  // startup phase; only the startup load runs under the startup owner.
  /**
   * Evidence that a dataset's reads are alive (a startup step's
   * `progress`): bytes or requests counted, or bytes of a request still
   * under way arriving, as the Transfers log hears them. A request being
   * made again after a failure is not progress: nothing arrived.
   */
  const datasetReadProgress = onProgress => {
    const arrivals = entries => entries
      .map(entry => `${entry.key}:${entry.bytes}:${entry.requests}:${entry.lastArrivalAt}`)
      .join('|');
    let seen = arrivals(getTransferLog().entries());
    return getTransferLog().subscribe(entries => {
      const now = arrivals(entries);
      if (now === seen) return;
      seen = now;
      onProgress();
    });
  };

  /**
   * The reads still open, as the read activity log names them, and the
   * request being made again after a failure, naming its URL; null when
   * nothing is open. A reader whose worker has not started is waiting on
   * the reader's code (`readersStarting`), which no read reports.
   */
  function openDatasetReads() {
    const open = [
      ...readersStarting(),
      ...getReadActivityLog().entries()
        .filter(activity => activity.status === 'running')
        .map(activity => activity.label),
    ];
    const failing = getTransferLog().entries()
      .filter(entry => entry.status === 'active' && entry.retrying !== null)
      .map(entry => entry.retrying);
    const parts = [
      ...(open.length === 0 ? [] : [open.join('; ')]),
      ...(failing.length === 0 ? [] : [`last failure: ${failing.join('; ')}`]),
    ];
    return parts.length === 0 ? null : parts.join(' (') + (parts.length > 1 ? ')' : '');
  }

  const RELOAD_STAGE_PHASES = Object.freeze({
    enter() {},
    step: (_phase, _target, operation) => operation(null)
  });
  const UNCHANGED_URL_PUBLICATION = Object.freeze({
    commit() {},
    rollback() {}
  });

  /**
   * `work`'s outcome, or `signal`'s reason as soon as it aborts. A value
   * `work` produces after that is handed to `discard`, so nothing staged
   * for a superseded change is left behind.
   *
   * @template T
   * @param {Promise<T>} work
   * @param {AbortSignal} signal
   * @param {(value: T) => void} discard
   * @returns {Promise<T>}
   */
  function untilSuperseded(work, signal, discard) {
    const discardLate = () => {
      work.then(value => {
        try {
          discard(value);
        } catch (error) {
          console.error('[Main] A superseded dataset stage could not be discarded:', error);
        }
      }, () => {});
    };
    if (signal.aborted) {
      discardLate();
      return Promise.reject(abortReason(signal));
    }
    return new Promise((resolve, reject) => {
      const stopWaiting = onAbort(signal, () => {
        discardLate();
        reject(abortReason(signal));
      });
      work.then(
        value => {
          stopWaiting();
          resolve(value);
        },
        error => {
          stopWaiting();
          reject(error);
        }
      );
    });
  }

  function requireDatasetChangeTransaction(transaction) {
    if (
      transaction === null ||
      typeof transaction !== 'object' ||
      !isAbortSignal(transaction.signal) ||
      typeof transaction.assertCurrent !== 'function' ||
      typeof transaction.isCurrent !== 'function' ||
      typeof transaction.isLatest !== 'function'
    ) {
      throw new ContractError('publication-transaction',
        'A dataset change requires the transaction its caller began.'
      );
    }
    return transaction;
  }

  /**
   * The data mapping one staged generation is shown with, the AnnData
   * candidate catalog it was resolved from, and whether it was guessed.
   * Every dataset is an AnnData file -- read in the browser, whether opened
   * here, from a link or a catalog, or served by Python -- and states its
   * mapping in its candidate catalog, because its graph and expression
   * matrix are not visible in the identity.
   */
  async function resolveStagedDataMapping({
    baseUrl,
    candidateAnnDataBinding,
    generation,
    signal
  }) {
    const candidates = await loadMappingCandidates(
      `${baseUrl}${MAPPING_CANDIDATES_ROUTE}`,
      { candidateAnnDataBinding, signal }
    );
    return Object.freeze({
      mapping: resolveAnnDataMapping(candidates, generation.identity),
      candidates,
      // A guess beside the file's own default (its UMAP's width named, the
      // others guessed) is no best-guess opening: only a file naming none is.
      origin: opensOnBestGuess(candidates.defaults.embeddings.defaults, candidates.guessed)
        ? 'best_guess'
        : 'default'
    });
  }

  /**
   * The graphs of groups a dataset's file stores (`listAbstractions`: from
   * metadata, no matrix read), through the reader of the source it is
   * staged from: the source itself when it reads the file, else the one it
   * opened the dataset with (`getAnnDataSource`, as the candidate binding
   * finds it). One that cannot be listed is said, and the dataset opens
   * without them.
   */
  async function storedAbstractions(datasetSource, { protocol, datasetId }, signal) {
    const direct = datasetSource.getType?.() === protocol
      ? datasetSource
      : datasetSource.getAnnDataSource?.(datasetId) ?? null;
    const adapter = direct?.getAdapter?.() ?? null;
    if (adapter === null) return [];
    try {
      return await adapter.listAbstractions({ signal });
    } catch (error) {
      if (isCancellation(error) || signal.aborted) throw error;
      notifications.warning(
        joinFailure('The PAGA results this file stores could not be listed, so they are not offered', sayFailure(error)),
        { ...failureDetails(error), category: 'data' }
      );
      return [];
    }
  }

  async function stageDatasetRuntime({
    baseUrl,
    candidateAnnDataBinding,
    datasetSource,
    expectedIdentityId,
    phases,
    signal
  }) {
    if (
      typeof baseUrl !== 'string' ||
      baseUrl.length === 0 ||
      !baseUrl.endsWith('/')
    ) {
      throw Object.assign(new Error(
        'Selected dataset base URL must be a non-empty string ending in "/".'
      ), { code: 'dataset-base-url' });
    }
    if (
      typeof expectedIdentityId !== 'string' ||
      expectedIdentityId.length === 0
    ) {
      throw Object.assign(new Error(
        'Selected dataset identity id must be a non-empty string.'
      ), { code: 'publication-dataset-id' });
    }
    requireSignal(signal, 'Dataset runtime staging signal');
    if (datasetSource === null || typeof datasetSource !== 'object') {
      throw new ContractError('publication-source',
        'Dataset runtime staging requires the source the dataset is staged from.'
      );
    }
    const candidateDimensionManager = createDimensionManager({
      baseUrl,
      candidateAnnDataBinding
    });

    try {
      const generation = await phases.step(
        'dataset',
        baseUrl,
        stepSignal => loadDatasetGeneration(baseUrl, {
          candidateAnnDataBinding,
          expectedIdentityId,
          signal: stepSignal === null
            ? signal
            : AbortSignal.any([signal, stepSignal])
        }),
        { progress: datasetReadProgress, pending: openDatasetReads }
      );
      const mapping = await resolveStagedDataMapping({
        baseUrl,
        candidateAnnDataBinding,
        generation,
        signal
      });
      phases.enter('positions');
      const embeddingsMetadata = getEmbeddingsMetadata(generation.identity);
      candidateDimensionManager.initFromMetadata(embeddingsMetadata);
      // An AnnData file can plot any obsm array on request
      // (`obsm/{i}/{cols}`), so the embeddings its mapping
      // turns on beyond the identity's are registered as layouts by
      // reference.
      candidateDimensionManager.setLayoutProvider(
        createMappingLayoutProvider(mapping.candidates)
      );
      // loadDatasetGeneration has already proved this count against the obs
      // and var field lists and the graph summary, so it is the dataset's
      // exact cell axis. publishCellCount must follow initFromMetadata,
      // which clears the cache and zeroes the axis.
      candidateDimensionManager.publishCellCount(generation.identity.stats.n_cells);
      const positionStage = await stageDatasetPositionPayload({
        generation,
        dimensionManager: candidateDimensionManager,
        signal
      });
      // The order the cells are drawn in is made beside the rest (what of it
      // needs no positions has begun, `main.js`); the publication waits for
      // what is left of it (`stores-ahead.js`).
      const cellPriority = anndataCellPriority(baseUrl, candidateAnnDataBinding) ?? DEFAULT_CELL_PRIORITY;
      if (positionStage.positions !== null) {
        void viewer.prepareDrawOrder(positionStage.positions, positionStage.defaultDimension, cellPriority);
      }

      // Every obs and var field is one value per cell, and the generation
      // has already proved both field lists declare exactly stats.n_cells
      // points: each field read is checked against that count.
      const fieldLoader = createObsFieldLoader(
        getObsUrl(baseUrl),
        {
          pointCount: generation.obsFields.n_points,
          outlierMinPoints: generation.obsFields.outlier_min_points,
          storedOutlierLatentKey: generation.obsFields.stored_outlier_latent_key,
        }
      );
      // The genes' loader needs no gene name: the list itself is read
      // after the first view (`DataState.listPublishedGenes`).
      const varFieldLoader = generation.identity.stats.n_genes > 0
        ? createVarFieldLoader(
            getGeneListUrl(baseUrl),
            {
              pointCount: generation.identity.stats.n_cells,
              // The column that marks its highly variable genes, as the
              // mapping it opens with says.
              highlyVariable: mapping.mapping.highlyVariable,
            }
          )
        : null;
      // The graphs of groups the file stores (a PAGA), offered by the PAGA
      // graph's controls the moment the dataset is shown, so a session's
      // choice of one is there to restore.
      const abstractions = await storedAbstractions(datasetSource, candidateAnnDataBinding, signal);
      const vectorFieldManager = createVectorFieldManager({
        baseUrl,
        vectorFields: resolveVectorFields({
          mapping: mapping.mapping,
          candidates: mapping.candidates,
          dimensionManager: candidateDimensionManager,
          defaultField: generation.identity.vector_field_default ?? null
        }),
        dimensionManager: candidateDimensionManager
      });

      return Object.freeze({
        baseUrl,
        dimensionManager: candidateDimensionManager,
        mapping,
        embeddingsMetadata,
        fieldLoader,
        generation,
        positions: positionStage.positions,
        // Which of the dataset's cells were opened (a subsample's, or
        // every cell): published with the scene.
        cellIdentity: anndataCellIdentity(baseUrl, candidateAnnDataBinding),
        // The order levels of detail and progressive analyses take them in,
        // and that says which of two at one place is seen.
        cellPriority,
        runtimeKind: 'dataset',
        defaultDimension: positionStage.defaultDimension,
        varFieldLoader,
        vectorFieldManager,
        abstractions
      });
    } catch (error) {
      try {
        runtimeRetirementOwner.retire(candidateDimensionManager);
      } catch (retirementError) {
        throw new AggregateError(
          [error, retirementError],
          'Dataset runtime staging and candidate retirement failed.'
        );
      }
      throw error;
    }
  }

  let connectivitySummary = null;
  // Where the graph in use is read from: the dataset's own (`obsp`), or a
  // mapped graph's (`obsp/{p}`) once the data mapping names another one.
  let connectivityUrl = null;
  // The connectivity controls and the owner of the graph's edges, made
  // once, before the first publication (no graph exists yet): each
  // publication tells them its graph, or that it has none.
  const connectivityRuntimeOwner = initializeConnectivityControls({
    getDatasetBaseUrl: () => DATASET_BASE_URL,
    getPublicationGeneration: () => datasetPublicationGeneration,
    getGraphSummary: () => connectivitySummary,
    getGraphUrl: () => connectivityUrl,
    setGraph: (summary, url) => {
      connectivitySummary = summary;
      connectivityUrl = url;
    }
  });
  // The PAGA graph's controls, made once like the connectivity owner: each
  // publication tells them the graphs of groups its file stores, or none.
  const pagaOverlayControls = initializePagaOverlayControls();
  // A data-mapping transaction reads the chosen arrays under the open
  // dataset's base and publishes a new neighbor graph through its owner.
  state.setMappingRuntime({
    getBaseUrl: () => DATASET_BASE_URL,
    // The vector fields one mapping uses, for the dataset that is shown.
    createVectorFieldManager: mapping => {
      if (activeRuntimeStage === null) {
        throw Object.assign(new Error('No dataset is shown to draw vector fields for.'), { code: 'no-dataset-open' });
      }
      const shownDimensionManager = state.getDimensionManager();
      return createVectorFieldManager({
        baseUrl: DATASET_BASE_URL,
        vectorFields: resolveVectorFields({
          mapping,
          candidates: state.getMappingCandidates(),
          dimensionManager: shownDimensionManager,
          defaultField: activeRuntimeStage.generation.identity.vector_field_default ?? null
        }),
        dimensionManager: shownDimensionManager
      });
    },
    getConnectivityGraph: connectivityRuntimeOwner.getConnectivityGraph,
    replaceConnectivityGraph: connectivityRuntimeOwner.replaceConnectivityGraph,
    // Results computed from the previous gene list are not kept; the change
    // ends once the analyses stand again with their settings, so its step
    // holds them so. One that fails is no failure of the gene list, which is
    // shown by then. Answers how many results went, for the line that says so.
    resetGeneAnalysis: async () => {
      const analyses = getComparisonModule();
      const closed = analyses?.resultsShown() ?? 0;
      try {
        await analyses?.resetForGeneListChange();
      } catch (error) {
        console.error('[Main] Analysis reset after a gene-list change failed:', error);
      }
      return closed;
    }
  });
  if (
    typeof connectivityRuntimeOwner.prepareDatasetReplacement !==
    'function' ||
    typeof connectivityRuntimeOwner.synchronizeDatasetPublication !==
    'function'
  ) {
    throw new ContractError('publication-connectivity-owner',
      'Dataset runtime requires one initialized connectivity owner.'
    );
  }

  function commitDatasetRuntimeStage(
    stage,
    { restorationPublication = null, keepHistory = false } = {}
  ) {
    if (
      stage === null ||
      typeof stage !== 'object' ||
      stage.runtimeKind !== 'dataset'
    ) {
      throw new ContractError('publication-staged-generation',
        'Dataset runtime publication requires one exact staged generation.'
      );
    }
    if (
      restorationPublication !== null &&
      typeof restorationPublication !== 'object'
    ) {
      throw new ContractError('publication-restoration-optional',
        'Dataset runtime restoration publication must be an object or null.'
      );
    }
    if (restorationPublication !== null) {
      requireRestorablePublication(restorationPublication);
    }
    const previousDimensionManager = dimensionManager;

    // This function is intentionally synchronous. The reload transaction is
    // checked immediately before this sole publication call, so no newer
    // selection can interleave with the dataset-owned state replacement.
    retireDatasetInteractions({ keepHistory });
    DATASET_BASE_URL = stage.baseUrl;
    dimensionManager = stage.dimensionManager;
    connectivitySummary = stage.generation.connectivitySummary;
    connectivityUrl = connectivitySummary === null
      ? null
      : getConnectivityUrl(stage.baseUrl);

    state.setDimensionManager(dimensionManager);
    state.setFieldLoader(stage.fieldLoader);
    state.setVarFieldLoader(stage.varFieldLoader);
    // The var inventory is published empty: the first view never waits
    // for gene names. A dataset with genes lists them as soon as it is
    // published (`listPublishedGenes` below); until then its gene list is
    // pending, and everything that reads it (session capture, filters,
    // user-defined fields) treats it as a dataset whose genes are being
    // read.
    state.initVarData({ fields: [] });
    state.beginGeneListing(stage.varFieldLoader !== null);
    state.initScene(
      { positions: stage.positions, pointCount: stage.generation.identity.stats.n_cells },
      stage.generation.obsFields
    );
    if (stage.cellIdentity !== null) state.setCellIdentity(stage.cellIdentity);
    state.setCellPriority(stage.cellPriority);
    state.clearActiveField();
    state.clearActivePageHighlights();
    state.setVectorFieldManager(stage.vectorFieldManager);
    state.publishDatasetMapping(stage.mapping);
    activeRuntimeStage = stage;
    pagaOverlayControls.publishDataset(stage.abstractions);
    listPublishedGenes(stage);
    completePublishedMapping(stage);

    return restorationPublication !== null
      ? requireRestorablePublication(restorationPublication)
      : publishDatasetReplacement(stage, previousDimensionManager);
  }

  /**
   * Whether a read of `stage` that ended with `error` is said: a failure,
   * while `stage` is the one shown and its publication is live. A newer
   * stage ends both, and so does the application's end (its teardown, which
   * leaving the page starts, retires the publication first: `main.js`); a
   * read stopped by either is said nowhere, and a cancellation never is
   * (`utils/abort.js`).
   */
  function saysReadFailure(stage, error) {
    return !isCancellation(error) && activeRuntimeStage === stage && activeDatasetPublication?.isCurrent() === true;
  }

  /**
   * Read the gene list of a dataset just published (a new one, or one
   * restored after a failed change; `DataState.listPublishedGenes`).
   * Everything the first view draws is in place already: nothing it needs
   * waits for this read. Everything that names genes shows them loading
   * until `genes:listed`.
   */
  function listPublishedGenes(stage) {
    if (!state.areGenesPending()) return;
    void state.listPublishedGenes().catch(error => {
      if (!saysReadFailure(stage, error)) return;
      console.error(`[Main] The gene list could not be read: ${failureText(error)}`, error);
      notifications.error(
        `${joinFailure(`The dataset is open, but its gene names could not be read`, sayFailure(error))}`,
        { ...failureDetails(error), category: 'data' }
      );
    });
  }

  /**
   * Complete the data mapping's catalog of a dataset just published (or
   * grown or reordered in place): whether each expression matrix holds
   * counts is read from its values, so never on the first view's path
   * (`BaseAnnDataAdapter.completeMappingCandidates`). Adopted while the
   * stage is still the one shown; the mapping's choices never change. The
   * state holds the completion from its start to its end, either way
   * (`beginMappingCompletion`): what waits for the counts (a computation
   * left to Automatic) never waits for a read that failed or that a newer
   * stage took the place of.
   */
  function completePublishedMapping(stage) {
    if (stage.mapping?.candidates?.kind !== 'anndata') return;
    const completion = state.beginMappingCompletion();
    void loadCompleteMappingCandidates(`${stage.baseUrl}${MAPPING_CANDIDATES_ROUTE}`).then(candidates => {
      if (activeRuntimeStage !== stage) {
        completion.fail(cancelled('superseded', 'Another stage of the dataset is shown.'));
        return;
      }
      completion.adopt(candidates);
    }).catch(error => {
      completion.fail(error);
      if (!saysReadFailure(stage, error)) return;
      console.warn(`[Main] Whether the expression matrices hold counts could not be read: ${failureText(error)}`, error);
    });
  }

  function commitSyntheticRuntimeStage(
    stage,
    { restorationPublication = null } = {}
  ) {
    if (
      stage === null ||
      typeof stage !== 'object' ||
      stage.runtimeKind !== 'synthetic' ||
      !(stage.positions instanceof Float32Array) ||
      !(stage.colors instanceof Uint8Array)
    ) {
      throw new ContractError('publication-staged-scene',
        'Synthetic runtime publication requires one exact staged scene.'
      );
    }
    if (
      restorationPublication !== null &&
      typeof restorationPublication !== 'object'
    ) {
      throw new ContractError('publication-restoration-optional',
        'Synthetic runtime restoration publication must be an object or null.'
      );
    }
    if (restorationPublication !== null) {
      requireRestorablePublication(restorationPublication);
    }
    const previousDimensionManager = dimensionManager;
    retireDatasetInteractions();
    state.beginGeneListing(false);
    state.initSyntheticScene({
      positions: stage.positions,
      colors: stage.colors,
      dimensionLevel: stage.dimensionLevel,
      dimensionManager: stage.dimensionManager
    });
    // The opening point size, lighting and antialiasing are derived from
    // how many points are drawn and in what dimension, and a synthetic publication replaces
    // the whole cloud. They are derived here too, not only where a dataset
    // *identity* is published: a synthetic cloud would otherwise be drawn at
    // the size chosen for the previous dataset's count. The count is
    // authoritative here — `initSyntheticScene` measures the same
    // `positions.length / dimensionLevel`.
    getUi()?.applyDatasetRenderDefaults?.(
      stage.positions.length / stage.dimensionLevel,
      stage.dimensionLevel
    );
    DATASET_BASE_URL = '';
    dimensionManager = stage.dimensionManager;
    connectivitySummary = null;
    connectivityUrl = null;
    activeRuntimeStage = stage;
    pagaOverlayControls.publishDataset([]);
    return restorationPublication !== null
      ? requireRestorablePublication(restorationPublication)
      : publishDatasetReplacement(stage, previousDimensionManager);
  }

  // A failed publication puts back the runtime that was shown, empty or
  // not. Its connectivity edges were retired with the attempt (they are
  // read again when edges are next turned on), so the controls are
  // republished for the restored graph.
  function restorePreviousRuntime(stage, restorationPublication, { keepHistory = false } = {}) {
    if (stage === null) {
      publishEmptyDatasetRuntime({ restorationPublication });
    } else if (stage.runtimeKind === 'synthetic') {
      commitSyntheticRuntimeStage(stage, { restorationPublication });
    } else {
      commitDatasetRuntimeStage(stage, { restorationPublication, keepHistory });
    }
    connectivityRuntimeOwner.synchronizeDatasetPublication();
  }

  function assertCurrentDatasetPublication(publication) {
    if (
      publication === null ||
      typeof publication !== 'object' ||
      !Number.isSafeInteger(publication.generation) ||
      publication.generation < 1 ||
      !isAbortSignal(publication.signal) ||
      typeof publication.isCurrent !== 'function' ||
      typeof publication.assertCurrent !== 'function'
    ) {
      throw new ContractError('publication-token',
        'Dataset continuation requires one exact publication token.'
      );
    }
    publication.assertCurrent();
    if (publication.generation !== datasetPublicationGeneration) {
      throw cancelled('superseded',
        'Dataset continuation was superseded by a newer runtime publication.'
      );
    }
  }

  // Kept views show the shown dataset's cells: their GPU buffers and their
  // DataState contexts are sized and indexed by it, and the renderer will
  // not replace its live points with another count while any is published.
  // They go first, before the replacement touches anything else. A failed
  // replacement cannot give them back either way: restoring the previous
  // dataset republishes its scene, which starts with the live view alone.
  function retireKeptViews() {
    const hadSnapshots = viewer.hasSnapshots();
    if (typeof hadSnapshots !== 'boolean') {
      throw new ContractError('publication-snapshot-inventory',
        'Dataset view retirement requires an exact viewer snapshot inventory.'
      );
    }
    const retirementFailures = [];
    if (hadSnapshots) {
      try {
        viewer.clearSnapshotViews();
      } catch (error) {
        retirementFailures.push(error);
      }
    }
    // Clear the state's own inventory whatever the renderer did, so a prior
    // partial failure cannot preserve a stale active-view identity.
    try {
      state.clearSnapshotViews();
    } catch (error) {
      retirementFailures.push(error);
    }
    // A view's name is of the views of its dataset: the next dataset's
    // history starts from an unnamed live view (a reading of the same
    // dataset carries its names back with the views, `view-carry.js`).
    try {
      viewer.setViewName('live', null);
    } catch (error) {
      retirementFailures.push(error);
    }

    const hasSnapshots = viewer.hasSnapshots();
    const activeViewId = state.getActiveViewId();
    const layout = viewer.getViewLayout();
    if (
      hasSnapshots !== false ||
      activeViewId !== 'live' ||
      layout === null ||
      typeof layout !== 'object' ||
      layout.activeId !== 'live' ||
      layout.liveViewHidden !== false
    ) {
      retirementFailures.push(
        Object.assign(new Error(
          'Kept-view retirement did not restore the visible live view.'
        ), { code: 'publication-live-view' })
      );
    }
    if (retirementFailures.length === 1) {
      throw retirementFailures[0];
    }
    if (retirementFailures.length > 1) {
      throw new AggregateError(
        retirementFailures,
        'Kept-view retirement was incomplete.'
      );
    }
  }

  async function synchronizePublishedDatasetUi(
    activeMetadata,
    publication,
    { keepHistory = false } = {}
  ) {
    if (
      publication === null ||
      typeof publication !== 'object' ||
      publication.stage?.runtimeKind !== 'dataset'
    ) {
      throw new ContractError('publication-dataset',
        'Published dataset UI synchronization requires one dataset publication.'
      );
    }
    return await settlePublishedDatasetUi({
      isCurrent: () => publication.isCurrent(),
      synchronize: async () => {
        assertCurrentDatasetPublication(publication);
        try {
          await getUi()?.settleFieldInteractions?.();
        } finally {
          assertCurrentDatasetPublication(publication);
        }
        connectivityRuntimeOwner.synchronizeDatasetPublication();
        if (getComparisonModule() !== null) {
          try {
            await getComparisonModule().resetForDatasetReload({
              reason: 'dataset-publication'
            });
          } finally {
            assertCurrentDatasetPublication(publication);
          }
        }
        debug.log(
          `[Main] Published dataset "${publication.stage.generation.identity.id}"`
        );
        const publishedGraph = publication.stage.generation.connectivitySummary;
        if (publishedGraph) {
          debug.log(publishedGraph.n_edges === null
            ? 'Loaded the neighbor graph summary; its edges are counted when they are read.'
            : `Loaded a neighbor graph of ${formatCountOf(publishedGraph.n_edges, 'edge')}.`);
        }
        getUi().refreshDatasetUI(activeMetadata);
        // The notebook learns the mapping each dataset opens with.
        if (viewerHostSource !== null && state.getDataMapping() !== null) {
          void viewerHostSource.notifyDataMapping({
            origin: state.getDataMappingOrigin(),
            mapping: state.getDataMapping()
          }).catch(error => {
            console.error('[Main] Viewer host data-mapping report failed:', error);
          });
        }
        // Each dataset opened starts a new epoch of results for the host:
        // its own dataset's, or none while another one is open.
        if (getViewerHostResults() !== null) {
          void getViewerHostResults().datasetOpened().catch(error => {
            console.error('[Main] Sending the results of the opened dataset to the host failed:', error);
          });
        }
        // The cell count (the opening point size's) and the dimension it
        // opens in (the lighting's) are known here for the first time. Applied before
        // `restoreAdvertisedDatasetState`, so a saved session or a published
        // preset still overrides them. A progressive opening's first view is
        // drawn as the cells it grows to will be (`open-cells-resize.js`).
        getUi().applyDatasetRenderDefaults(
          shownAnnDataSource()?.getCellSubset?.()?.growth?.target
            ?? publication.stage.generation.identity.stats.n_cells,
          publication.stage.generation.identity.embeddings.default_dimension,
          { reread: keepHistory }
        );
      },
      finalize: () => {
        retireReplacedDimensionManager(publication);
      },
      reportFailure: error => {
        if (publication.isCurrent() !== true) return;
        console.error(
          '[Main] Dataset was published, but UI synchronization failed:',
          error
        );
        notifications.error(
          `The dataset is loaded, but its controls could not be ` +
          `synchronized: ${sayFailure(error)}`,
          { ...failureDetails(error),
            category: 'data',
            title: 'Dataset controls unavailable',
            duration: 0
          }
        );
      }
    });
  }

  // Startup publishes the empty runtime and builds the whole interface
  // before any dataset is staged. The startup selection is then loaded as
  // one ordinary dataset change (see the end of this bootstrap), so every
  // data control is live while it loads and can replace it.
  const unusedDimensionManager = dimensionManager;
  publishEmptyDatasetRuntime();
  runtimeRetirementOwner.retire(unusedDimensionManager);

  return Object.freeze({
    runtimeRetirementOwner,
    connectivityRuntimeOwner,
    publicationHasCells,
    retireReplacedDimensionManager,
    retireInProgressHighlightSelection,
    publishEmptyDatasetRuntime,
    datasetReadProgress,
    openDatasetReads,
    RELOAD_STAGE_PHASES,
    UNCHANGED_URL_PUBLICATION,
    untilSuperseded,
    requireDatasetChangeTransaction,
    stageDatasetRuntime,
    commitDatasetRuntimeStage,
    completePublishedMapping,
    commitSyntheticRuntimeStage,
    restorePreviousRuntime,
    assertCurrentDatasetPublication,
    retireKeptViews,
    synchronizePublishedDatasetUi,
    getDatasetBaseUrl: () => DATASET_BASE_URL,
    getDimensionManager: () => dimensionManager,
    getActiveStage: () => activeRuntimeStage,
    getActivePublication: () => activeDatasetPublication,
    getPublicationGeneration: () => datasetPublicationGeneration,
    // The PAGA graph's controls, which draw a landed PAGA asked to be shown (`show`).
    pagaOverlay: pagaOverlayControls,
    // The open cells grown or cut in place adopt their stage as the one shown.
    adoptStage: stage => {
      activeRuntimeStage = stage;
    }
  });
}
