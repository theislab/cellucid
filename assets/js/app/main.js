/**
 * @fileoverview Application entry point: the start-up sequence, in order.
 *
 * It owns what runs once a page, in the order it runs: the link read
 * (`startup-url-intent.js`), the page shell, the viewer and the
 * application's teardown (`destroyApplication`), the state and the change
 * owner, every awaited start-up step (the GitHub sign-in, a host viewer's
 * channel, `?remote=`, the page's own server, the source registry, `?data=`,
 * `?dataset=`, the person's last dataset), the session and its histories, the
 * interface (`initUI`), the analysis panel, the state domains, the shortcuts,
 * the render loop, and the startup dataset's load. Every `window` hook the
 * tests read is set here.
 *
 * What each part does is its module's, made here by a synchronous factory
 * that takes what exists and getters for what is made later: the dataset's
 * publication, its changes and its starting view (`dataset/`), a host
 * viewer's view and channel (`viewer-host/host-view.js`, `host-channel.js`),
 * the connectivity controls, the benchmark and the smoke rebuild
 * (`ui/modules/`). What is left here stays because it is the sequence
 * itself: an awaited stretch moved into an awaited function would add a
 * microtask turn at its end and change what runs before the interface is
 * built. That is also why this file is larger than the other modules of
 * `app/`.
 *
 * @module main
 */
import { createViewer } from '../rendering/viewer.js';
import { keepSessionThroughGraphicsReset } from './graphics-reset-session.js';
import { initSidebarLayout } from './ui/core/sidebar-layout.js';
import { initializeConnectivityControls } from './ui/modules/connectivity-controls.js';
import { initializePagaOverlayControls } from './ui/modules/paga-overlay-controls.js';
import { createDataState } from './state/index.js';
import { createSmokeDensityRebuild } from './ui/modules/smoke-density.js';
import {
  createStableTerminalDestroy,
  initUI
} from './ui/core/ui-coordinator.js';
import { createSessionSerializer } from './session/index.js';
import { createViewCarry } from './session/view-carry.js';
import { describeRequiredFields } from './session/session-context.js';
import { cellsHere, genesHere, holdingsOf } from './session/same-cells.js';
import { geneAxisOfMapping } from '../data/anndata/var-axes.js';
import { providePersistenceActions } from './history/persistence-actions.js';
import { captureDatasetSourceRecord } from './session/dataset-source-record.js';
import { provideAnnDataCopyAction } from './history/anndata-copy-save.js';
import { createSpool } from './exports/cell-exports.js';
import { capturePageChrome, planPageChrome } from './state-serializer/ui-controls.js';
import { datasetFactsOf } from './ui/modules/state/dataset-facts.js';
import { saveAnnDataQuestions } from './ui/modules/state/save-anndata-dialog.js';
import { cellucidCitationReader } from './citation.js';
import { getActions, getStateDomains } from './actions/index.js';
import { memoryReport, onMemoryChange, workingSetParts } from '../data/memory-budget.js';
import { createDatasetHistories } from './history/dataset-history.js';
import { onSavedStatesRemoved, readSavedStates } from './history/autosave.js';
import { createPublishedDatasetState } from './dataset/published-state.js';
import { createUnkeptWorkGuard } from './unkept-work-guard.js';
import { createSignOutQuestion } from './sign-out-question.js';
import { showConfirmDialog } from './ui/components/confirm-dialog.js';
import { pressEnded } from './ui/core/press-hold.js';
import { listMyDatasets, recordDatasetHolds, recordDatasetOpened } from './library/my-datasets.js';
import { lastDatasetToOpen } from './library/last-dataset.js';
import { readChatPreferences } from './agent/chat/preferences.js';
import { holdSidePanel } from './agent/dock.js';
import {
  createLatestDatasetPublicationContinuationOwner,
  createLatestDatasetReloadCoordinator
} from './dataset-reload-outcome.js';
import { createDatasetPublication } from './dataset/publication.js';
import { createDatasetChanges } from './dataset/reload.js';
import { initDockableAccordions } from './dockable-accordions.js';
import { getDockableAccordions, setDockableAccordions } from './dockable-accordions-registry.js';
import { installStateDomains } from './state/domains/index.js';
import { viewsSteady } from './state/managers/views-change.js';
import { installCompute, loadComputeEngine } from './compute/actions.js';
import { createReferences } from './compute/reference.js';
import { datasetNaming } from './ui/modules/dataset-open-action.js';
import { isSeenAddress } from './ui/modules/seen-addresses.js';
import { ACCORDION_SECTIONS } from './compute/rows.js';
import { rowsOf } from './analysis/options/analysis-rows.js';
import { focusComputeMethod } from './compute/ui/family-rows.js';
import { METHODS, methodOf } from './compute/methods/index.js';
import { createFindField } from './ui/find/find-field.js';
import { createComputedData } from './compute/computed-data.js';
import { resultName } from './compute/results.js';
import { createComputedRefs } from './compute/refs.js';
import { createOwnFileRefs } from './session/own-files.js';
import { installSettingsActions } from './ui/modules/settings-actions.js';
import { installLayoutActions } from './ui/modules/layout-actions.js';
import { installReadActions } from './reads/index.js';
import { readShownCaption } from './ui/modules/cinematic-camera/captions.js';
import { describeOpenDataset } from './reads/dataset.js';
import { createFigurePage } from './figure-page/index.js';
import { createFigurePageWindow } from './ui/modules/figure-page/index.js';
import { placeNoticeCards } from './notification-center.js';
import { notices } from '../utils/notices.js';
import { installMatrixShareNotices } from './matrix-share-notices.js';
import { onCellsOpened } from '../data/anndata-file-source.js';
import { installMissingPartsNotices } from './missing-parts-notices.js';
import { showReadProgress } from './read-progress-notifications.js';
import { refreshEmptyViewer, showOpeningProgress } from './opening-progress-view.js';
import { showSourceSignIn } from './source-sign-in-view.js';
import { initPageMemory } from './page-memory.js';
import { answerRest } from './page-rest.js';
import { QUIET_OPENING, beginOpening } from '../data/opening-progress.js';
import { firstViewStands, openingAtRest } from '../data/opening-rest.js';
import { prewarmAnnDataReaderWorker, retireAnnDataReaderWorkers } from '../data/anndata-reader-client.js';
import {
  loadCoordinateRows,
  loadDatasetGeneration,
  loadConnectivitySummary,
  loadMappingCandidates
} from '../data/data-loaders.js';
import { MAPPING_CANDIDATES_ROUTE } from '../data/dataset-mapping.js';
import { initBenchmarkControls } from './ui/modules/benchmark/benchmark-controls.js';
import { describeOpeningFailure, LINK_DATASET_UNREAD, LINK_SESSION_UNREAD } from './ui/modules/dataset-connections.js';
import { canonicalServerAddress } from './ui/modules/address-routing.js';
import { localPicksOf } from './ui/modules/local-picks.js';
import { parseSubsampleUrlParameters } from './subsample-url.js';
import { setNextCellSubsetRequest, setTabCellSubsetRequest, withdrawNextCellSubsetRequest } from '../data/cell-subset-policy.js';
import { getDataSourceManager } from '../data/data-source-manager.js';
import { getReadActivityLog } from '../data/read-activity-log.js';
import { getTransferLog } from '../data/transfer-log.js';
import { collectKept, forgetLeft, removeUnreferred } from '../data/kept/room.js';
import { keptCatalog } from '../data/kept/catalog.js';
// The keepers of what this browser stores register their places as they load
// (`room.js` `registerKeptPlace`): the idle collection compares each with the catalog.
import '../data/anndata/transcode/space.js';
import '../data/column-store-placement.js';
import '../data/kept/computed-results.js';
import { createLocalUserDirDataSource } from '../data/local-user-source.js';
import { createRemoteDataSource, validateRemoteServerUrl } from '../data/remote-source.js';
import {
  createViewerHostBridgeDataSource,
  getViewerHostConfig
} from '../data/viewer-host-source.js';
import { viewerHostWords } from '../data/viewer-protocol.js';
import { installViewerHostChannel, installViewerHostSessionBundles } from './viewer-host/host-channel.js';
import { installViewerHostView } from './viewer-host/host-view.js';
import { setPageDrawingProbe } from './worker-pool/frame-watch.js';
import { dispatchFromControl, reportActionFailure } from './actions/control-dispatch.js';
import { installWaitCards } from './actions/wait-cards.js';
import { ofViewInFocus } from './actions/targets/views.js';
import { createOpenCellsResize } from './open-cells-resize.js';
import {
  DataSourceError,
  explainedFailure,
  isExplainedFailure
} from '../data/data-source.js';
import { ThemeManager } from '../utils/theme-manager.js';
import { webStorage, STORAGE_NOT_KEPT } from '../utils/web-storage.js';
import { debug } from '../utils/debug.js';
import { getGitHubAuthSession } from './community-annotations/github-auth.js';
import {
  initKeyboardShortcuts,
  createStart,
  keyCommands,
  provideShortcut
} from './ui/onboarding/index.js';
import { publishWebBuildVersion } from './ui/core/build-version.js';
import { retireDeferredControls } from './ui/core/deferred-control-readiness.js';
import { DATA_LOAD_METHODS } from './data-load-methods.js';
import { analytics } from './optional-analytics.js';
import {
  classifySameOriginHealthAdvertisement,
  resolveStartupUrlIntent,
  refusedLaunchLink,
  isRefusedLaunchLink,
  LAUNCH_LINK_PARAMETERS,
  selectConnectedDatasetId,
  selectIntentDatasetId
} from './startup-url-intent.js';
import {
  normalizeStartupError,
  publishStartupFailure,
  requireBrowserFeatures
} from './startup-failure.js';
import {
  STARTUP_STALL_CODE,
  createStartupPhaseOwner
} from './startup-phase.js';
import { yieldToMacrotask } from '../utils/yield-macrotask.js';
import { PLACES } from '../words/place-names.js';
import { createStatusLine } from './ui/components/controls.js';
import { loadAppCode } from './app-code.js';
import { appliesRecorded } from '../data/anndata-cellucid-metadata.js';
import { keepForOffline } from './opens-offline.js';
import { cancel, isCancellation, onAbort, quietUnhandledCancellations } from '../utils/abort.js';
import { askDatabase } from '../utils/storage-wait.js';
import { failureDetails, joinFailure, sayFailure } from '../utils/errors.js';
import { createListenerSet } from '../utils/listener-set.js';
import { getProviderRegistry } from '../data/sources/registry.js';
import { openingTitleOf, readLinkedSession } from './session/linked-session.js';
import { downloadOfLink } from './ui/modules/linked-session-card.js';
import { promiseWithResolvers } from '../utils/promise-resolvers.js';

// The whole static graph has loaded, linked and run (a graph that fails to
// is reported by ui/core/code-load-watch.js, from index.html's boot script).
document.documentElement.dataset.codeStarted = 'true';

debug.log('Starting…');


/** How long the empty viewer waits for the person's last datasets before it shows its beginning without them. */
const BEGINNING_WAITS_MS = 400;

/** The page chrome sessions and saved states carry outside the history. */
const PAGE_CHROME = Object.freeze({ capture: () => capturePageChrome(), plan: chrome => planPageChrome(chrome) });

// Requested before anything else so it loads in parallel with startup. It is
// never awaited: calls made before it arrives are queued, so it never blocks
// or breaks startup.
void analytics.load();

(async function bootstrap() {
  let statsEl = null;
  let destroyApplication = null;
  // The opening of the dataset the start opens, shown from its first moment;
  // quiet while it opens none.
  let startupOpening = /** @type {ReturnType<typeof beginOpening>} */ (QUIET_OPENING);
  // Lets the offer to continue the person's own work be made (`holdOffersUntil`): held while the session the link
  // names is on its way, which says on its card where that work is.
  let releaseHistoryOffers = () => {};
  // Every startup await on the network runs through this owner: it publishes
  // `data-startup-phase` and bounds request/response steps with a deadline.
  const startup = createStartupPhaseOwner({
    root: document.documentElement
  });

  try {
    // A browser older than the platform features Cellucid calls is told so
    // now, not in the middle of its first opening.
    requireBrowserFeatures();
    // What was removed while a tab that has closed since used it: forgotten before a dataset opens, never found by it.
    const forgotten = askDatabase(globalThis, () => forgetLeft(), undefined);
    ThemeManager.init();
    publishWebBuildVersion();

    const urlParams = new URLSearchParams(window.location.search);
    // A link Cellucid cannot read (a parameter twice, empty, or two sources
    // at once) is the link's problem: Cellucid starts without it, and its
    // opening card says what is wrong with it (below, `failStartupData`).
    let refusedLink = null;
    let startupIntent;
    let viewerHostConfig = null;
    try {
      try {
        viewerHostConfig = getViewerHostConfig();
      } catch (error) {
        throw refusedLaunchLink('launch-link-viewer',
          'This link is the address of a viewer that Python or R opened, but its viewer fields are ' +
          'missing or changed; open the address the program printed.',
          { cause: error }
        );
      }
      startupIntent = resolveStartupUrlIntent(urlParams, viewerHostConfig);
    } catch (error) {
      if (!isRefusedLaunchLink(error)) throw error;
      refusedLink = error;
      viewerHostConfig = null;
      startupIntent = resolveStartupUrlIntent(new URLSearchParams(), null);
    }
    const {
      remoteUrlParam,
      dataLinkParam,
      sessionLinkParam,
      sourceParam,
      requestedDataset,
      isAnndataMode,
      inViewerHost
    } = startupIntent;
    // Back from signing in at GitHub (`ui/core/auth-fragment-init.js`): the
    // visit goes on where it was left, in the GitHub sync dialog.
    const backFromGitHub = window.cellucidGitHubSignIn?.startedHere === true;

    const canvas = document.getElementById('glcanvas');
    const labelLayer = document.getElementById('label-layer');
    const viewTitleLayer = document.getElementById('view-title-layer');
    const scaleBarLayer = document.getElementById('scale-bar-layer');
    statsEl = document.getElementById('stats');
    const themeSelect = document.getElementById('theme-select');
    const sidebar = document.getElementById('sidebar');
    const renderModeSelect = document.getElementById('render-mode');

    setDockableAccordions(initDockableAccordions({ sidebar, actions: getActions() }));

    // The notice cards are placed before the first yield below, so
    // whatever fails or reports from here on has somewhere to be announced.
    // (This code starts at DOMContentLoaded: the page boot imports it then.)
    // Every notice reaches them through the page's notices (`utils/notices.js`).
    placeNoticeCards();
    const notifications = notices;
    // A cancellation is never a failure: one that reaches no handler (a
    // choice superseded by a newer one) is not a page error (`utils/abort.js`).
    quietUnhandledCancellations(window);

    // A subsample the link names (`subsample-url.js`): the linked dataset
    // opens with exactly it, overriding fitting to the device; a share also
    // applies to datasets opened next in this tab. A malformed one is said
    // by name, and the dataset opens as if it named none. Startup's opening
    // that never reached its reader leaves it to no later opening (below).
    let linkedCells = null;
    // A refused link's subsample belongs to no dataset (`refusedLink`).
    if (refusedLink === null) try {
      const linked = parseSubsampleUrlParameters(urlParams);
      if (linked !== null) {
        linkedCells = setNextCellSubsetRequest(linked);
        if (linked.mode === 'all' || linked.percent !== undefined) {
          setTabCellSubsetRequest(linked.mode === 'all' ? linked : { ...linked, strict: false });
        }
      }
    } catch (error) {
      notifications.error(`The link's cell subsample was left out: ${sayFailure(error)}`, { category: 'data', ...failureDetails(error) });
    }

    // The renderer and benchmark controls are wired at the far end of this
    // bootstrap, past every await below. They are painted and offered long
    // before that, so they are taken out of service here and admitted at the
    // one point where their listeners exist.
    const admitDeferredControls = retireDeferredControls(document);

    if (themeSelect instanceof HTMLSelectElement) {
      // The menu shows the choice (System, not the theme it means now), and
      // records it as its preference (`data-session-preference`,
      // `state-serializer/ui-controls.js`). A pick in the menu is the person's
      // and is kept for the next visit; what a session, a history step or an
      // action hands over (`session-preference`) is shown on this page alone.
      const showThemeChoice = () => {
        themeSelect.value = ThemeManager.getChoice();
        themeSelect.dataset.sessionPreference = themeSelect.value;
      };
      const onThemeChoice = (event, take) => themeSelect.addEventListener(event, () => {
        try {
          take();
        } finally {
          showThemeChoice();
        }
      });
      showThemeChoice();
      onThemeChoice('change', () => ThemeManager.setTheme(themeSelect.value));
      onThemeChoice('session-preference', () => ThemeManager.showTheme(themeSelect.dataset.sessionPreference));
    }

    // The start: the empty viewer's ways to open data, and Start over in the
    // Session panel, which a page of someone else's (a notebook's viewer, an
    // embed) has not.
    const myLastDatasets = askDatabase(globalThis, () => listMyDatasets(), []);
    /** @type {ReturnType<typeof initSidebarLayout>|null} */
    let sidebarLayout = null;
    const start = createStart({
      startOver: inViewerHost || window.parent !== window ? null : {
        button: /** @type {HTMLButtonElement} */ (document.getElementById('start-over-btn')),
        next: /** @type {HTMLElement} */ (document.getElementById('my-datasets-btn')),
      },
      chosen: () => sidebarLayout?.datasetChosen(),
      pickLocal: localPicksOf({
        fileInput: /** @type {HTMLInputElement} */ (document.getElementById('user-data-file-input')),
        folderInput: /** @type {HTMLInputElement} */ (document.getElementById('user-data-folder-input')),
        view: window,
      }).pick,
    });
    void myLastDatasets.then(entries => start.setRecent(entries));
    /** The person's last dataset, where the address names nothing to open and the page can open it with no click. */
    const lastDataset = startupIntent.namesWhatToOpen || refusedLink !== null
      ? Promise.resolve(null)
      : myLastDatasets.then(entries => lastDatasetToOpen(entries));
    // Every opening is shown from its first moment: over the empty viewer
    // while no dataset is shown, as a notification with Cancel otherwise.
    /** @type {ReturnType<typeof createDataState>|null} */
    let dataState = null;
    const stopShowingOpenings = showOpeningProgress({
      hasDataset: () => (dataState?.pointCount ?? 0) > 0,
      beginning: start.beginning,
      host: /** @type {HTMLElement} */ (document.querySelector('.plot-landmark')),
      notifications,
    });
    // After what stands beside it is in the page, which takes its width from here.
    if (readChatPreferences().open) holdSidePanel({ sidebar: /** @type {HTMLElement} */ (document.getElementById('sidebar')) });
    // The opening of the dataset the start opens, from now on: the layers
    // that resolve and read it join it, and it ends once the first view is
    // drawn. A start that opens nothing shows the beginning at once, with the
    // person's last datasets in it, so that it does not move under them; a
    // storage that is slow to answer does not hold it.
    const beginStartupOpening = title => {
      if (startupOpening === QUIET_OPENING) startupOpening = beginOpening({ title, step: 'Starting Cellucid' });
    };
    const namedStart = dataLinkParam
      ?? (remoteUrlParam !== null ? `the datasets at ${remoteUrlParam}` : null)
      ?? (inViewerHost ? "the viewer host's dataset" : null)
      ?? (sourceParam === 'remote' || isAnndataMode ? 'the dataset of this server' : null)
      // A sample is named by its catalog once that answers (`nameStartupOpening`), never by its id.
      ?? (requestedDataset !== null && sourceParam !== null ? requestedDataset : null)
      ?? (sessionLinkParam !== null ? `the session at ${getProviderRegistry().publicFormOf(sessionLinkParam)}` : null)
      ?? (requestedDataset !== null ? 'the sample dataset' : null);
    if (namedStart !== null) beginStartupOpening(namedStart);
    else if (refusedLink === null) {
      void Promise.race([lastDataset, new Promise(resolve => { setTimeout(resolve, BEGINNING_WAITS_MS, null); })]).then(entry => {
        if (entry !== null && !start.pressed) beginStartupOpening(entry.name);
        // A catalog of its own mostly names a default, which opens soon.
        else refreshEmptyViewer({ atOnce: !startupIntent.namesWhatToOpen });
      });
    }
    // A browser that keeps nothing for this site (site data blocked, some
    // private windows) runs Cellucid for this visit only: said once, so
    // nothing kept is promised (`utils/web-storage.js`). A full store is not
    // this: what could not be kept says so itself (the history's "no room
    // left").
    if (webStorage('localStorage') === null) {
      notifications.info(STORAGE_NOT_KEPT, {
        category: 'data',
        duration: 0,
        title: 'Nothing is kept'
      });
    }
    // Whatever is opened first is read by the reader worker: its code arrives while this thread builds the viewer.
    const readerCode = prewarmAnnDataReaderWorker();
    // The startup work before the first network wait (module evaluation, the
    // WebGL programs, the interface) would be one long task. It yields to
    // the event loop between its stages, so the page paints and answers
    // input between them (measured: 35_decisions_interface.md).
    await yieldToMacrotask();

    let ui = null;
    /**
     * Removers of what is provided or installed here and outlives its call
     * (actions, reads, analyses, notices, the graphics-reset dialog, the
     * host's history events, keys): the application's teardown runs them.
     */
    const actionOwners = [];
    let comparisonModule = null;
    /** Withdraws the state domains' owners (`app/state/domains/`), once installed. */
    let uninstallStateDomains = null;
    // The history of the dataset shown (`history/dataset-history.js`), made
    // once the session owner exists (below): opened when a dataset is
    // published, begun once its starting view is applied, retired before any
    // other runtime is published and when the page is torn down. What it
    // changed is kept in this browser as it is made.
    let datasetHistories = null;
    /** What a re-read of the open dataset with other cells keeps (`session/view-carry.js`). @type {ReturnType<typeof createViewCarry>|null} */
    let viewCarry = null;
    /** Unwires the page from the memory model (`app/page-memory.js`), once wired. */
    let stopPageMemory = null;
    // The owner of every dataset change (`createLatestDatasetReloadCoordinator`),
    // once it exists.
    let datasetReloadCoordinator = null;
    // The owner of the live dataset publication's continuations
    // (`createLatestDatasetPublicationContinuationOwner`), once it exists.
    let datasetPublicationOwner = null;
    let applicationRetired = false;
    let stopPerfMonitoring = () => {};
    // What the start-up adds to the page itself (listeners on the window, the
    // document and the sidebar's controls) and its timers end with this
    // signal, which the application's teardown aborts: the page outlives the
    // application.
    const applicationEnd = new AbortController();
    const applicationSignal = applicationEnd.signal;

    debug.log('[Main] Creating viewer...');
    // Antialiasing is not a construction argument. It is a live setting owned by
    // `render-controls.js`, which reads the stored preference, resolves it
    // against each dataset as that dataset is published — see
    // `ui/core/antialias-preference.js`.
    const viewer = createViewer({
      canvas,
      labelLayer,
      viewTitleLayer,
      scaleBarLayer
    });
    debug.log('[Main] Viewer created successfully');
    await yieldToMacrotask();

    // Expose viewer globally for dev tools (benchmark, debugging)
    window._cellucidViewer = viewer;
    // The frames the viewer draws are the page's own: the worker pool's frame watch asks for them, so that a frame
    // late behind the page's drawing teaches nothing of a computation's workers.
    setPageDrawingProbe(() => (viewer.isDisposed() ? null : viewer.getDrawnFrameWork()));

    // Browser page closure is not guaranteed to run asynchronous cleanup, so
    // publish one terminal owner as soon as the viewer exists. It remains
    // valid while the later UI and analysis owners are adopted, and always
    // fences the render loop and releases WebGL synchronously before its
    // returned task waits for asynchronous child teardown.
    /** Whether the application is torn down because the page is left. */
    let pageLeaving = false;
    destroyApplication = createStableTerminalDestroy({
      closeAdmission: () => {
        applicationRetired = true;
        cancel(applicationEnd, 'closed', 'The application was torn down.');
        releaseHistoryOffers();
        window.removeEventListener(
          'pagehide',
          retireApplicationOnPageHide
        );
        window.removeEventListener('beforeunload', warnBeforeLeavingUnkeptWork);
      },
      getOperations: () => [
        // The dataset change in flight is stopped first, so the owners
        // below wait only for work that has been told to stop: a read that
        // never answers cannot hold the teardown.
        ...(datasetReloadCoordinator === null
          ? []
          : [() => datasetReloadCoordinator.retire()]),
        // So does the work of the dataset on screen (its first frame to
        // record, its reads): its publication ends with the page's.
        ...(datasetPublicationOwner === null
          ? []
          : [() => datasetPublicationOwner.retire()]),
        // Nor can a reader worker that never leaves: every one still leaving,
        // or ended from now on, is ended from outside. A page being left
        // ends its workers itself, so a leaving one keeps what it fetched
        // until then.
        ...(pageLeaving ? [] : [() => retireAnnDataReaderWorkers()]),
        () => stopPerfMonitoring(),
        // Every action under way ends before the owners of its state go: it
        // records nothing and puts nothing back into a withdrawn owner.
        () => getActions().retire(),
        // So does the history: a start still under way reads the owners, and
        // once retired it ends without a history (its autosave writes what is
        // waiting).
        ...(datasetHistories === null ? [] : [() => datasetHistories.destroy()]),
        ...(uninstallStateDomains === null ? [] : [() => uninstallStateDomains()]),
        ...(comparisonModule === null
          ? []
          : [() => comparisonModule.destroy()]),
        ...(ui === null ? [] : [() => ui.destroy()]),
        ...actionOwners.splice(0).map(remove => () => remove()),
        ...(sidebarLayout === null ? [] : [() => sidebarLayout.destroy()]),
        ...(stopPageMemory === null ? [] : [() => stopPageMemory()]),
        () => viewer.dispose()
      ],
      failureMessage: 'Application teardown was incomplete.'
    });
    function retireApplicationOnPageHide(event) {
      if (event.persisted === true) return;
      pageLeaving = true;
      void destroyApplication().catch(error => {
        console.error('[Main] Application teardown failed:', error);
      });
    }
    window._cellucidDispose = destroyApplication;
    window.addEventListener('pagehide', retireApplicationOnPageHide);

    // The sidebar toggle is painted with the first frame, and on a phone it is
    // the only way out of the full-screen menu, so it works from now on rather
    // than from the end of the first dataset load.
    sidebarLayout = initSidebarLayout({
      documentOwner: document, viewer, actions: getActions(), datasetOnItsWay: startupIntent.namesWhatToOpen || start.pressed,
    });
    // Settings and layout are actions from here: what a person changes is
    // recorded, and an agent, a notebook or a replay changes it the same way.
    actionOwners.push(
      installSettingsActions({ sidebar, actions: getActions() }),
      installWaitCards({ actions: getActions() }),
      installLayoutActions({
        actions: getActions(),
        dockable: getDockableAccordions(),
        describeSidebar: sidebarLayout.describeSidebar,
        themeSelect,
      })
    );

    const state = createDataState({ viewer, labelLayer });
    dataState = state;
    // A matrix read after its map: its pass said, its genes read on arrival.
    actionOwners.push(installMatrixShareNotices(state));
    // Parts of the dataset its reads find missing, and there again.
    actionOwners.push(installMissingPartsNotices(state));
    // What of the order they are drawn in needs only the cells is made while their embedding is read.
    actionOwners.push(onCellsOpened((cells, priority) => viewer.beginDrawOrder(cells, priority)));

    // The page's side of the memory model (`app/page-memory.js`): other
    // Cellucid pages of this origin, what a hidden or frozen page gives back,
    // and the notice when memory runs short.
    stopPageMemory = initPageMemory({ notifications });
    // How many times the page was hidden: an opening measured across one is
    // not measured (`data/opening-cost.js`).
    let pageHiddenCount = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') pageHiddenCount += 1;
    }, { signal: applicationSignal });
    debug.log('[Main] State created successfully');

    // Expose state globally for dev tools
    window._cellucidState = state;
    // The action registry, whether the views are whole, the reads under way and the memory model's report: what a test
    // or a console reaches on a page that runs its bundle (a deployed site), where importing a module by its path gives
    // a second instance of it that knows nothing of this page.
    window._cellucidActions = getActions();
    window._cellucidViewsSteady = viewsSteady;
    window._cellucidReads = getReadActivityLog();
    window._cellucidMemory = memoryReport;
    // Told at each change of what the memory model counts, and what it counts drawn by part then: a measurement of a
    // run reads the parts at each change, so a part held for less than any interval of a timer is counted too, and
    // the read sums no holder inside the frames it measures.
    window._cellucidMemoryChanges = onMemoryChange;
    window._cellucidWorkingSet = workingSetParts;

    // Long reads of an AnnData file say how much is left while they run.
    actionOwners.push(showReadProgress({ notifications }));
    actionOwners.push(stopShowingOpenings);
    // A Google Drive or OneDrive file waiting on a sign-in says so, with its button.
    /** The history's Save file dialog (State › Session). */
    const openSaveFile = () => document.getElementById('history-share-btn')?.click();
    // A sign-out asks whether to remove what this browser keeps of its files.
    const askAfterSignOut = createSignOutQuestion({
      linked: () => {
        const link = dataSourceManager.getSource('link');
        const { connected, defaultDatasetId } = link.getConnectionInfo();
        const annData = connected ? link.getAnnDataSource(defaultDatasetId) : null;
        if (annData === null) return null;
        const shown = annData === shownAnnDataSource();
        return {
          identity: annData.getFileIdentity(),
          shown: shown ? { name: dataSourceManager.getCurrentMetadata()?.name ?? '', unkept: datasetHistories?.unkept() ?? null } : null,
        };
      },
      forgetLink: async () => {
        const forgotten = await ui.forgetLink();
        // What is written after a silence is removed from Stored: the person waits for its answer once.
        await askDatabase(globalThis, () => datasetHistories.whenRetired(), undefined);
        return forgotten;
      },
      saveShown: openSaveFile,
      notifications,
      opener: () => document.getElementById('data-address-info-btn'),
    });
    actionOwners.push(showSourceSignIn({ notifications, onSignedOut: accounts => void askAfterSignOut(accounts) }));
    // A session's link (?session=): its start is read while the interface is made, so the opening names what the
    // session is of before any of its data are asked for. It is opened once the interface stands, below.
    const sessionBytes = createListenerSet('the linked session\'s bytes');
    const linkedSession = sessionLinkParam === null ? null : readLinkedSession(sessionLinkParam, {
      signal: applicationSignal, progress: startupOpening, onBytes: () => sessionBytes.notify(),
    });
    linkedSession?.then(session => {
      if (dataLinkParam === null && !startupOpening.cancelled) startupOpening.rename(openingTitleOf(session));
    }, () => {});
    // Data the address names (`?data=`, `?remote=`, `?dataset=`) that does
    // not open leaves Cellucid running without it: the startup opening fails
    // over the empty viewer with one plain sentence, the failure's message
    // under Details, Try again, and Open without this link, which drops those
    // parameters from the address. Only a failure of the app itself is the
    // startup failure screen.
    let startupDataFailed = false;
    // The address parameters that name a startup dataset of each source.
    const STARTUP_LAUNCH_PARAMETERS = Object.freeze({
      link: ['data', 'dataset'],
      remote: ['remote', 'dataset'],
      'local-demo': ['sampleCatalog', 'dataset']
    });
    function failStartupData(error, summary, launchParameters, { what = 'data', wayOn = null } = {}) {
      startupDataFailed = true;
      startup.fail(error);
      console.error('[Main] The data the address names did not open:', error);
      analytics.trackStartupFailure({ phase: startup.phase, error });
      const withoutLink = launchParameters.some(name => urlParams.has(name));
      // The reason itself is said; a refusal trying again cannot change
      // (a file with no cells, a folder without datasets.json) leads with
      // opening Cellucid without the link.
      const { summary: said, settled } = describeOpeningFailure(summary, error, { withoutLink });
      const tryAgain = { label: 'Try again', run: () => window.location.reload() };
      const actions = [tryAgain];
      if (withoutLink) {
        const openWithout = {
          label: 'Open without this link',
          run: () => {
            const address = new URL(window.location.href);
            for (const name of launchParameters) address.searchParams.delete(name);
            window.history.replaceState(window.history.state, '', address);
          }
        };
        if (settled) actions.unshift(openWithout);
        else actions.push(openWithout);
      }
      beginStartupOpening('the data of this link');
      if (wayOn !== null) actions.unshift(wayOn);
      startupOpening.fail(error, { summary: said, actions, what });
    }
    if (refusedLink !== null) {
      failStartupData(refusedLink, 'Cellucid could not read this link.', LAUNCH_LINK_PARAMETERS);
    }

    // Construct the optional GitHub annotation session inside the startup
    // boundary so storage/configuration failures cannot leave a blank page.
    const githubAuthSession = getGitHubAuthSession();
    try {
      const signInResult = await startup.step(
        'sign-in',
        'the GitHub sign-in exchange',
        () => githubAuthSession.completeSignInFromRedirect()
      );
      if (signInResult !== null) {
        notifications.success(
          `Signed in with GitHub as @${signInResult.user.login}.`,
          {
            category: 'annotation',
            duration: 2800
          }
        );
      }
    } catch (error) {
      if (!(error instanceof Error)) {
        throw new TypeError(
          'GitHub redirect completion rejected with a non-Error value.'
        );
      }
      console.error('[GitHubAuth] Redirect completion failed:', error);
      notifications.error(`${joinFailure(`GitHub sign-in did not finish`, sayFailure(error))}`, {
        category: 'annotation',
        ...failureDetails(error),
      });
    }

    // Initialize DataSourceManager
    const dataSourceManager = getDataSourceManager();
    // A page kept for going back (`pagehide` persisted) is not torn down:
    // what the history changed and is still waiting is written now.
    window.addEventListener('pagehide', () => { void datasetHistories?.flush(); });
    // Work on the dataset shown that this browser is not keeping (Autosave
    // off, no storage, no room) is asked about before any other dataset
    // replaces it and before the page is left (`app/unkept-work-guard.js`,
    // made once the history exists, below).
    /** @type {ReturnType<typeof createUnkeptWorkGuard>|null} */
    let unkeptWorkGuard = null;
    function warnBeforeLeavingUnkeptWork(event) {
      unkeptWorkGuard?.onBeforeUnload(event);
    }
    window.addEventListener('beforeunload', warnBeforeLeavingUnkeptWork);
    /**
     * Before the dataset shown is replaced or closed: the person (or, for an
     * agent's opening, its consent path) is asked when work on it is not
     * kept. Kept, the change ends as cancelled and the dataset shown stays.
     */
    async function confirmDatasetReplacement(transaction, change) {
      try {
        await unkeptWorkGuard?.confirmReplacement(change);
        await datasetHistories?.whenResultsNamed();
      } catch (error) {
        if (isCancellation(error)) transaction.cancel();
        throw error;
      }
      transaction.assertCurrent();
    }
    datasetReloadCoordinator = createLatestDatasetReloadCoordinator(
      () => {
        const source = dataSourceManager.activeSource;
        if (source === null) {
          return {
            source: null,
            baseUrl: null,
            datasetId: null,
            selectionIdentity: null
          };
        }
        const sourceType = dataSourceManager.getCurrentSourceType();
        return {
          source,
          baseUrl: dataSourceManager.getCurrentBaseUrl(),
          datasetId: dataSourceManager.getCurrentDatasetId(),
          selectionIdentity: sourceType === 'local-user'
            ? source.getAdoptionIdentity()
            : null
        };
      }
    );
    // The one dataset startup opens. The catalog phase below only resolves
    // it; it is loaded once the interface and every control exist, through
    // the same dataset-change transaction as every later choice, so a choice
    // the user makes while it is still loading replaces it instead of being
    // discarded behind it. When two startup intents resolve, the later one is
    // the selection, exactly as successive switches would have left it.
    let startupSelection = null;
    /**
     * Name startup's opening as its catalog names the dataset (`datasets.json`'s
     * `name`), as soon as the catalog has answered and before any file of it
     * is read: "Opening Developing human gonad (Garcia)", never the id
     * ("Opening garcia") while it opens. A catalog without names keeps the
     * title; the dataset's own name follows once read (`named`).
     */
    async function nameStartupOpening(source, datasetId) {
      if (typeof source?.listDatasets !== 'function') return;
      try {
        const entry = (await source.listDatasets()).find(each => each.id === datasetId);
        if (entry !== undefined && entry.name !== datasetId && !startupOpening.cancelled) startupOpening.rename(entry.name);
      } catch {
        // The catalog's failure is said where it is read (the picker, the opening).
      }
    }

    /**
     * @param {string} sourceType
     * @param {string} datasetId
     * @param {string} loadMethod
     * @param {ReadonlyArray<{id: string, name: string}>|null} [listed] - The
     *   source's listing it was chosen from: the opening is labeled with the
     *   name the dataset is listed under (the Dataset box's), not its id.
     */
    function selectStartupDataset(sourceType, datasetId, loadMethod, listed = null) {
      for (const [label, value] of [
        ['source type', sourceType],
        ['id', datasetId],
        ['load method', loadMethod]
      ]) {
        if (typeof value !== 'string' || value.length === 0) {
          throw new TypeError(
            `Startup dataset ${label} must be a non-empty string.`
          );
        }
      }
      const name = listed?.find(dataset => dataset.id === datasetId)?.name ?? null;
      startupSelection = Object.freeze(
        typeof name === 'string' && name.length > 0
          ? { datasetId, loadMethod, name, sourceType }
          : { datasetId, loadMethod, sourceType }
      );
      debug.log(
        `[Main] Startup dataset selection: ${sourceType}/${datasetId}`
      );
    }
    analytics.init();
    const startPerfAnalytics = () => {
      analytics.startPerformance({ dataSourceManager });
    };
    if (typeof window.requestIdleCallback === 'function') {
      const idle = window.requestIdleCallback(startPerfAnalytics, { timeout: 2000 });
      onAbort(applicationSignal, () => window.cancelIdleCallback(idle));
    } else {
      const timer = setTimeout(startPerfAnalytics, 1200);
      onAbort(applicationSignal, () => clearTimeout(timer));
    }

    // The page's keys and the Keyboard shortcuts panel, from one table
    // (`ui/onboarding/shortcut-table.js`); each module provides its keys'
    // commands once its controls exist.
    initKeyboardShortcuts();

    // Always register the user directory source through browser-independent file inputs.
    const userSource = createLocalUserDirDataSource();
    dataSourceManager.registerSource('local-user', userSource);

    // Register remote server source
    const remoteSource = createRemoteDataSource();
    dataSourceManager.registerSource('remote', remoteSource);

    // The samples and the links, before anything is resolved from them.
    await startup.step(
      'catalog',
      'the dataset source registry',
      () => dataSourceManager.initialize({
        // A viewer host's page opens the host's dataset: the sample catalog
        // is registered once a sample is asked for (`sampleSource`).
        registerDemoCatalog: !inViewerHost
      })
    );
    // The start lists the samples from their catalog alone: no file of a
    // sample is read before the person opens it.
    const sampleSource = dataSourceManager.getSource('local-demo');
    start.setSamples(sampleSource === null ? null : { list: () => sampleSource.listDatasets(), again: () => sampleSource.refresh() });

    // Check if a viewer host (Python, Jupyter or R) opened this page
    let viewerHostSource = null;
    // What the person makes, published to the host (app/viewer-host/results.js).
    let viewerHostResults = null;
    /** The open cells grown or cut in place (`open-cells-resize.js`), once the UI is up. */
    let openCellsResize = null;
    /**
     * The progressive opening growing now: its source and its publication's
     * signal. A page put in the back/forward cache ends its reader (the
     * growth step under way ends as a cancellation); back, growth resumes
     * from the cells open (`grow` skips the steps reached).
     */
    let resumableGrowth = null;
    window.addEventListener('pageshow', event => {
      if (event.persisted !== true || resumableGrowth === null || openCellsResize === null) return;
      const { shown, signal } = resumableGrowth;
      if (signal.aborted || shown !== shownAnnDataSource() || openCellsResize.growing) return;
      const target = shown.getCellSubset?.()?.growth?.target ?? null;
      if (target !== null && state.pointCount < target) void openCellsResize.grow(shown, signal);
    }, { signal: applicationSignal });
    /** The AnnData source of the dataset shown, or null. */
    const shownAnnDataSource = () => {
      const sourceType = dataSourceManager.getCurrentSourceType?.() ?? null;
      const datasetId = dataSourceManager.getCurrentDatasetId?.() ?? null;
      if (sourceType === null || datasetId === null) return null;
      return dataSourceManager.getSource(sourceType)?.getAnnDataSource?.(datasetId) ?? null;
    };
    if (inViewerHost) {
      debug.log('[Main] Detected a viewer host, initializing the viewer channel...');
      viewerHostSource = createViewerHostBridgeDataSource(viewerHostConfig);
      dataSourceManager.registerSource('jupyter', viewerHostSource);

      // A notebook widget's viewer waits for the widget to connect it: the
      // kernel answers between cells, so this wait has no deadline.
      startup.enter('health');
      await viewerHostSource.connectHost();
      const viewerHostInitialized = await startup.step(
        'health',
        "the viewer's host",
        signal => viewerHostSource.initialize({ signal })
      );
      if (viewerHostInitialized !== true) {
        throw new Error(
          'Viewer host context must initialize one authenticated Python server'
        );
      }
      debug.log('[Main] viewer channel initialized successfully');

      if (viewerHostConfig === null) {
        throw new Error(
          'Initialized viewer host mode requires its authenticated configuration'
        );
      }

      // The view of the host viewer: its end and its pointer hooks.
      installViewerHostView({
        viewerHostSource,
        viewer,
        canvas,
        notifications,
        destroyApplication,
        applicationSignal
      });

      const viewerHostDatasets = await startup.step(
        'catalog',
        "the viewer host's dataset",
        () => viewerHostSource.listDatasets()
      );
      // A host that serves the page alone starts it with nothing open: the
      // agent it serves opens a dataset in it (a sample, a link).
      if (viewerHostDatasets.length > 0) {
        const viewerHostDatasetId = selectIntentDatasetId(
          viewerHostDatasets,
          requestedDataset,
          `The viewer of ${viewerHostWords(viewerHostSource.getHostRuntime()).name}`
        );
        selectStartupDataset(
          'jupyter',
          viewerHostDatasetId,
          DATA_LOAD_METHODS.VIEWER_HOST_AUTO,
          viewerHostDatasets
        );
      }
    }

    // An explicit remote URL: a server that cannot be reached, or that does
    // not hold the requested dataset, leaves Cellucid running without it.
    if (remoteUrlParam !== null) {
      debug.log(`[Main] Remote server URL from param: ${remoteUrlParam}`);
      // Spelled as the address bar spells a server: a trailing slash
      // or an upper-case scheme is the same server.
      const remoteServer = canonicalServerAddress(remoteUrlParam);
      try {
        try {
          validateRemoteServerUrl(remoteServer);
        } catch (error) {
          throw refusedLaunchLink('launch-link-parameter',
            'This link\'s "remote" is not a server address: a server is one web address, such as ' +
            'http://localhost:8765 (what `cellucid serve` prints).',
            { parameter: 'remote', cause: error }
          );
        }
        await startup.step(
          'health',
          remoteServer,
          () => remoteSource.connect({ url: remoteServer })
        );
        if (remoteSource.isConnected() !== true) {
          throw new Error(
            'The requested remote source did not publish a connected state.'
          );
        }
        const remoteDatasets = await startup.step(
          'catalog',
          remoteServer,
          () => remoteSource.listDatasets()
        );
        const remoteDatasetId = selectIntentDatasetId(
          remoteDatasets,
          requestedDataset,
          'The server this link names'
        );
        selectStartupDataset(
          'remote',
          remoteDatasetId,
          DATA_LOAD_METHODS.REMOTE_URL_PARAM,
          remoteDatasets
        );
      } catch (error) {
        failStartupData(
          error,
          'Cellucid could not open the server this link points to.',
          ['remote', 'dataset']
        );
      }
    }

    // Auto-connect to a same-origin Cellucid server when the web app is being
    // served by the Python package itself (CLI/Python server mode).
    //
    // Without this, the app may auto-load the demo dataset and ignore the
    // server-hosted dataset, especially when a sample catalog is configured.
    if (
      !startupDataFailed &&
      !inViewerHost &&
      remoteUrlParam === null &&
      (sourceParam === null || sourceParam === 'remote')
    ) {
      // A link asking for the server this page comes from, on a page no
      // server serves: the link's refusal, said on its opening card.
      const notServed = refusedLaunchLink('launch-link-no-data',
        'This link asks for the Cellucid server this page comes from ("source=remote" or "anndata=true"), ' +
        'but no Cellucid server serves this page; open the address `cellucid serve` printed.'
      );
      const protocol = window.location.protocol;
      if (protocol !== 'http:' && protocol !== 'https:') {
        if (sourceParam === 'remote' || isAnndataMode) {
          failStartupData(notServed, 'Cellucid could not read this link.', LAUNCH_LINK_PARAMETERS);
        }
      } else {
        const selfBase = new URL('.', window.location.href)
          .toString()
          .replace(/\/$/, '');
        const healthUrl = `${selfBase}/_cellucid/health`;
        const healthResponse = await startup.step(
          'health',
          healthUrl,
          signal => fetch(healthUrl, { cache: 'no-store', signal }).catch(error => {
            if (signal.aborted) throw error;
            return null;
          })
        );
        if (healthResponse === null) {
          // No connection, or the Cellucid server that served this page has
          // stopped: the page is then the one this browser keeps (service-worker.js).
          if (sourceParam === 'remote' || isAnndataMode) {
            failStartupData(
              explainedFailure(
                `The Cellucid server at ${window.location.host} does not answer: start it again, then try again.`,
                'host-connection',
                'remote'
              ),
              'Cellucid could not reach the server this page comes from.',
              LAUNCH_LINK_PARAMETERS
            );
          } else {
            notifications.info(
              `${window.location.host} did not answer, so this is the copy of Cellucid this browser keeps. ` +
              'Files on this computer open as usual, and a dataset from a link as far as this browser holds it.',
              { category: 'connectivity', duration: 12_000, title: 'Opened without a connection' }
            );
          }
        } else if (
          healthResponse.status === 404 &&
          sourceParam === null &&
          !isAnndataMode
        ) {
          debug.log(
            '[Main] Current origin does not advertise a Cellucid server.'
          );
        } else if (healthResponse.status === 404) {
          // The link asks for this page's server, and no server answers.
          failStartupData(notServed, 'Cellucid could not read this link.', LAUNCH_LINK_PARAMETERS);
        } else {
          if (!healthResponse.ok) {
            throw new Error(
              `Same-origin Cellucid health request failed with HTTP ` +
              `${healthResponse.status}.`
            );
          }
          const healthAdvertisement = await startup.step(
            'health',
            healthUrl,
            () => healthResponse.json()
          );
          const healthKind = classifySameOriginHealthAdvertisement(
            healthAdvertisement
          );
          if (healthKind === 'static') {
            if (sourceParam === 'remote' || isAnndataMode) {
              failStartupData(notServed, 'Cellucid could not read this link.', LAUNCH_LINK_PARAMETERS);
            }
            debug.log(
              '[Main] Current origin advertises the static Cellucid viewer.'
            );
          } else {
            debug.log(
              `[Main] Cellucid server endpoint detected at ${selfBase}; ` +
              'validating the complete remote contract.'
            );
            await startup.step(
              'health',
              selfBase,
              () => remoteSource.connect({ url: selfBase })
            );
            if (remoteSource.isConnected() !== true) {
              throw new Error(
                'Same-origin Cellucid source did not publish a connected state.'
              );
            }
            const datasets = await startup.step(
              'catalog',
              selfBase,
              () => remoteSource.listDatasets()
            );
            const remoteDatasetId = selectConnectedDatasetId(
              datasets,
              requestedDataset,
              'This Cellucid server'
            );
            if (remoteDatasetId === null) {
              notifications.info(
                `Connected to ${datasets.length} server datasets. Choose one ` +
                `from Sample datasets.`,
                {
                  category: 'connectivity',
                  duration: 0,
                  title: 'Choose a dataset'
                }
              );
            } else {
              beginStartupOpening(datasets.find(dataset => dataset.id === remoteDatasetId)?.name ?? 'the dataset of this server');
              selectStartupDataset(
                'remote',
                remoteDatasetId,
                DATA_LOAD_METHODS.SERVER_AUTO,
                datasets
              );
            }
          }
        }
      }
    }

    // An address that names no dataset: once the interface is live, the start
    // opens the person's last dataset, or the default of a sample catalog the
    // address names; never a sample of this site. The data controls wait for
    // neither, and a choice made meanwhile is the one that opens.
    const opensByItself =
      !startupDataFailed
      && !inViewerHost
      && remoteUrlParam === null
      && dataLinkParam === null
      && sessionLinkParam === null
      && requestedDataset === null
      && (sourceParam === null || sourceParam === 'local-demo')
      && startupSelection === null;

    // A data link in the query (?data=): GitHub, CELLxGENE, GEO, any web
    // address. Must be after initialize(), which registers the link source.
    let linkConnection = null;
    if (dataLinkParam !== null) {
      debug.log(`[Main] Data link from param: ${dataLinkParam}`);
      const linkSource = dataSourceManager.getSource('link');
      if (linkSource === null) {
        throw new Error(
          'Data link startup requires the registered link source.'
        );
      }
      // Opening a linked file reads as much of it as the first view needs,
      // which grows with the file: the step stalls only when no byte arrives
      // for a whole deadline, as the Transfers log records them; while it
      // waits on the person (a sign-in, Google's file picker), the clock
      // stands still (`startup-phase.js`).
      try {
        linkConnection = await startup.step(
          'catalog',
          dataLinkParam,
          () => linkSource.connect(dataLinkParam),
          {
            progress: onProgress => getTransferLog().subscribe(onProgress),
            doing: 'opening the data link'
          }
        );
      } catch (error) {
        // Canceled while it opened: Cellucid starts without a dataset, as it
        // does when the link did not open.
        if (!startupOpening.cancelled) {
          failStartupData(
            error,
            'Cellucid could not read the data this link points to.',
            ['data', 'dataset']
          );
        }
      }
    }
    if (linkConnection !== null) {
      if (
        typeof linkConnection !== 'object' ||
        Array.isArray(linkConnection) ||
        !Object.hasOwn(linkConnection, 'datasets')
      ) {
        throw new TypeError(
          'Link source connection must publish its dataset inventory.'
        );
      }
      // Without `dataset=`, a link opens on the dataset its catalog names as
      // its default. One whose file could not be read is opened too: its
      // opening says that file's reason. A catalog of several that names none
      // is only listed: the person chooses.
      const held = [...linkConnection.datasets, ...linkConnection.unlisted];
      try {
        const linkDatasetId = selectConnectedDatasetId(
          held,
          requestedDataset ?? linkConnection.defaultDatasetId,
          'The data this link points to'
        );
        if (linkDatasetId !== null) {
          selectStartupDataset(
            'link',
            linkDatasetId,
            DATA_LOAD_METHODS.DATA_URL_PARAM,
            held
          );
        }
      } catch (error) {
        failStartupData(
          error,
          'This link does not hold the dataset it names.',
          ['data', 'dataset']
        );
      }

      const dataLinkInput = document.getElementById('data-address');
      if (!(dataLinkInput instanceof HTMLInputElement)) {
        throw new Error(
          'Data link startup requires the address bar.'
        );
      }
      // The link as it is read, access key included: the address bar and
      // this field are the two places it is kept.
      dataLinkInput.value = dataSourceManager.getSource('link').getAddressLocator();
    }

    // Check URL parameters for dataset selection
    // Only process if we haven't already connected via remote/jupyter/a link
    const requestedSource = sourceParam === null
      ? 'local-demo'
      : sourceParam;
    const currentSourceType = startupSelection?.sourceType ?? null;
    // A link names its own dataset (`dataset=` picks one of its catalog's),
    // also when its opening was cancelled.
    const skipUrlDataset = currentSourceType === 'remote' || currentSourceType === 'jupyter' || dataLinkParam !== null;

    if (requestedDataset !== null && !skipUrlDataset && !startupDataFailed) {
      const targetSource = dataSourceManager.getSource(requestedSource);
      if (targetSource === null) {
        throw new Error(
          `Requested source '${requestedSource}' is not registered.`
        );
      }
      if (typeof targetSource.hasDataset !== 'function') {
        throw new TypeError(
          `Requested source '${requestedSource}' must implement hasDataset().`
        );
      }
      const requestedCatalog = `the ${requestedSource} dataset catalog`;
      try {
        const requestedExists = await startup.step(
          'catalog',
          requestedCatalog,
          () => targetSource.hasDataset(requestedDataset)
        );
        if (!requestedExists) {
          throw refusedLaunchLink('launch-link-dataset',
            `This link names the dataset "${requestedDataset}", which ${requestedSource === 'remote' ? 'this Cellucid server does not hold' : 'is not one of the sample datasets'}.`
          );
        }
        await nameStartupOpening(targetSource, requestedDataset);
        selectStartupDataset(
          requestedSource,
          requestedDataset,
          DATA_LOAD_METHODS.DATASET_URL_PARAM
        );
      } catch (error) {
        failStartupData(
          error,
          'The dataset this link names could not be found.',
          // A link's own sample catalog that cannot be used goes with it.
          error?.details?.parameter === 'sampleCatalog' ? STARTUP_LAUNCH_PARAMETERS['local-demo'] : ['dataset']
        );
      }
    }

    // What the publication reads of the parts made after it.
    const getUi = () => ui;
    const getDatasetHistories = () => datasetHistories;
    const getViewCarry = () => viewCarry;
    const getViewerHostResults = () => viewerHostResults;
    const getComparisonModule = () => comparisonModule;

    // The computed data of the dataset shown (`app/compute/computed-data.js`): what the `computed` state domain
    // holds, mounted beside the file's own by its reader. Made before the publication, whose PAGA graph's
    // controls list its results; a view it colors is drawn by the interface once there is one.
    const shownAdapter = () => shownAnnDataSource()?.getAdapter?.() ?? null;
    state.setTissueSource(shownAdapter);
    const computedData = createComputedData({ state, getAdapter: shownAdapter, refreshView: () => ui?.refreshActiveView() });

    // The runtime shown and its publication (`dataset/publication.js`). Its
    // continuation owner exists first, so a teardown while it is made retires it.
    datasetPublicationOwner = createLatestDatasetPublicationContinuationOwner();
    const datasetPublication = createDatasetPublication({
      state,
      refreshEmptyViewer,
      viewer,
      notifications,
      statsEl,
      datasetPublicationOwner,
      viewerHostSource,
      shownAnnDataSource,
      initializeConnectivityControls: graph => initializeConnectivityControls({
        viewer,
        state,
        notifications,
        dataSourceManager,
        userSource,
        applicationSignal,
        onEdgesShown: edges => ui.showLoadedConnectivityEdges(edges),
        ...graph
      }),
      getUi,
      getDatasetHistories,
      getViewCarry,
      getViewerHostResults,
      getComparisonModule,
      initializePagaOverlayControls: () => initializePagaOverlayControls({
        state,
        viewer,
        getAdapter: shownAdapter,
        computed: computedData,
        applicationSignal
      })
    });
    const {
      runtimeRetirementOwner,
      connectivityRuntimeOwner,
      publicationHasCells,
      retireReplacedDimensionManager,
      retireInProgressHighlightSelection,
      completePublishedMapping,
      commitSyntheticRuntimeStage,
      restorePreviousRuntime,
      assertCurrentDatasetPublication,
      retireKeptViews,
      getDatasetBaseUrl,
      getDimensionManager,
      getActiveStage,
      getActivePublication,
      getPublicationGeneration,
      adoptStage,
      pagaOverlay
    } = datasetPublication;

    // What a dataset change reads of the parts made after it, and the growth
    // it starts, for the page shown again (`pageshow`, above).
    const getOpenCellsResize = () => openCellsResize;
    const getPageHiddenCount = () => pageHiddenCount;
    const onGrowthStarted = growth => {
      resumableGrowth = growth;
    };

    // One-time helper to rebuild density from current visibility + grid
    const rebuildSmokeDensity = createSmokeDensityRebuild({ state, viewer });

    // Smoke volume is built lazily when switching to smoke mode
    // (no initial build to save startup time)

    // Session files hold the history of the dataset shown (format 5).
    const sessionSerializer = createSessionSerializer({
      state,
      dataSourceManager,
      getHistory: () => datasetHistories?.current() ?? null,
      dispatcher: getActions(),
      // A loaded session plays its camera path when it was saved with Autoplay on.
      onLoaded: () => { ui?.cinematicCamera?.startAutoplay(); },
      // The page chrome sessions carry outside the history: the selection tool.
      chrome: PAGE_CHROME,
      // The dataset shown, whose computed store a session's computed results are read from and put into.
      getAdapter: () => shownAnnDataSource()?.getAdapter?.() ?? null,
    });
    /** Compute's handle (`app/compute/actions.js`), once the interface that shows it exists. @type {ReturnType<typeof installCompute>|null} */
    let compute = null;
    /** The analyses' actions once their code has arrived (`installAnalysisActions`: its remover, and `plotTarget`). */
    let analysisActions = null;
    /** @type {ReturnType<typeof createFigurePage>|null} */
    let figurePage = null;
    /** Its window. @type {ReturnType<typeof createFigurePageWindow>|null} */
    let figurePageWindow = null;
    /**
     * The plots' picture engine (`analysis/plots/plot-picture.js`), loaded with the first picture an action draws:
     * a plot's drawing drawn off the page, its image file as the plot panel's buttons make it
     * (`analysis/plots/plot-file.js`), and what one mark of a plot type stands for.
     * @type {import('./reads/pictures.js').PictureEngine}
     */
    const plotPictures = {
      draw: async (drawing, options) => (await loadAppCode(() => import('./analysis/plots/plot-picture.js'))).pictureOfDrawing(drawing, options),
      file: async (drawing, options) => (await loadAppCode(() => import('./analysis/plots/plot-file.js'))).plotFileOf(drawing, options),
      marksOf: async plotType => (await loadAppCode(() => import('./analysis/plots/plot-picture.js'))).marksOf(plotType),
    };
    // Who refers to the computed results (`app/compute/refs.js`).
    const computedRefs = createComputedRefs({
      refer: async (holder, ids, scopes) => {
        const adapter = shownAdapter();
        return adapter === null ? 0 : adapter.computedRefer(holder, ids, scopes);
      },
      forget: async id => removeUnreferred(globalThis, await keptCatalog().dropHolder(id)),
      onError: error => {
        if (!isCancellation(error)) console.warn('[Main] The computed results a history refers to could not be recorded:', error);
      },
    });
    // Who names a person's own library files (`app/session/own-files.js`).
    const ownFileRefs = createOwnFileRefs();
    onAbort(applicationSignal, onSavedStatesRemoved(ids => {
      // What a removed saved state alone referred to goes with it; one that is still listed keeps its results, as every
      // one does until the browser's storage lists them.
      const drop = listed => {
        const still = new Set(listed.map(saved => saved.id));
        const gone = ids.filter(id => !still.has(id));
        return Promise.all([computedRefs.drop(gone), ownFileRefs.drop(gone)]);
      };
      void readSavedStates(undefined, { late: drop }).then(drop).catch(() => {});
    }));
    /** The reading of a dataset whose holdings were recorded last. */
    let holdingsTold = null;
    const recordHoldings = async (id, header) => {
      const generation = state.getDatasetGeneration();
      if (generation === holdingsTold) return;
      holdingsTold = generation;
      // How its matrix is written, and its genes, are read after the first picture.
      await state.whenMappingCompleted();
      const genes = await shownAdapter()?.geneOrder(geneAxisOfMapping(header.datasetFingerprint.dataMapping)) ?? null;
      if (generation === state.getDatasetGeneration()) await recordDatasetHolds(id, holdingsOf(header, state, genes));
    };
    datasetHistories = createDatasetHistories({
      dispatcher: getActions(),
      domains: getStateDomains(),
      computedRefs,
      ownFileRefs,
      reapplyMs: type => compute?.reapplyMs(type) ?? null,
      // Whether a position a session or a saved state recorded is the same cell here.
      cellsHere: (header, options) => cellsHere(state, header, options),
      genesHere: header => genesHere(state, header),
      // A replay keeps a cell named by its obs name where an open cell of the dataset shown has it.
      cellsNamed: async (name, options) => (await shownAdapter()?.cellsNamed(name, options)) ?? [],
      // A replay reads recorded names in a dataset that holds an earlier apply's by what those applies renamed.
      renamedHere: async options => {
        const adapter = shownAdapter();
        if (adapter === null) return null;
        const { obsColumns, cellucid } = await adapter.readCopyTarget([], options);
        return { columns: obsColumns, applied: appliesRecorded(cellucid) };
      },
      notifications,
      header: atOnce => sessionSerializer.captureSessionHeader(atOnce, { readValues: false }),
      headerReadsNames: () => sessionSerializer.headerReadsNames(),
      describeFields: requires => describeRequiredFields(state, shownAdapter(), requires),
      scopeCells: async digest => (await shownAdapter()?.scopeCells(digest)) ?? null,
      loadSavedHistory: (open, options) => sessionSerializer.loadSavedHistory(open, options),
      // A saved state opens its dataset first, as a session file does (the session controls).
      openSavedState: (id, options) => ui.openSavedState(id, options),
      replaySaved: saved => ui.replaySavedState(saved),
      // My datasets knows a dataset opened from two places by what it holds, told of the cells open before a map or a matrix is chosen.
      onHeaderTaken: ({ id }, header) => {
        recordHoldings(id, header).catch(error => {
          if (!isCancellation(error)) console.warn('[Main] What the dataset holds could not be told to My datasets:', error);
        });
      },
      chrome: PAGE_CHROME,
    });
    if (linkedSession !== null) {
      const placed = promiseWithResolvers();
      releaseHistoryOffers = placed.resolve;
      datasetHistories.holdOffersUntil(placed.promise);
    }
    unkeptWorkGuard = createUnkeptWorkGuard({
      unkept: () => datasetHistories?.unkept() ?? null,
      unkeptIfLeft: () => datasetHistories?.unkeptIfLeft() ?? null,
      waiting: () => computedData.waiting().map(resultName),
      unnamed: () => datasetHistories?.resultsUnnamed() ?? false,
      onKept: listener => {
        const stops = [datasetHistories.onKept(listener), computedData.subscribe(listener), computedData.onLastingChange(listener)];
        return () => stops.forEach(stop => stop());
      },
      pressEnded: () => pressEnded(document.body),
      ask: ({ title, message, signal }) => new Promise(resolve => {
        onAbort(signal, showConfirmDialog({
          title,
          message,
          confirmText: 'Open anyway',
          alternativeText: 'Save…',
          onConfirm: () => resolve('open'),
          onAlternative: () => resolve('save'),
          onCancel: () => resolve('cancel'),
        }));
      }),
      save: openSaveFile,
    });
    // Whether a program that shows this page unseen may end it while nothing is asked of it.
    actionOwners.push(answerRest({
      atWork: () => getActions().atWork() || notifications.jobsUnderWay().length > 0,
      keptHere: () => (datasetHistories?.keptHere() ?? true) && computedData.waiting().length === 0,
      againMs: () => computedData.againMs(),
    }));
    // The history written down or read out (methods, pseudocode, saved states, Share, Save in this browser).
    actionOwners.push(providePersistenceActions({
      dispatcher: getActions(),
      histories: datasetHistories,
      serializer: sessionSerializer,
      datasetFacts: datasetFactsOf({ state, dataSourceManager }),
      citation: cellucidCitationReader(),
      source: () => captureDatasetSourceRecord(dataSourceManager),
    }));
    // "Save AnnData with this state…": a new .zarr.zip of the dataset with the state shown applied, or the same
    // added to the Zarr folder it was opened from.
    actionOwners.push(provideAnnDataCopyAction({
      dispatcher: getActions(),
      histories: datasetHistories,
      serializer: sessionSerializer,
      state,
      adapter: () => shownAnnDataSource()?.getAdapter?.() ?? null,
      datasetFacts: datasetFactsOf({ state, dataSourceManager }),
      // The handle of the file or folder this opening read, when it was opened from this computer: a copy never
      // goes over the file; a save into the folder writes through it. Never the handle kept for the dataset's id,
      // which another tab's opening of a copy of the dataset (sharing its id) replaces.
      sourceHandle: async () => (dataSourceManager.getCurrentSourceType?.() === 'local-user'
        ? dataSourceManager.getSource('local-user')?.getOpenedHandle?.() ?? null
        : null),
      // Whether the open dataset was opened from this computer (a file or folder of the person's), not by a link.
      openedHere: () => dataSourceManager.getCurrentSourceType?.() === 'local-user',
      // Where a person saves, and what a save into the folder does, asked in the State panel's dialog.
      ask: saveAnnDataQuestions,
      createSpool,
      notifications,
      // Whether the values of each computed result the state mounts are in this browser.
      computed: computedData,
    }));
    // What a re-read of the open dataset with other cells keeps (Cells to open).
    viewCarry = createViewCarry({ domains: getStateDomains() });
    // A graphics reset keeps everything in the page; the session is
    // captured at the loss in case the context does not come back.
    actionOwners.push(keepSessionThroughGraphicsReset({
      viewer, sessionSerializer, notifications, unkeptIfLeft: () => datasetHistories?.unkeptIfLeft() ?? null,
    }));
    // The catalog's starting view of each dataset published (`published-state.js`).
    const {
      cancelPublishedDatasetStateAndWait,
      restoreAdvertisedDatasetState
    } = createPublishedDatasetState({
      dataSourceManager,
      sessionSerializer,
      notifications,
      getUi: () => ui,
      getPublicationRevision: getPublicationGeneration
    });

    // -----------------------------------------------------------------------
    // Session capture for the host ("no download"): the bundle goes to the
    // host on the viewer channel.
    // -----------------------------------------------------------------------
    if (viewerHostSource) {
      installViewerHostSessionBundles({ viewerHostSource, sessionSerializer, actions: getActions() });
    }

    // Every change of the dataset shown (`dataset/reload.js`), made here: the
    // histories exist, and the interface below takes two of them.
    const { reloadActiveDatasetShown, clearActiveDatasetInPlace } = createDatasetChanges({
      state,
      viewer,
      notifications,
      dataSourceManager,
      startup,
      getStartupOpening: () => startupOpening,
      datasetHistories,
      confirmDatasetReplacement,
      shownAnnDataSource,
      cancelPublishedDatasetStateAndWait,
      restoreAdvertisedDatasetState,
      getUi,
      getComparisonModule,
      getOpenCellsResize,
      getPageHiddenCount,
      onGrowthStarted,
      datasetPublication
    });

    startup.enter('ui');
    ui = initUI({
      state,
      viewer,
      smoke: {
        rebuildSmokeDensity
      },
      clearActiveDataset: clearActiveDatasetInPlace,
      reloadActiveDataset: reloadActiveDatasetShown,
      resizeOpenCells: options => {
        if (openCellsResize === null) throw new Error('The open cells cannot be resized before the app has started.');
        return openCellsResize.resize(options);
      },
      datasetChanges: datasetReloadCoordinator,
      sessionSerializer,
      datasetHistories,
      viewCarry,
      dataSourceManager,
      viewerHostSource,
      pagaOverlay,
      computed: computedData,
      openFigurePage: () => figurePageWindow?.open(),
      stepAgain: (step, params) => compute?.stepAgain(step, params) ?? { params, notAgain: null }
    });
    window._cellucidUi = ui;
    window._cellucidHistories = datasetHistories;
    window._cellucidComputed = computedData;
    // The datasets a method reads beside the one open (a reference), named as Open names a dataset. A reference reads a
    // file of this computer through the handle this browser keeps (`readerSourceOf`), never through the page's dataset
    // controls, which only Open's refusal of such a file asks (`localFileRefusal`).
    const naming = datasetNaming({ dataSourceManager, datasetControls: null });
    // Compute: the queue, the price, the `compute.*` actions, and the pushes of an embedding or a graph
    // (`embedding.push`, `graph.push`) (`app/compute/actions.js`).
    compute = installCompute({
      actions: getActions(),
      state,
      viewer,
      computed: computedData,
      getAdapter: shownAdapter,
      getHistory: () => datasetHistories?.current() ?? null,
      // What draws a landed PAGA when it is asked to be shown.
      overlay: pagaOverlay,
      // What draws landed arrows, likewise.
      vectorField: { show: field => ui.showVectorField(field) },
      // What names the open dataset in a result's recipe.
      datasetKey: () => String(dataSourceManager.getCurrentDatasetId?.() ?? ''),
      references: createReferences({ samples: naming.samples, mine: naming.mine, linkProblem: naming.linkProblem, atPath: naming.atPath, readerSourceOf: naming.readerSourceOf }),
      // An address the person has seen in this tab: an agent may have a reference opened at it without asking.
      // With no answer about My datasets, an address is one not seen: the person is asked.
      addressSeen: async address => isSeenAddress(address, naming.seenAddresses(await naming.mine().catch(() => []))),
      onDatasetChange: listener => {
        dataSourceManager.onDatasetChange(listener);
        return () => dataSourceManager.offDatasetChange(listener);
      },
      // A correction's notification offers to compute again what was computed before it.
      askCarryOver: id => {
        void loadAppCode(() => import('./compute/ui/carry-over.js'))
          .then(({ askCarryOver }) => askCarryOver(/** @type {NonNullable<typeof compute>} */ (compute), id, { getHistory: () => datasetHistories?.current() ?? null }))
          .catch(error => reportActionFailure(error, { category: 'analysis' }));
      },
    });
    actionOwners.push(compute.remove);
    window._cellucidCompute = compute;
    // The figure page: its panels are drawn by the figure export (a view's) and the plots' picture engine (a plot's).
    figurePage = createFigurePage({
      actions: getActions(),
      state,
      viewer,
      getHistory: () => datasetHistories?.current() ?? null,
      getFigureExport: () => ui?.figureExport ?? null,
      analysisTarget: () => analysisActions?.plotTarget ?? null,
      diagnosticTarget: () => compute?.diagnosticTarget ?? null,
      plotFile: plotPictures.file,
      datasetName: () => ui?.shownDatasetName() ?? null,
      onDatasetChange: listener => {
        dataSourceManager.onDatasetChange(listener);
        return () => dataSourceManager.offDatasetChange(listener);
      },
    });
    actionOwners.push(figurePage.destroy);
    figurePageWindow = createFigurePageWindow({ figurePage });
    actionOwners.push(figurePageWindow.destroy);
    // What an agent, a notebook or a test reads of the open dataset; a plot's picture through the analyses and
    // Compute, which resolve a plot to its drawing, and the plots' picture engine, loaded with the first picture.
    actionOwners.push(installReadActions({
      actions: getActions(),
      state,
      viewer,
      dataSourceManager,
      documentRef: document,
      getFigureExport: () => ui?.figureExport ?? null,
      shownCaption: () => readShownCaption(document),
      getFigurePage: () => figurePage,
      analysisTarget: () => analysisActions?.plotTarget ?? null,
      diagnosticTarget: () => compute?.diagnosticTarget ?? null,
      pictures: plotPictures,
    }));
    // The data controls are live from here: a dataset the person chooses
    // from now on is the one that opens (`nothingChosen`).
    const controlsLiveAt = datasetReloadCoordinator.actionSequence;
    if (ui.startParts !== null) start.connect(ui.startParts);
    dataSourceManager.onDatasetChange(() => start.refresh());
    // The open cells grown or cut in place: Apply of a larger or smaller
    // share of the same method and seed, and a progressive opening's steps
    // (`open-cells-resize.js`).
    openCellsResize = createOpenCellsResize({
      state,
      viewer,
      notify: (text, { level = 'info', action = null, details = '' } = {}) => notifications[level](text, {
        category: 'data',
        ...(action === null ? {} : { action }),
        ...(details === '' ? {} : { details }),
      }),
      onProgress: progress => ui.showOpenCellsGrowth?.(progress),
      runtime: {
        // The cells added: rows of an embedding's positions, in the frame
        // shown (`loadCoordinateRows`), and the dataset's generation again.
        readPositionRows: ({ path, dimension, rows, signal }) => loadCoordinateRows('embedding', `${getDatasetBaseUrl()}${path}`, { dimension, rows, signal }),
        loadGeneration: ({ expectedIdentityId, signal }) => loadDatasetGeneration(getDatasetBaseUrl(), { expectedIdentityId, signal }),
        stage: () => getActiveStage(),
        adoptStage,
        retireKeptViews,
        retireSelections: retireInProgressHighlightSelection,
        keptViews: { capture: () => viewCarry.captureKeptViews(), restore: record => viewCarry.restore(record) },
        connectivity: {
          getConnectivityGraph: connectivityRuntimeOwner.getConnectivityGraph,
          replaceConnectivityGraph: connectivityRuntimeOwner.replaceConnectivityGraph,
          retireGraphKeepingChoices: connectivityRuntimeOwner.retireGraphKeepingChoices,
          loadSummary: (url, signal) => loadConnectivitySummary(url, { signal })
        },
        // Analyses' cached cell lists and gene columns are of the earlier
        // cells; their windows stay, their results marked stale.
        invalidateAnalysisData: () => comparisonModule?.dataLayer?.resetForDatasetReload?.(),
        loadMappingCandidates: signal => loadMappingCandidates(`${getDatasetBaseUrl()}${MAPPING_CANDIDATES_ROUTE}`, { signal }),
        completeMappingCandidates: () => completePublishedMapping(getActiveStage()),
        adoptMetadata: metadata => dataSourceManager.adoptResizedMetadata(metadata),
        afterResize: async () => {
          ui.refreshOpenCells(dataSourceManager.getCurrentMetadata());
          // My datasets keeps the cells it is open with now.
          void recordDatasetOpened(dataSourceManager, { counted: false });
          if (viewerHostResults !== null) await viewerHostResults.resync();
        },
        refreshView: () => ui.refreshActiveView()
      }
    });
    // The runtime publications made before the interface existed reached no
    // UI: it is told the current state now.
    ui.publishCellPresence(publicationHasCells(getActivePublication()));

    if (viewerHostSource !== null) {
      const viewerHostChannel = installViewerHostChannel({
        viewerHostSource,
        state,
        dataSourceManager,
        sessionSerializer,
        loadSession: file => ui.loadHostSession(file),
        datasetHistories,
        computed: computedData,
        agentPresence: ui.agents?.presence ?? null
      });
      viewerHostResults = viewerHostChannel.results;
      actionOwners.push(viewerHostChannel.stop);
    }

    // The analysis panel and windows start once their code has arrived
    // (`loadAnalysis`), without holding the rest of startup: the viewer and
    // the sidebar are usable at once, and the panel says its tools are
    // loading until then. Their code is asked for once the first view stands
    // (`comeBehind`, below), or by a restore that shows analyses
    // before. The `analysis` and `layout` state domains read them as they are
    // now (`analysisShown`, null until the code has arrived and when it could
    // not load) and never wait for them to capture, so the history starts and
    // records while the code loads. The history, a session file and a re-read
    // of the open cells (`session/view-carry.js`) carry them once they exist.
    const pageAnalysisSection = document.getElementById('page-analysis-section');
    const analysisStatus = createStatusLine({ text: 'Loading the analysis tools…' });
    pageAnalysisSection?.querySelector('.accordion-content')?.append(analysisStatus.root);
    let analysisShown = null;
    let analysisLoad = null;
    const loadAnalysis = () => analysisLoad ??= Promise.all([
      loadAppCode(() => import('./analysis/comparison-module.js')),
      loadAppCode(() => import('./compute/ui/install.js')),
      loadAppCode(() => import('./analysis/actions.js'))
    ]).then(([{ createComparisonModule }, { installComputeRows }, { installAnalysisActions }]) => {
      if (applicationRetired || pageAnalysisSection === null) return null;
      comparisonModule = createComparisonModule({
        state,
        container: pageAnalysisSection,
        colorByGene: ui.colorByGene,
        rows: ACCORDION_SECTIONS
      });
      // What draws Compute's rows (the families' forms, the list of what was computed).
      if (compute !== null) {
        actionOwners.push(installComputeRows({ comparisonModule, compute, computed: computedData, state, actions: getActions(), getHistory: () => datasetHistories?.current() ?? null, viewer, getAdapter: shownAdapter, refreshView: () => ui.refreshActiveView() }));
      }
      // Store reference for potential external access
      window._comparisonModule = comparisonModule;
      // The analyses as actions; their results name the dataset they are of. Their plots are drawn to files by the
      // plots' picture engine, a computed result's diagnostic resolved by Compute.
      analysisActions = installAnalysisActions({
        actions: getActions(),
        comparisonModule,
        dockable: getDockableAccordions(),
        section: pageAnalysisSection,
        describeOpenDataset: () => describeOpenDataset(dataSourceManager),
        focusMethod: focusComputeMethod,
        computed: computedData,
        getAdapter: shownAdapter,
        pictures: plotPictures,
        compute,
        getHistory: () => datasetHistories?.current() ?? null,
      });
      actionOwners.push(analysisActions);
      const analysisWindowManager = comparisonModule.getAnalysisWindowManager();
      analysisStatus.root.remove();
      analysisShown = { comparisonModule, analysisWindowManager };
      return analysisShown;
    }).catch(error => {
      // A load the page's leaving cut off (`loadAppCode`) is no failure.
      if (isCancellation(error)) return null;
      console.error('[Main] The analysis tools could not load:', error);
      analysisStatus.set('The analysis tools could not load. Reload the page to try again.', 'danger');
      notifications.error(
        `The analysis tools could not load, so the ${PLACES.analysis.name} panel cannot be used. Reload the page to try again.`,
        { category: 'analysis', title: 'Analysis unavailable' }
      );
      return null;
    });
    // An analysis a notebook, an agent or a script asks for before then waits for it.
    actionOwners.push(getActions().provideLater(type => type.startsWith('analysis.'), loadAnalysis));

    // Every state domain's owner (`app/state/domains/`): what the history,
    // the session file and the state fingerprint read and put back.
    uninstallStateDomains = installStateDomains({
      state,
      viewer,
      sidebar,
      refreshUi: ui.refreshUiAfterStateLoad,
      cinematicCamera: ui.cinematicCamera,
      figureExport: ui.figureExport,
      analysis: () => analysisShown,
      analysisArrived: loadAnalysis,
      getDockable: getDockableAccordions,
      openCells: ui.openCells,
      sidebarLayout,
      computed: computedData,
      figurePage,
    });

    const isApplicationRetired = () => applicationRetired;

    // ========================================
    // PERFORMANCE BENCHMARK CONTROLS
    // ========================================
    const benchmark = initBenchmarkControls({
      state,
      viewer,
      canvas,
      renderModeSelect,
      notifications,
      ui,
      datasetReloadCoordinator,
      confirmDatasetReplacement,
      cancelPublishedDatasetStateAndWait,
      isApplicationRetired,
      getDimensionManager,
      getActiveStage,
      getActivePublication,
      getComparisonModule,
      runtimeRetirementOwner,
      retireReplacedDimensionManager,
      connectivityRuntimeOwner,
      commitSyntheticRuntimeStage,
      restorePreviousRuntime,
      assertCurrentDatasetPublication,
      dataSourceManager,
      applicationSignal
    });
    stopPerfMonitoring = benchmark.stopPerfMonitoring;

    // Every renderer and benchmark listener above now exists, so the controls
    // they act on can be offered. Nothing between here and the retirement at
    // the top of this bootstrap may read those controls as accepted state.
    admitDeferredControls();

    // The keys of the controls that exist now (`shortcut-table.js`). H: as
    // the sidebar's toggle (its action).
    actionOwners.push(provideShortcut('sidebar.toggle', () => {
      document.getElementById('sidebar-toggle')?.click();
    }));

    // 1, 2 and 3: the dimension's default in the selected view, then each of
    // its other enabled representations in turn.
    actionOwners.push(provideShortcut('representation.cycle', (dim) => {
      void ui?.cycleRepresentation?.(dim);
    }));

    // X and O, P, G: actions, as the Clear button and the navigation select.
    actionOwners.push(provideShortcut('highlights.clear', () => {
      const page = state.getActivePage();
      if (page === null || page.highlightedGroups.length === 0) return;
      void dispatchFromControl(
        'highlight.page.clear',
        { page: page.name },
        { failure: 'Clearing the highlight page failed', category: 'highlight' }
      );
    }));

    // The find field: every part it leads to exists now.
    /** Open a row of the Analysis panel, then put the keyboard on `then`'s place in it. */
    const openAnalysisRow = async (id, then) => {
      const analysisPanel = /** @type {HTMLDetailsElement} */ (document.getElementById('page-analysis-section'));
      analysisPanel.open = true;
      const row = rowsOf(ACCORDION_SECTIONS).find(each => each.id === id);
      const done = await dispatchFromControl('analysis.open', { analysis: row.name }, { failure: `${row.title} could not be opened`, category: 'analysis' });
      if (done !== null) then();
    };
    const findField = createFindField({
      input: /** @type {HTMLInputElement} */ (document.getElementById('find-field')),
      listbox: document.getElementById('find-list'),
      keyHint: document.getElementById('find-key'),
      status: document.getElementById('find-status'),
      sidebar: document.getElementById('sidebar'),
      sources: {
        genes: ui.toFind.genes,
        fields: ui.toFind.fields,
        rows: rowsOf(ACCORDION_SECTIONS),
        openRow: id => void openAnalysisRow(id, () => comparisonModule?.focusRow(id)),
        methods: METHODS,
        openMethod: id => void openAnalysisRow(methodOf(id).family, () => focusComputeMethod(id)),
        datasets: () => (inViewerHost ? [] : start.datasets()),
        keys: keyCommands,
      },
    });
    onAbort(applicationSignal, () => findField.destroy());

    actionOwners.push(provideShortcut('navigation.set', (mode) => {
      void dispatchFromControl(
        'camera.navigation.set',
        ofViewInFocus(viewer, { mode }),
        { failure: 'Changing the navigation mode failed', category: 'render' }
      );
    }));

    viewer.start();

    // Every control and the render loop now exist, so the startup selection
    // loads as one ordinary dataset change: its progress is the data
    // controls' own, and any dataset choice the user makes while it loads —
    // a sample, None, a file, a connection, the benchmark — supersedes it.
    // A dataset that does not open leaves Cellucid running without it (its
    // opening says why); any other failure no newer choice superseded ends
    // startup.
    let startupOutcome = 'none';
    /** Whether the person chose nothing themselves since the controls exist. */
    const nothingChosen = () => !start.pressed && datasetReloadCoordinator.actionSequence === controlsLiveAt;
    /** The dataset the start goes on with, where it opens no other (`library/last-dataset.js`). */
    const goesOnWith = opensByItself ? await lastDataset : null;
    if (opensByItself && urlParams.has('sampleCatalog') && sampleSource !== null) {
      // A catalog the address names opens with its default. One that names
      // none, or cannot be reached, leaves the empty viewer's beginning, which
      // lists its datasets or says why it cannot.
      let defaultDatasetId = null;
      try {
        defaultDatasetId = await startup.step('catalog', sampleSource.catalogUrl ?? 'the sample catalog', () => sampleSource.getDefaultDatasetId());
      } catch (error) {
        if (error.code === STARTUP_STALL_CODE) throw error;
        debug.log(`[Main] The sample catalog is unavailable: ${error.message}`);
      }
      if (defaultDatasetId !== null && nothingChosen()) {
        const listed = await sampleSource.listDatasets();
        beginStartupOpening(listed.find(dataset => dataset.id === defaultDatasetId)?.name ?? 'the sample dataset');
        selectStartupDataset('local-demo', defaultDatasetId, DATA_LOAD_METHODS.DEFAULT_DEMO, listed);
      }
    }
    // Canceled while startup resolved it: Cellucid starts without it.
    if (startupSelection !== null && !startupOpening.cancelled) {
      await forgotten;
      try {
        // Asked last, after every wait: the browser's database can take seconds, and a file chosen meanwhile is opening.
        startupOutcome = nothingChosen() ? await ui.loadStartupDataset(startupSelection) : 'superseded';
      } catch (error) {
        // Data that did not open, or stopped arriving before its first view;
        // a stall after it (the published default view) is still terminal.
        const dataFailed = error instanceof DataSourceError
          || isExplainedFailure(error)
          || (error?.code === STARTUP_STALL_CODE
            && (error.phase === 'dataset' || error.phase === 'positions'));
        if (!dataFailed) throw error;
        startupOutcome = 'failed';
        const launchParameters =
          STARTUP_LAUNCH_PARAMETERS[startupSelection.sourceType] ?? [];
        failStartupData(
          error,
          launchParameters.some(name => urlParams.has(name))
            ? LINK_DATASET_UNREAD
            : 'Cellucid could not read the dataset it was opening.',
          launchParameters
        );
      }
      // A viewer host: it is told the viewer is ready only once its own
      // dataset is on screen. A dataset the user chose instead in this
      // viewer is not the one the host's cell positions describe: its
      // results name no host dataset (app/viewer-host/results.js), and the
      // commands that name cells are refused while it is open.
      if (viewerHostSource !== null && startupOutcome === 'ready') {
        await startup.step(
          'ui',
          "the viewer's host",
          // `dimensions` null: the dataset opened on no layout (it stores no
          // embedding); the first one pushed or computed becomes the view.
          () => viewerHostSource.notifyReady({
            dimensions: state.getDimensionLevel()
          })
        );
        // Everything the person had made (a restored session's highlights
        // and fields) reaches the host, replacing what it kept before; and
        // again whenever the channel opens again after a drop.
        if (viewerHostResults !== null) {
          const resync = () => viewerHostResults.resync().catch(error => {
            console.error('[Main] Sending the results snapshot to the host failed:', error);
          });
          viewerHostSource.onChannelReopen(() => { void resync(); });
          void resync();
        }
      }
    }
    if (goesOnWith !== null && nothingChosen() && !startupOpening.cancelled) {
      await forgotten;
      // As a press on its row opens it, with the work on it. It has joined the start's opening by the next task, which
      // is its own from then on: how it ends is said by what opens it, and a newer choice takes its place.
      const opening = ui.startParts.openRecent(goesOnWith, { goesOn: true });
      void yieldToMacrotask().then(() => startupOpening.dismiss());
      if (await opening) startupOutcome = 'ready';
      else start.didNotOpen(goesOnWith);
    }
    // The session the link names: on the data the link names too, once they are shown, else on its own. A dataset the
    // person chooses meanwhile wins. One that cannot be read leaves the data it was to be shown on open.
    const linkShownAt = datasetReloadCoordinator.actionSequence;
    const sessionWanted = () => !startupOpening.cancelled && (startupSelection === null
      ? !startupDataFailed && nothingChosen()
      : startupOutcome === 'ready' && !start.pressed && datasetReloadCoordinator.actionSequence === linkShownAt);
    if (linkedSession !== null && sessionWanted()) {
      await forgotten;
      let session = null;
      try {
        session = await startup.step('catalog', sessionLinkParam, () => linkedSession, {
          progress: onProgress => sessionBytes.add(onProgress), doing: 'reading the session',
        });
      } catch (error) {
        const download = downloadOfLink(sessionLinkParam, error);
        if (!sessionWanted()) debug.log('[Main] The session of the link was not read, and a dataset was chosen meanwhile:', error);
        else if (startupSelection === null) failStartupData(error, LINK_SESSION_UNREAD, ['session'], { what: 'session', wayOn: download });
        else {
          notifications.error(describeOpeningFailure(LINK_SESSION_UNREAD, error, { withoutLink: false }).summary, {
            ...failureDetails(error), ...(download === null ? {} : { action: download }), category: 'session',
          });
        }
      }
      if (session !== null && sessionWanted()) {
        const { outcome: opened } = await ui.openLinkedSession(session, { dataNamed: startupSelection !== null, opening: startupOpening });
        if (opened === 'shown') startupOutcome = 'ready';
      }
    }
    // What the host asked of its dataset before it was open: carried out
    // now, or refused when another dataset or none is shown.
    viewerHostSource?.acceptDatasetCommands();
    if (linkedCells !== null) withdrawNextCellSubsetRequest(linkedCells);
    releaseHistoryOffers();
    startup.enter('ready');
    // Opened, or startup showed none: a failure was said where it happened.
    if (startupOutcome === 'ready') startupOpening.end();
    else startupOpening.dismiss();
    if (backFromGitHub && startupOutcome === 'ready') ui.openGitHubSync();
    // What closed or crashed tabs left in this browser's storage (a spilled
    // gene-column index, a store a pass did not finish, a result nothing
    // refers to) is removed now that nothing waits for the page, never
    // while a dataset opens (`data/kept/room.js`). The page itself is kept
    // then too, to open with no network; what this browser refuses is said
    // where what it keeps is listed (*Where it's kept*).
    const collect = () => {
      void collectKept();
      keepForOffline().catch(error => debug.warn('[Main] This page was not kept to open offline:', error));
    };
    // What no opening waits for comes behind the one that is under way, or
    // that a press in the empty viewer begins: before, it would share the link
    // with its data, and a browser asks for a worker's script, the reader's,
    // behind every module and picture. First the reader's code; once a first
    // view stands, the analysis panel and what runs and prices Compute's
    // methods (chunks of their own in the page bundle; a form or a run that
    // needs the engine sooner asks for it itself, and tries again where it
    // failed to load, `compute/actions.js`); then the rest.
    const comeBehind = async () => {
      await readerCode;
      await firstViewStands(applicationSignal);
      const [tools, engine] = await Promise.all([loadAnalysis(), loadComputeEngine().catch(() => null)]);
      // From here on the page asks for code only as something needs it.
      document.documentElement.dataset.codeArrived = 'true';
      // A Back leaves the page as it is from here on (`ui/core/code-load-watch.js`).
      if (tools !== null && engine !== null) window.dispatchEvent(new Event('cellucid-code-is-in'));
      await openingAtRest(applicationSignal);
      if (typeof window.requestIdleCallback === 'function') {
        const idle = window.requestIdleCallback(collect, { timeout: 10_000 });
        onAbort(applicationSignal, () => window.cancelIdleCallback(idle));
      } else {
        const timer = setTimeout(collect, 3000);
        onAbort(applicationSignal, () => clearTimeout(timer));
      }
    };
    // It ends early only with the application.
    comeBehind().catch(() => {});
    analytics.trackAppReady({
      viewer,
      hasDataset: startupOutcome === 'ready'
    });
  } catch (thrown) {
    const startupError = normalizeStartupError(thrown);
    startup.retire(startupError);
    startup.fail(startupError);
    releaseHistoryOffers();
    startupOpening?.fail(startupError);
    console.error('[Main] Terminal startup failure:', startupError);
    if (destroyApplication !== null) {
      void destroyApplication().catch(error => {
        console.error('[Main] Terminal startup teardown failed:', error);
      });
    }
    publishStartupFailure({
      documentOwner: document,
      error: startupError,
      statsElement: statsEl
    });
    analytics.trackStartupFailure({
      phase: startup.phase,
      error: startupError
    });
  }
})();
