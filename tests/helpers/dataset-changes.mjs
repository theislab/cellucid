/**
 * One dataset change (`app/dataset/reload.js` `createDatasetChanges`), made
 * with every part it is given stood in for and recorded: the data sources
 * (`stageDatasetSelection`, `commitDatasetSelection`, …), the publication
 * (`stageDatasetRuntime`, `commitDatasetRuntimeStage`, …), the viewer's GPU
 * stores, the starting view and the dataset's history. Each records, in one
 * list (`effects`), the name of what was asked of it, so a test asserts what
 * a change did and in what order: what it staged before it published, what
 * it put back when a step failed, and that a change superseded on the way
 * published nothing of its own.
 *
 * A step fails or waits where the test says (`fail`, `hold`); the address is
 * the page's own (`history.replaceState`, recorded as `address`).
 *
 * @module tests/helpers/dataset-changes
 */
import { createDatasetChanges } from '../../assets/js/app/dataset/reload.js';
import { createLatestDatasetReloadCoordinator } from '../../assets/js/app/dataset-reload-outcome.js';
import { DATA_LOAD_METHODS } from '../../assets/js/app/data-load-methods.js';
import { ANNDATA_SOURCE_TYPE } from '../../assets/js/data/anndata-file-source.js';
import { QUIET_OPENING } from '../../assets/js/data/opening-progress.js';
import { abortReason } from '../../assets/js/utils/abort.js';

/**
 * @param {import('node:test').TestContext} t
 * @param {{ fail?: Record<string, Error>, hold?: Record<string, Promise<unknown>>, keepHistory?: boolean }} [options]
 *   `fail`: what a named step throws (or rejects with); `hold`: a promise a named step waits for first.
 */
export function datasetChanges(t, { fail = {}, hold = {} } = {}) {
  const effects = [];
  const did = (name, ...details) => effects.push(details.length === 0 ? name : [name, ...details]);
  /** A step that records itself, waits where held, then fails where told or answers. */
  const step = (name, answer = () => undefined) => (...args) => {
    did(name);
    if (Object.hasOwn(fail, name)) throw fail[name];
    return answer(...args);
  };
  const asyncStep = (name, answer = () => undefined) => async (...args) => {
    did(name);
    if (Object.hasOwn(hold, name)) await hold[name];
    if (Object.hasOwn(fail, name)) throw fail[name];
    return answer(...args);
  };

  // The page's address, as the change publishes and rolls it back.
  const originals = {
    window: globalThis.window, history: globalThis.history, document: globalThis.document,
    requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };
  const location = new URL('https://cellucid.test/?dataset=shown');
  globalThis.window = { location: { get href() { return location.href; }, get search() { return location.search; } }, addEventListener() {} };
  globalThis.history = {
    state: null,
    replaceState(_state, _title, next) {
      const url = new URL(next, location.href);
      did('address', url.search);
      location.search = url.search;
    },
  };
  globalThis.window.history = globalThis.history;
  globalThis.document = { visibilityState: 'visible', addEventListener() {} };
  // No frame is drawn here: what a cell costs to show is measured by its first frame, which never comes.
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  t.after(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });

  // The dataset the change opens: a file of this computer, read by a direct AnnData source of its own.
  const source = { getType: () => 'local-user', datasetId: 'next', getAnnDataSource: () => annData };
  const annData = { getType: () => ANNDATA_SOURCE_TYPE, datasetId: 'next', getAdapter: () => ({}) };
  let publicationGeneration = 0;
  /** The publication `commitDatasetRuntimeStage` makes: current until the next one. */
  let shownPublication = null;
  const publish = () => {
    const controller = new AbortController();
    const generation = ++publicationGeneration;
    shownPublication = {
      generation,
      signal: controller.signal,
      isCurrent: () => shownPublication?.generation === generation,
      assertCurrent() {
        if (!this.isCurrent()) throw abortReason(controller.signal);
      },
      end: reason => controller.abort(reason),
    };
    return shownPublication;
  };
  const stage = { dimensionManager: { getDefaultLayoutKey: () => 'X_umap', getLayout: () => ({ dimension: 2 }) }, positions: new Float32Array(4) };
  const datasetPublication = {
    runtimeRetirementOwner: {
      retire: manager => did(manager === stage.dimensionManager ? 'retire staged runtime' : 'retire previous runtime'),
    },
    publishEmptyDatasetRuntime: step('publish empty runtime', publish),
    datasetReadProgress: () => () => {},
    openDatasetReads: () => null,
    RELOAD_STAGE_PHASES: { step: (_phase, _target, operation) => operation() },
    UNCHANGED_URL_PUBLICATION: Object.freeze({ commit() {}, rollback() {} }),
    // The publication's own rule: a stage that lands after its change was superseded is discarded.
    untilSuperseded: (work, signal, discard) => new Promise((resolve, reject) => {
      const superseded = () => {
        work.then(discard, () => {});
        reject(abortReason(signal));
      };
      if (signal.aborted) {
        superseded();
        return;
      }
      signal.addEventListener('abort', superseded, { once: true });
      work.then(value => {
        signal.removeEventListener('abort', superseded);
        resolve(value);
      }, error => {
        signal.removeEventListener('abort', superseded);
        reject(error);
      });
    }),
    requireDatasetChangeTransaction: transaction => transaction,
    stageDatasetRuntime: asyncStep('stage runtime', () => stage),
    commitDatasetRuntimeStage: step('commit runtime', publish),
    restorePreviousRuntime: step('restore previous runtime'),
    assertCurrentDatasetPublication: publication => publication.assertCurrent(),
    synchronizePublishedDatasetUi: asyncStep('synchronize interface', (_metadata, publication) => ({ status: publication.isCurrent() ? 'ready' : 'superseded' })),
    connectivityRuntimeOwner: { synchronizeDatasetPublication: step('synchronize edges') },
    getActiveStage: () => 'the stage shown',
    getActivePublication: () => 'the publication shown',
    getDimensionManager: () => 'the dimension manager shown',
  };
  const dataSourceManager = {
    stageDatasetSelection: asyncStep('stage selection', () => ({ baseUrl: 'anndata://next/', identityId: 'next', metadata: { name: 'Next' } })),
    discardDatasetSelection: step('discard selection'),
    commitDatasetSelection: step('commit selection', () => ({ committed: true })),
    rollbackDatasetSelection: step('roll back selection'),
    publishDatasetSelection: step('publish selection'),
    finalizeDatasetSelection: step('finalize previous selection'),
    stageDatasetClear: step('stage clear', () => ({ clear: true })),
    commitDatasetClear: step('commit clear', () => ({ committed: true })),
    getSource: () => source,
    getCurrentIdentityId: () => 'next',
  };
  // Asked of the state by the change itself: only what it reads.
  const stateAsked = [];
  const state = new Proxy({ pointCount: 2, getMappingAnalytics: () => null }, {
    get(target, property) {
      if (typeof property === 'string' && !Object.hasOwn(target, property) && property !== 'then') stateAsked.push(property);
      return target[property];
    },
  });
  const history = {};
  /** What each starting-view restore was handed. */
  const requests = [];
  const changes = createDatasetChanges({
    state,
    viewer: {
      prepareDrawOrder: asyncStep('order the cells'),
      whenGpuIdle: asyncStep('wait for the GPU'),
      prepareDataStores: step('prepare GPU stores'),
      settlePreparedDataStores: step('read whether the GPU refused them'),
      fillPreparedDataStores: step('send the positions', () => false),
      releasePreparedDataStores: step('release prepared GPU stores'),
      hasRendererStats: () => false,
    },
    notifications: { error: (message) => did('error notice', message), info: () => {} },
    dataSourceManager,
    startup: { step: (phase, target, operation) => { did('startup step', phase); return operation(); } },
    getStartupOpening: () => QUIET_OPENING,
    datasetHistories: {
      current: () => null,
      open: () => {
        did('open history');
        return history;
      },
      begin: async () => did('begin history'),
    },
    confirmDatasetReplacement: asyncStep('ask before replacing'),
    shownAnnDataSource: () => null,
    cancelPublishedDatasetStateAndWait: asyncStep('stop the previous starting view'),
    restoreAdvertisedDatasetState: asyncStep('restore starting view', ({ requestStep, signal }) => {
      requests.push({ requestStep, signal });
      return { status: 'ready-state-restored' };
    }),
    getUi: () => ({
      activateField: async () => {},
      choosingColor: () => false,
      settleFieldInteractions: asyncStep('settle field interactions'),
      refreshDatasetUI: step('refresh dataset controls'),
      captureOpenedDisplay: step('capture the opened display'),
    }),
    getComparisonModule: () => ({ resetForDatasetReload: asyncStep('reset analyses') }),
    getOpenCellsResize: () => null,
    getPageHiddenCount: () => 0,
    onGrowthStarted: () => {},
    datasetPublication,
  });
  // The identity a change is current against: the dataset shown, which nothing else changes here.
  const coordinator = createLatestDatasetReloadCoordinator(() => ({ baseUrl: null, datasetId: null, selectionIdentity: null, source: null }));
  return {
    effects,
    requests,
    stateAsked,
    /** The publication shown now (null before any). */
    shown: () => shownPublication,
    /** A newer change publishes its own runtime: the one shown is no longer current. */
    supersedePublication: () => publish(),
    /** Begin a dataset change, as the person's choice does. */
    begin: () => coordinator.begin(),
    /** Open the dataset in a change of its own (`transaction`, or a new one). */
    open: (transaction = coordinator.begin(), { startup = false } = {}) => changes.reloadActiveDatasetShown({
      datasetId: 'next',
      loadMethod: startup ? DATA_LOAD_METHODS.DEFAULT_DEMO : DATA_LOAD_METHODS.DATASET_DROPDOWN,
      name: 'Next',
      source,
      sourceType: 'local-user',
      startup,
      transaction,
    }),
    /** Show no dataset, in a change of its own. */
    clear: (transaction = coordinator.begin()) => changes.clearActiveDatasetInPlace(transaction),
  };
}
