/**
 * Exact remote Cellucid server data source.
 *
 * A connection is adopted only after the health response, server information
 * and dataset catalog have all satisfied the current contract. Remote failures
 * are terminal; this source never retries, fabricates dataset metadata, or
 * rewrites caller-supplied URLs. Its requests go through the one transport
 * (`fetchAnswer`: the host's budget, a stall ends a request, a request
 * without an answer is said as one).
 *
 * A Cellucid server (`cellucid serve`, `serve_anndata()`) serves one dataset
 * file or folder in any input format (`data/input-formats.js`) and declares
 * it in its catalog
 * entry (`anndata`, see `served-anndata.js`); the browser's AnnData reader
 * reads it in place under the server's dataset id and name, and
 * `getAnnDataSource()` exposes it.
 */

import { INPUT_FORMATS, isInputFormatId } from './input-formats.js';
import { VIEWER_HOST_RUNTIMES } from './viewer-protocol.js';
import {
  DataSourceError,
  DataSourceErrorCode,
  explainedFailure,
  fetchAnswer,
  readBoundedJson
} from './data-source.js';
import {
  loadMetadataBatchAtomically,
} from './metadata-load-contract.js';
import {
  describeServedAnnData,
  openServedAnnData,
  requireServedAnnData,
  servedReaderSource,
  servedStoreKey
} from './served-anndata.js';
import { requireKeys } from '../utils/exact-record.js';
import { abortReason, isCancellation, cancel, cancelled, throwIfAborted, requireSignal } from '../utils/abort.js';

/**
 * @typedef {import('./data-source.js').DatasetMetadata} DatasetMetadata
 */

function requireExactText(value, label, { allowWhitespace = false } = {}) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    (!allowWhitespace && /\s/.test(value))
  ) {
    throw new TypeError(`${label} must be exact non-empty text`);
  }
  return value;
}

function requireCountOrNull(value, label) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
    throw new TypeError(`${label} must be a non-negative safe integer or null`);
  }
  return value;
}

function requirePort(value, label) {
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new TypeError(`${label} must be an integer from 1 through 65535`);
  }
  return value;
}

function requireCanonicalPathSegments(pathname, label) {
  const segments = pathname.split('/').slice(1);
  if (segments.at(-1) === '') segments.pop();
  for (const segment of segments) {
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new TypeError(`${label} contains invalid percent encoding`);
    }
    if (
      segment.length === 0 ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('%') ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      /[\u0000-\u001f\u007f]/.test(decoded) ||
      encodeURIComponent(decoded) !== segment
    ) {
      throw new TypeError(`${label} contains a noncanonical path segment`);
    }
  }
}

/**
 * A connection's configuration: its server address. A connection has no
 * deadline of its own: a server busy with a large dataset answers late, not
 * never, so it is waited for until it answers, fails, or the person stops it
 * (`disconnect`, a newer connection, startup's own silence bound).
 */
function requireConnectionConfig(config) {
  requireKeys(config, ['url'], [], 'Remote connection configuration');
  return Object.freeze({ url: validateRemoteServerUrl(config.url) });
}

export function validateRemoteServerUrl(value) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value !== value.trim() ||
    /[\u0000-\u0020\u007f]/.test(value) ||
    value.endsWith('/')
  ) {
    throw new TypeError(
      'Remote server URL must be one exact HTTP(S) base URL without whitespace or a trailing slash'
    );
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new TypeError('Remote server URL must be an absolute HTTP(S) URL');
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new TypeError(
      'Remote server URL must use HTTP(S) without credentials, query, or fragment'
    );
  }

  const canonical = `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  if (canonical !== value) {
    throw new TypeError('Remote server URL must use one canonical spelling');
  }
  requireCanonicalPathSegments(parsed.pathname, 'Remote server URL');

  if (
    typeof globalThis.window?.location?.protocol === 'string' &&
    globalThis.window.location.protocol === 'https:' &&
    parsed.protocol !== 'https:'
  ) {
    throw new TypeError(
      'An HTTPS Cellucid page requires an explicit HTTPS remote server URL'
    );
  }
  return value;
}

function requireRemoteHealthPayload(payload) {
  requireKeys(
    payload,
    ['status', 'type', 'version', 'format', 'n_cells', 'n_genes'],
    [],
    'Remote health response'
  );
  if (payload.status !== 'ok') {
    throw new TypeError('Remote health response status must be exactly ok');
  }
  if (payload.type !== 'anndata') {
    throw new TypeError('Remote health response type must be exactly anndata');
  }
  if (!isInputFormatId(payload.format)) {
    throw new TypeError('Remote health format must be an input format id this viewer reads (' +
      `${INPUT_FORMATS.map(format => format.id).join(', ')})`);
  }
  // Null when the server cannot know without reading the data (an R
  // object, a MatrixMarket or Loom file): the browser learns them on open.
  requireCountOrNull(payload.n_cells, 'Remote health n_cells');
  requireCountOrNull(payload.n_genes, 'Remote health n_genes');
  requireExactText(payload.version, 'Remote health version');
  return Object.freeze({ ...payload });
}

function requireRemoteServerInfo(payload, health) {
  requireKeys(
    payload,
    ['version', 'type', 'format', 'host', 'port', 'n_cells', 'n_genes', 'runtime'],
    [],
    'Remote server info'
  );
  if (!Object.hasOwn(VIEWER_HOST_RUNTIMES, payload.runtime)) {
    throw new TypeError(
      `Remote server info runtime must be one of ${Object.keys(VIEWER_HOST_RUNTIMES).join(', ')}`
    );
  }
  if (payload.type !== 'anndata') {
    throw new TypeError('Remote server info type must be exactly anndata');
  }
  requireExactText(payload.version, 'Remote server version');
  if (payload.version !== health.version) {
    throw new TypeError(
      'Remote health and server info versions must match exactly'
    );
  }
  if (
    payload.format !== health.format ||
    payload.n_cells !== health.n_cells ||
    payload.n_genes !== health.n_genes
  ) {
    throw new TypeError(
      'Remote health and server info must describe the same dataset'
    );
  }
  requireExactText(payload.host, 'Remote server host');
  requirePort(payload.port, 'Remote server port');
  return Object.freeze({ ...payload });
}

/**
 * The server's catalog: exactly one dataset, the AnnData store it serves.
 */
function requireDatasetCatalogPayload(payload) {
  requireKeys(payload, ['datasets'], [], 'Remote dataset listing');
  if (!Array.isArray(payload.datasets) || payload.datasets.length !== 1) {
    throw new TypeError(
      'Remote dataset listing must declare exactly one dataset'
    );
  }
  const label = 'Remote dataset listing datasets[0]';
  const entry = requireKeys(
    payload.datasets[0],
    ['id', 'name', 'anndata'],
    [],
    label
  );
  return Object.freeze([Object.freeze({
    id: requireExactText(entry.id, `${label}.id`, { allowWhitespace: true }),
    name: requireExactText(entry.name, `${label}.name`, { allowWhitespace: true }),
    anndata: requireServedAnnData(entry.anndata, `${label}.anndata`),
  })]);
}

/**
 * Whether a Cellucid server answers at one base address: its health endpoint
 * replies with a valid health document. The address bar asks this of a web
 * address that names no file, so a server and a dataset folder on a web host
 * are told apart by what answers, not by how the address looks. Any failure
 * (nothing there, not a server) is a plain no. There is no deadline: a busy
 * server answers late, not never, and is not mistaken for a folder because
 * it was slow; the probe waits under its opening, whose Cancel stops it and
 * whose progress says how long nothing has answered.
 *
 * @param {string} url - A base URL `validateRemoteServerUrl` accepts
 * @param {{signal: AbortSignal}} options - The opening's signal
 * @returns {Promise<boolean>}
 */
export async function probeRemoteServer(url, { signal }) {
  validateRemoteServerUrl(url);
  requireSignal(signal, 'A server probe\'s signal (its opening\'s)');
  try {
    requireRemoteHealthPayload(
      await requestJson(`${url}/_cellucid/health`, signal, 'Remote health')
    );
    return true;
  } catch (error) {
    throwIfAborted(signal);
    if (isCancellation(error)) throw error;
    return false;
  }
}

/**
 * A server's health, or the refusal that says the address answers but is no
 * Cellucid server: its health endpoint is not there (a 4xx other than a
 * refusal of access), or it answers in another media type than JSON (a web
 * page, a file listing). A static web host serving a folder answers so; the refusal says
 * how to open such a folder instead of calling it unreachable.
 */
async function requestHealth(url, signal) {
  try {
    return await requestJson(`${url}/_cellucid/health`, signal, 'Remote health');
  } catch (error) {
    const status = error?.details?.status;
    const notAServer = error instanceof DataSourceError && (
      (Number.isInteger(status) && status >= 400 && status < 500 && status !== 401 && status !== 403) ||
      (error.code === DataSourceErrorCode.INVALID_FORMAT && Object.hasOwn(error.details ?? {}, 'contentType'))
    );
    if (!notAServer) throw error;
    throw explainedFailure(
      `${url} answers, but it is not a Cellucid server: it has no Cellucid health endpoint (/_cellucid/health). ` +
      'To open a server, start it with cellucid serve (Python) or cellucid_serve() (R) and type the address it prints. ' +
      'To open a folder of datasets on a web host, type the address of its datasets.json (the folder must hold one), ' +
      'or of one dataset file.',
      DataSourceErrorCode.NOT_FOUND,
      'remote',
      { url, cause: error }
    );
  }
}

async function requestJson(url, signal, label) {
  let response;
  try {
    // Asked once (a server's failures are terminal; the person's Try again
    // asks again), through the one transport: within its host's budget,
    // never left hanging by a server that stopped answering (a stall), and
    // a request without an answer failed as one, with its host.
    response = await fetchAnswer(url, {
      signal,
      cache: 'no-store',
      redirect: 'error'
    });
  } catch (error) {
    if (signal.aborted || isCancellation(error)) throw error;
    const said = error instanceof Error ? error.message : String(error);
    throw new DataSourceError(
      error?.details?.phase === 'body' ? `${label} response body transfer failed: ${said}` : `${label} request failed: ${said}`,
      DataSourceErrorCode.NETWORK_ERROR,
      'remote',
      // The transport's own failure, so a caller can say who is at fault.
      { url, cause: error }
    );
  }
  if (response.status !== 200) {
    throw new DataSourceError(
      `${label} request failed with HTTP ${response.status}`,
      DataSourceErrorCode.NETWORK_ERROR,
      'remote',
      { url, status: response.status }
    );
  }
  if (response.headers.get('Content-Type') !== 'application/json') {
    throw new DataSourceError(
      `${label} response Content-Type must be exactly application/json`,
      DataSourceErrorCode.INVALID_FORMAT,
      'remote',
      { url, contentType: response.headers.get('Content-Type') }
    );
  }
  // The body has four distinguishable outcomes and they are not
  // interchangeable: the caller's own cancellation, a payload that exceeded the
  // metadata byte ceiling, a transfer that broke mid-body (the transport's,
  // said above), and genuinely malformed JSON. Reporting all four as "must
  // contain valid JSON" accuses the server of sending bad data when the user
  // cancelled, when the response was refused for its size, or when the
  // connection dropped — three lies a user cannot tell from the truth.
  //
  // The size refusal is not re-labeled here: `readBoundedBody()` owns the
  // ceiling and already publishes TOO_LARGE, so it arrives as a DataSourceError
  // and passes straight through. Naming it a second time here would report it
  // as a failed contract validation, which reaches the user as
  // "re-export it with cellucid prepare" — advice that reproduces the identical
  // file and meets the identical ceiling.
  try {
    return await readBoundedJson(response, { label, signal });
  } catch (error) {
    // A cancellation and the size refusal pass as they are.
    if (error instanceof SyntaxError && !signal.aborted) {
      throw new DataSourceError(
        `${label} response must contain valid JSON`,
        DataSourceErrorCode.INVALID_FORMAT,
        'remote',
        { url, cause: error.message }
      );
    }
    throw error;
  }
}

/**
 * What a failure asking a server is said as: a stop (a disconnect, a newer
 * connection, a cancelled opening) a cancellation, never a failure of the
 * server; a cancellation the transport met (a body stream it cancelled) a
 * cancellation too, since calling it a contract failure would blame the
 * server for a request never allowed to finish; a failure already said
 * (`DataSourceError`) as it is; anything else what the server answered
 * that breaks the contract.
 */
function serverFailure(error, signal, url) {
  if (signal.aborted) return abortReason(signal);
  if (isCancellation(error) || error instanceof DataSourceError) return error;
  return new DataSourceError(
    `Remote server contract validation failed: ${error instanceof Error ? error.message : String(error)}`,
    DataSourceErrorCode.VALIDATION_ERROR,
    'remote',
    { url }
  );
}

/** The datasets a server declares (`_cellucid/datasets`), checked. */
async function requestDatasetCatalog(serverUrl, signal) {
  const payload = await requestJson(
    `${serverUrl}/_cellucid/datasets`,
    signal,
    'Remote dataset listing'
  );
  return requireDatasetCatalogPayload(payload);
}

/**
 * What the reader opens for the dataset a Cellucid server serves
 * (`served-anndata.js` `servedReaderSource`), for a reader that is not the
 * connection's: a reference a computation maps onto
 * (`app/compute/reference.js`), named by a dataset of My datasets the
 * server served or by the server's address. The server is asked now, as a
 * connection asks it: its health (an address that answers but is no
 * Cellucid server is told how to open what it holds) and the dataset it
 * declares, read in place as it declares it, the page's own connection
 * untouched.
 *
 * @param {string} serverUrl - The server's base URL, as `validateRemoteServerUrl` takes it
 * @param {{signal: AbortSignal, datasetId?: string|null}} options - `datasetId`: the dataset it
 *   must serve (My datasets' id of it); null takes the one it serves
 * @returns {Promise<import('./anndata-reader-client.js').ReaderSource>}
 */
export async function readerSourceOfServer(serverUrl, { signal, datasetId = null }) {
  validateRemoteServerUrl(serverUrl);
  requireSignal(signal, 'A served dataset\'s signal (its opening\'s)');
  try {
    requireRemoteHealthPayload(await requestHealth(serverUrl, signal));
    const [dataset] = await requestDatasetCatalog(serverUrl, signal);
    if (datasetId !== null && dataset.id !== datasetId) {
      throw explainedFailure(
        `The Cellucid server at ${serverUrl} serves ${JSON.stringify(dataset.name)} now, not the dataset ` +
        `${JSON.stringify(datasetId)}: serve that dataset again, or name the one it serves.`,
        DataSourceErrorCode.NOT_FOUND,
        'remote',
        { url: serverUrl, datasetId }
      );
    }
    return servedReaderSource({ serverUrl, dataset, sourceType: 'remote' });
  } catch (error) {
    throw serverFailure(error, signal, serverUrl);
  }
}

/**
 * Data source for one explicit remote Cellucid server.
 */
export class RemoteDataSource {
  constructor() {
    /** @type {string|null} */
    this._serverUrl = null;
    /** @type {Object|null} */
    this._serverInfo = null;
    /** @type {Object|null} The adopted health response */
    this._health = null;
    this._connected = false;
    /**
     * The open AnnData store of a server that serves one (`anndata` in its
     * catalog entry), read in place by the browser's reader.
     * @type {{key: string, datasetId: string, source: Object, metadata: Object, release: () => void}|null}
     */
    this._annData = null;
    /** @type {string|null} Dataset whose base URL was handed out last */
    this.datasetId = null;
    /** @type {Map<string, Object>} Catalog entries by dataset id */
    this._datasetEntries = new Map();
    /**
     * The metadata of each dataset opened on this connection, with the
     * store it was read from (`servedStoreKey`): it stands only while the
     * server's listing, asked at each opening, names that store.
     * @type {Map<string, {key: string, metadata: DatasetMetadata}>}
     */
    this._datasetCache = new Map();
    /**
     * What the dataset list shows of each served store, by store
     * (`servedStoreKey`): the list is read more than once (startup, then the
     * data controls), and a store the server declares unchanged is described
     * once. Cleared with the connection and on refresh.
     * @type {Map<string, Promise<Object>>}
     */
    this._summaries = new Map();
    /** @type {Map<string, Object>} */
    this._metadataInFlight = new Map();
    this._connecting = false;
    this._operationId = 0;
    /** @type {AbortController|null} */
    this._pendingController = null;
    /**
     * Stops what belongs to the connection, not to one listing (the listing
     * an opening reads to name its store): a newer connection or a
     * disconnect ends it.
     * @type {AbortController|null}
     */
    this._connectionController = null;
    this._catalogRevision = 0;
    /** @type {AbortController|null} */
    this._catalogController = null;
    this.type = 'remote';
  }

  getType() {
    return this.type;
  }

  /**
   * Create an isolated connection candidate. Connection attempts never mutate
   * the currently registered transport owner.
   *
   * @returns {RemoteDataSource}
   */
  createConnectionCandidate() {
    return new RemoteDataSource();
  }

  async isAvailable() {
    return this._connected;
  }

  /**
   * Open a served AnnData store (once per connection and store) and return
   * the metadata the reader reads from it.
   *
   * @private
   */
  async _openAnnDataMetadata(serverUrl, dataset) {
    const key = servedStoreKey(serverUrl, dataset);
    if (this._annData?.key === key) return this._annData.metadata;
    const operationId = this._operationId;
    const opened = await openServedAnnData({
      serverUrl,
      dataset,
      sourceType: this.type
    });
    if (
      !this._connected ||
      this._operationId !== operationId ||
      this._serverUrl !== serverUrl
    ) {
      opened.release();
      throw cancelled('superseded', 'Remote connection changed before the AnnData store was adopted.');
    }
    this._releaseAnnData();
    this._annData = { key, datasetId: dataset.id, ...opened };
    return opened.metadata;
  }

  /**
   * One served store as the dataset list shows it, described once per store.
   * A failed description is forgotten, so listing again retries it.
   * @private
   */
  _describeStore(serverUrl, dataset, signal) {
    const key = servedStoreKey(serverUrl, dataset);
    let summary = this._summaries.get(key);
    if (summary === undefined) {
      summary = describeServedAnnData({ serverUrl, dataset, sourceType: this.type, signal });
      this._summaries.set(key, summary);
      summary.catch(() => {
        if (this._summaries.get(key) === summary) this._summaries.delete(key);
      });
    }
    return summary;
  }

  _releaseAnnData() {
    const previous = this._annData;
    this._annData = null;
    if (this.datasetId === previous?.datasetId) this.datasetId = null;
    previous?.release();
  }

  _beginCatalogGeneration(reason) {
    const previousController = this._catalogController;
    const controller = new AbortController();
    this._catalogController = controller;
    const revision = ++this._catalogRevision;
    cancel(previousController, 'superseded', reason);
    return { controller, revision };
  }

  _endCatalogGeneration(reason) {
    const previousController = this._catalogController;
    this._catalogController = null;
    this._catalogRevision += 1;
    this._metadataInFlight = new Map();
    cancel(previousController, 'closed', reason);
  }

  /**
   * Establish one exact remote connection.
   *
   * @param {{url: string}} config
   * @returns {Promise<Object>}
   */
  async connect(config) {
    const exactConfig = requireConnectionConfig(config);
    if (this._connecting) {
      throw new DataSourceError(
        'A remote connection attempt is already in progress',
        DataSourceErrorCode.NETWORK_ERROR,
        this.type
      );
    }

    this._connecting = true;
    const operationId = ++this._operationId;
    const controller = new AbortController();
    this._pendingController = controller;
    let adopted = false;

    try {
      const healthPayload = await requestHealth(exactConfig.url, controller.signal);
      const health = requireRemoteHealthPayload(healthPayload);

      const infoPayload = await requestJson(
        `${exactConfig.url}/_cellucid/info`,
        controller.signal,
        'Remote server info'
      );
      const serverInfo = requireRemoteServerInfo(infoPayload, health);
      const catalog = await requestDatasetCatalog(
        exactConfig.url,
        controller.signal
      );

      if (operationId !== this._operationId || controller.signal.aborted) {
        throw cancelled('superseded', 'Remote connection was canceled before adoption.');
      }

      this._releaseAnnData();
      this._serverUrl = exactConfig.url;
      this._serverInfo = serverInfo;
      this._health = health;
      this._datasetEntries = new Map(catalog.map(dataset => [dataset.id, dataset]));
      this._datasetCache = new Map();
      this._summaries = new Map();
      this._connected = true;
      cancel(this._connectionController, 'superseded', 'A newer remote connection replaced this one.');
      this._connectionController = new AbortController();
      this._beginCatalogGeneration(
        'Remote catalog was replaced by a new connection'
      );
      adopted = true;
      return serverInfo;
    } catch (error) {
      throw serverFailure(error, controller.signal, exactConfig.url);
    } finally {
      // A failed connection stops every request it started that is still
      // under way (the store descriptions it asked for at once): nothing
      // waits for them any more.
      if (!adopted) cancel(controller, 'superseded', 'The remote connection failed: nothing waits for its other requests.');
      if (this._pendingController === controller) {
        this._pendingController = null;
      }
      this._connecting = false;
    }
  }

  disconnect() {
    this._operationId += 1;
    if (this._pendingController) {
      cancel(this._pendingController, 'closed', 'The remote connection was closed by disconnect.');
    }
    cancel(this._connectionController, 'closed', 'The remote connection was closed by disconnect.');
    this._connectionController = null;
    this._connected = false;
    this._releaseAnnData();
    this._serverUrl = null;
    this._serverInfo = null;
    this._health = null;
    this._datasetEntries = new Map();
    this._datasetCache = new Map();
    this._summaries = new Map();
    this._endCatalogGeneration(
      'Remote catalog was retired by disconnect'
    );
  }

  isConnected() {
    return this._connected;
  }

  getConnectionInfo() {
    return Object.freeze({
      url: this._serverUrl,
      serverInfo: this._serverInfo,
      status: this._connected ? 'connected' : 'disconnected'
    });
  }

  async listDatasets() {
    if (!this._connected || !this._serverUrl) {
      throw new DataSourceError(
        'Remote dataset listing requires an active connection',
        DataSourceErrorCode.NETWORK_ERROR,
        this.type
      );
    }

    const operationId = this._operationId;
    const serverUrl = this._serverUrl;
    const catalogOwner = this._beginCatalogGeneration(
      'Remote catalog listing was superseded'
    );
    const catalog = await requestDatasetCatalog(
      serverUrl,
      catalogOwner.controller.signal
    );
    // The listing describes each store; it does not open one. Opening
    // belongs to the dataset load (`getMetadata`), which a newer choice
    // replaces.
    const summaries = await loadMetadataBatchAtomically(
      catalog,
      catalogOwner.controller.signal,
      (dataset, signal) => this._describeStore(serverUrl, dataset, signal),
      'Remote catalog metadata loading'
    );

    if (
      !this._connected ||
      this._operationId !== operationId ||
      this._serverUrl !== serverUrl ||
      this._catalogRevision !== catalogOwner.revision ||
      this._catalogController !== catalogOwner.controller ||
      catalogOwner.controller.signal.aborted
    ) {
      throw cancelled('superseded', 'Remote connection changed before dataset listing adoption.');
    }
    this._beginCatalogGeneration(
      'Remote catalog metadata was adopted'
    );
    this._datasetEntries = new Map(catalog.map(dataset => [dataset.id, dataset]));
    this._datasetCache = new Map();
    return summaries;
  }

  _requireDatasetId(datasetId) {
    return requireExactText(
      datasetId,
      'Remote dataset id',
      { allowWhitespace: true }
    );
  }

  /**
   * One dataset as the server's listing names it now (one request, past
   * the HTTP cache), adopted as the connection's entry for it.
   * @private
   */
  async _declaredNow(id) {
    const operationId = this._operationId;
    const serverUrl = this._serverUrl;
    // Under the connection, not the listing: a newer listing does not stop
    // an opening, a disconnect does.
    const connection = this._connectionController;
    if (connection === null) throw cancelled('closed', 'The remote connection was closed before metadata loading.');
    const catalog = await requestDatasetCatalog(serverUrl, connection.signal);
    if (!this._connected || this._operationId !== operationId || this._serverUrl !== serverUrl) {
      throw cancelled('superseded', 'Remote connection changed before metadata loading.');
    }
    const dataset = catalog.find(entry => entry.id === id);
    if (dataset === undefined) {
      throw new DataSourceError(
        `Remote dataset ${JSON.stringify(id)} is not declared by the current listing`,
        DataSourceErrorCode.NOT_FOUND,
        this.type,
        { datasetId: id }
      );
    }
    this._datasetEntries.set(id, dataset);
    return dataset;
  }

  _requireDeclaredDataset(datasetId) {
    const id = this._requireDatasetId(datasetId);
    if (!this._datasetEntries.has(id)) {
      throw new DataSourceError(
        `Remote dataset ${JSON.stringify(id)} is not declared by the current listing`,
        DataSourceErrorCode.NOT_FOUND,
        this.type,
        { datasetId: id }
      );
    }
    return this._datasetEntries.get(id);
  }

  async hasDataset(datasetId) {
    if (!this._connected) {
      throw new DataSourceError(
        'Remote dataset lookup requires an active connection',
        DataSourceErrorCode.NETWORK_ERROR,
        this.type
      );
    }
    const id = this._requireDatasetId(datasetId);
    if (this._datasetEntries.has(id)) return true;
    const datasets = await this.listDatasets();
    return datasets.some(dataset => dataset.id === id);
  }

  async getMetadata(datasetId) {
    if (!this._connected || !this._serverUrl) {
      throw new DataSourceError(
        'Remote metadata loading requires an active connection',
        DataSourceErrorCode.NETWORK_ERROR,
        this.type
      );
    }
    const id = this._requireDatasetId(datasetId);
    // The store the server names now, asked at each opening: a file
    // rewritten since an earlier listing has another ETag, so it opens as
    // its new version, never as the one that listing named.
    const dataset = await this._declaredNow(id);
    // Opening the store belongs to the connection, not to one listing: the
    // dataset list is read again while a dataset opens, and that must not
    // cancel the open. It stands while the connection lasts and the dataset
    // still names the same store.
    const operationId = this._operationId;
    const serverUrl = this._serverUrl;
    const key = servedStoreKey(serverUrl, dataset);
    const opened = this._datasetCache.get(id);
    if (opened?.key === key) return opened.metadata;
    const existing = this._metadataInFlight.get(key);
    if (existing?.operationId === operationId && existing.serverUrl === serverUrl) {
      return existing.promise;
    }

    const inFlight = { operationId, serverUrl, promise: null };
    inFlight.promise = (async () => {
      try {
        const metadata = await this._openAnnDataMetadata(serverUrl, dataset);
        const declared = this._datasetEntries.get(id);
        if (
          !this._connected ||
          this._operationId !== operationId ||
          this._serverUrl !== serverUrl ||
          declared === undefined ||
          servedStoreKey(serverUrl, declared) !== key
        ) {
          throw cancelled('superseded', 'Remote connection changed before metadata adoption.');
        }
        this._datasetCache.set(id, { key, metadata });
        return metadata;
      } finally {
        if (this._metadataInFlight.get(key) === inFlight) {
          this._metadataInFlight.delete(key);
        }
      }
    })();
    this._metadataInFlight.set(key, inFlight);
    return inFlight.promise;
  }

  /**
   * The base URL of the dataset: the anndata:// URL of the store the
   * browser's reader opened, which its metadata load opens.
   *
   * @param {string} datasetId
   * @returns {string}
   */
  getBaseUrl(datasetId) {
    if (!this._connected || !this._serverUrl) {
      throw new DataSourceError(
        'Remote dataset URL requires an active connection',
        DataSourceErrorCode.NETWORK_ERROR,
        this.type
      );
    }
    const id = this._requireDeclaredDataset(datasetId).id;
    if (this._annData?.datasetId !== id) {
      throw new DataSourceError(
        `Remote dataset ${JSON.stringify(id)} is not open; load its metadata first`,
        DataSourceErrorCode.NOT_FOUND,
        this.type,
        { datasetId: id }
      );
    }
    this.datasetId = id;
    return this._annData.source.getBaseUrl(id);
  }

  /**
   * The AnnData data source of the served store, once its metadata is loaded.
   * @returns {Object|null}
   */
  getAnnDataSource() {
    return this._annData?.source ?? null;
  }

  refresh() {
    this._beginCatalogGeneration(
      'Remote metadata cache was refreshed'
    );
    this._datasetCache = new Map();
    this._summaries = new Map();
  }

  onDeactivate() {
    return undefined;
  }
}

export function createRemoteDataSource() {
  return new RemoteDataSource();
}
