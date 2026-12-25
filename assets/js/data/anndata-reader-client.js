/**
 * @fileoverview The main thread's handle on the AnnData reader worker
 * (`anndata-reader-worker.js`). `AnnDataReaderClient` has the reader's exact
 * API, so `BaseAnnDataAdapter` uses it as it would the reader itself, but
 * every call is a message: the page never runs HDF5, inflates a chunk or
 * transposes a matrix. Typed results arrive transferred, never copied.
 *
 * Every read takes an optional `signal`: aborting it rejects the call at once
 * and sends the worker a cancel message, so a superseded read stops its
 * requests instead of downloading on for nobody.
 *
 * Gene columns asked for one at a time (`getMatrixColumn` dense,
 * `getMatrixColumnSparse` as non-zero entries) within one task -- a view's
 * gene, a long run's next dozen genes -- go to the worker as one request per
 * matrix and form, so the reader plans their reads as one set of coalesced,
 * parallel requests and answers them in one message.
 *
 * The genes an analysis computes in its workers never come here: the client
 * opens the run's gene route in the reader (`openGeneRoute`, the workers'
 * ports) and asks for deliveries (`deliverMatrixColumnsSparse`,
 * `deliverMatrixCellSubset`), which the reader posts to the analysis workers
 * directly, answering only their bytes (`gene-delivery.js`).
 *
 * The client keeps the reader's cache semantics where callers rely on
 * identity: `getObsField(key)` returns the same object until
 * `releaseObsField(key, field)` or `clearCache()`, and `getObsFieldInfo` and
 * `readVarNames` likewise, so the adapter's identity checks hold across the
 * worker boundary.
 *
 * A client opened as a **reference** (`open(…, {reference})`: a second
 * dataset a computation reads beside the shown one, `app/compute/reference.js`)
 * is the page's in nothing: it never clears or writes the page's read
 * activity log, takes the next opening's cell subset request, reads or writes
 * what the page remembers of a host's link, sets the page's download
 * concurrency, adopts or ends the spare worker, tells the page's matrix-share
 * listeners or speaks in the page's opening progress. Its worker is its own
 * (the factory's), counted by the memory budget under `reference`, its
 * download concurrency is its own (`requestConcurrency`), and its reads count
 * into a Transfers entry of its own (`referenceTransferKey`).
 *
 * @module data/anndata-reader-client
 */

import { getTransferLog } from './transfer-log.js';
import { onAbort, abortReason, awaitWithSignal, cancellationKind, cancelled, isCancellation } from '../utils/abort.js';
import { progressiveRequest } from './opening-cost.js';
import { getReadActivityLog } from './read-activity-log.js';
import { setSourceRequestConcurrency } from './fetch-scheduler.js';
import { requestOfOpenCells, requireCellSubsetRequest, takeCellSubsetRequest } from './cell-subset-policy.js';
import { rawDropletsNamed } from './raw-droplets-files.js';
import { fileFields } from './anndata/transcode/kept-format.js';
import { THIS_TAB, holdTranscodedStore, holdWhileRead, letGoTranscodedStore, noteRead, removeTranscodedStore } from './anndata/transcode/space.js';
import { getOpeningProgress } from './opening-progress.js';
import { wholeReadNote } from './whole-read-notice.js';
import { holdListedStore, takeListedStores } from './listed-stores.js';
import { DataSourceError, hostFaultFailure, DataSourceErrorKind } from './data-source.js';
import { EmbeddingLoadError, MappingLoadError } from './data-mapping-candidates.js';
import { DataMappingError } from './data-mapping.js';
import { uncheckedCopyOf } from './link-copy.js';
import { confirmSourceUnreadable, confirmSourceVersion, onSourceAccessRevoked, resolveSourceAccess } from './sources/access.js';
import { annDataReaderWorkerScript } from '../../workers/scripts.js';
import { startWorker, workerEndedUnheard } from '../workers/worker-script.js';
import { explainWorkerFailure, noteWorkerScript, workerFailureReason } from '../workers/worker-failure.js';
import { hostRequesterPort } from '../formats/io/host-fetch.js';
import { connectByteRangeCache } from './byte-range-cache-client.js';
import { connectMemoryWorker } from './memory-budget.js';
import { hostLinkSeed, hostOf, keepHostPace, rememberHostLink } from './host-link-memory.js';
import { realmHosts } from '../formats/io/hosts.js';
import { deepFreeze } from '../formats/zarr/json.js';
import { PieceReceiver, copyTypedArray } from '../utils/large-arrays.js';
import { columnFormOf, noteColumnForm } from './column-forms.js';
import { folderChangesOf, fromWire, toWire } from '../utils/error-wire.js';
import { promiseWithResolvers } from '../utils/promise-resolvers.js';
import { onNextMacrotask } from '../utils/yield-macrotask.js';
import { createListenerSet } from '../utils/listener-set.js';
import { senderOf } from '../numerics/engine/handoff.js';
import { isHandoff } from './kept/computed-format.js';
import { holdTab, noteHeldHere, tabLock } from './kept/locks.js';
import { notMadeOf } from './kept/not-made.js';
import { createPersonWaitClaims, datasetReadClaims } from '../utils/person-wait.js';
import { folderFilesAfter } from '../formats/zarr/stores/directory.js';
import { ContractError } from '../utils/errors.js';
import { storageWaitOf } from '../utils/storage-wait.js';

/**
 * What a reader opens, as the function that names it makes it for every
 * opening of it (the page's and a reference's): a sample
 * (`sources/anndata-catalog.js` `readerSourceOf`), a link
 * (`link-source.js` `readerSourceOfLink`), a Cellucid server's dataset
 * (`served-anndata.js` `servedReaderSource`), a file of this computer.
 *
 * @typedef {Object} ReaderSource
 * @property {Object} source - What `AnnDataReaderClient.open` takes
 * @property {{format: string|null, layout: 'file'|'zip'|'folder'}|null} expect - What the source says it is
 * @property {boolean} fromLink - Opened from a link (a refusal's advice is a link's), else from this computer
 * @property {string|null} datasetId - The id its opener serves it under (a catalog's entry, a dataset of My datasets)
 * @property {string|null} defaultDatasetId - The id of a file that states none (a link's)
 * @property {string} title - Its name before its file is read
 * @property {{name: string, url?: string, filename?: string, citation?: string}} attribution - What the Dataset box
 *   names its source
 * @property {{key: string, why: string, mode: 'in-place'|'download', total: number|null}|null} transfer - The
 *   Transfers entry its reads count into (`transfer-log.js`), but its label; null for a source on this computer
 * @property {ReadonlyArray<Object>} resources - Its files read whole (`whole-download.js` `wholeFileOf`), for
 *   `afterWholeFileOpened`
 * @property {import('./link-copy.js').Keep} [keep] - Keeps what its link opened, so it opens when its host does not
 *   answer
 * @property {Readonly<Object>} [defaults] - The launch defaults its server states beside the file
 *   (`requireAnnDataLaunchDefaults`), which override the file's own; only a Cellucid server's dataset states them
 */

/**
 * How a reader with a Transfers entry of its own (a reference's,
 * {@link referenceTransferKey}) has a reader source count its bytes: the
 * function that makes the source tells `begin` the entry (a
 * `ReaderSource`'s `transfer` and its title) before it downloads any file
 * whole, and counts every whole download under `keyOf(url)`. Without one
 * (the page's openings, which begin their entry before the source is
 * made), a download counts under its URL.
 *
 * @typedef {Object} TransferCounting
 * @property {(transfer: {key: string, why: string, mode: 'in-place'|'download', total: number|null},
 *   title: string) => void} begin
 * @property {(url: string) => string} keyOf
 */

/**
 * What is transferred with an element spec posted to the reader: the port
 * of every array handed over one, and with `give` the buffer of every array
 * in hand (one in shared memory is shared, never transferred).
 */
function specTransfer(spec, give) {
  const transfer = new Set();
  const walk = value => {
    if (value === null || typeof value !== 'object') return;
    if (ArrayBuffer.isView(value)) {
      if (give && value.buffer instanceof ArrayBuffer) transfer.add(value.buffer);
    } else if (isHandoff(value)) {
      transfer.add(value.port);
    } else for (const item of Object.values(value)) walk(item);
  };
  walk(spec);
  return [...transfer];
}

/** This thread, as a failure it hands the reader worker names it there (`utils/error-wire.js`). */
const PAGE_THREAD = 'the page';

function createDefaultWorker() {
  return noteWorkerScript(startWorker(annDataReaderWorkerScript(), { type: 'module' }), annDataReaderWorkerScript());
}

/** The opening's step while its reader worker has not spoken (`AnnDataReaderClient._awaitStart`). */
export const READER_STARTING_STEP = 'Starting Cellucid\'s file reader';

/**
 * The page's openings whose reader worker has not spoken yet, one token
 * each (`AnnDataReaderClient._awaitStart`).
 * @type {Set<object>}
 */
const startingReaders = new Set();

/**
 * The stores a listing of this page read whole and kept (`describe()`: a
 * dataset list describes a file that cannot be read in parts by converting
 * it, kept for the opening that follows), by directory, until an opening
 * of this page opens one. That opening is the first of the file: it says
 * the listing's read as its own (read whole once, kept), not that an
 * earlier open kept it (`transcode/session.js` `Conversion.reused`).
 * @type {Set<string>}
 */
const keptByListing = new Set();

/**
 * What the page's openings wait on while their reader worker has not
 * started: the code of Cellucid's file reader, by its address; empty when
 * none waits. A startup step that stalls names it (`app/dataset/publication.js`
 * `openDatasetReads`): no event of the browser says that a worker's script
 * never arrived.
 *
 * @returns {string[]}
 */
export function readersStarting() {
  if (startingReaders.size === 0) return [];
  return [`the code of Cellucid's file reader (${new URL(annDataReaderWorkerScript()).pathname})`];
}

let workerFactory = createDefaultWorker;

/**
 * A reader worker started before any client needs it
 * (`prewarmAnnDataReaderWorker`), so its module graph loads while a link is
 * still being resolved; the next client to need a worker adopts it. Null
 * when there is none.
 * @type {Worker|null}
 */
let spareWorker = null;
/** Ends the spare when the page is left, while nothing has adopted it. */
let sparePageHide = null;
/** Whether the spare's script failed before anything adopted it (it heard `error` and never spoke). */
let spareFailed = false;
/** Whether the spare spoke before anything adopted it (`{event: 'started'}`: its code runs). */
let spareStarted = false;
/** Hears the spare's failure, until it is adopted. */
let spareListener = null;
/** Hears the spare's first message, until it is adopted: a worker's message with no listener is lost. */
let spareStartListener = null;
/** Settles once nothing waits for the spare's code: it spoke, failed, or was adopted or ended. */
let spareSettled = null;

/**
 * The spare worker, now owned by the caller, and whether it has spoken, or
 * null. A spare whose script failed to load (a page that outlived its
 * deploy) is ended, not adopted: the caller starts a worker of its own, so
 * its first request is never posted to a worker that will not answer.
 *
 * @returns {{worker: Worker, started: boolean}|null}
 */
function takeSpareWorker() {
  const worker = spareWorker;
  const failed = spareFailed;
  const started = spareStarted;
  spareWorker = null;
  spareFailed = false;
  spareStarted = false;
  if (sparePageHide !== null) {
    window.removeEventListener('pagehide', sparePageHide);
    sparePageHide = null;
  }
  spareSettled?.resolve();
  if (worker !== null && spareListener !== null) {
    worker.removeEventListener?.('error', spareListener);
    worker.removeEventListener?.('message', spareStartListener);
    spareListener = null;
    spareStartListener = null;
  }
  if (worker === null) return null;
  if (failed) {
    worker.terminate?.();
    return null;
  }
  return { worker, started };
}

/**
 * Start one reader worker now, ahead of the client that will read with it:
 * its module graph and decode workers load while the caller is still
 * resolving what to open (the page's start, a provider probe), not after. The next
 * `AnnDataReaderClient` that needs a worker adopts it. At most one spare
 * exists: calling this again while one waits does nothing. A spare nothing
 * adopts is ended when the page is left, or by
 * `releaseSpareAnnDataReaderWorker` (a client closed before it started a
 * worker releases it: the open it was for was abandoned).
 *
 * @returns {Promise<void>} Settles once its code runs, or nothing waits for it:
 *   it failed, or an opening adopted it, which waits for it itself
 */
export function prewarmAnnDataReaderWorker() {
  if (spareWorker !== null) return spareSettled.promise;
  spareWorker = workerFactory();
  spareSettled = promiseWithResolvers();
  spareFailed = false;
  spareStarted = false;
  // Heard from its start: a script that fails to load fires `error` before
  // anything adopts the spare, and is then not adopted (`takeSpareWorker`);
  // one whose code ran says so (`{event: 'started'}`) before anything
  // adopts it, and its adopter is told.
  spareListener = event => {
    event?.preventDefault?.();
    spareFailed = true;
    spareSettled.resolve();
  };
  spareStartListener = () => {
    spareStarted = true;
    spareSettled.resolve();
  };
  spareWorker.addEventListener?.('error', spareListener);
  spareWorker.addEventListener?.('message', spareStartListener);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    // Into the back/forward cache, the page (and its spare) is frozen as it
    // is and may come back: only a page really left lets the spare go.
    sparePageHide = event => {
      if (event?.persisted !== true) releaseSpareAnnDataReaderWorker();
    };
    window.addEventListener('pagehide', sparePageHide);
  }
  return spareSettled.promise;
}

/**
 * What a request to open says of the dataset whatever its cells: made here
 * for an opening, and from what that opening said (`_source`) for a reading
 * with other cells, so neither says less than the other.
 *
 * @param {{source: Object, expect: {format: string, layout: string}|null, fromLink: boolean, title: string|null,
 *   droplets: number|'every'|null}} said - `droplets`: the molecules each opened droplet of a file of every droplet has at
 *   least, or every one; null: the person is asked
 */
function sourceRequestOf({ source, expect, fromLink, title, droplets }) {
  return { source, expect, fromLink, title, droplets };
}

/**
 * `choose` (`AnnDataReaderClient.open`), asking the person each question
 * once: a source opened again (its reader was ended, or its folder changed
 * on its host) is asked about anew by its worker, and opens as the person
 * said the first time.
 */
function askedOnce(choose) {
  const answers = new Map();
  return async choice => {
    const question = JSON.stringify([choice.question, choice.options]);
    if (!answers.has(question)) answers.set(question, await choose(choice));
    return answers.get(question);
  };
}

/**
 * Reader workers asked to leave that have not said they left (`{event:
 * 'left'}`), until the application is torn down (`retireAnnDataReaderWorkers`):
 * `gone` closes its channel to the page's byte range cache and settles `left`.
 * @type {Map<Worker, {gone: () => void, left: Promise<void>}>}
 */
const leavingWorkers = new Map();
/** Whether the application is torn down: a worker is then ended at once. */
let readersRetired = false;

/**
 * End a reader worker that read files: it is asked to leave (`{leave:
 * true}`: it stops its reads, makes the writes of what it keeps of its
 * files, `data/kept/kept-parts.js`, and ends itself), so not even the piece
 * it was writing is lost with it, as it may be when a worker is ended from
 * outside; one that cannot be asked, or asked once the
 * application is torn down, is ended at once. So is one that never spoke
 * (`started` false): its code has not run, so it read and keeps nothing,
 * and a script that never arrives would hold its request for the page's life.
 *
 * Its channel to the page's byte range cache (`closeRange`) stays open while
 * it leaves: the ranges it fetched last reach the cache as messages (`keep`)
 * still queued when it is asked, and a channel closed then drops them. The
 * worker ends the channel after them (`endRangeCachePort`), and the page then
 * only forgets it (`closeRange(true)`); a worker ended from outside has its
 * channel closed with it.
 *
 * @param {Worker} worker
 * @param {((ended?: boolean) => void)|null} [closeRange]
 * @param {boolean} [started] - Whether the worker ever spoke
 */
function endWorker(worker, closeRange = null, started = true) {
  let said = () => {};
  /** @type {Promise<void>} */
  const left = new Promise(resolve => {
    said = resolve;
  });
  const gone = (itself = false) => {
    leavingWorkers.delete(worker);
    closeRange?.(itself);
    said();
  };
  const endNow = () => {
    worker.terminate?.();
    gone();
  };
  if (readersRetired || !started) {
    endNow();
    return;
  }
  leavingWorkers.set(worker, { gone, left });
  worker.addEventListener?.('message', event => {
    if (event.data?.event === 'left') gone(true);
  });
  // Or the browser ended it before it could say so.
  worker.addEventListener?.('error', event => {
    if (workerEndedUnheard(event)) gone();
  });
  try {
    worker.postMessage({ leave: true });
  } catch {
    endNow();
  }
}

/**
 * The application is torn down (`app/main.js`): it waits for no reader, since
 * one that never answers (a worker whose thread is stuck) would hold the
 * teardown and its memory for the page's life. Every worker still leaving is
 * ended from outside now, giving up what it had not yet kept of its files,
 * with its range channel, and every one ended from here on is ended at once.
 */
export function retireAnnDataReaderWorkers() {
  readersRetired = true;
  for (const [worker, { gone }] of [...leavingWorkers]) {
    worker.terminate?.();
    gone();
  }
  releaseSpareAnnDataReaderWorker();
}

/**
 * Settles once every reader closed so far has left: what it kept of its
 * files is written and the locks of what it read are let go, so nothing of
 * them is written after, and all of it may be removed.
 *
 * @returns {Promise<void>}
 */
export function readersLeft() {
  return Promise.all([...leavingWorkers.values()].map(({ left }) => left)).then(() => {});
}

/** End the spare reader worker, if one waits. */
export function releaseSpareAnnDataReaderWorker() {
  takeSpareWorker()?.worker.terminate?.();
}

/**
 * Replace how reader workers are created (tests run the same handler
 * in-process); `null` restores the module worker.
 *
 * @param {(() => Worker)|null} factory
 */
export function setAnnDataReaderWorkerFactory(factory) {
  if (factory !== null && typeof factory !== 'function') {
    throw new ContractError('reader-worker-factory', 'An AnnData reader worker factory must be a function or null.');
  }
  // A spare made by the previous factory is not what the next client expects.
  releaseSpareAnnDataReaderWorker();
  workerFactory = factory ?? createDefaultWorker;
}

/** The listing of obsm column fields before a dataset is open: none. */
const NO_OBSM_FIELDS = Object.freeze({ fields: Object.freeze([]), unlisted: Object.freeze([]) });

/** A listing of obsm column fields (`reader/obsm-fields.js` `ObsmFieldListing`) as this client holds it: frozen. */
function frozenListing(listing) {
  if (listing == null) return NO_OBSM_FIELDS;
  return Object.freeze({ fields: Object.freeze(listing.fields.map(Object.freeze)), unlisted: Object.freeze(listing.unlisted.map(Object.freeze)) });
}

const copiedColumn = column => copyTypedArray(column.constructor, column, 'Gene column');

/** A dense gene column the worker answered (`{column, form}`), its sparse form noted beside it. */
const notedColumn = ({ column, form }) => noteColumnForm(column, form);

/**
 * Listeners of a matrix read after its map (`anndata/transcode/matrix-market.js`),
 * in every reader: `{client, event: 'genes-arriving', cells, bytes, of}`
 * as a pass over the matrix begins (how far it is: its read activity), then
 * `{client, event: 'genes-arrived', sample, cellSubset}` once the open
 * cells were read again on the store it made, or with `error` when it
 * failed.
 */
const matrixShareListeners = createListenerSet('a matrix read after its map');

/**
 * Hear every reader's matrix read after its map (`matrixShareListeners`).
 *
 * @param {(message: Object) => void} listener
 * @returns {() => void} Stops hearing
 */
export function onMatrixShare(listener) {
  return matrixShareListeners.add(listener);
}

/**
 * Listeners of the parts the open store lacks (`anndata/missing-parts.js`),
 * in every reader but a reference's: `{client, missing, mended}` as its
 * reads find some missing (`missing`: `missingParts` now), and with `mended`
 * once some are there again and what was read without them was let go of.
 */
const missingPartsListeners = createListenerSet('the parts a dataset lacks');

/**
 * Hear what every reader finds missing (`missingPartsListeners`).
 *
 * @param {(message: {client: AnnDataReaderClient, missing: import('./anndata/missing-parts.js').MissingPartsSaid|null, mended: boolean}) => void} listener
 * @returns {() => void} Stops hearing
 */
export function onMissingParts(listener) {
  return missingPartsListeners.add(listener);
}

// What is kept of a host's pace follows every change of it in this visit,
// made here or by a reader worker (told over the hosts channel): written
// when the host gave evidence that it limits requests, gone once it relaxed
// to none (`host-link-memory.js` `keepHostPace`).
realmHosts.watchPace((origin, state) => keepHostPace(origin, state));

const READER_ERROR_CLASSES = {
  DataSourceError: record => new DataSourceError(record.message, record.code, record.sourceType ?? null, record.details ?? {}),
  EmbeddingLoadError: record => {
    const error = new EmbeddingLoadError(record.key, record.columns ?? [], record.reason);
    error.message = record.message;
    return error;
  },
  MappingLoadError: record => new MappingLoadError(record.key, record.reason, record.message),
  DataMappingError: record => new DataMappingError(record.code, record.message),
};

/**
 * Rebuild an error the worker sent (`toWire`), with its class, kind, code
 * and cause: a refusal for size raised as a plain error is a data
 * source failure of kind `TOO_LARGE`.
 *
 * @param {Object} record
 * @returns {Error}
 */
export function rebuildReaderError(record) {
  if (record?.kind === DataSourceErrorKind.TOO_LARGE && record.name !== 'DataSourceError' && !isCancellation(record)) {
    return fromWire({ ...record, name: 'DataSourceError', sourceType: null, details: { bytes: record.bytes } }, READER_ERROR_CLASSES);
  }
  return fromWire(record, READER_ERROR_CLASSES);
}

/**
 * The key a reference's reads are counted under in Transfers
 * (`transfer-log.js`): an entry of its own, never the page's entry of the
 * same file, whose totals the page's worker sends.
 *
 * @param {string} url
 * @returns {string}
 */
export function referenceTransferKey(url) {
  return `reference:${url}`;
}

/**
 * One reader worker and the dataset open in it.
 */
export class AnnDataReaderClient {
  constructor() {
    this._worker = null;
    this._nextId = 1;
    this._pending = new Map();
    this._snapshot = null;
    /** What `rawDroplets` answers of the snapshot's. @type {{named: Object, droplets: import('./raw-droplets-files.js').RawDroplets|null}|null} */
    this._rawDroplets = null;
    this._closed = false;
    /** Ends the worker's channel to the page's byte range cache (`byte-range-cache-client.js`). */
    this._closeRangeCache = null;
    /** The worker's memory channel (`memory-budget.js` `connectMemoryWorker`), while a worker runs. */
    this._memory = null;
    /** What the worker's read operations are reported through (`read-activity-log.js` `reader`), while a worker runs. */
    this._reads = null;
    this._obsFields = new Map();
    this._obsInfo = new Map();
    this._varNames = new Map();
    this._onPageHide = null;
    this._onHidden = null;
    this._source = null;
    this._reopening = null;
    /**
     * The kept computed results this reader's worker holds, by path, each
     * with what takes back the note of it (`kept/locks.js` `noteHeldHere`):
     * the Stored dialog says this tab uses them.
     * @type {Map<string, () => void>}
     */
    this._computedHeld = new Map();
    /**
     * The kept directories this reader's worker reads, each with what ends
     * the note of it (`space.js` `noteRead`).
     * @type {Map<string, () => void>}
     */
    this._storesRead = new Map();
    /** What ends the notes of the kept downloads this reader's source is: read until it closes (a reader started again reads them again). @type {Array<() => void>} */
    this._downloadsRead = [];
    /**
     * What is mounted (`mount`): the requests as last answered, sent again
     * to a worker started anew (the reader ended while the dataset was not
     * shown), so the dataset comes back with its computed elements.
     * @type {Array<Object>}
     */
    this._mountRequests = [];
    /** Who has a result made when a read of it finds its values not here (`setNotMadeHandler`). */
    this._notMadeHandler = null;
    /** Who hears of a computed result that no longer waits for the browser's storage (`setSettledHandler`). */
    this._settledHandler = null;
    /** Who looks again for computed results not found while the browser's storage gave no answer (`setAnsweredHandler`). */
    this._answeredHandler = null;
    /**
     * Gene column reads asked for in the current task, sent together on the
     * next one (`_sendGeneReads`).
     * @type {Array<Object>}
     */
    this._geneReads = [];
    /**
     * The open dataset's link as the worker last measured it
     * (`{latencyMs, bytesPerMs, backgroundConcurrency, protocol}`), or null.
     * @type {Readonly<Object>|null}
     */
    this._link = null;
    /** Stops hearing of sign-outs (`sources/access.js`), once a worker started. */
    this._stopAccessRevokes = null;
    /**
     * Where the worker is writing a single-stream file's store
     * (`anndata/transcode/space.js`) and has not finished: removed when this
     * reader closes (Cancel, a failure), since its worker can no longer.
     * @type {Set<string>}
     */
    this._unfinishedStores = new Set();
    /**
     * What a listing of this reader kept, held while it reads and let go
     * when it closes (`space.js` `holdWhileRead`): the tab does not show it.
     * @type {Set<Promise<() => Promise<void>>>}
     */
    this._listingHolds = new Set();
    /** Whether the opening under way opens a store this page's listing read whole (`keptByListing`). */
    this._opensListedStore = false;
    /** Asks the person to pick one of a file's objects (`open()`'s `choose`). */
    this._choose = null;
    /**
     * The work reading through this reader now outside a dispatch's own
     * code, each claiming the waits on the person its reads meet
     * (`claimWaitsOnPerson`).
     */
    this._personWaits = createPersonWaitClaims();
    /** Whether this client was opened as a reference (`open()`'s `reference`): the page's in nothing. */
    this._reference = false;
    /** Requests the open source answers at once, as its worker last reported (`requestConcurrency`). */
    this._requestConcurrency = null;
    /** A reference opening's whole-read notices (`notices`): said by whoever holds it, never on the page. */
    this._notices = [];
    /** Ends the opening's wait for its worker to speak (`_awaitStart`), while it waits. */
    this._endStartWait = null;
    /** Whether the worker running now ever spoke: one that never did is ended at once (`endWorker`). */
    this._workerSpoke = false;
  }

  /**
   * How many requests the open source answers at once, as its worker last
   * reported (Infinity for a source on this computer); null before it is
   * open. A reference's downloads are bounded by this, never by the page's
   * (`fetch-scheduler.js` `setSourceRequestConcurrency`).
   * @returns {number|null}
   */
  get requestConcurrency() {
    return this._requestConcurrency;
  }

  /** What a reference opening's reads said up front (a whole-file read and why), in order. @returns {string[]} */
  get notices() {
    return [...this._notices];
  }

  /**
   * What the worker filed the opened source under (`anndata/open.js`: a
   * remote file's identity with its version, a picked file's name, size and
   * time, a folder's files), or null before it is open or for a source with
   * none (`formats/io/identity.js` says what names a version).
   * @returns {Readonly<Object>|null}
   */
  get identity() {
    return this._snapshot?.identity ?? null;
  }

  /**
   * Claim the waits on the person this reader's reads meet (a sign-in a
   * file's access asks again) while `claim` answers its wait for one: work
   * that reads through it outside a dispatch's own code (a computation's
   * long work from its turn, by its `ctx.waitOnPerson`). Asked before the
   * dispatches' claims of the page's dataset and the page's claims
   * (`utils/person-wait.js`). Returns the remover.
   *
   * @param {() => (<T>(answer: Promise<T>) => Promise<T>)|null} claim
   * @returns {() => void}
   */
  claimWaitsOnPerson(claim) {
    return this._personWaits.claim(claim);
  }

  /**
   * The source's request concurrency as its worker reports it: kept here,
   * and the page's download scheduler follows it unless this is a reference.
   * @private
   */
  _noteRequestConcurrency(value) {
    if (value === undefined) return;
    this._requestConcurrency = value;
    if (!this._reference) setSourceRequestConcurrency(value);
  }

  _ensureWorker() {
    if (this._closed) throw Object.assign(new Error('No AnnData file is open. Call open() first.'), { code: 'reader-no-file-open' });
    if (this._worker !== null) return this._worker;
    // The spare was started for the page's next opening: a reference never takes it.
    const spare = this._reference ? null : takeSpareWorker();
    const worker = spare?.worker ?? workerFactory();
    // Its read operations, in the read activity log: the shown dataset's (a
    // reference's bytes are in the Transfers log, under its own entry).
    const reads = this._reference ? null : getReadActivityLog().reader();
    this._reads = reads;
    // The page's memory state goes first, so the worker's budgets are the
    // page's from its first request; its reports come back (`memory-budget.js`),
    // a reference's under its own name.
    this._memory = connectMemoryWorker(worker, this._reference ? { label: 'reference' } : undefined);
    // Whether the worker ever spoke (`{event: 'started'}` once its code has
    // run, or anything after): one that never did and reports an error is a
    // script that did not load, not a stray error of a live one.
    let heard = spare?.started === true;
    // Until it speaks, the opening it was started for says it waits for it
    // (`_awaitStart`): a script that never arrives fires no event.
    const spoke = heard ? () => {} : this._awaitStart();
    this._workerSpoke = heard;
    const hear = () => {
      if (heard) return;
      heard = true;
      if (this._worker === worker) this._workerSpoke = true;
      spoke();
    };
    worker.onmessage = event => {
      hear();
      if (event.data?.event === 'started') return;
      this._receive(event.data, worker, reads);
    };
    // A sign-out drops the targets the worker holds (`sources/access.js`).
    this._stopAccessRevokes ??= onSourceAccessRevoked(ref => {
      this._worker?.postMessage({ sourceAccessRevoked: ref });
    });
    worker.onerror = event => {
      event?.preventDefault?.();
      if (this._worker !== worker) return;
      // It ended with no event of the browser (for memory, or its own code
      // closed it; `startWorker`): retired, the calls waiting on it fail
      // saying so, and the next call starts a new one, which opens the dataset again.
      if (workerEndedUnheard(event)) {
        spoke();
        this._retireWorker(Promise.resolve(Object.assign(new Error(
          'Cellucid\'s file reader stopped without a word (the browser may have ended it for memory); ' +
          'asked again, a new reader opens the dataset.'
        ), { code: 'reader-stopped' })));
        return;
      }
      if (!heard) {
        spoke();
        // Its script failed to load (this browser offline, a page that
        // outlived its deploy, a module this browser cannot run): nothing
        // posted to it will be answered. It is retired now, every call
        // waiting on it fails saying why once that is found
        // (`explainWorkerFailure`: the browser itself says nothing), and the
        // next call starts a new worker. Offline, the connection is the
        // cause, said as every read says it (a host fault: Try again, once
        // connected); a reload would not load the page either.
        this._retireWorker(!realmHosts.online()
          ? Promise.resolve(hostFaultFailure(
            { kind: 'offline', host: globalThis.location?.host ?? 'this site', what: 'the code of Cellucid\'s file reader' },
            { cause: Object.assign(new Error(`The AnnData reader could not start (${workerFailureReason(event)}).`), { code: 'reader-not-started' }) }
          ))
          : explainWorkerFailure(worker, event).then(reason => Object.assign(new Error(
            `The AnnData reader could not start (${reason}). ` +
            'Reload the page; if Cellucid was just updated, the reload loads the new version.'
          ), { code: 'reader-not-started' })));
        return;
      }
      // A stray error in a live worker (a timer, a port's handler): it goes
      // on answering, so the reads waiting on it are not failed for it.
      console.error('[AnnDataReaderClient] The reader worker reported an error:', event?.message ?? event);
    };
    // A reply that cannot be read here lost one call's answer, and which
    // call cannot be told: every call waiting fails rather than waits forever.
    worker.onmessageerror = () => {
      if (this._worker !== worker) return;
      // It spoke: its code runs.
      hear();
      this._failAll(Object.assign(new Error('A reply of the AnnData reader could not be read; ask again.'), { code: 'reader-reply-unreadable' }));
    };
    this._worker = worker;
    // A notebook widget's viewer reads its host through the page
    // (`formats/io/host-fetch.js`): the worker is handed a port to it before
    // its first request.
    const hostPort = hostRequesterPort();
    if (hostPort !== null) worker.postMessage({ hostRequesterPort: hostPort }, [hostPort]);
    // A worker outlives its document unless it is ended: once the page is
    // left, one still reading the file (a background gene index) fails its
    // reads, and in WebKit holds the next page's file reads waiting behind
    // its own. So leaving the page ends the worker. A page put in the
    // back/forward cache (`persisted`) is frozen with its worker and may come
    // back as it was: the worker is kept, so the reads under way (the gene
    // shown, a growth step, a job) go on when the person returns, and
    // nothing is reported as stopped. While frozen it holds its kept stores
    // as another tab of the same dataset would.
    if (this._onPageHide === null && typeof window !== 'undefined' &&
        typeof window.addEventListener === 'function') {
      this._onPageHide = event => {
        if (event?.persisted !== true) this._suspend();
      };
      window.addEventListener('pagehide', this._onPageHide);
    }
    // A page hidden (another tab, a minimized window, a phone's app switch)
    // may be discarded without another event: the worker has what it
    // fetched held by the disk now (`data/kept/kept-parts.js`).
    if (this._onHidden === null && typeof document !== 'undefined' &&
        typeof document.addEventListener === 'function') {
      this._onHidden = () => {
        if (document.visibilityState === 'hidden') this._worker?.postMessage({ flushKeptParts: true });
      };
      document.addEventListener('visibilitychange', this._onHidden);
    }
    return worker;
  }

  /**
   * While the worker of one of the page's openings has not spoken: the
   * opening's step says it waits for Cellucid's file reader to start, and a
   * startup step that stalls names the reader's code (`readersStarting`).
   * A worker's script that never arrives fires no event, so this is what
   * can be said of it; nothing is failed for the time it takes. A
   * reference's reader, and the shown dataset's reader started again, say
   * nothing here. Returns what ends the wait, once: the worker spoke,
   * failed, or was ended.
   *
   * @returns {() => void}
   * @private
   */
  _awaitStart() {
    if (this._reference || this._snapshot !== null) return () => {};
    const token = {};
    startingReaders.add(token);
    const restoreStep = getOpeningProgress().step(READER_STARTING_STEP);
    const end = () => {
      if (!startingReaders.delete(token)) return;
      restoreStep();
      if (this._endStartWait === end) this._endStartWait = null;
    };
    this._endStartWait = end;
    return end;
  }

  /** A message of `worker`: this reader's, or one it asked to leave. `reads`: what its read operations are reported through. */
  _receive(message, worker, reads) {
    if (message?.event === 'memory') {
      // What the worker's caches keep, an allocation it was refused or
      // granted, what it let go (`memory-budget.js`). One asked to leave is
      // counted no longer, and is not counted as the one after it.
      if (this._worker === worker) this._memory?.receive(message);
      return;
    }
    if (message?.event === 'transcoded') {
      // A complete store is kept for the tab's life (the worker lets its
      // own hold go once told this page holds it), until a newer one
      // replaces it (a larger matrix share: let go, and removed when
      // nobody holds it); an unfinished one is removed if this reader
      // closes before it completes.
      if (message.state === 'complete') {
        // Written by a listing (the worker says so: `listing`, whenever it
        // arrives): its opening is the file's first. Found kept by an
        // opening, one a listing wrote is that opening's own read.
        if (message.listing === true) {
          if (this._unfinishedStores.has(message.directory)) keptByListing.add(message.directory);
        } else if (keptByListing.delete(message.directory) && !this._unfinishedStores.has(message.directory)) {
          this._opensListedStore = true;
        }
        this._unfinishedStores.delete(message.directory);
        const worker = this._worker;
        // What a listing read (the worker says so: `describe`) is held while
        // this reader lasts, not for the tab's life: the tab does not show
        // it, and an opening of it later holds what it finds. Its worker
        // writes what is left as it leaves, after this reader closed: that
        // is held by no one here.
        if (message.listing === true) {
          if (!this._closed) {
            const held = holdWhileRead(message.directory);
            this._listingHolds.add(held);
            void held.then(() => worker?.postMessage({ storeHeld: message.directory }));
          }
        } else {
          // A worker that left wrote its last of what this reader reads no more.
          if (worker !== null && !this._storesRead.has(message.directory)) this._storesRead.set(message.directory, noteRead(message.directory));
          void holdTranscodedStore(message.directory).then(() => worker?.postMessage({ storeHeld: message.directory }));
        }
      } else if (message.state === 'replaced') {
        this._storesRead.get(message.directory)?.();
        this._storesRead.delete(message.directory);
        void letGoTranscodedStore(message.directory);
      } else {
        this._unfinishedStores.add(message.directory);
      }
      return;
    }
    if (message?.event === 'genes-arriving' || message?.event === 'genes-arrived') {
      // A matrix read after its map (`anndata/transcode/matrix-market.js`):
      // a pass over it began, or the open cells were read again on the store
      // it made (their gene sample now), or it failed.
      if (message.event === 'genes-arrived' && message.error === undefined) {
        this._setGeneSample(message.sample ?? null);
        if (this._snapshot?.cellSubset != null && message.cellSubset != null) this._snapshot.cellSubset.genes = message.cellSubset.genes ?? null;
      }
      // The page reads its genes again on the cells a pass made (`app/matrix-share-notices.js`): a reference's are not its.
      if (this._reference) return;
      const { event, ...rest } = message;
      matrixShareListeners.notify({ client: this, event, ...rest, ...(message.error === undefined ? {} : { error: rebuildReaderError(message.error) }) });
      return;
    }
    if (message?.event === 'missing-parts') {
      // Reads of the open store found parts missing, or there again.
      if (this._worker !== worker || this._snapshot === null) return;
      this._snapshot = Object.freeze({ ...this._snapshot, missing: message.missing });
      if (!this._reference) missingPartsListeners.notify({ client: this, missing: message.missing, mended: message.mended === true });
      return;
    }
    if (message?.event === 'listed-in-memory') {
      // A listing's conversion with nowhere to keep it: the next opening's.
      holdListedStore(message.store);
      return;
    }
    if (message?.event === 'whole-read') {
      // Up front, before the file is read: it cannot be read in parts, how
      // much is read, and what becomes of it (or that an earlier read's
      // store opens instead; the store of this page's listing is this
      // opening's own read). A reference's is its holder's to say.
      const read = this._opensListedStore ? { ...message, reused: false } : message;
      if (this._reference) this._notices.push(wholeReadNote(read));
      else getOpeningProgress().notice(wholeReadNote(read));
      return;
    }
    if (message?.event === 'choose') {
      const worker = this._worker;
      const choose = this._choose;
      Promise.resolve(choose === null ? Promise.reject(Object.assign(new Error('No one can be asked which object to open.'), { code: 'reader-no-one-to-ask' })) : choose({
        question: message.question,
        options: message.options,
        amount: message.amount,
        preferred: message.preferred,
        facts: message.facts,
      })).then(
        answer => worker?.postMessage({ choice: message.request, answer }),
        error => worker?.postMessage({ choice: message.request, error: toWire(error, { thread: PAGE_THREAD, request: 'what of the file to open' }) })
      );
      return;
    }
    if (message?.event === 'source-access') {
      // The worker asks for the URL and headers of a file behind a sign-in
      // or an expiring link; the answer crosses in memory only. A sign-in it
      // asks for is the wait of the actions reading through this reader: those
      // that claimed it, then, once the page's dataset is open in it, every
      // dispatch whose own code runs now (`datasetReadClaims`). An opening's
      // reads, and a reference's, are asked with the page's claims after.
      const worker = this._worker;
      const claims = this._reference || this._snapshot === null
        ? this._personWaits.list()
        : [...this._personWaits.list(), ...datasetReadClaims()];
      resolveSourceAccess(message.ref, { refresh: message.refresh === true, claims, patient: message.patient === true }).then(
        target => worker?.postMessage({ sourceAccess: message.request, target }),
        error => worker?.postMessage({ sourceAccess: message.request, error: toWire(error, { thread: PAGE_THREAD, request: 'access to the source' }) })
      );
      return;
    }
    if (message?.event === 'source-unreadable') {
      // A read got no answer: whether the provider's own evidence says the
      // file is unreadable now (`sources/access.js`).
      const worker = this._worker;
      confirmSourceUnreadable(message.ref).then(unreadable => {
        worker?.postMessage({ sourceUnreadable: message.request, unreadable });
      });
      return;
    }
    if (message?.event === 'source-version') {
      // Before a reader files what it kept under the version opened: whether
      // the provider says the version still holds, or could not be asked
      // (`sources/access.js`). The worker that asks is answered, this
      // reader's or not: one asked to leave asks for what it read last, and
      // waits for the answer to leave.
      confirmSourceVersion(message.ref).then(
        holds => worker.postMessage({ sourceVersion: message.request, holds }),
        error => worker.postMessage({ sourceVersion: message.request, error: toWire(error, { thread: PAGE_THREAD, request: 'the version at the source' }) })
      );
      return;
    }
    if (message?.event === 'activity') {
      // What one read operation fetched and decoded.
      const { event: _event, ...activity } = message;
      reads?.record(activity);
      return;
    }
    if (message?.event === 'computed-settled') {
      if (this._worker !== worker) return;
      const { event: _event, ...result } = message;
      this._noteComputedHeld(result);
      this._settledHandler?.(result);
      return;
    }
    if (message?.event === 'computed-answered') {
      if (this._worker === worker) this._answeredHandler?.();
      return;
    }
    if (message?.event === 'link') {
      const { event: _event, ...measurement } = message;
      this._link = Object.freeze(measurement);
      // What the host delivered, kept for the next opening's sizing (`host-link-memory.js`):
      // the page's openings', which a reference's reads beside them would skew.
      if (!this._reference) rememberHostLink(this._linkHost, measurement);
      return;
    }
    if (message?.event === 'piece') {
      // A piece of an array of the reply that follows (`utils/large-arrays.js`):
      // copied into its array at once, so pieces never pile up.
      const pending = this._pending.get(message.id);
      if (pending !== undefined) {
        try {
          (pending.pieces ??= new PieceReceiver()).receive(message);
        } catch (error) {
          this._pending.delete(message.id);
          pending.reject(error);
        }
      }
      return;
    }
    if (message?.event === 'partial') {
      // A gene on more cells, before its reply (`getMatrixColumn`'s `onPartial`).
      const pending = this._pending.get(message.id);
      if (pending?.onPartial) pending.onPartial((pending.pieces ?? new PieceReceiver()).resolve(message));
      return;
    }
    if (message?.event === 'transfer') {
      const url = this._reference ? referenceTransferKey(message.url) : message.url;
      if (typeof message.retrying === 'string') {
        // A request made again after a transient failure.
        getTransferLog().retrying(url, message.retrying);
        return;
      }
      if (message.waiting !== undefined) {
        // A wait the host named (its request budget, a Retry-After), or its end (null).
        getTransferLog().waiting(url, typeof message.waiting === 'string' ? message.waiting : null);
        return;
      }
      if (message.arriving === true) {
        // Bytes of a request still under way: the read is alive.
        getTransferLog().arriving(url);
        return;
      }
      // A remote file's running totals, for the Transfers log.
      getTransferLog().record(url, {
        bytes: message.bytes,
        requests: message.reads,
        absolute: true,
      });
      this._noteRequestConcurrency(message.requestConcurrency);
      return;
    }
    const pending = this._pending.get(message?.id);
    if (pending === undefined) return;
    this._pending.delete(message.id);
    if (message.error !== undefined) {
      pending.reject(rebuildReaderError(message.error));
      return;
    }
    let result;
    try {
      // Every reply is resolved: an array posted in pieces stands in it as a placeholder.
      result = (pending.pieces ?? new PieceReceiver()).resolve(message.result);
    } catch (error) {
      pending.reject(error);
      return;
    }
    pending.resolve(result);
  }

  _failAll(error) {
    const pending = [...this._pending.values()];
    this._pending.clear();
    for (const entry of pending) entry.reject(error);
  }

  _call(method, ...args) {
    return this._callWith({}, method, ...args);
  }

  /** End the worker when the page is left (not into the back/forward cache): its requests end as `page-left` cancellations. */
  _suspend() {
    this._endWorker(cancelled('page-left', 'The page was left; its AnnData reads were ended.'));
  }

  /**
   * The dataset is no longer shown (another source is): end the worker and
   * everything it holds -- the open store, the gene indexes, the caches, its
   * decode workers -- keeping only what opens exactly the same cells again
   * (the file, the link, the cells: `_source`). The worker leaves as on
   * `close()` (`endWorker`: what it keeps of its files is completed first).
   * The next request reopens it (`_callWith`), reading what this browser
   * keeps of it (kept parts, kept gene indexes, the page's fetched ranges)
   * before any byte from the network. Requests under way end as
   * cancellations.
   */
  suspend() {
    if (this._closed) return;
    this._endWorker(cancelled('closed', 'The dataset is no longer shown; its reader was closed.'));
  }

  /**
   * Retire a worker that cannot answer (its script failed to load, or it ended unheard: `startWorker`): ended
   * from outside at once, every call waiting on it failed with `failure`
   * once that is known, and the next call starts a new one (reopening the
   * file, `_callWith`).
   * @param {Promise<Error>} failure
   * @private
   */
  _retireWorker(failure) {
    const worker = this._worker;
    if (worker === null) return;
    this._endStartWait?.();
    this._worker = null;
    this._reopening = null;
    this._forgetComputedHeld();
    this._forgetStoresRead();
    const waiting = [...this._pending.values()];
    this._pending.clear();
    const reads = this._takeReads();
    void failure.then(error => {
      reads?.end(error);
      for (const entry of waiting) entry.reject(error);
    });
    worker.terminate?.();
    this._takeRangeCacheClose()?.();
    this._releaseMemoryChannel();
  }

  /** @private */
  _endWorker(reason) {
    const worker = this._worker;
    if (worker === null) return;
    this._endStartWait?.();
    this._worker = null;
    this._reopening = null;
    this._forgetComputedHeld();
    this._forgetStoresRead();
    this._failAll(reason);
    this._takeReads()?.end(reason);
    endWorker(worker, this._takeRangeCacheClose(), this._workerSpoke);
    this._releaseMemoryChannel();
  }

  /**
   * Let the worker give back its caches of `level` (`memory-budget.js`
   * `releaseResidentMemory`): another dataset opens beside this one. Nothing
   * in use goes; reads in flight finish.
   *
   * @param {'caches'|'all'} level
   * @param {string} reason
   */
  releaseCaches(level, reason) {
    if (this._closed || this._worker === null) return;
    this._worker.postMessage({ memoryRelease: level, reason });
  }

  /** What the worker's read operations are reported through, its worker going. @private */
  _takeReads() {
    const reads = this._reads;
    this._reads = null;
    return reads;
  }

  /** @private */
  _releaseMemoryChannel() {
    const memory = this._memory;
    this._memory = null;
    memory?.disconnect();
  }

  /**
   * `_call`, handing the worker the buffers in `transfer`; `signal` cancels
   * the call (here at once, and in the worker by a cancel message). With
   * `cancelAnswered`, a cancel is only asked of the worker, and the call
   * settles as the worker answers: for work that may be past the point a
   * cancel stops it (a save into the folder after its commit), whose
   * outcome the page must take.
   */
  _callWith({ transfer = [], signal = null, onPartial = null, cancelAnswered = false }, method, ...args) {
    const sent = this._send({ transfer, signal, onPartial, cancelAnswered }, method, args);
    // A read of a computed element whose values are not in this browser now
    // (`kept/not-made.js`): whoever was named has the result made, and the
    // call is sent once more. A call that handed something over (a buffer,
    // a port an array is filled over) cannot be sent again, what it handed
    // over having gone with it: its refusal reaches its caller, which asks
    // again with a new handoff once the result is made.
    if (this._notMadeHandler === null || transfer.length > 0 || method === 'mount') return sent;
    return sent.catch(async error => {
      const missing = notMadeOf(error);
      const make = this._notMadeHandler;
      if (missing === null || make === null) throw error;
      await make(missing, { signal });
      return this._send({ transfer, signal, onPartial, cancelAnswered }, method, args);
    });
  }

  /**
   * One request to the worker, which is started (and the dataset opened in
   * it again) when it was ended. A request asked while that reopening is
   * under way waits for it too, until its own signal aborts: the worker
   * answers requests as they come, and one that came before the file is open
   * again is refused. An opening that brings its own source needs nothing of
   * the reopening but its end: one that failed fails only what reads the
   * dataset it was to open. @private
   */
  _send({ transfer, signal, onPartial, cancelAnswered = false }, method, args) {
    if (this._worker === null && method !== 'open' && this._source !== null && !this._closed) {
      // The reader was ended (the dataset no longer shown, the page back from
      // the back/forward cache, a worker that ended unheard): open the file
      // again, asking its source for its version before anything kept of it
      // is used (`resumed`), and present again what was mounted. One opened
      // from this browser's copy goes on from it until its host confirmed
      // the version (`link-copy.js`).
      const mounted = this._mountRequests;
      const copy = uncheckedCopyOf(this._source.source);
      const reopening = this._post([], null, 'open', [{ ...this._source, resumed: copy === null || copy.state === 'same' }])
        .then(opened => (mounted.length === 0 ? opened : this._post([], null, 'mount', [mounted]).then(snapshot => {
          this._adoptMount(snapshot);
          return opened;
        })));
      this._reopening = reopening;
      reopening.then(() => {
        if (this._reopening === reopening) this._reopening = null;
      }, error => {
        // A failed reopen is not kept: its worker, with no file open in it,
        // is let go, and the next call opens the file again.
        if (this._reopening !== reopening) return;
        this._reopening = null;
        this._endWorker(error);
      });
    }
    if (this._reopening !== null) {
      const ownSource = method === 'open' && args[0].heldSource !== true;
      const reopened = !ownSource ? this._reopening : this._reopening.catch(error => {
        // The reader itself was ended meanwhile (`suspend`, the page left): so is this opening.
        if (['closed', 'page-left'].includes(cancellationKind(error))) throw error;
      });
      return awaitWithSignal(reopened, signal).then(() => this._post(transfer, signal, method, args, onPartial, cancelAnswered));
    }
    return this._post(transfer, signal, method, args, onPartial, cancelAnswered);
  }

  _post(transfer, signal, method, args, onPartial = null, cancelAnswered = false) {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const worker = this._ensureWorker();
    // The bytes of a host's files the page keeps, in a worker of their own
    // (`data/byte-range-cache-client.js`): a worker opening a file another
    // one read fetches none of them again. Reached with the first source on
    // a host the worker is sent: a file of this computer is never kept there.
    if (this._closeRangeCache === null && hostOf(args[0]?.source ?? null) !== null) {
      this._closeRangeCache = connectByteRangeCache((port, running) => worker.postMessage({ rangeCachePort: port, rangeCacheRunning: running }, port === null ? [] : [port]));
    }
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      let detach = () => {};
      this._pending.set(id, {
        onPartial,
        resolve: value => {
          detach();
          resolve(value);
        },
        reject: error => {
          detach();
          reject(error);
        },
      });
      detach = onAbort(signal, () => {
        if (!this._pending.has(id)) return;
        // Asked of the worker, whose answer settles the call.
        if (cancelAnswered) {
          if (this._worker === worker) worker.postMessage({ cancel: id });
          return;
        }
        this._pending.delete(id);
        reject(abortReason(signal));
        // The worker stops the request's reads; its reply, if any, is
        // ignored (the id is no longer pending).
        if (this._worker === worker) worker.postMessage({ cancel: id });
      });
      worker.postMessage({ id, method, args }, transfer);
    });
  }

  _requireOpen() {
    if (this._closed || this._snapshot === null) {
      throw Object.assign(new Error('No AnnData file is open. Call open() first.'), { code: 'reader-no-file-open' });
    }
  }

  /**
   * Open one dataset in the worker (`openDatasetStore` in `anndata/open.js`):
   * one file `{file}` (a `File`, or a remote file read in place), a picked
   * folder `{files: Map<path, File>, rootName}`, or a store folder on a web
   * host `{url, name}`. What it is is decided from its content; `expect`
   * (`{format, layout}`, what a server or a catalog says it is) stands in
   * for its name.
   *
   * @param {Object} source
   * @param {{expect?: {format: string, layout: 'file'|'zip'|'folder'}|null,
   *          fromLink?: boolean,
   *          choose?: ((question: import('./opening-progress.js').OpeningQuestion) => Promise<import('./opening-progress.js').OpeningAnswer>)|null,
   *          reference?: {cellSubset?: Object|null}|null, title?: string|null}} [options]
   *   `fromLink`: opened from a link (a refusal's advice is a link's).
   *   `title`: the name it is opened under (a catalog's name for one of its
   *   datasets), which names what is kept of it (`kept-format.js` `keptAbout`).
   *   `choose`: asks the person which object of a file holding several to
   *   open (an `.rda` of several Seurat objects), or which droplets of a file
   *   of every droplet (`anndata/droplet-choice.js`; of a reference every one).
   *   `reference`: open it as a reference, a dataset read beside the shown
   *   one, with the cells `cellSubset` names (a cell subset request,
   *   `cell-subset-policy.js`; null: every cell): the page's in nothing
   *   (the module's header), and exactly as the page opens it otherwise, so
   *   every format reads and every refusal reads the same. A client is a
   *   reference from its first opening, or never.
   * @returns {Promise<{name: string, dataset: string|null, format: string, layout: string, zarrVersion: 2|3|null,
   *   conversion: import('./anndata/transcode/session.js').Conversion|null, notes: string[],
   *   droplets: import('./anndata/droplet-choice.js').OpenedDroplets|null, interruptedSave: boolean}>}
   *   `dataset`: which of the several datasets of a store is open (a
   *   SpatialData store's table), null where it holds one;
   *   `conversion`: for a format read once into this browser (`.rds`, a
   *   MatrixMarket folder), where it is kept and what was not read;
   *   `notes`: what the reader left out of the dataset, and why (a column
   *   it cannot read, `AnnDataReader.notes`); `droplets`: which droplets of
   *   a file of every droplet are open; `interruptedSave`: a Zarr
   *   folder holds the journal of a save into it that did not finish
   *   (`anndata/write/in-place.js`), which the next save finishes
   */
  async open(source, { expect = null, fromLink = false, choose = null, reference = null, title = null } = {}) {
    const asReference = reference !== null && reference !== undefined;
    // Its worker is counted, and its events heard, as what it was started for.
    if ((this._snapshot !== null || this._worker !== null) && asReference !== this._reference) {
      throw Object.assign(new Error('A reader opened as a reference opens references only, and the page\'s reader never opens one.'), { code: 'reader-reference-only' });
    }
    this._reference = asReference;
    this._choose = choose === null ? null : askedOnce(choose);
    this._notices = [];
    // Which cells to open: a reference's own; else the next opening's
    // request, else the tab's (`cell-subset-policy.js`); one that does not
    // name exact cells (a session's) may open a first view and grow
    // (`progressive-open.js`). The read activity log follows the shown
    // dataset being opened, from its first read.
    let cellSubset;
    if (asReference) {
      cellSubset = requireCellSubsetRequest(reference.cellSubset ?? { mode: 'all' });
    } else {
      getReadActivityLog().clear();
      const requested = takeCellSubsetRequest();
      cellSubset = requested.mode === 'kept' ? requested : { ...requested, progressive: progressiveRequest() };
    }
    const request = sourceRequestOf({ source, expect, fromLink, title, droplets: asReference || choose === null ? 'every' : null });
    for (const { downloadedChecks } of source?.files instanceof Map ? source.files.values() : [source?.file ?? {}]) {
      if (typeof downloadedChecks?.directory === 'string') this._downloadsRead.push(noteRead(downloadedChecks.directory));
    }
    this._linkHost = hostOf(source);
    // The page's tab: a store kept for one tab only is reopened by it alone.
    // What the host delivered on earlier visits sizes the page's opening
    // until its own reads measure more, and the pace of this visit (one an
    // earlier visit kept starts it) spaces its requests, here (a provider's
    // own requests) and in the worker (`host-link-memory.js` `hostLinkSeed`).
    // A reference sizes its reads from what it measures itself.
    const hostLink = asReference ? null : hostLinkSeed(this._linkHost);
    this._opensListedStore = false;
    // The page's opening takes what its listings converted in memory; a reference's is not that opening.
    const handed = asReference ? [] : takeListedStores();
    let snapshot;
    let listed;
    try {
      snapshot = await this._call('open', { ...request, cellSubset, tab: THIS_TAB, hostLink, handed, storageMs: storageWaitOf().remaining() });
    } finally {
      listed = this._opensListedStore;
      this._opensListedStore = false;
    }
    this._adoptSnapshot(request, snapshot);
    const conversion = snapshot.conversion ?? null;
    return {
      name: snapshot.name,
      dataset: snapshot.dataset ?? null,
      format: snapshot.format,
      layout: snapshot.layout,
      zarrVersion: snapshot.zarrVersion,
      // The store this page's listing read whole was read for this opening (`keptByListing`).
      conversion: listed && conversion?.reused === true ? { ...conversion, reused: false } : conversion,
      notes: snapshot.notes ?? [],
      cellSubset: snapshot.cellSubset ?? null,
      droplets: snapshot.droplets ?? null,
      interruptedSave: snapshot.interruptedSave === true,
    };
  }

  /**
   * Read the open dataset again in this reader's worker with the cells
   * `cellSubset` asks for (a cell subset request, `cell-subset-policy.js`;
   * the caller's own, never the next opening's): the worker reads the
   * same source through the store it holds -- its structure, chunk indexes,
   * decoded chunks and measured link stay -- and the new reading takes over
   * what the open one built that the new cells keep (the gene indexes of the
   * rows both share: raising a subsample of the same method and seed reads
   * only the new cells, lowering it reads none). `signal` stops it, and the
   * dataset open before stays.
   *
   * @param {{cellSubset: Object, signal?: AbortSignal|null}} options
   * @returns {Promise<Object|null>} The cells now open (`cellSubset`)
   */
  async reopenCells({ cellSubset: requested, signal = null }) {
    this._requireOpen();
    const cellSubset = requireCellSubsetRequest(requested);
    const request = sourceRequestOf(this._source);
    // A live worker reads again through the source it holds; only a worker
    // started anew (the one before was ended) is sent the source.
    const sent = this._worker === null ? request : { ...request, source: null, heldSource: true };
    const hostLink = this._reference ? null : hostLinkSeed(this._linkHost);
    const snapshot = await this._callWith({ signal }, 'open', { ...sent, cellSubset, tab: THIS_TAB, reopen: true, hostLink });
    this._adoptSnapshot(request, snapshot);
    return snapshot.cellSubset ?? null;
  }

  /**
   * Take the snapshot of an opening, and remember how to open exactly the
   * same cells again: a worker the page ended (the back/forward cache) is
   * reopened with them. @private
   */
  _adoptSnapshot(request, snapshot) {
    const subset = snapshot.cellSubset ?? null;
    this._source = {
      ...request,
      // Which droplets were opened, not asked again.
      droplets: snapshot.droplets?.atLeast ?? 'every',
      cellSubset: requestOfOpenCells(subset),
      tab: THIS_TAB,
    };
    // The page's download scheduler runs as many background reads at once
    // as this source answers (`fetch-scheduler.js`); a reference keeps its own.
    this._noteRequestConcurrency(snapshot.requestConcurrency);
    // Another dataset, or other bytes: the worker let the results of the one before go.
    if (snapshot.sameVersion !== true) {
      this._forgetComputedHeld();
      this._mountRequests = [];
    }
    this._clearMirrors();
    this._snapshot = Object.freeze({
      ...snapshot,
      obsKeys: Object.freeze([...snapshot.obsKeys]),
      obsmFields: frozenListing(snapshot.obsmFields),
      identity: snapshot.identity == null ? null : deepFreeze(snapshot.identity),
    });
  }

  /**
   * Where an embedding of the open input is when it holds none
   * (`views/refusal.js` `embeddingHintOf`): a sentence, or null when nothing
   * is known or no dataset is open.
   * @returns {string|null}
   */
  get embeddingHint() {
    return this._snapshot?.embeddingHint ?? null;
  }

  /**
   * The parts the open store lacks, as its reads found them so far
   * (`anndata/missing-parts.js`): `{mark, elements: [{element, parts}]}`, or
   * null when none is known to be missing.
   * @returns {import('./anndata/missing-parts.js').MissingPartsSaid|null}
   */
  get missingParts() {
    return this._snapshot?.missing ?? null;
  }

  /**
   * Ask for the parts the open store lacks again; `missingParts` says what
   * the store lacks once this resolves.
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async askForMissing({ signal = null } = {}) {
    await this._callWith({ signal }, 'askForMissing');
  }

  /**
   * Which cells the open dataset presents (`anndata/subsample-plan.js`,
   * `AnnDataReader.cellSubset`): `{nObs, kept, spec, autoFit, reproduced,
   * keptValues, note}`, `kept` null when every cell is open; null before
   * a dataset is open.
   */
  get cellSubset() {
    return this._snapshot?.cellSubset ?? null;
  }

  /**
   * Whether the last reading took over the store of the reading before it
   * (the same version of the same bytes: `anndata-reader-worker.js`
   * `sameVersion`): only then may the cells both show stay shown.
   */
  get sameVersion() {
    return this._snapshot?.sameVersion === true;
  }

  /**
   * How a subsample represents a categorical obs field against every cell
   * (`AnnDataReader.subsampleRepresentation`); null when every cell is open.
   *
   * @param {string} key
   */
  subsampleRepresentation(key) {
    return this._call('subsampleRepresentation', key);
  }

  /**
   * How much of the neighbor graph `obsp[key]` the open subsample keeps,
   * once it was read (`AnnDataReader.subsampleGraphShare`): `{kept, of}`,
   * or null.
   *
   * @param {string} key
   */
  subsampleGraphShare(key) {
    return this._call('subsampleGraphShare', key);
  }

  /**
   * What a catalog lists about one store, read from its metadata and `uns`
   * alone (`describeAnnDataStore`), without opening it as the dataset. A
   * file that cannot be read in parts is read whole for it, once: its
   * store is kept for the opening that follows, which says that read as
   * its own (`keptByListing`).
   *
   * @param {Object} source - As `open()`
   * @param {{signal?: AbortSignal|null, expect?: Object|null, title?: string|null, opensAs?: string|null}} [options] -
   *   `title`: the name the catalog lists it under, which names what is kept of it (`kept-format.js` `keptAbout`);
   *   `opensAs`: the key its opening files it under, when that is its provider's (`sources/registry.js` `keyOf`)
   * @returns {Promise<{nObs: number, nVars: number, hasExpressionMatrix: boolean,
   *   title: string|null, cellucid: Object|null}>}
   */
  async describe(source, { signal = null, expect = null, title = null, opensAs = null } = {}) {
    const address = opensAs === null ? null : (await fileFields({ kind: 'remote', key: opensAs })).address;
    return this._callWith({ signal }, 'describe', { source, expect, tab: THIS_TAB, title, opensAs: address, storageMs: storageWaitOf().remaining() });
  }

  /**
   * What the matrix of every droplet of a capture says of its soup
   * (`anndata/droplets.js`), read once from files of this computer beside
   * the open dataset, if any.
   *
   * @param {Pick<import('./raw-droplets-files.js').RawDroplets, 'source'|'ofSlide'>} droplets
   * @param {{signal?: AbortSignal|null, onProgress?: ((done: number) => void)|null}} [options] - `onProgress`: told the part
   *   read so far, 0 to 1
   * @returns {Promise<import('./anndata/droplets.js').DropletsRead>}
   */
  async readDroplets({ source, ofSlide }, { signal = null, onProgress = null } = {}) {
    return this._callWith({ signal, onPartial: onProgress === null ? null : ({ done }) => onProgress(done) }, 'readDroplets', { source, ofSlide });
  }

  get nObs() {
    return this._snapshot?.nObs ?? 0;
  }

  get nVars() {
    return this._snapshot?.nVars ?? 0;
  }

  /** The input format id of the open dataset (`data/input-formats.js`), or null. */
  get format() {
    return this._snapshot?.format ?? null;
  }

  /** How the open dataset arrived: `file`, `zip` or `folder`; null before it is open. */
  get layout() {
    return this._snapshot?.layout ?? null;
  }

  /** The Zarr format version (2 or 3) of an open Zarr store; null for any other container. */
  get zarrVersion() {
    return this._snapshot?.zarrVersion ?? null;
  }

  /**
   * Which droplets of a file of every droplet are open (`anndata/droplet-choice.js`); null for any other dataset.
   * @returns {Readonly<import('./anndata/droplet-choice.js').OpenedDroplets>|null}
   */
  get droplets() {
    return this._snapshot?.droplets ?? null;
  }

  /**
   * The files of every droplet of the capture the open dataset is of, where
   * this computer holds them: those opened, of which some droplets are open,
   * or some in the folder opened (`raw-droplets-files.js`); else null. The
   * same one for as long as the opening is.
   * @returns {import('./raw-droplets-files.js').RawDroplets|null}
   */
  get rawDroplets() {
    const named = this._snapshot?.rawDroplets ?? null;
    if (named === null) return null;
    if (this._rawDroplets?.named !== named) this._rawDroplets = { named, droplets: rawDropletsNamed(named, this._source?.source ?? null) };
    return this._rawDroplets.droplets;
  }

  /** Whether the open Zarr folder holds the journal of a save into it that did not finish (the next save finishes it). */
  get interruptedSave() {
    return this._snapshot?.interruptedSave === true;
  }

  /**
   * The link the open dataset is read over, as last measured:
   * `{latencyMs, loadedLatencyMs, bytesPerMs, backgroundConcurrency, protocol}`
   * (a local source: latency 0, and its decode rate in bytes per ms), or
   * null before the first measurement.
   *
   * @returns {Readonly<{latencyMs: number|null, loadedLatencyMs?: number|null, bytesPerMs: number|null,
   *   backgroundConcurrency: number, protocol: string|null}>|null}
   */
  linkMeasurement() {
    return this._link;
  }

  get obsKeys() {
    return [...(this._snapshot?.obsKeys ?? [])];
  }

  /**
   * The columns of `obsm` offered as fields of the cells
   * (`reader/obsm-fields.js` `ObsmFieldListing`): `{fields: [{key, obsm,
   * column, at}], unlisted: [{key, obsm, column, why}]}`, each field read by its
   * key through the obs field calls; empty before a dataset is open.
   *
   * @returns {Readonly<{fields: ReadonlyArray<{key: string, obsm: string, column: number|string, at: number|null}>,
   *   unlisted: ReadonlyArray<{key: string|null, obsm: string, column: number|string|null, why: string}>}>}
   */
  get obsmFields() {
    return this._snapshot?.obsmFields ?? NO_OBSM_FIELDS;
  }

  /**
   * Tell the reader the keys of the person's own fields
   * (`AnnDataReader.setOwnFieldKeys`): an obsm column one of them names is
   * not offered. Answers the listing as it is then (`obsmFields`), and
   * forgets what this client mirrors of a key that changed hands.
   *
   * @param {ReadonlyArray<string>} keys
   */
  async setOwnFieldKeys(keys) {
    this._requireOpen();
    const listing = await this._call('setOwnFieldKeys', [...keys]);
    if (this._snapshot !== null) this._adoptObsmFields(listing, null);
    return this.obsmFields;
  }

  /**
   * Take a listing of the obsm column fields: what this client mirrors of a
   * field that joined, left, or whose element changed (`changed`, the
   * `obsm` keys; null: none) is forgotten. @private
   */
  _adoptObsmFields(listing, changed) {
    const before = this.obsmFields;
    const now = frozenListing(listing);
    const listed = new Set(before.fields.map(field => field.key));
    const kept = new Set(now.fields.map(field => field.key));
    for (const field of [...before.fields, ...now.fields]) {
      if (listed.has(field.key) !== kept.has(field.key) || changed?.has(field.obsm)) {
        this._obsFields.delete(field.key);
        this._obsInfo.delete(field.key);
      }
    }
    this._snapshot = Object.freeze({ ...this._snapshot, obsmFields: now });
  }

  get hasExpressionMatrix() {
    return this._snapshot?.hasExpressionMatrix === true;
  }

  get isOpen() {
    return !this._closed && this._snapshot?.isOpen === true;
  }

  /**
   * What the data-mapping catalog lists of the file (`reader.probeMapping`);
   * `counts: false` reads no matrix value (the opening's description).
   * `signal` stops this request.
   *
   * @param {{counts?: boolean, signal?: AbortSignal|null}} [options]
   */
  probeMapping({ signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'probeMapping', options);
  }

  /**
   * The latent-space outlier quantiles of several categorical fields in
   * `obsm[key]`, computed in the reader worker in the same passes over the
   * file. Each field's `codes` (a narrowed codes array,
   * `categorical-storage-contract.js`) is copied at its own width, so the
   * caller keeps its arrays.
   *
   * @param {string} key
   * @param {number} width
   * @param {ReadonlyArray<{codes: Uint8Array|Uint16Array|Uint32Array, nCategories: number}>} fields
   * @param {number} minPoints
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Float32Array[]>}
   */
  latentOutlierQuantiles(key, width, fields, minPoints, { signal = null } = {}) {
    this._requireOpen();
    const copies = fields.map(({ codes, nCategories }) => ({ codes: codes.slice(), nCategories }));
    return this._callWith(
      { transfer: copies.map(field => field.codes.buffer), signal },
      'latentOutlierQuantiles',
      key,
      width,
      copies,
      minPoints
    );
  }

  /**
   * The outlier quantiles the file stores for one obs field, as stored (NaN
   * where none).
   *
   * @param {string} fieldKey
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Float32Array>}
   */
  readStoredOutlierQuantiles(fieldKey, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'readStoredOutlierQuantiles', fieldKey);
  }

  /** The stored bytes of one field's stored outlier quantiles, or null when unknown. */
  storedOutlierQuantilesBytes(fieldKey, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'storedOutlierQuantilesBytes', fieldKey);
  }

  /**
   * What computing outlier quantiles in `obsm[key]` costs: whether the
   * worker keeps that latent space already (`held`: nothing is read) or will
   * once read (`kept`), and its stored and value bytes (null when held, or
   * when the store cannot say).
   *
   * @returns {Promise<{held: boolean, kept: boolean, storedBytes: number|null, valueBytes: number|null}>}
   */
  describeLatentOutliers(key, width, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'describeLatentOutliers', key, width);
  }

  /**
   * One embedding's display coordinates, checked and normalized in the
   * reader worker (`EmbeddingPayloads.embedding`, `embedding-payload.js`).
   *
   * @param {string} key
   * @param {ReadonlyArray<number>} columns
   * @param {boolean} normalize
   * @param {{signal?: AbortSignal|null, rows?: [number, number]|null, turned?: boolean}} [options] -
   *   `turned`: shown half a turn about x (a tissue, `tissue.js`);
   *   `rows`: only rows `[start, end)` of the open cells, in the frame the
   *   embedding is shown in (`EmbeddingPayloads.embedding`)
   * @returns {Promise<Object>} `{positions, transform, bounds, unplacedCount,
   *   unplacedNames}` (`AnnDataReader.readEmbedding`): NaN positions for the
   *   cells it does not place, counted, the first named
   */
  readEmbedding(key, columns, normalize, { signal = null, rows = null, turned = false } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'readEmbedding', key, [...columns], normalize, turned, ...(rows === null ? [] : [[rows[0], rows[1]]]));
  }

  /**
   * The cell-order digest of one embedding over the open cells, from the
   * reader worker (`EmbeddingPayloads.cellOrderDigest`, `cell-order-digest.js`);
   * with `key` and `columns` null, over the open cells' obs names (the names
   * basis, `reader/names.js`).
   *
   * @param {string|null} key
   * @param {ReadonlyArray<number>|null} columns
   * @param {{of?: {kept: Uint32Array|null}|null, signal?: AbortSignal|null}} [options] - `of`: these cells of the file
   *   by original position (`kept` null: every cell) in place of the open ones (`reader/stored-cell-order.js`)
   * @returns {Promise<string>}
   */
  readCellOrderDigest(key, columns, { of = null, signal = null } = {}) {
    this._requireOpen();
    if ((key === null) !== (columns === null)) throw new ContractError('cell-order-embedding', 'A cell-order digest names an embedding and its columns, or neither (the obs names).');
    return this._callWith({ signal }, 'readCellOrderDigest', key, columns === null ? null : [...columns], of);
  }

  /**
   * What the file says of its tissue: the micrometers of one unit, and its
   * sections with an image (`AnnDataReader.readTissue`).
   *
   * @returns {Promise<{micrometers: number|null, sections: import('./tissue.js').TissueSection[]}>}
   */
  readTissue() {
    this._requireOpen();
    return this._call('readTissue');
  }

  /**
   * The pixels of a window of a section's image, as stored or `reduce` times
   * smaller, RGBA bytes with rows from the top (`AnnDataReader.readTissueImage`).
   *
   * @param {{section: string, modality: string|null, name: string, reduce: number}} image
   * @param {readonly [number, number, number, number]} window
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Uint8Array>}
   */
  readTissueImage(image, window, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'readTissueImage', image, [...window]);
  }

  /**
   * One vector field's display vectors, scaled in the reader worker by the
   * transform of the embedding it is bound to (`EmbeddingPayloads.vectors`).
   *
   * @param {string} key
   * @param {ReadonlyArray<number>} columns
   * @param {{key: string, columns: ReadonlyArray<number>}} embedding
   * @param {boolean} normalize
   * @param {{signal?: AbortSignal|null, rows?: [number, number]|null, turned?: boolean}} [options] -
   *   `turned`: the embedding is shown so; `rows`: only rows `[start, end)` of the open cells
   * @returns {Promise<{vectors: Float32Array, maxMagnitude: number, unplacedCount: number, unplacedNames: string[]}>}
   */
  readVectorField(key, columns, embedding, normalize, { signal = null, rows = null, turned = false } = {}) {
    this._requireOpen();
    return this._callWith(
      { signal },
      'readVectorField',
      key,
      [...columns],
      { key: embedding.key, columns: [...embedding.columns] },
      normalize,
      turned,
      ...(rows === null ? [] : [[rows[0], rows[1]]])
    );
  }

  /**
   * One boolean var column as flags, 1 where true (`AnnDataReader.readVarFlags`).
   *
   * @param {string} axis - `X`, `raw`, `mod/<name>` or `mod/<name>/raw`
   * @param {string} column
   * @returns {Promise<Uint8Array>}
   */
  readVarFlags(axis, column) {
    this._requireOpen();
    return this._call('readVarFlags', axis, column);
  }

  /**
   * One var column of numbers or true/false values, whole (`AnnDataReader.readVarColumn`).
   *
   * @param {string} axis - `X`, `raw`, `mod/<name>` or `mod/<name>/raw`
   * @param {string} column
   * @returns {Promise<{kind: string, values: ArrayLike<number>, mask?: Uint8Array}>}
   */
  readVarColumn(axis, column) {
    this._requireOpen();
    return this._call('readVarColumn', axis, column);
  }

  /**
   * Columns of one `obsm` array, row-major, as stored
   * (`AnnDataReader.readObsmColumns`): an export writes the embeddings
   * themselves, not what the view drew.
   *
   * @param {string} key
   * @param {ReadonlyArray<number>} columns
   * @param {{signal?: AbortSignal|null, rows?: [number, number]|null, cells?: ArrayLike<number>|null}} [options] - `rows`:
   *   `[start, end)` of the open cells; `cells`: listed open cells alone,
   *   in their order; every open cell when both are null
   * @returns {Promise<Float32Array|Float64Array>}
   */
  readObsmColumns(key, columns, { signal = null, rows = null, cells = null } = {}) {
    this._requireOpen();
    const listed = cells === null ? null : Uint32Array.from(cells);
    return this._callWith({ signal, transfer: listed === null ? [] : [listed.buffer] }, 'readObsmColumns', key, Array.from(columns), rows, listed);
  }

  /**
   * The obs names of the open cells, in order (`AnnDataReader.readObsNames`):
   * every one, rows `[start, end)` of the open cells, or the open cells
   * `cells` lists, in its order (read in the stored order).
   * @param {{rows?: [number, number]|null, cells?: ArrayLike<number>|null}} [options]
   * @returns {Promise<string[]>}
   */
  readObsNames({ rows = null, cells = null } = {}) {
    this._requireOpen();
    if (cells === null) return this._call('readObsNames', rows);
    const positions = Uint32Array.from(cells);
    return this._callWith({ transfer: [positions.buffer] }, 'readObsNames', null, positions);
  }

  /**
   * The open cells each of `names` names, by original position, ascending
   * (`AnnDataReader.findObsNames`): the names stay in the worker.
   * @param {string[]} names
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<number[][]>}
   */
  findObsNames(names, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'findObsNames', [...names]);
  }

  async readVarNames(axis, column) {
    this._requireOpen();
    const cacheKey = `${axis}:${column === null ? '' : `column:${column}`}`;
    if (this._varNames.has(cacheKey)) return this._varNames.get(cacheKey);
    const result = Object.freeze(await this._call('readVarNames', axis, column));
    this._varNames.set(cacheKey, result);
    return result;
  }

  /**
   * Which name source of a var axis holds the most of `names`
   * (`AnnDataReader.findVarNames`): the names stay in the worker.
   *
   * @param {string} axis - `X`, `raw`, `mod/<name>` or `mod/<name>/raw`
   * @param {ReadonlyArray<string|null>} sources - The var index (null) and var columns, in order
   * @param {ReadonlyArray<string>} names
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{source: string|null, names: string[]}|null>}
   */
  findVarNames(axis, sources, names, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'findVarNames', axis, [...sources], [...names]);
  }

  /**
   * One gene column of one matrix, dense (float32, one value per cell). The
   * columns asked for within one task are sent to the worker together, one
   * request per matrix (`_sendGeneReads`); each caller owns the array it
   * receives.
   *
   * @param {string} element
   * @param {number} index
   * @param {{signal?: AbortSignal|null, owner?: string|null, key?: string|null}} [options] -
   *   `signal` cancels this caller's read; the request stops once every gene
   *   it carries is cancelled. `owner`: the job the read is for, if any.
   *   `key`: the shared load the read is for, which a job may join later
   *   (`data/read-activity-log.js`, `adopt`); the request's activity carries
   *   the keys of every read it serves. `onPartial(column, cells)`: while
   *   the gene index of a matrix indexed in segments is built, the gene on
   *   the first `cells` open cells (a sample of them), the rest not read,
   *   each time it has more (`AnnDataReader.getMatrixColumn`): its sparse
   *   form when smaller (`column-forms.js`, `readRows` = `cells`), else a
   *   column of every open cell, NaN on the rest (the caller owns a dense
   *   column; a form is shared, and never written).
   *   `rows` (`[start, end)` of the open cells): the gene on those cells
   *   only, reading what they need; batched with the reads of the same rows.
   *   The column comes with its sparse form noted (`columnFormOf`).
   * @returns {Promise<Float32Array>}
   */
  getMatrixColumn(element, index, { signal = null, owner = null, key = null, onPartial = null, rows = null } = {}) {
    return this._queueGeneRead('dense', element, index, signal, owner, key, onPartial, rows);
  }

  /**
   * What reading a gene of one matrix costs now (`AnnDataReader.geneReadPlan`):
   * whether it is stored cell by cell, what the first gene reads, and where
   * the index it builds can be kept.
   *
   * @param {string} element
   * @returns {Promise<Object>}
   */
  geneReadPlan(element) {
    this._requireOpen();
    return this._call('geneReadPlan', element);
  }

  /**
   * The entries genes of one matrix hold, as far as the reader knows
   * without a read (`AnnDataReader.countedGeneEntries`).
   *
   * @param {string} element
   * @param {ReadonlyArray<number>} genes
   * @returns {Promise<Array<number|null>>}
   */
  countedGeneEntries(element, genes) {
    this._requireOpen();
    return this._call('countedGeneEntries', element, genes);
  }

  /**
   * The open cells genes are read for (`AnnDataReader.geneSample`):
   * `{cells, of, fit}`, or null when every open cell's are. It is the part
   * of the opening that changes while it is open (`growGeneSample`), and it
   * is kept current on the opening's cell subset (`cellSubset.genes`), so a
   * request for the same cells (`requestOfOpenCells`) reads genes for the
   * same ones.
   *
   * @returns {Readonly<{cells: number, of: number, fit: Object|null}>|null}
   */
  get geneSample() {
    return this._snapshot?.cellSubset?.genes ?? null;
  }

  /** The gene sample is now `sample`. @private */
  _setGeneSample(sample) {
    const subset = this._snapshot?.cellSubset ?? null;
    if (subset === null) return;
    // In place: the open cells (and their identity, made once per opening)
    // are the same; only the cells genes are read for grew.
    subset.genes = sample === null ? null : Object.freeze({ ...sample });
  }

  /**
   * The gene sample a gene of `element` is read for
   * (`AnnDataReader.geneSampleOf`): `{cells, of}`, or null when its genes
   * are read for every open cell. `held`: answered once they are read for
   * some cell (a matrix read after its map is read for none until then).
   *
   * @param {string} element
   * @param {{held?: boolean, signal?: AbortSignal|null}} [options]
   * @returns {Promise<{cells: number, of: number}|null>}
   */
  geneSampleOf(element, { held = false, signal = null } = {}) {
    this._requireOpen();
    if (this.geneSample === null) return Promise.resolve(null);
    return this._callWith({ signal }, 'geneSampleOf', element, held);
  }

  /**
   * What reading genes of `element` for the first `target` open cells costs
   * beyond the gene sample (`AnnDataReader.geneSampleCost`), or null.
   *
   * @param {string} element
   * @param {number} target
   * @param {{geneTime?: {ms: number, spentBytes: number, spentRequests?: number}|null}} [options]
   */
  geneSampleCost(element, target, options = {}) {
    this._requireOpen();
    return this._call('geneSampleCost', element, target, options);
  }

  /**
   * Read genes of `element` for the first `target` open cells
   * (`AnnDataReader.growGeneSample`), a segment at a time; `onStep(sample,
   * cells)` after each, the sample kept current here (`geneSample`). What is
   * read stays when `signal` stops the rest.
   *
   * @param {string} element
   * @param {number} target
   * @param {{signal?: AbortSignal|null, gene?: number, onStep?: ((sample: Object|null, cells: number) => void)|null, topUp?: boolean}} [options]
   * @returns {Promise<Object|null>} The gene sample now
   */
  async growGeneSample(element, target, { signal = null, gene = 0, onStep = null, topUp = false } = {}) {
    this._requireOpen();
    let sample;
    try {
      sample = await this._callWith({
        signal,
        onPartial: step => {
          this._setGeneSample(step.sample ?? null);
          onStep?.(step.sample ?? null, step.cells);
        },
      }, 'growGeneSample', element, target, gene, topUp);
    } catch (error) {
      // Stopped or failed part way: what the reader read stays, and a step's
      // word may have been on its way as it stopped.
      this._setGeneSample(await this._call('geneSampleNow').catch(() => this.geneSample));
      throw error;
    }
    this._setGeneSample(sample ?? null);
    return sample ?? null;
  }

  /**
   * One gene column of one matrix as its non-zero entries
   * (`{length, indices: Uint32Array, values: Float32Array}`, the dense
   * column's values bit for bit), batched as `getMatrixColumn` is; each
   * caller owns the arrays it receives. An analysis's read: `owner` is the
   * job it reads for, and reads of different jobs go as separate requests,
   * so each job's reads are its own in the read activity log.
   *
   * @param {string} element
   * @param {number} index
   * @param {{signal?: AbortSignal|null, owner?: string|null}} [options]
   * @returns {Promise<{length: number, indices: Uint32Array, values: Float32Array}>}
   */
  getMatrixColumnSparse(element, index, { signal = null, owner = null } = {}) {
    return this._queueGeneRead('sparse', element, index, signal, owner);
  }

  /** Queue one gene read for the next task's batch. @private */
  _queueGeneRead(form, element, index, signal, owner = null, key = null, onPartial = null, rows = null) {
    this._requireOpen();
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    return new Promise((resolve, reject) => {
      const read = { form, element, gene: index, owner, key, signal, onPartial, rows: rows === null ? null : [rows[0], rows[1]], resolve, reject, settled: false, batch: null, stopWaiting: null };
      read.stopWaiting = onAbort(signal, () => this._cancelGeneRead(read));
      this._geneReads.push(read);
      if (this._geneReads.length === 1) onNextMacrotask(() => this._sendGeneReads());
    });
  }

  /** Settle one queued gene read. @private */
  _settleGeneRead(read, error, value) {
    if (read.settled) return;
    read.settled = true;
    read.stopWaiting();
    if (error !== null) read.reject(error);
    else read.resolve(value);
  }

  /**
   * One caller cancelled its gene: it is answered at once, and the request
   * carrying it is cancelled when none of its genes is still wanted. @private
   */
  _cancelGeneRead(read) {
    if (read.settled) return;
    this._settleGeneRead(read, abortReason(read.signal), null);
    const batch = read.batch;
    if (batch !== null && --batch.wanted === 0) batch.controller.abort(abortReason(read.signal));
  }

  /**
   * Send the gene reads asked for in the last task: one request per matrix
   * and form, each gene read once however many callers asked for it. @private
   */
  _sendGeneReads() {
    const reads = this._geneReads.filter(read => !read.settled);
    this._geneReads = [];
    const byRequest = new Map();
    for (const read of reads) {
      const key = `${read.form}\u0000${read.element}\u0000${read.owner ?? ''}\u0000${read.rows ?? ''}`;
      let group = byRequest.get(key);
      if (group === undefined) {
        group = [];
        byRequest.set(key, group);
      }
      group.push(read);
    }
    for (const group of byRequest.values()) {
      const { form, element, owner, rows } = group[0];
      const keys = [...new Set(group.map(read => read.key).filter(key => key !== null))];
      const batch = { controller: new AbortController(), wanted: group.length };
      const genes = [];
      const readersOf = new Map();
      for (const read of group) {
        read.batch = batch;
        let readers = readersOf.get(read.gene);
        if (readers === undefined) {
          readers = [];
          readersOf.set(read.gene, readers);
          genes.push(read.gene);
        }
        readers.push(read);
      }
      // A gene someone waits to see on more cells as they are read
      // (`onPartial`): the cells read so far as a column, its sparse form
      // when smaller (`column-forms.js`). The first of its callers still
      // waiting takes what the worker posted (transferred, no one else holds
      // it); each other one a copy of a dense column, or the same form (a
      // form is never written).
      const progressive = form === 'dense' && rows === null && group.some(read => read.onPartial !== null);
      const onPartial = !progressive ? null : ({ position, column, cells }) => {
        let taken = false;
        for (const read of readersOf.get(genes[position]) ?? []) {
          if (read.settled || read.onPartial === null) continue;
          read.onPartial(taken && ArrayBuffer.isView(column) ? copiedColumn(column) : column, cells);
          taken = true;
        }
      };
      let request;
      try {
        this._requireOpen();
        const options = { signal: batch.controller.signal, onPartial };
        if (form === 'sparse') {
          request = this._callWith(options, 'getMatrixColumnsSparse', element, genes, owner);
        } else {
          // A gene alone keeps its own request (and its own name in the read
          // activity log).
          // A read of some cells names them (`rows`) last.
          const tail = rows === null ? [] : [rows];
          // Each column comes with its sparse form, noted beside it here.
          request = (genes.length === 1
            ? this._callWith(options, 'getMatrixColumn', element, genes[0], owner, keys, progressive, ...tail).then(answer => [answer])
            : this._callWith(options, 'getMatrixColumns', element, genes, owner, keys, progressive, ...tail)
          ).then(answers => answers.map(notedColumn));
        }
      } catch (error) {
        request = Promise.reject(error);
      }
      // The first caller of a gene takes the transferred arrays; any other
      // caller of the same gene gets its own copy (a dense column's with the
      // same form noted: it holds the same values).
      const copy = form === 'sparse'
        ? column => ({ length: column.length, indices: copiedColumn(column.indices), values: copiedColumn(column.values) })
        : column => noteColumnForm(copiedColumn(column), columnFormOf(column));
      request.then(
        columns => {
          genes.forEach((gene, position) => {
            readersOf.get(gene).forEach((read, nth) => {
              this._settleGeneRead(read, null, nth === 0 ? columns[position] : copy(columns[position]));
            });
          });
        },
        error => {
          for (const read of group) this._settleGeneRead(read, error, null);
        }
      );
    }
  }

  /**
   * Many gene columns of one matrix in one request: the reader fetches what
   * they need as one set of coalesced, parallel reads.
   *
   * @param {string} element
   * @param {ReadonlyArray<number>} genes
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Float32Array[]>}
   */
  getMatrixColumns(element, genes, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'getMatrixColumns', element, Array.from(genes)).then(answers => answers.map(notedColumn));
  }

  /**
   * What a copy of the whole dataset is planned against
   * (`anndata/write/copy-target.js`): the modalities, the stored obs columns
   * by the names the cells present them, the values of
   * those `names` lists over every cell by original position, the keys of
   * every slot's elements, the colors of the columns `colors` lists
   * and `uns['cellucid']`; its reads of the job `owner`. `without`: the
   * mounted computed elements to leave out of what is read (what the copy's
   * plan does not write: `AnnDataReader.storedRoot`).
   *
   * @param {string[]} names
   * @param {{signal?: AbortSignal|null, owner?: string|null, colors?: string[],
   *   analyses?: string[], without?: ReadonlyArray<{slot: string, key: string, modality?: string|null}>|null}} [options]
   *   `analyses`: root `uns` records to read as a copy writes them (`copy-target.js`)
   * @returns {Promise<{nObs: number, modalities: string[]|null, obsColumns: string[],
   *   columns: Record<string, Object>, colors: Record<string, string[]|null>, cellucid: Object|null,
   *   elements: Record<string, Record<string, string[]>>, analyses: Record<string, Object|null>}>}
   */
  readCopyTarget(names, { signal = null, owner = null, colors = [], analyses = [], without = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'readCopyTarget', [...names], owner, [...colors], without, [...analyses]);
  }

  /**
   * Write a copy of the whole open dataset (every cell, whichever are open)
   * as a Cellucid-ready AnnData `.zarr.zip`, with `changes`
   * (`anndata/write/copy.js` `CopyChanges`: obs columns by original
   * position, var columns, `uns` and `uns['cellucid']` keys) and `dataset`
   * (the open dataset's id and name, written where the source names none).
   * The mounted computed elements are written as the file's own are, on the
   * file's rows, but those `without` names (what the copy's plan does not
   * write: a result whose values are not in this browser).
   *
   * The archive's bytes arrive in order, a batch at a time (about 4 MB), and
   * each batch goes to `sink.write` as one `Blob` (a File System Access
   * writable and a spool both take one; nothing is copied to make it), each
   * answered to the worker once written, so no more than a few batches are
   * in flight (`anndata/write/acknowledged-sink.js`). How far it is shows as
   * its read activity (kind `cells`, of the job `owner`). Resolves with the
   * copy's result once every byte is written.
   *
   * A sink that fails fails the copy with its own error, once every batch
   * already handed to it is settled. The caller owns what it wrote to: on a
   * failure it aborts its File System Access writable (never closes it,
   * which would leave a partial file under the chosen name) and removes the
   * spool's files.
   *
   * @param {Object} changes
   * @param {{sink: {write: (part: Blob) => (void|Promise<void>)}, signal?: AbortSignal|null,
   *   owner?: string|null, dataset?: {id?: string|null, name?: string|null}|null,
   *   without?: ReadonlyArray<{slot: string, key: string, modality?: string|null}>|null}} options
   * @returns {Promise<{bytes: number, entries: number, zip64: boolean, chunks: number,
   *   layout: 'anndata'|'mudata', nObs: number, priorityOrder: boolean, notes: string[]}>}
   */
  async writeAnnDataCopy(changes, { sink, signal = null, owner = null, dataset = null, without = null }) {
    this._requireOpen();
    if (sink === null || typeof sink !== 'object' || typeof sink.write !== 'function') {
      throw new ContractError('copy-sink', 'A copy is written to a sink with write(part).');
    }
    let writing = Promise.resolve();
    let failed = null;
    try {
      return await this._callWith({
        signal,
        onPartial: message => {
          if (message.copy === undefined) return;
          const worker = this._worker;
          const answer = error => worker?.postMessage(error === null
            ? { copyWritten: message.copy }
            : { copyWritten: message.copy, error: toWire(error, { thread: PAGE_THREAD, request: 'writing a batch of the copy' }) });
          // Batches are written in order, each one Blob of its parts, each answered once written.
          writing = writing.then(async () => {
            if (failed === null) {
              try {
                await sink.write(new Blob(message.parts));
              } catch (error) {
                failed = error;
              }
            }
            answer(failed);
          });
        },
      }, 'writeAnnDataCopy', changes, owner, dataset, without);
    } catch (error) {
      // The worker fails the copy with the sink's words; the sink's own error is the one thrown.
      throw failed ?? error;
    } finally {
      await writing;
    }
  }

  /**
   * Write a save into the Zarr folder this reader opened, in place
   * (`anndata/write/in-place.js`): each element of `save.write` added (a
   * mounted computed element, or a column or `uns` value of `save.changes`),
   * marked by its id; each of `save.replace` and `save.remove` replaced or
   * removed only where an earlier save into the folder wrote it, as both its
   * marks name it; the folder's lists of what it holds and Cellucid's records
   * rewritten. `folder` is the folder's `FileSystemDirectoryHandle`, granted
   * read and write by the page (a person's gesture asks it). Refused, before a
   * byte is written, for anything but an AnnData or MuData Zarr folder opened
   * from this computer, a folder changed since it was read, one another tab
   * is saving into, and an element the folder owns. A save that fails or is
   * cancelled is undone where it can be; one cut short (the page gone) is
   * finished by the next save into the folder. A cancel after the save
   * recorded its commit is not taken: it resolves whole, as if not cancelled. How far it is shows as its read
   * activity (kind `cells`, of the job `owner`). `without`: the mounted
   * elements the save does not write, as a copy's.
   *
   * Once it resolves, the reader reads the folder as the save left it (the
   * worker's `adoptSaved`: no reopen): the elements written are the file's
   * own and left the mount (`mount`, the `MountSnapshot` taken here as a
   * mount's is), what the folder holds is read again, and the source a new
   * worker would open is the folder as it is now (`files`, `gone`). A save
   * undone is followed so too before it fails: its failure carries what the
   * undoing changed in the answer's shape (`folderChanges`,
   * `utils/error-wire.js` `folderChangesOf`).
   *
   * @param {FileSystemDirectoryHandle} folder
   * @param {{write: Array<Object>, replace?: Array<Object>, remove?: Array<Object>, changes?: Object}} save
   *   `InPlaceSave`: each element `{slot, key, modality, id}`
   * @param {{signal?: AbortSignal|null, owner?: string|null,
   *   without?: ReadonlyArray<{slot: string, key: string, modality?: string|null}>|null}} [options]
   * @returns {Promise<{written: Array<Object>, replaced: Array<Object>, removed: Array<Object>,
   *   inPlace: Array<{key: string, id: string}>, changed: string[], gone: string[], files: Map<string, File>,
   *   finishedEarlier: boolean, notes: string[], mount: Object}>}
   */
  async writeInPlace(folder, save, { signal = null, owner = null, without = null } = {}) {
    this._requireOpen();
    if (folder === null || typeof folder !== 'object' || folder.kind !== 'directory') {
      throw new ContractError('save-folder-handle', 'A save into a folder is written through the folder\'s directory handle.');
    }
    // A cancel is the worker's to answer: past the save's commit the folder holds it whole, and the reader here
    // follows it as it does any save.
    let result;
    try {
      result = await this._callWith({ signal, cancelAnswered: true }, 'writeInPlace', folder, save, owner, without);
    } catch (error) {
      // Undone, the save changed the folder all the same: followed as a save's answer is, then failed.
      const undone = folderChangesOf(error);
      if (undone !== null) this._followFolder(undone);
      throw error;
    }
    this._followFolder(result);
    return result;
  }

  /**
   * The folder as a save into it left it, or its undoing (`writeInPlace`'s
   * answer, or a failure's `folderChanges`), followed here as the worker took
   * it: the source a new worker would open is the folder as it is now
   * (`files`, `gone`), the folder holds no interrupted save, what was written
   * is the file's own and no longer asked of the mount, and the mount is the
   * worker's (`mount`).
   *
   * @param {{written: Array<Object>, files: Map<string, File>, gone: string[], mount: Object}} changes
   * @private
   */
  _followFolder({ written, files, gone, mount }) {
    const source = this._source?.source ?? null;
    if (source?.files instanceof Map) {
      this._source = { ...this._source, source: { ...source, files: folderFilesAfter(source.files, { files, removed: gone }) } };
    }
    if (this._snapshot !== null) this._snapshot = Object.freeze({ ...this._snapshot, interruptedSave: false });
    const writtenKeys = new Set(written.map(element => `${element.modality ?? ''}\u0000${element.slot}\u0000${element.key}`));
    this._mountRequests = this._mountRequests
      .map(request => ({ ...request, elements: request.elements.filter(element => !writtenKeys.has(`${element.modality ?? ''}\u0000${element.slot}\u0000${element.key}`)) }))
      .filter(request => request.elements.length > 0);
    this._adoptMount(mount);
  }

  /**
   * Remove the record of an interrupted save from the open folder
   * (`removeInterruptedRecord` in `anndata/write/in-place.js`): the person's
   * word once that save cannot be finished, so the next save writes into the
   * folder as it is now. The folder no longer says a save into it was
   * interrupted.
   *
   * @param {FileSystemDirectoryHandle} folder - The open folder, granted read and write
   * @returns {Promise<boolean>} Whether it held one
   */
  async removeInterruptedRecord(folder) {
    this._requireOpen();
    if (folder === null || typeof folder !== 'object' || folder.kind !== 'directory') {
      throw new ContractError('save-folder-handle', 'The record is removed through the folder\'s directory handle.');
    }
    const { held, gone } = await this._call('removeInterruptedRecord', folder);
    const source = this._source?.source ?? null;
    if (source?.files instanceof Map) {
      this._source = { ...this._source, source: { ...source, files: folderFilesAfter(source.files, { files: new Map(), removed: gone }) } };
    }
    if (this._snapshot !== null) this._snapshot = Object.freeze({ ...this._snapshot, interruptedSave: false });
    return held;
  }

  /**
   * The non-zero genes of many cells of one matrix, handed to `onPart` part
   * by part as each arrives (`AnnDataReader.readMatrixRows`): one read for
   * every cell, the next part read while this one is handed out.
   *
   * @param {string} element
   * @param {ReadonlyArray<number>} cells
   * @param {{signal?: AbortSignal|null, onPart: (part: {first: number, count: number, pointers: Float64Array, genes: Int32Array, values: Float32Array}) => void}} options
   * @returns {Promise<{cells: number, entries: number}>}
   */
  readMatrixRows(element, cells, { signal = null, onPart }) {
    this._requireOpen();
    const positions = Uint32Array.from(cells);
    return this._callWith({ signal, transfer: [positions.buffer], onPartial: onPart }, 'readMatrixRows', element, positions);
  }

  /**
   * What `readMatrixRows` of these cells costs now, before it is read
   * (`AnnDataReader.matrixRowsCost`): bytes, requests and time, or null.
   *
   * @param {string} element
   * @param {ArrayLike<number>} cells
   * @returns {Promise<{cells: number, bytes: number, keptBytes: number, requests: number, ms: number|null}|null>}
   */
  matrixRowsCost(element, cells) {
    this._requireOpen();
    const positions = Uint32Array.from(cells);
    return this._callWith({ transfer: [positions.buffer] }, 'matrixRowsCost', element, positions);
  }

  /**
   * Whether the obs column `key`, named like the cells' total counts, is
   * their total in the matrix `element` (`reader/named-totals.js`).
   *
   * @param {string} element
   * @param {string} key
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<import('./anndata/reader/named-totals.js').TotalsAgreement>}
   */
  namedTotalsAgree(element, key, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'namedTotalsAgree', element, key);
  }

  /**
   * Some genes in some cells of one matrix as a gene-major block, read by
   * cell or by gene, whichever costs less
   * (`AnnDataReader.getMatrixCellSubset`).
   *
   * @param {string} element
   * @param {ArrayLike<number>} cells - Distinct cell positions
   * @param {ArrayLike<number>} genes - Distinct gene positions
   * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options] -
   *   `owner`: the job the read is for
   * @returns {Promise<{pointers: Float64Array, cellIndex: Int32Array, values: Float32Array}>}
   */
  getMatrixCellSubset(element, cells, genes, { signal = null, owner = null, runGenes = null } = {}) {
    this._requireOpen();
    const cellPositions = Uint32Array.from(cells);
    const genePositions = Uint32Array.from(genes);
    return this._callWith(
      { signal, transfer: [cellPositions.buffer, genePositions.buffer] },
      'getMatrixCellSubset',
      element,
      cellPositions,
      genePositions,
      owner,
      runGenes
    );
  }

  /**
   * Open gene route `id` (`gene-delivery.js`): the reader takes `ports`, one
   * per analysis worker (transferred), and delivers genes to them.
   *
   * @param {string} id
   * @param {MessagePort[]} ports
   * @returns {Promise<void>}
   */
  openGeneRoute(id, ports) {
    this._requireOpen();
    return this._callWith({ transfer: [...ports] }, 'openRoute', id, ports);
  }

  /**
   * The port of route `id`'s worker `worker`, which the pool replaced:
   * deliveries made for older generations are dropped.
   *
   * @param {string} id
   * @param {number} worker
   * @param {MessagePort} port
   * @param {number} generation
   * @returns {Promise<void>}
   */
  replaceGeneRoutePort(id, worker, port, generation) {
    this._requireOpen();
    return this._callWith({ transfer: [port] }, 'replaceRoutePort', id, worker, port, generation);
  }

  /**
   * Let route `id` go. A reader that is closed, or has no worker, holds no
   * route.
   *
   * @param {string} id
   * @returns {Promise<void>}
   */
  closeGeneRoute(id) {
    if (this._closed || this._worker === null) return Promise.resolve();
    return this._call('closeRoute', id);
  }

  /**
   * Read gene columns of one matrix as their non-zero entries and deliver
   * them over a gene route (`gene-delivery.js`): the arrays go from the
   * reader worker to the analysis workers `delivery` names, never here.
   * An analysis's read: `owner` is its job.
   *
   * @param {string} element
   * @param {ReadonlyArray<number>} genes
   * @param {Object} delivery - `requireRunDelivery`
   * @param {{signal?: AbortSignal|null, owner?: string|null}} [options]
   * @returns {Promise<{bytes: number[]}>} The bytes each gene's entries hold
   */
  deliverMatrixColumnsSparse(element, genes, delivery, { signal = null, owner = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'deliverColumns', element, Array.from(genes), owner, delivery);
  }

  /**
   * Read some genes in some cells of one matrix (`getMatrixCellSubset`) and
   * deliver each run of genes `delivery` names to its analysis worker.
   *
   * @param {string} element
   * @param {ArrayLike<number>} cells - Distinct cell positions
   * @param {ArrayLike<number>} genes - Distinct gene positions
   * @param {Object} delivery - `requireRunDelivery`
   * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options]
   * @returns {Promise<{bytes: number}>}
   */
  deliverMatrixCellSubset(element, cells, genes, delivery, { signal = null, owner = null, runGenes = null } = {}) {
    this._requireOpen();
    const cellPositions = Uint32Array.from(cells);
    const genePositions = Uint32Array.from(genes);
    return this._callWith(
      { signal, transfer: [cellPositions.buffer, genePositions.buffer] },
      'deliverCellSubset',
      element,
      cellPositions,
      genePositions,
      owner,
      delivery,
      runGenes
    );
  }

  /**
   * Hint that genes will be read from `element`: the reader starts indexing
   * it by gene in the background when its layout needs that.
   *
   * @param {string} element
   */
  prepareMatrix(element) {
    if (!this.isOpen) return;
    this._call('prepareMatrix', element).catch(() => {});
  }

  /**
   * An obs field's type from its metadata alone (`AnnDataReader.getObsFieldKind`):
   * nothing is read, so describing every field at open costs no request.
   *
   * @param {string} key
   */
  getObsFieldKind(key) {
    this._requireOpen();
    return this._call('getObsFieldKind', key);
  }

  async getObsFieldInfo(key) {
    this._requireOpen();
    if (this._obsInfo.has(key)) return this._obsInfo.get(key);
    const info = await this._call('getObsFieldInfo', key);
    if (Array.isArray(info?.categories)) Object.freeze(info.categories);
    const known = this._obsInfo.get(key);
    if (known !== undefined) return known;
    this._obsInfo.set(key, info);
    return info;
  }

  /**
   * What a part of a column adds to the sums of its digest
   * (`field-digest.js`), folded in the reader worker. The part is copied at
   * its own width, so the caller keeps its arrays.
   *
   * @param {import('./field-digest.js').FieldPart} part
   * @param {number} first - The open cell the part begins at
   * @returns {Promise<{low: number, high: number}>}
   */
  sumObsField(part, first) {
    this._requireOpen();
    const copy = 'codes' in part ? { ...part, codes: part.codes.slice() } : { values: part.values.slice() };
    return this._callWith({ transfer: [(copy.codes ?? copy.values).buffer] }, 'sumObsField', copy, first);
  }

  /**
   * One obs field's values (`AnnDataReader.getObsField`), the same object
   * until it is released. `rows` (`[start, end)` of the open cells) reads
   * only those rows, a payload of its own that is not kept.
   *
   * A text or boolean column arrives coded (`discovered: true`, the worker's
   * `codeDiscoveredColumn`): under `categories`, the ones it was coded with
   * before (null the first time), with any label these cells add. A
   * categorical with more categories than open cells arrives coded by the
   * ones its open cells hold (`present`: `{count, stored, colors}`,
   * `AnnDataReader._readPresentCategorical`), every one found before kept.
   *
   * @param {string} key
   * A column of 64-bit integers holding identifiers past 2^53 arrives as
   * text (`asText`, `readExactIntegers`); `integers` is how a column already
   * shown reads again (`'text'`, `'numbers'`, `'decide'`).
   *
   * @param {{signal?: AbortSignal|null, rows?: [number, number]|null, categories?: ReadonlyArray<string|boolean>|null, integers?: 'decide'|'text'|'numbers'}} [options]
   */
  async getObsField(key, { signal = null, rows = null, categories = null, integers = 'decide' } = {}) {
    this._requireOpen();
    const codedUnder = categories === null ? null : [...categories];
    if (rows !== null) {
      const field = await this._callWith({ signal }, 'getObsField', key, [rows[0], rows[1]], codedUnder, integers);
      return field.dtype === 'categorical'
        ? { ...field, categories: Object.freeze(field.categories) }
        : field;
    }
    const cached = this._obsFields.get(key);
    if (cached !== undefined) return cached;
    const field = await this._callWith({ signal }, 'getObsField', key, null, codedUnder, integers);
    const known = this._obsFields.get(key);
    if (known !== undefined) return known;
    if (field.dtype === 'categorical') {
      const info = this._obsInfo.get(key);
      // One category dictionary per field, shared with its info by identity.
      const categories = Array.isArray(info?.categories) &&
        info.categories.length === field.categories.length &&
        info.categories.every((value, index) => Object.is(value, field.categories[index]))
        ? info.categories
        : Object.freeze(field.categories);
      const { codes, ordered } = field;
      const result = {
        dtype: 'categorical',
        ...(field.discovered === true ? { discovered: true } : {}),
        ...(field.present === undefined ? {} : { present: field.present }),
        ...(field.asText === undefined ? {} : { asText: field.asText }),
        codes,
        categories,
        ordered,
        // Computed only if accessed; a code past the categories is missing.
        get values() {
          const computed = Array.from(codes, c => (c < categories.length ? categories[c] : null));
          Object.defineProperty(this, 'values', { value: computed, writable: false });
          return computed;
        },
      };
      this._obsFields.set(key, result);
      return result;
    }
    this._obsFields.set(key, field);
    return field;
  }

  /**
   * Restore a category dictionary the adapter retains after a cache clear.
   */
  seedObsFieldCategories(key, categories, ordered) {
    this._requireOpen();
    if (!Array.isArray(categories)) return;
    if (typeof ordered !== 'boolean') {
      throw Object.assign(new Error(
        `Categorical field '${key}' ordered must be a boolean`
      ), { code: 'anndata-ordered-attribute' });
    }
    if (!this._obsInfo.has(key)) {
      this._obsInfo.set(key, { dtype: 'categorical', categories, ordered });
    }
  }

  /**
   * Release one observation payload if it is still the exact one returned.
   */
  releaseObsField(key, expected = undefined) {
    const cached = this._obsFields.get(key);
    if (expected !== undefined && cached !== expected) return;
    this._obsFields.delete(key);
    const info = this._obsInfo.get(key);
    if (cached?.dtype === 'categorical' && info?.categories === cached.categories) {
      this._obsInfo.delete(key);
    }
    if (!this._closed && this._worker !== null) {
      this._call('releaseObsField', key).catch(() => {});
    }
  }

  hasConnectivities(key) {
    this._requireOpen();
    return this._call('hasConnectivities', key);
  }

  /**
   * The edges of `obsp[key]`, extracted in the reader worker; null when the
   * file has no such matrix.
   *
   * @param {string} key
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Object|null>}
   */
  getConnectivityEdges(key, { signal = null, readKey = null } = {}) {
    this._requireOpen();
    // The read is told under `readKey` (`read-activity-log.js` `adopt`): the
    // notice of whoever waits for the graph shows it, once.
    return this._callWith({ signal }, 'getConnectivityEdges', key, readKey === null ? null : [readKey]);
  }

  /**
   * Some open cells' neighbors in `obsp[key]`, read from the file by row
   * in the reader worker (`AnnDataReader.getConnectivityRows`); null when
   * the file has no such matrix.
   *
   * @param {string} key
   * @param {Uint32Array} cells - Distinct open cells
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{offsets: Uint32Array, neighbors: Uint32Array}|null>}
   */
  getConnectivityRows(key, cells, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'getConnectivityRows', key, cells);
  }

  getDatasetMetadata() {
    this._requireOpen();
    return this._call('getDatasetMetadata');
  }

  /**
   * The obs columns Cellucid wrote into the open file, as the cells present
   * them (`AnnDataReader.writtenObsKeys`): read in the worker, so a record
   * as large as the sessions an apply kept never crosses to the page.
   *
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<string[]>}
   */
  writtenObsKeys({ signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'writtenObsKeys');
  }

  /**
   * Start writing the values of `code` (`kept/result-code.js`) of the
   * computed result `id` (the SHA-256 of its recipe), or
   * learn they are kept (`kept/computed-store.js` `claim`): the reader worker
   * is the one writer of the open dataset's results. While another tab
   * writes the same this waits, and is answered that one's record.
   *
   * @param {string} id
   * @param {string} code
   * @returns {Promise<{record: Object}|{write: number}>}
   */
  async computedClaim(id, code) {
    this._requireOpen();
    const claim = await this._call('computedClaim', id, code);
    if (claim.record !== undefined) this._noteComputedHeld(claim.record);
    return claim;
  }

  /** The worker holds the kept result of `record` from now on (one kept in memory has no path, and is nobody else's). @private */
  _noteComputedHeld(record) {
    if (typeof record?.path !== 'string') return;
    if (!this._computedHeld.has(record.path)) this._computedHeld.set(record.path, noteHeldHere(record.path));
  }

  /** The worker reads no kept directory any more (it ended). @private */
  _forgetStoresRead() {
    for (const forget of this._storesRead.values()) forget();
    this._storesRead.clear();
  }

  /** The worker holds no kept result any more (it ended, or another dataset is open in it). @private */
  _forgetComputedHeld() {
    for (const forget of this._computedHeld.values()) forget();
    this._computedHeld.clear();
  }

  /**
   * Store one element of the result being written (`computed-format.js`
   * `ElementSpec`). An array handed over by a kernel run is read by the
   * reader as it arrives (its port, which is transferred); an array in hand
   * is copied to the reader, or with `give` handed to it (the caller's is
   * then empty).
   *
   * @param {number} write - `computedClaim`'s
   * @param {import('./kept/computed-format.js').ElementSpec} spec
   * @param {{signal?: AbortSignal|null, give?: boolean}} [options]
   * @returns {Promise<{slot: string, key: string, modality: string|null, role: string, digest: string, bytes: number, about: Object}>}
   */
  computedPut(write, spec, { signal = null, give = false } = {}) {
    this._requireOpen();
    const transfer = specTransfer(spec, give);
    // A run's output is read there for as long as the run's workers hold it.
    const lives = transfer.map(each => (each instanceof MessagePort ? senderOf(each) : null)).filter(life => life !== null);
    const ends = signal === null ? lives : [signal, ...lives];
    return this._callWith({ signal: lives.length === 0 ? signal : AbortSignal.any(ends), transfer }, 'computedPut', write, spec);
  }

  /**
   * The result is whole: its record (`computed-store.js` `finish`).
   *
   * @param {number} write
   * @param {{recipe: Object, method: string, summary?: Object, made?: Object}} said
   * @returns {Promise<Object>}
   */
  async computedFinish(write, said) {
    this._requireOpen();
    const record = await this._call('computedFinish', write, said);
    this._noteComputedHeld(record);
    return record;
  }

  /** Stop writing a result: what was written of it is removed. A reader that is closed, or has no worker, writes none. */
  computedAbort(write) {
    if (this._closed || this._worker === null) return Promise.resolve();
    return this._call('computedAbort', write);
  }

  /**
   * Keep a run's array aside while the run goes on (`computed-store.js`
   * `spill`, a spilled output stream): `handoff` is what the run hands it
   * over (its port goes to the reader). Answers once it is whole there.
   *
   * @param {import('../numerics/engine/handoff.js').ArrayHandoff} handoff
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{spill: string, bytes: number, writeMs: number}>}
   */
  computedSpill(handoff, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal, transfer: [handoff.port] }, 'computedSpill', handoff);
  }

  /**
   * Fill a run's stream from the scratch `spill` keeps (`computed-store.js`
   * `streamSpill`), as `streamMatrix` fills one from the matrix: the
   * target's wire goes to the reader, each piece it posts is passed to the
   * gang (`target.deliver`), and the gang's release and landings go back to
   * it (`target.free`, `target.landed`, set here). `signal` stops the fill.
   *
   * @param {string} spill
   * @param {{cut: import('../numerics/program.js').StreamRun, target: {wire: Object, free?: Function, landed?: Function, deliver?: Function},
   *   signal?: AbortSignal|null}} options
   * @returns {Promise<import('../numerics/engine/handoff.js').StreamFill>}
   */
  computedStreamSpill(spill, { cut, target, signal = null }) {
    this._requireOpen();
    const { wire } = target;
    if (typeof target.deliver !== 'function') throw new ContractError('run-stream-deliver', `Stream '${wire.name}': the run passes each piece to its gang (deliver).`);
    target.free = upTo => {
      this._call('streamFree', wire.id, upTo).catch(() => {});
    };
    target.landed = upTo => {
      this._call('streamLanded', wire.id, upTo).catch(() => {});
    };
    const onPartial = ({ event: _event, id: _id, ...piece }) => {
      target.deliver(piece, ArrayBuffer.isView(piece.values) ? [piece.values.buffer] : []);
    };
    return this._callWith({ signal, onPartial }, 'computedStreamSpill', spill, { cut, target: wire });
  }

  /** Let a run's scratch go (`computed-store.js` `dropSpill`); a reader that is closed holds none. */
  computedDropSpill(spill) {
    if (this._closed || this._worker === null) return Promise.resolve();
    return this._call('computedDropSpill', spill);
  }

  /**
   * One element of a kept result, whole, or of a table the columns and the
   * run of rows asked for (`computed-store.js` `read`): its arrays by name,
   * each this thread's own, and what names them (`computed-format.js`
   * `specOfRead` puts them together again).
   *
   * @param {string} id
   * @param {{slot: string, key: string, modality?: string|null}} element
   * @param {{code?: string|null, signal?: AbortSignal|null, columns?: ReadonlyArray<string>|null, rows?: [number, number]|null}} [options] -
   *   `code`: the code behind the values wanted; where none of it are kept (or null), what is kept of the result
   *   (`computed-store.js` `open`)
   * @returns {Promise<{parts: Record<string, ArrayBufferView>, literals: Object}>}
   */
  computedRead(id, element, { code = null, signal = null, columns = null, rows = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'computedRead', id, element, { code, columns, rows });
  }

  /**
   * Whether the values of `code` of the computed result `id` (null: any)
   * are kept for this dataset, asked with no claim: nothing is held, locked
   * or written (a price asks it of a result the state does not show). Each
   * element with the digest of its values. Null where they are not kept,
   * undefined while the browser's storage gives no answer: nobody knows then
   * (`utils/storage-wait.js`).
   *
   * @param {string} id
   * @param {string|null} [code]
   * @param {{pressed?: boolean}} [options] - `pressed`: for what a person pressed and what ends without an answer
   * @returns {Promise<{id: string, code: string, method: string, elements: Array<{slot: string, key: string, modality: string|null, digest: string}>}|null|undefined>}
   */
  computedRecord(id, code = null, { pressed = false } = {}) {
    this._requireOpen();
    return this._call('computedRecord', id, code, { pressed });
  }

  /**
   * Say which computed results of the open dataset a holder refers to from
   * now on (`computed-store.js` `refer`): this tab (`kind: 'tab'`, every
   * result a step of its open history names, so undo and redo find their
   * values while the dataset is open), or a saved state (`kind: 'history'`
   * with its `id`). What the holder referred to before and nothing refers
   * to any more is removed, unless a tab holds it. A tab's holder goes with
   * its tab (it names the lock the page holds for its life). `scopes`: the
   * scopes those results are computed on (their digests): the cells of a
   * scope a holder names are kept while it does, so a result that is not
   * made yet can still be made after a reload.
   *
   * @param {{kind: 'tab'}|{kind: 'history', id: string}} holder
   * @param {Iterable<string>} ids - Result ids
   * @param {Iterable<string>} [scopes] - Scope digests
   * @returns {Promise<number>} How many results it let go
   */
  async computedRefer(holder, ids, scopes = []) {
    this._requireOpen();
    if (holder?.kind === 'tab') {
      await holdTab(THIS_TAB);
      return this._call('computedRefer', { id: `tab:${THIS_TAB}`, kind: 'tab', lock: tabLock(THIS_TAB) }, [...ids], [...scopes]);
    }
    return this._call('computedRefer', { id: holder.id, kind: 'history', lock: null }, [...ids], [...scopes]);
  }

  /**
   * The work that named each of `digests` (`defineScope`, once each) has
   * ended, with a result or without (`compute-reads.js` `releaseScopes`).
   *
   * @param {Iterable<string>} digests
   * @returns {Promise<void>}
   */
  releaseScopes(digests) {
    this._requireOpen();
    return this._call('releaseScopes', [...digests]);
  }

  /**
   * Name the cells a computation runs on (`anndata/reader/compute-reads.js`
   * `defineScope`): the digest every read below and every result of the
   * scope names it by, null for every cell.
   *
   * @param {Uint32Array|null} cells - Original positions, ascending; null: every cell
   * @returns {Promise<{digest: string|null, n: number}>}
   */
  defineScope(cells) {
    this._requireOpen();
    return this._call('defineScope', cells);
  }

  /**
   * The cells of a scope (`compute-reads.js` `scopeCells`): ascending
   * original positions, this thread's own; null when neither this opening
   * nor the dataset's computed store knows them.
   *
   * @param {string} digest
   * @returns {Promise<Uint32Array|null>}
   */
  scopeCells(digest) {
    this._requireOpen();
    return this._call('scopeCells', digest);
  }

  /**
   * Fill an array a computation holds with the rows of a dense `obsm`
   * array at a scope's cells (`compute-reads.js` `fillObsmRows`). The
   * handoff's port is transferred.
   *
   * @param {string} key
   * @param {{scope?: string|null, columns?: [number, number]|null, target: Object, owner?: string|null, signal?: AbortSignal|null}} options
   * @returns {Promise<{rows: number, width: number, nonFinite: Uint32Array}>}
   */
  fillObsmRows(key, { signal = null, ...options }) {
    this._requireOpen();
    return this._callWith({ signal, transfer: specTransfer(options, false) }, 'fillObsmRows', key, options);
  }

  /**
   * Fill an array a computation holds with an obs column at a scope's
   * cells (`compute-reads.js` `fillObsValues`): a categorical's codes, or
   * its numbers.
   *
   * @param {string} key - As the dataset presents it
   * @param {{scope?: string|null, as: 'codes'|'values', target: Object, owner?: string|null, signal?: AbortSignal|null}} options
   * @returns {Promise<{rows: number, missing: number, categories?: string[]}>}
   */
  fillObsValues(key, { signal = null, ...options }) {
    this._requireOpen();
    return this._callWith({ signal, transfer: specTransfer(options, false) }, 'fillObsValues', key, options);
  }

  /**
   * Fill an array a computation holds with a boolean var column of a gene
   * axis, one `u8` a gene (`compute-reads.js` `fillVarFlags`).
   *
   * @param {string} key
   * @param {{modality?: string|null, axis?: 'var'|'raw', target: Object, owner?: string|null, signal?: AbortSignal|null}} options
   * @returns {Promise<{genes: number, trues: number}>}
   */
  fillVarFlags(key, { signal = null, ...options }) {
    this._requireOpen();
    return this._callWith({ signal, transfer: specTransfer(options, false) }, 'fillVarFlags', key, options);
  }

  /**
   * Fill an array a computation holds with a dense varm array of a gene
   * axis, whole: a row a gene (`compute-reads.js` `fillVarmRows`).
   *
   * @param {string} key
   * @param {{modality?: string|null, axis?: 'var'|'raw', target: Object, owner?: string|null, signal?: AbortSignal|null}} options
   * @returns {Promise<{rows: number, columns: number}>}
   */
  fillVarmRows(key, { signal = null, ...options }) {
    this._requireOpen();
    return this._callWith({ signal, transfer: specTransfer(options, false) }, 'fillVarmRows', key, options);
  }

  /**
   * How many genes a boolean var column of a gene axis marks
   * (`compute-reads.js` `varFlagCount`).
   *
   * @param {string} key
   * @param {{modality?: string|null, axis?: 'var'|'raw', signal?: AbortSignal|null}} [options]
   * @returns {Promise<number>}
   */
  varFlagCount(key, { signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'varFlagCount', key, options);
  }

  /**
   * Fill an array a computation holds with the gene families of each gene
   * of an axis, by its name (`compute-reads.js` `fillGeneFamilies`).
   *
   * @param {{modality?: string|null, axis?: 'var'|'raw', names?: string|null, patterns: Array<{family: string, source: string, flags: string}>,
   *   target: Object, owner?: string|null, signal?: AbortSignal|null}} options
   * @returns {Promise<{genes: number, matched: number[]}>}
   */
  fillGeneFamilies({ signal = null, ...options }) {
    this._requireOpen();
    return this._callWith({ signal, transfer: specTransfer(options, false) }, 'fillGeneFamilies', options);
  }

  /**
   * The cells a modality measured, ascending original positions; null when
   * it measured every cell (`compute-reads.js` `modalityCells`).
   *
   * @param {string} name
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Uint32Array|null>}
   */
  modalityCells(name, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'modalityCells', name);
  }

  /**
   * The code of the barcode in the name of every cell of the dataset, open
   * or not, by original position (`compute-reads.js` `cellBarcodes`).
   *
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Uint32Array>}
   */
  cellBarcodes({ signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'cellBarcodes');
  }

  /**
   * The keys the open file stores in one group, of a modality's own in a
   * dataset of several (`compute-reads.js` `storedKeys`).
   *
   * @param {string} slot
   * @param {{modality?: string|null, signal?: AbortSignal|null}} [options]
   * @returns {Promise<string[]>}
   */
  storedKeys(slot, { signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'storedKeys', slot, options);
  }

  /**
   * What a computation's reads of the file's elements fetch from its store,
   * in bytes, and what a share's read of each reads (`compute-reads.js`
   * `storedReadBytes`).
   *
   * @param {ReadonlyArray<{slot: string, key: string}>} refs
   * @param {{scope?: string|null, cells?: Uint32Array|null, signal?: AbortSignal|null}} [options]
   * @returns {Promise<{bytes: number, cells: number, keptReads: import('./anndata/reader/fill-held.js').KeptRead[]}>}
   */
  storedReadBytes(refs, { signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'storedReadBytes', refs.map(({ slot, key }) => ({ slot, key })), options);
  }

  /**
   * Measure the round trip to the dataset's host while the page rests, where
   * the next pass is priced at it (`reader/matrix-pass.js` `measureLinkAtRest`).
   *
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<boolean>} Whether a price said before is worth asking again
   */
  measureLinkAtRest({ signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'measureLinkAtRest');
  }

  /**
   * Entries a computation's graph read keeps asked for ahead, as the reader
   * judges its link now (`compute-reads.js` `graphReadAhead`): asked once by
   * a run's plan, which hands it to `graphShape` and `fillGraph`.
   *
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<number>}
   */
  graphReadAhead({ signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'graphReadAhead');
  }

  /**
   * What an `obsp` graph among a scope's cells takes to hold, before it is
   * filled (`compute-reads.js` `graphShape`), read `readAhead` entries ahead.
   *
   * @param {string} key
   * @param {{scope?: string|null, signal?: AbortSignal|null, directed?: boolean, readAhead: number}} options
   * @returns {Promise<{n: number, nnzBound: number, exact: boolean, float32: boolean, checkBytes: number, askedBytes: number}>}
   */
  graphShape(key, { signal = null, ...options }) {
    this._requireOpen();
    return this._callWith({ signal }, 'graphShape', key, options);
  }

  /**
   * Fill the arrays a computation holds with an `obsp` graph among a
   * scope's cells, in rows (`compute-reads.js` `fillGraph`). Each handoff's
   * port is transferred.
   *
   * @param {string} key
   * @param {{scope?: string|null, targets: {indptr: Object, indices: Object, data: Object, diagonal?: Object},
   *   owner?: string|null, signal?: AbortSignal|null, directed?: boolean, readAhead: number}} options - `readAhead`: as its
   *   plan sized it (`graphShape`)
   * @returns {Promise<{nnz: number, diagonal: number, maxWeight: number}>}
   */
  fillGraph(key, { signal = null, ...options }) {
    this._requireOpen();
    return this._callWith({ signal, transfer: specTransfer(options, false) }, 'fillGraph', key, options);
  }

  /**
   * What a run of a pass over the matrix `element` is planned and priced
   * by (`reader/matrix-pass.js` `matrixPassFacts`): metadata and what the
   * reader holds, never a matrix read.
   *
   * @param {string} element - `X`, `raw/X`, `layers/<name>`, `mod/<m>/…`
   * @param {{scope?: string|null, genes?: ArrayLike<number>|null, signal?: AbortSignal|null, owner?: string|null}} [options]
   * @returns {Promise<Object>}
   */
  matrixPassFacts(element, { signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'matrixPassFacts', element, options);
  }

  /**
   * The entries of each major of a pass, which its cut is made from
   * (`reader/matrix-pass.js` `matrixPassMajors`).
   *
   * @param {string} element
   * @param {{scope?: string|null, genes?: ArrayLike<number>|null, signal?: AbortSignal|null, owner?: string|null}} [options]
   * @returns {Promise<{orientation: 'cells'|'genes', rows: number, genes: number, majorEntries: Float64Array, exact: boolean, permuted: boolean, storeKey: string}>}
   */
  matrixPassMajors(element, { signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'matrixPassMajors', element, options);
  }

  /**
   * Fill an array a computation holds with the scope row of each pass row
   * (`reader/matrix-pass.js` `fillPassOrder`). The handoff's port is
   * transferred.
   *
   * @param {string} element
   * @param {{scope?: string|null, target: Object, owner?: string|null, signal?: AbortSignal|null}} options
   * @returns {Promise<{rows: number, permuted: boolean}>}
   */
  fillPassOrder(element, { signal = null, ...options }) {
    this._requireOpen();
    return this._callWith({ signal, transfer: specTransfer(options, false) }, 'fillPassOrder', element, options);
  }

  /**
   * Fill a run's stream with the matrix `element`, block by block
   * (`reader/matrix-pass.js` `streamMatrix`): `target` is what the run
   * hands the stream's fill (`app/worker-pool/kernel-run.js`
   * `StreamTarget`). Its wire goes to the reader, and each piece the reader
   * posts is passed to the gang (`target.deliver`). The gang's release
   * (`target.free`, set here), the blocks that landed (`target.landed`) and
   * how many the run keeps (`target.kept`) are posted on to the reader.
   * `signal` stops the fill.
   *
   * @param {string} element
   * @param {{scope?: string|null, genes?: ArrayLike<number>|null, plan: Object, traversals: number, storeKey?: string,
   *   hold?: {name: string, bytes: number}|null, target: {wire: Object, free?: Function, landed?: Function, kept?: Function, deliver?: Function}, owner?: string|null,
   *   signal?: AbortSignal|null}} options
   * @returns {Promise<import('../numerics/engine/handoff.js').StreamFill>}
   */
  streamMatrix(element, { signal = null, target, ...options }) {
    this._requireOpen();
    const { wire } = target;
    if (typeof target.deliver !== 'function') throw new ContractError('run-stream-deliver', `Stream '${wire.name}': the run passes each piece to its gang (deliver).`);
    target.free = upTo => {
      this._call('streamFree', wire.id, upTo).catch(() => {});
    };
    target.landed = upTo => {
      this._call('streamLanded', wire.id, upTo).catch(() => {});
    };
    target.kept = blocks => {
      this._call('streamKept', wire.id, blocks).catch(() => {});
    };
    const onPartial = ({ event: _event, id: _id, ...piece }) => {
      target.deliver(piece, ArrayBuffer.isView(piece.values) ? [piece.values.buffer] : []);
    };
    return this._callWith({ signal, onPartial }, 'streamMatrix', element, { ...options, target: wire });
  }

  /** Hold a pass a run held (`reader/held-passes.js`) in `bytes` at most from now on, or let it go (0); a reader that is closed holds none. */
  heldPassWithin(name, bytes) {
    if (this._closed || this._worker === null) return Promise.resolve();
    return this._call('heldPassWithin', name, bytes);
  }

  /**
   * An `uns` record with its arrays (`compute-reads.js` `readUns`); null
   * when the dataset has none there.
   *
   * @param {string|string[]} path - The keys from `uns` down
   * @param {{modality?: string|null, signal?: AbortSignal|null}} [options]
   * @returns {Promise<unknown>}
   */
  readUns(path, { signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'readUns', path, options);
  }

  /**
   * The graphs of groups `uns` holds, stored and computed, each by its key,
   * from their metadata (`compute-reads.js` `listAbstractions`).
   *
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Array<{key: string, modality: string|null, groups: string|null, n: number|null, tree: boolean|null,
   *   pos: boolean|null, transitions: boolean|null, computed: boolean, made: boolean, problem: string|null}>>}
   */
  listAbstractions({ signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'listAbstractions');
  }

  /**
   * One graph of groups of `uns`, read whole as edges, with the categories
   * of its column now and why it is not drawn (`compute-reads.js`
   * `readPaga`); null when `uns` holds nothing at `key`. `grouping`: the
   * categories of a field of the person's own that groups it.
   *
   * @param {string} key
   * @param {{modality?: string|null, sizes?: string|null, grouping?: ReadonlyArray<string>|null, signal?: AbortSignal|null}} [options]
   * @returns {Promise<Object|null>}
   */
  readPaga(key, { signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'readPaga', key, options);
  }

  /**
   * The root a file stores for a pseudotime (scanpy's `uns['iroot']`) as a
   * cell: its row, its original position and its name (`compute-reads.js`
   * `storedRoot`); null when there is none.
   *
   * @param {{key?: string, modality?: string|null, signal?: AbortSignal|null}} [options]
   * @returns {Promise<{key: string, row: number, position: number, name: string}|{key: string, problem: string}|null>}
   */
  storedRoot({ signal = null, ...options } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'storedRoot', options);
  }

  /**
   * Whether an element the file stores is the shape a structure of a result
   * is (`compute-reads.js` `storedElementFits`).
   *
   * @param {{slot: string, key: string, modality?: string|null}} ref
   * @param {{form: string, encoding: string, lands?: string|null, follows?: string|null}} structure
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{fits: boolean, why: string|null}>}
   */
  storedElementFits(ref, structure, { signal = null } = {}) {
    this._requireOpen();
    return this._callWith({ signal }, 'storedElementFits', ref, structure);
  }

  /**
   * Name who has a computed result made when a read finds its values not
   * in this browser (`kept/not-made.js`): a call the reader refuses with
   * that code awaits `handler({id, slot, key}, {signal})` and is sent once
   * more, so no caller of the reader knows a result can be missing. The
   * handler makes the result and mounts again (`mount`); it is asked once
   * a refused call, so several calls refused for one result ask at once.
   * Null: such a refusal reaches its caller.
   *
   * @param {((missing: {id: string, slot: string|null, key: string|null}, options: {signal: AbortSignal|null}) => Promise<void>)|null} handler
   */
  setNotMadeHandler(handler) {
    if (handler !== null && typeof handler !== 'function') throw new ContractError('reader-unmade-handler', 'The handler of a result that is not made is a function, or null.');
    this._notMadeHandler = handler;
  }

  /**
   * Name who is told of each computed result that waited for the browser's
   * storage, once it no longer does (`kept/computed-store.js` `keep`).
   *
   * @param {((result: {id: string, code: string, path: string|null, noRoom: boolean, waits: boolean, againMs: number}) => void)|null} handler
   */
  setSettledHandler(handler) {
    this._settledHandler = handler;
  }

  /**
   * Name who is told that the browser's storage answers, after computed
   * results were looked for while it did not: one a mount found not made may
   * be there (`kept/computed-store.js`).
   *
   * @param {(() => void)|null} handler
   */
  setAnsweredHandler(handler) {
    this._answeredHandler = handler;
  }

  /**
   * Present exactly the computed elements `requests` name beside the
   * dataset's own (`anndata/reader/mounted.js` `mount`): the whole set, of
   * which the reader applies the difference. From then on every call of
   * this reader reads a mounted element as a stored one.
   *
   * @param {Array<{id: string, scope?: {digest: string|null, cells?: Uint32Array|null}|null,
   *   elements: Array<{slot: string, key: string, modality?: string|null, about: Object}>}>} requests
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Object>} The `MountSnapshot`
   */
  async mount(requests, { signal = null } = {}) {
    this._requireOpen();
    const snapshot = await this._callWith({ signal }, 'mount', requests);
    this._mountRequests = requests;
    this._adoptMount(snapshot);
    return snapshot;
  }

  /**
   * The results this reader presents, by id, as last asked of it (`mount`):
   * kept through a reading of other cells of the same bytes, none once it
   * opened other bytes (`_adoptSnapshot`).
   * @returns {string[]}
   */
  get mountedIds() {
    return this._mountRequests.map(request => request.id);
  }

  /** The mount as it is (`AnnDataReader.mounted`): what an opening read again with other cells presents. */
  mounted() {
    this._requireOpen();
    return this._call('mounted');
  }

  /**
   * What a mount changed, here: the obs keys, what this reader mirrors of
   * the elements that changed, and which kept results the worker holds.
   * @private
   */
  _adoptMount(snapshot) {
    if (this._snapshot !== null) {
      this._snapshot = Object.freeze({ ...this._snapshot, obsKeys: Object.freeze([...snapshot.obsKeys]), notes: [...snapshot.notes] });
      const changed = [...snapshot.added, ...snapshot.removed, ...snapshot.replaced].filter(ref => ref.slot === 'obsm').map(ref => ref.key);
      this._adoptObsmFields(snapshot.obsmFields, new Set(changed));
    }
    for (const { slot, key } of [...snapshot.added, ...snapshot.removed, ...snapshot.replaced]) {
      if (slot === 'obs') {
        this._obsFields.delete(key);
        this._obsInfo.delete(key);
      } else if (slot === 'var') {
        this._varNames.clear();
      }
    }
    // A mounted result is held by the worker, and one that left the mount is let go: the page says
    // this tab uses the first and no longer the second.
    for (const result of snapshot.results) if (result.made) this._noteComputedHeld(result);
    const mounted = new Set(snapshot.results.filter(result => result.made).map(result => result.path));
    for (const path of [...this._computedHeld.keys()]) {
      if (mounted.has(path)) continue;
      this._computedHeld.get(path)();
      this._computedHeld.delete(path);
    }
  }

  _clearMirrors() {
    this._obsFields.clear();
    this._obsInfo.clear();
    this._varNames.clear();
  }

  clearCache() {
    this._clearMirrors();
    if (!this._closed && this._worker !== null) {
      this._call('clearCache').catch(() => {});
    }
  }

  /**
   * The closer of the worker's channel to the page's byte range cache, now
   * the caller's (`endWorker`: it closes once the worker has left), or null.
   * @private
   */
  _takeRangeCacheClose() {
    const close = this._closeRangeCache;
    this._closeRangeCache = null;
    return close ?? null;
  }

  close() {
    if (this._closed) return;
    this._closed = true;
    const closeRange = this._takeRangeCacheClose();
    this._releaseMemoryChannel();
    this._clearMirrors();
    this._snapshot = null;
    const worker = this._worker;
    this._endStartWait?.();
    this._worker = null;
    this._source = null;
    this._reopening = null;
    this._forgetComputedHeld();
    this._forgetStoresRead();
    for (const forget of this._downloadsRead.splice(0)) forget();
    // Closed before it started a worker: the open a spare was started for
    // was abandoned, so the spare goes too. A reference never adopts the
    // spare: the page's next opening still wants it.
    if (worker === null && !this._reference) releaseSpareAnnDataReaderWorker();
    if (this._onPageHide !== null) {
      window.removeEventListener('pagehide', this._onPageHide);
      this._onPageHide = null;
    }
    if (this._onHidden !== null) {
      document.removeEventListener('visibilitychange', this._onHidden);
      this._onHidden = null;
    }
    const reason = cancelled('closed', 'The AnnData file was closed.');
    this._failAll(reason);
    this._takeReads()?.end(reason);
    this._stopAccessRevokes?.();
    this._stopAccessRevokes = null;
    if (worker !== null) endWorker(worker, closeRange, this._workerSpoke);
    else closeRange?.();
    // A pass the worker did not finish leaves its directory: removed once
    // the stopped worker has let it go.
    for (const directory of this._unfinishedStores) void removeTranscodedStore(directory);
    this._unfinishedStores.clear();
    for (const held of this._listingHolds) void held.then(release => release());
    this._listingHolds.clear();
  }
}
