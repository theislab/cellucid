/**
 * ViewerHostDataSource - the data source of a viewer a host program opened
 *
 * A host program -- the `cellucid` Python package (`show_anndata()`, in a
 * notebook or not), the `cellucid` R package's viewer -- serves one dataset
 * and opens this page with `?viewer=true&viewerId=…&viewerToken=…`
 * (`VIEWER_PAGE_PARAMETERS`); its `/_cellucid/info` names the program
 * (`runtime`), which the viewer shows. This source:
 *
 * - reads the dataset the host serves: the one AnnData-shaped store, read in
 *   place by the browser's reader (`served-anndata.js`, `getAnnDataSource()`);
 * - holds the viewer channel (`viewer-channel.js`, rules in
 *   `viewer-protocol.js`): one WebSocket to the host, authenticated with the
 *   viewer id and token, carrying the host's commands (an action of the
 *   catalog -- color by, highlight, push a column, read the history, … --,
 *   session capture) to the viewer and the viewer's events (an action's
 *   answer, selection, hover, click, ready, data mapping, results, …) back.
 *   The page reaches the host at the address it was loaded from, so a
 *   notebook proxy that carries the page carries the channel too.
 *
 * A notebook widget (`cellucid.Widget`) opens this page instead with
 * `?viewer=embedded` inside its own output, and the host is reached through
 * the widget: the viewer channel and every request run over the port the
 * widget hands the page (`viewer-embed.js`), with the host named by
 * `EMBEDDED_HOST_ORIGIN` (`formats/io/host-fetch.js`). Everything above the
 * transport -- the documents, the store reads, the protocol -- is the same.
 *
 * Every cell crossing the channel is an original position (a row of the
 * dataset's `obs`): the app hands this source cells in subset positions (the
 * cells open now), and it names them by original position with the open
 * dataset's cell identity (`setCellIdentityProvider`, `data/cell-identity.js`).
 */

import { INPUT_FORMATS, isInputFormatId } from './input-formats.js';
import {
  DataSourceError,
  explainedFailure,
  ownRefusalOf,
  readBoundedJson,
} from './data-source.js';
import {
  loadMetadataBatchAtomically,
} from './metadata-load-contract.js';
import { notices } from '../utils/notices.js';
import { validateDataMapping } from './data-mapping.js';
import { ViewerChannel, sayHelloToOtherRelease, viewerChannelMessages, viewerOtherRelease } from './viewer-channel.js';
import { connectEmbeddedHost, isEmbeddedViewerAddress } from './viewer-embed.js';
import { routedFetch } from '../formats/io/host-fetch.js';
import { publicPageAddress } from './sources/registry.js';
import {
  VIEWER_CHANNEL_PATH,
  VIEWER_HOST_RUNTIMES,
  viewerHostSentenceName,
  viewerHostWords,
  VIEWER_PAGE_MODE_PARAMETER,
  VIEWER_PAGE_PARAMETERS,
  VIEWER_COMMAND_ERROR_REASON_LIMIT,
  VIEWER_PROTOCOL_SCHEMA,
  viewerCommandErrorCodeAndKind,
  VIEWER_DATA_MAPPING_ORIGINS,
  VIEWER_RESULT_META_FIELDS,
  VIEWER_ACTION_STEP_FIELDS,
  VIEWER_ACTION_UNRECORDED,
  VIEWER_COMMAND_FIELDS,
  VIEWER_SESSION_LOADED_HISTORY_FIELDS,
  isFileName,
  isNameText,
  isViewerActionType,
  isViewerResultEpoch,
  requireViewerActionCommand,
  requireViewerAgentCommand,
  requireViewerHistoryChanged,
  requireViewerLoadSession,
  encodeViewerCells,
  encodeViewerResult,
  viewerCommandTypes,
  viewerRefusal,
  agentOpensDatasets,
} from './viewer-protocol.js';
import {
  openServedAnnData,
  requireServedAnnData,
  servedStoreKey,
} from './served-anndata.js';
import { isPlainRecord, requireExactKeys } from '../utils/exact-record.js';
import { abortReason, cancelled, cancel, onAbort, throwIfAborted } from '../utils/abort.js';
import { isReported } from '../utils/errors.js';
import { createListenerSet } from '../utils/listener-set.js';
import { ServedCatalog } from './served-catalog.js';

/**
 * @typedef {import('./data-source.js').DatasetMetadata} DatasetMetadata
 */

/**
 * @typedef {Object} ViewerHostConfig
 * @property {string} serverUrl - URL of the Cellucid data server (from Python side)
 * @property {string} viewerId - Unique viewer ID for message routing
 * @property {string} viewerToken - Per-viewer authentication token
 */

function requireSingleViewerHostParameter(params, key) {
  const values = params.getAll(key);
  if (
    values.length !== 1 ||
    values[0].length === 0 ||
    values[0] !== values[0].trim() ||
    /\s/.test(values[0])
  ) {
    throw Object.assign(new Error(
      'Viewer host configuration requires exactly one non-whitespace ' +
      'viewerId and viewerToken'
    ), { code: 'viewer-host-identity' });
  }
  return values[0];
}

/** The page address a debug snapshot reports: public data link, no viewer token. */
function snapshotAddress(href) {
  const address = new URL(publicPageAddress(href));
  address.searchParams.delete('viewerToken');
  return address.href;
}

/**
 * The configuration of a viewer a notebook widget embeds (`?viewer=embedded`):
 * its credentials and the host's address arrive from the widget
 * (`connectEmbeddedHost`), never in the page address.
 */
export const EMBEDDED_VIEWER_HOST = Object.freeze({ embedded: true });

/**
 * The viewer host configuration from URL parameters: a served viewer's
 * exact routing fields, `EMBEDDED_VIEWER_HOST` for a widget's viewer, or null.
 * @returns {ViewerHostConfig|typeof EMBEDDED_VIEWER_HOST|null}
 */
export function getViewerHostConfig() {
  const params = new URLSearchParams(window.location.search);
  const declaredKeys = [...params.keys()];
  const modeValues = params.getAll(VIEWER_PAGE_MODE_PARAMETER);
  if (modeValues.length === 0) {
    return null;
  }
  if (isEmbeddedViewerAddress(params)) {
    return EMBEDDED_VIEWER_HOST;
  }
  const annDataValues = params.getAll('anndata');
  if (
    (declaredKeys.length !== 3 && declaredKeys.length !== 4) ||
    declaredKeys.some(key => !VIEWER_PAGE_PARAMETERS.includes(key)) ||
    (annDataValues.length !== 0 &&
      (annDataValues.length !== 1 || annDataValues[0] !== 'true'))
  ) {
    throw Object.assign(new Error(
      'A viewer page address must contain exact routing fields and only the ' +
      'optional anndata=true server discriminator'
    ), { code: 'viewer-page-address' });
  }
  if (modeValues.length !== 1 || modeValues[0] !== 'true') {
    throw Object.assign(new Error(
      `The viewer page must be declared exactly once as ${VIEWER_PAGE_MODE_PARAMETER}=true`
    ), { code: 'viewer-page-mode-twice' });
  }
  const viewerId = requireSingleViewerHostParameter(params, 'viewerId');
  const viewerToken = requireSingleViewerHostParameter(params, 'viewerToken');
  const defaultBase = new URL('.', window.location.href).toString().replace(/\/$/, '');

  return {
    serverUrl: defaultBase,
    viewerId,
    viewerToken
  };
}

function requireViewerHostRuntimeConfig(config) {
  if (
    config === null ||
    typeof config !== 'object' ||
    Array.isArray(config) ||
    Object.keys(config).length !== 3 ||
    !Object.hasOwn(config, 'serverUrl') ||
    !Object.hasOwn(config, 'viewerId') ||
    !Object.hasOwn(config, 'viewerToken')
  ) {
    throw viewerRefusal('host-config-keys',
      'Viewer host configuration must contain exactly serverUrl, viewerId, and viewerToken'
    );
  }
  for (const key of ['serverUrl', 'viewerId', 'viewerToken']) {
    if (
      typeof config[key] !== 'string' ||
      config[key].length === 0 ||
      config[key] !== config[key].trim() ||
      /\s/.test(config[key])
    ) {
      throw viewerRefusal('host-config-text', `Viewer host ${key} must be exact non-whitespace text`);
    }
  }
  const serverUrl = new URL(config.serverUrl);
  if (
    (serverUrl.protocol !== 'http:' && serverUrl.protocol !== 'https:') ||
    serverUrl.username ||
    serverUrl.password ||
    serverUrl.search ||
    serverUrl.hash ||
    config.serverUrl.endsWith('/')
  ) {
    throw viewerRefusal('host-config-server-url',
      'Viewer host serverUrl must be an exact HTTP(S) base URL without credentials, query, fragment, or trailing slash'
    );
  }
  return config;
}

function captureViewerHostRuntimeConfig(config) {
  const exactConfig = requireViewerHostRuntimeConfig(config);
  return Object.freeze({
    serverUrl: exactConfig.serverUrl,
    viewerId: exactConfig.viewerId,
    viewerToken: exactConfig.viewerToken
  });
}

/** Work of an older viewer host lifecycle a newer one replaced: a `superseded` cancellation. */
function viewerHostLifecycleSuperseded(label) {
  return cancelled('superseded', `${label} was superseded by a newer viewer host lifecycle.`);
}

function requireExactText(value, label, { allowWhitespace = false } = {}) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    (!allowWhitespace && /\s/.test(value))
  ) {
    throw viewerRefusal('host-text', `${label} must be exact non-empty text`);
  }
  return value;
}

function requireExactJsonValue(value, label, ancestors = new Set()) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw viewerRefusal('host-json-number', `${label} numbers must be finite`);
    }
    return;
  }
  if (typeof value !== 'object') {
    throw viewerRefusal('host-json-value', `${label} must contain only exact JSON values`);
  }
  if (ancestors.has(value)) {
    throw viewerRefusal('host-json-cycle', `${label} must not contain cycles`);
  }
  ancestors.add(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      const entry = value[index];
      // Scalars are checked inline: a label is built only for an entry that
      // fails or that nests further, never once per element.
      if (
        entry === null ||
        typeof entry === 'string' ||
        typeof entry === 'boolean' ||
        (typeof entry === 'number' && Number.isFinite(entry))
      ) {
        continue;
      }
      if (!Object.hasOwn(value, index)) {
        throw viewerRefusal('host-json-hole', `${label} arrays must not contain holes`);
      }
      requireExactJsonValue(entry, `${label}[${index}]`, ancestors);
    }
  } else {
    if (!isPlainRecord(value)) {
      throw viewerRefusal('host-json-object', `${label} objects must be plain JSON objects`);
    }
    for (const [key, entry] of Object.entries(value)) {
      // A column's or a gene's name among them.
      if (!isNameText(key)) throw viewerRefusal('host-text', `${label} key must be text without control characters`);
      requireExactJsonValue(entry, `${label}.${key}`, ancestors);
    }
  }
  ancestors.delete(value);
}

function requireNonNegativeInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw viewerRefusal('host-integer', `${label} must be a non-negative integer`);
  }
  return value;
}

function requireCountOrNull(value, label) {
  if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
    throw viewerRefusal('host-integer-or-null', `${label} must be a non-negative safe integer or null`);
  }
  return value;
}

function requireViewerHostHealthPayload(payload) {
  requireExactKeys(
    payload,
    ['status', 'type', 'version', 'format', 'n_cells', 'n_genes'],
    'Viewer host health response'
  );
  if (payload.status !== 'ok') {
    throw viewerRefusal('host-health-status', 'Viewer host health response status must be exactly ok');
  }
  if (payload.type !== 'anndata') {
    throw viewerRefusal('host-health-type', 'Viewer host health response type must be exactly anndata');
  }
  // Null when the host serves the page alone: what is open in it is opened there.
  if (payload.format !== null && !isInputFormatId(payload.format)) {
    throw viewerRefusal('host-health-format', 'Viewer host health format must be an input format id this viewer reads (' +
      `${INPUT_FORMATS.map(format => format.id).join(', ')}), or null`);
  }
  // Null when the host cannot know without reading the data (an R object,
  // a MatrixMarket or Loom file): the browser learns them on open.
  requireCountOrNull(payload.n_cells, 'Viewer host health n_cells');
  requireCountOrNull(payload.n_genes, 'Viewer host health n_genes');
  requireExactText(
    payload.version,
    'Viewer host health version',
    { allowWhitespace: true }
  );
  return payload;
}

/**
 * A request the Python or R host answered with an error: its status and
 * address kept, so it is said by whose problem it is wherever it is shown
 * (`describeHostFault`, `data-source.js`). A kernel answers 410 for a viewer
 * it stopped, which a notebook run from top to bottom does before the page is
 * up: that is said as it is, before the host has named itself. Any other
 * refusal of the host's is said in its own words.
 */
async function viewerHostFailure(what, url, response) {
  const { status } = response;
  if (status === 410) {
    return explainedFailure(viewerChannelMessages(null).forgotten, 'viewer-channel-lost', 'viewer', { kind: 'stopped', url, status });
  }
  return await ownRefusalOf(response, url) ??
    new DataSourceError(`${what} request failed with HTTP ${status}`, 'viewer-host-http-error', 'jupyter', { url, status });
}

/**
 * One JSON document of the host's server (`/_cellucid/<route>`), under the
 * caller's signal and no clock of its own. The host is a Python or R
 * session: a notebook kernel answers between cells (none while one runs,
 * `viewer-embed.js`), a served one from the same machine, busy perhaps with
 * a large dataset. A late answer is still an answer: what bounds the wait is
 * its owner (startup's step, measured as silence and standing still while
 * the notebook runs a cell; the viewer's lifecycle), and a host that went
 * away refuses the connection or is said to have ended.
 */
async function requestViewerHostDocument(config, route, label, signal = null) {
  const exactConfig = requireViewerHostRuntimeConfig(config);
  throwIfAborted(signal);
  const url = `${exactConfig.serverUrl}/_cellucid/${route}`;
  const response = await routedFetch(url, {
    cache: 'no-store',
    signal,
  });
  throwIfAborted(signal);
  if (!(response instanceof Response)) {
    throw viewerRefusal('host-fetch-response', `Viewer host ${label} fetch must return a Response`);
  }
  if (!response.ok) throw await viewerHostFailure(`Viewer host ${label}`, url, response);
  const payload = await readBoundedJson(response, {
    label: `Viewer host ${label} request`,
    signal,
  });
  throwIfAborted(signal);
  return payload;
}

async function requestViewerHostHealth(config, signal = null) {
  return requireViewerHostHealthPayload(
    await requestViewerHostDocument(config, 'health', 'health', signal)
  );
}

/**
 * Validate one `/_cellucid/info` document against the health the same server
 * answered, and return the program it names (`runtime`).
 *
 * @param {unknown} payload
 * @param {Object} health - The validated health document
 * @returns {string} A key of `VIEWER_HOST_RUNTIMES`
 */
export function requireViewerHostInfoPayload(payload, health) {
  requireExactKeys(
    payload,
    ['version', 'type', 'format', 'host', 'port', 'n_cells', 'n_genes', 'runtime'],
    'Viewer host server info'
  );
  if (
    payload.version !== health.version ||
    payload.type !== health.type ||
    payload.format !== health.format ||
    payload.n_cells !== health.n_cells ||
    payload.n_genes !== health.n_genes
  ) {
    throw viewerRefusal('host-info-health', 'Viewer host server info and health must describe the same server and dataset');
  }
  if (!Object.hasOwn(VIEWER_HOST_RUNTIMES, payload.runtime)) {
    throw viewerRefusal('host-info-runtime',
      `Viewer host server info runtime must be one of ${Object.keys(VIEWER_HOST_RUNTIMES).join(', ')}`
    );
  }
  return payload.runtime;
}

async function requestViewerHostInfo(config, health, signal = null) {
  return requireViewerHostInfoPayload(
    await requestViewerHostDocument(config, 'info', 'server info', signal),
    health
  );
}

/**
 * What the host accepts on the viewer channel, as `GET /_cellucid/protocol`
 * publishes it: where the channel is, every command type it may send and
 * every event type it accepts. Its number is this viewer's
 * (`VIEWER_PROTOCOL_SCHEMA`); its lists may be shorter or longer.
 *
 * @typedef {{channel: string, events: ReadonlySet<string>, commands: ReadonlySet<string>}} ViewerHostProtocol
 */

const EMPTY_VIEWER_HOST_PROTOCOL = Object.freeze({
  channel: VIEWER_CHANNEL_PATH,
  events: Object.freeze(new Set()),
  commands: Object.freeze(new Set()),
});

function requireProtocolNames(value, label) {
  if (!Array.isArray(value)) {
    throw viewerRefusal('host-list', `${label} must be an array`);
  }
  const names = new Set();
  for (const [index, name] of value.entries()) {
    requireExactText(name, `${label}[${index}]`);
    if (names.has(name)) {
      throw viewerRefusal('host-list-repeat', `${label} must not repeat "${name}"`);
    }
    names.add(name);
  }
  return Object.freeze(names);
}

/**
 * The number of the protocol a `/_cellucid/protocol` document says the host
 * speaks; null when it says none, as a package from before the number was
 * compared does.
 *
 * @param {unknown} payload
 * @returns {number|null}
 */
function viewerHostSchema(payload) {
  return isPlainRecord(payload) && Number.isSafeInteger(payload.schema) ? payload.schema : null;
}

/**
 * Validate the `/_cellucid/protocol` document of a host of this viewer's
 * protocol.
 *
 * @param {unknown} payload
 * @returns {ViewerHostProtocol}
 */
export function requireViewerHostProtocolPayload(payload) {
  requireExactKeys(payload, ['schema', 'channel', 'commands', 'events'], 'Viewer host protocol response');
  if (payload.channel !== VIEWER_CHANNEL_PATH) {
    throw viewerRefusal('host-channel-path', `The host's viewer channel must be at ${VIEWER_CHANNEL_PATH}`);
  }
  return Object.freeze({
    channel: payload.channel,
    events: requireProtocolNames(payload.events, 'Viewer host protocol events'),
    commands: requireProtocolNames(payload.commands, 'Viewer host protocol commands'),
  });
}

/**
 * Ask the host which protocol it speaks and what it accepts on the viewer
 * channel. The packages load this build from app.cellucid.com without pinning
 * one, so host and viewer are often of different releases: the number says
 * whether they understand each other, and the lists gate every event a newer
 * viewer could send (the host closes the channel on a type it does not
 * declare).
 *
 * @param {ViewerHostConfig} config
 * @param {AbortSignal|null} signal
 * @returns {Promise<unknown>} The document as the host wrote it; null from a package that has none
 */
async function requestViewerHostProtocol(config, signal = null) {
  const exactConfig = requireViewerHostRuntimeConfig(config);
  throwIfAborted(signal);
  const protocolUrl = `${exactConfig.serverUrl}/_cellucid/protocol`;
  const response = await routedFetch(protocolUrl, {
    cache: 'no-store',
    signal,
  });
  throwIfAborted(signal);
  if (!(response instanceof Response)) {
    throw viewerRefusal('host-fetch-response', 'Viewer host protocol fetch must return a Response');
  }
  if (response.status === 404) return null;
  if (!response.ok) throw await viewerHostFailure('Viewer host protocol', protocolUrl, response);
  const payload = await readBoundedJson(response, {
    label: 'Viewer host protocol request',
    signal,
  });
  throwIfAborted(signal);
  return payload;
}

/** The hosts that read the files of their computer for the viewer, by their path: a server an agent app runs, a replay. */
const RUNTIMES_READING_PATHS = Object.freeze(new Set(['cellucid-mcp', 'cellucid-replay']));

/**
 * What the host says of `name` as a path of its computer
 * (`/_cellucid/dataset`): the file or folder there, named as a step may keep
 * it and served at `url`, or why it reads none (`refused`, one sentence).
 * Null from a host that has no such route. The viewer's token says who asks:
 * a page of another origin cannot send it.
 */
async function requestHostDataset(config, name, signal) {
  const { serverUrl, viewerToken } = requireViewerHostRuntimeConfig(config);
  throwIfAborted(signal);
  const url = `${serverUrl}/_cellucid/dataset?name=${encodeURIComponent(name)}`;
  const response = await routedFetch(url, { cache: 'no-store', headers: { Authorization: `Bearer ${viewerToken}` }, signal });
  if (response.status === 404) return null;
  if (!response.ok) throw await viewerHostFailure('Viewer host dataset', url, response);
  const label = 'Viewer host dataset';
  const payload = await readBoundedJson(response, { label: `${label} request`, signal });
  if (Object.hasOwn(Object(payload), 'refused')) {
    return Object.freeze({ refused: requireExactText(requireExactKeys(payload, ['refused'], label).refused, `${label}.refused`, { allowWhitespace: true }) });
  }
  requireExactKeys(payload, ['name', 'url'], label);
  return Object.freeze({
    name: requireExactText(payload.name, `${label}.name`, { allowWhitespace: true }),
    url: requireExactText(payload.url, `${label}.url`),
  });
}

/** Why a `data_mapping` event reports the mapping it carries. */
const VIEWER_HOST_DATA_MAPPING_ORIGINS = VIEWER_DATA_MAPPING_ORIGINS;

/**
 * The host server's catalog: the one dataset it serves, the AnnData store
 * the page opens, or none, when it serves the page alone.
 */
function requireDatasetCatalogPayload(payload) {
  requireExactKeys(payload, ['datasets'], 'Viewer host dataset listing');
  if (!Array.isArray(payload.datasets) || payload.datasets.length > 1) {
    throw viewerRefusal('host-dataset-listing',
      'Viewer host dataset listing must declare one dataset or none'
    );
  }
  if (payload.datasets.length === 0) return [];
  const label = 'Viewer host dataset listing datasets[0]';
  const entry = requireExactKeys(payload.datasets[0], ['id', 'name', 'anndata'], label);
  return [Object.freeze({
    id: requireExactText(entry.id, `${label}.id`, { allowWhitespace: true }),
    name: requireExactText(entry.name, `${label}.name`, { allowWhitespace: true }),
    anndata: requireServedAnnData(entry.anndata, `${label}.anndata`),
  })];
}

/**
 * The notebook server's catalog as it is now: one request, past the HTTP
 * cache, so the store it names (its ETag the version of what is kept of
 * it) is the one the server serves at this moment.
 */
async function fetchDatasetList(serverUrl, signal) {
  const response = await routedFetch(`${serverUrl}/_cellucid/datasets`, { signal, cache: 'no-store' });
  if (!(response instanceof Response)) {
    throw viewerRefusal('host-fetch-response',
      'Viewer host dataset listing fetch must return a Response'
    );
  }
  if (!response.ok) throw await viewerHostFailure('Viewer host dataset listing', `${serverUrl}/_cellucid/datasets`, response);
  const catalogPayload = await readBoundedJson(response, {
    label: 'Viewer host dataset listing',
  });
  return requireDatasetCatalogPayload(catalogPayload);
}

function deliverCallbacks(callbacks, args) {
  const pending = [];
  for (const callback of callbacks) {
    const result = callback(...args);
    if (result instanceof Promise) {
      pending.push(result);
    }
  }
  return pending.length === 0 ? undefined : Promise.all(pending);
}

/**
 * Every notebook-initiated command type this bridge accepts.
 *
 * A failure is labeled from this exact list rather than from the raw inbound
 * `type`, so no malformed or hostile message can place arbitrary text in the
 * viewer's notification surface.
 */
const VIEWER_HOST_COMMAND_TYPES = Object.freeze(viewerCommandTypes());

/**
 * The commands that wait for the host's dataset: an action, an agent app's
 * call, a session file loaded into it and its session asked for. The others
 * (an agent app's list, a freeze, a diagnosis) say something of the page
 * whatever it shows.
 */
const DATASET_COMMANDS = Object.freeze(new Set(['action', 'agent_call', 'load_session', 'requestSessionBundle']));

/** The answer of an agent's call stopped before the dataset it waited for was open. */
const AGENT_CALL_NEVER_BEGAN = Object.freeze({
  content: Object.freeze([Object.freeze({ type: 'text', text: 'This call was stopped before Cellucid had opened its dataset; nothing was done.' })]),
  isError: true
});

/**
 * Name the host command that one failed viewer-channel frame was carrying.
 *
 * @param {unknown} data - The frame's parsed JSON object.
 * @returns {string|null} One recognized command type, or null when the
 *   frame never identified itself as a current command.
 */
export function describeViewerHostCommandType(data) {
  const type = isPlainRecord(data) ? data.type : undefined;
  return typeof type === 'string' && VIEWER_HOST_COMMAND_TYPES.includes(type)
    ? type
    : null;
}

function describeViewerHostFailureReason(error) {
  const raw =
    error instanceof Error && typeof error.message === 'string'
      ? error.message.replace(/\s+/g, ' ').trim()
      : '';
  if (raw.length === 0) {
    return 'the viewer reported no reason';
  }
  return raw.length > VIEWER_COMMAND_ERROR_REASON_LIMIT
    ? `${raw.slice(0, VIEWER_COMMAND_ERROR_REASON_LIMIT - 1)}…`
    : raw;
}

/** A reason as a sentence of its own: ended once, by its own stop, `?`, `!` or `…`, else a full stop. */
function endedSentence(text) {
  return /[.?!…]$/.test(text) ? text : `${text}.`;
}

/**
 * The request id one failed viewer-channel frame named, when it named one as
 * exact text; null otherwise (`freeze`, or a frame read no further).
 *
 * @param {unknown} data - The frame's parsed JSON object.
 * @returns {string|null}
 */
function describeViewerHostRequestId(data) {
  const requestId = isPlainRecord(data) ? data.requestId : undefined;
  try {
    return requireExactText(requestId, 'Viewer host requestId');
  } catch {
    return null;
  }
}

/**
 * A command the viewer carried out whose answer did not reach the host: what
 * failed is the answer, so nothing says that the command did not run.
 * `hostGone`: the channel had ended for good; else the answer itself could not
 * be sent, and the host is told so (`command_error`, this `code`).
 */
class ViewerAnswerNotSent extends Error {
  constructor(cause, { hostGone }) {
    super(describeViewerHostFailureReason(cause), { cause });
    this.name = 'ViewerAnswerNotSent';
    this.code = 'viewer-answer-not-sent';
    this.hostGone = hostGone;
  }
}

/**
 * Build the exact user-facing text for one failed host command: refused, or
 * done without its answer reaching the host (`ViewerAnswerNotSent`).
 *
 * The person watching sees why a host's command did nothing (a console
 * entry inside an embedded iframe is no user surface); the host learns it
 * from the `command_error` event that names the command's `requestId`, which
 * fails the host's request for it. A failed `action` is named by its
 * dotted type (`color.by`), which is safe to show: only a type of the
 * catalog's form is named, any other text is not echoed. The host is named
 * as `runtime` names it (`viewerHostWords`).
 *
 * @param {string|null} commandType - A value from {@link describeViewerHostCommandType}.
 * @param {unknown} error
 * @param {string|null} action - The failed action's type, for an `action`
 * @param {string|null} runtime - What opened the viewer (a key of
 *   `VIEWER_HOST_RUNTIMES`), null before it said
 * @returns {{title: string, message: string}}
 */
export function describeViewerHostCommandFailure(commandType, error, action, runtime) {
  if (commandType !== null && !VIEWER_HOST_COMMAND_TYPES.includes(commandType)) {
    throw viewerRefusal('host-command-failure-type',
      'Viewer host command failure type must be one recognized command or null'
    );
  }
  const { name, label } = viewerHostWords(runtime);
  const Name = viewerHostSentenceName(runtime);
  const subject = commandType === null
    ? `A command from ${name}`
    : commandType === 'action' && isViewerActionType(action)
      ? `${Name}'s "${action}" action`
      : `${Name}'s "${commandType}" command`;
  if (error instanceof ViewerAnswerNotSent) {
    return {
      title: 'Answer not sent',
      message: error.hostGone
        ? `${subject} was done, but ${name} went away before the answer.`
        : `${subject} was done, but its answer could not be sent: ${endedSentence(describeViewerHostFailureReason(error))}`
    };
  }
  return {
    title: label === null ? 'Host command failed' : `${label} command failed`,
    message:
      `${subject} did not run: ${endedSentence(describeViewerHostFailureReason(error))} ` +
      `The viewer is unchanged; correct the call in ${name} and run it again.`
  };
}

/**
 * Data source of a viewer host (Python, Jupyter or R) over the viewer channel
 */
export class ViewerHostDataSource extends ServedCatalog {
  constructor(config = getViewerHostConfig()) {
    super('jupyter');
    /** @type {ViewerHostConfig|typeof EMBEDDED_VIEWER_HOST|null} */
    this._declaredConfig = config === null || config === EMBEDDED_VIEWER_HOST
      ? config
      : captureViewerHostRuntimeConfig(config);

    /**
     * How the host is reached: its configuration and the WebSocket class the
     * viewer channel opens (the browser's, or the embedding widget's port,
     * `viewer-embed.js`). Set by `connectHost()`.
     * @type {{config: ViewerHostConfig, WebSocketImpl: typeof WebSocket|undefined}|null}
     */
    this._hostConnection = null;

    /** @type {ViewerHostConfig|null} */
    this._config = null;

    /**
     * What the notebook's `cellucid` accepts on the wire, read at connect.
     * @type {ViewerHostProtocol}
     */
    this._protocol = EMPTY_VIEWER_HOST_PROTOCOL;

    /**
     * The viewer channel, open from initialization until disconnect or its end.
     * @type {ViewerChannel|null}
     */
    this._channel = null;

    /**
     * Commands that arrived before the app registered its handlers
     * (`acceptCommands`), in order; null once it did.
     * @type {Array<Object>|null}
     */
    this._heldCommands = [];
    /**
     * Commands of the host's dataset (`DATASET_COMMANDS`) that arrived
     * before the page had opened it (`acceptDatasetCommands`), in order;
     * null once it had. A host queues commands until the viewer connects,
     * and the page connects first and opens the dataset then: what a cell
     * asks right after it showed the viewer arrives before there is a
     * dataset to carry it out on. Held again while a session file the host
     * pushed loads (`_runLoadSession`): what was sent after it is of the
     * history it brings.
     * @type {Array<Object>|null}
     */
    this._heldDatasetCommands = [];

    /**
     * The requests whose files the host takes (`take_files`), each until its
     * action begins (`_runAction`).
     * @type {Set<string>}
     */
    this._fileTakers = new Set();

    this._endCallbacks = createListenerSet('the viewer channel\'s end');

    /** Run when a dropped channel was opened again. */
    this._reopenCallbacks = createListenerSet('the viewer channel opened again');

    /** @type {boolean} */
    this._connected = false;

    /** @type {Set<Function>} */
    this._messageCallbacks = new Set();

    /**
     * What runs a host's action (`onAction`): resolves to its outcome and
     * the history step it made.
     * @type {((action: {action: string, params: object}) => Promise<{outcome: unknown, step: {id: string, label: string}|null, unrecorded: string|null, said: string[]}>)|null}
     */
    this._actionHandler = null;
    this._loadSessionHandler = null;
    this._agentHandler = null;

    this._lifecycleRevision = 0;
    /** @type {AbortController|null} */
    this._initializationController = null;
    /** Ends what belongs to the lifecycle (`initialize` to `disconnect`). @type {AbortController|null} */
    this._lifecycleController = null;
    this._destroyed = false;
    /** @type {string|null} The program serving the viewer (`VIEWER_HOST_RUNTIMES`) */
    this._runtime = null;

    /**
     * The open dataset's cell identity (`data/cell-identity.js`), asked for
     * each event that names cells.
     * @type {(() => import('./cell-identity.js').CellIdentity)|null}
     */
    this._cellIdentityProvider = null;

    /**
     * The id of the host's dataset the viewer shows, or null when the person
     * opened another one in it (`setShownDatasetProvider`).
     * @type {(() => string|null)|null}
     */
    this._shownDatasetProvider = null;
  }

  /**
   * Say which of the host's datasets the viewer shows: `provider` returns its
   * id (`/_cellucid/datasets`), or null while the viewer shows a dataset the
   * host did not serve. Events that name cells (a selection, a hover, a
   * click) are sent only while it names one: the host's cell positions
   * describe its own dataset.
   *
   * @param {() => string|null} provider
   */
  setShownDatasetProvider(provider) {
    if (typeof provider !== 'function') {
      throw viewerRefusal('host-shown-dataset-provider', 'Viewer host shown-dataset provider must be a function');
    }
    this._shownDatasetProvider = provider;
  }

  /** The id of the host's dataset the viewer shows, or null (another dataset). */
  getShownHostDataset() {
    if (this._shownDatasetProvider === null) {
      throw Object.assign(new Error('Viewer host events name cells only once the app said which dataset it shows'), { code: 'viewer-host-dataset-unsaid' });
    }
    const id = this._shownDatasetProvider();
    if (id !== null && (typeof id !== 'string' || id.length === 0)) {
      throw viewerRefusal('host-shown-dataset', 'Viewer host shown dataset must be a dataset id or null');
    }
    return id;
  }

  /**
   * Name cells by original position from now on: `provider` returns the open
   * dataset's cell identity.
   *
   * @param {() => import('./cell-identity.js').CellIdentity} provider
   */
  setCellIdentityProvider(provider) {
    if (typeof provider !== 'function') {
      throw viewerRefusal('host-cell-identity-provider', 'Viewer host cell identity provider must be a function');
    }
    this._cellIdentityProvider = provider;
  }

  /** The open dataset's cell identity. */
  _cellIdentity() {
    if (this._cellIdentityProvider === null) {
      throw Object.assign(new Error('Viewer host events name cells only once the app gave it the dataset\'s cell identity'), { code: 'viewer-host-cells-unidentified' });
    }
    return this._cellIdentityProvider();
  }

  /**
   * What opened the viewer, as its `/_cellucid/info` names it (a key of
   * `VIEWER_HOST_RUNTIMES`: `jupyter`, `cellucid-serve`, `r`, …), or null
   * before it answered. `viewerHostWords` gives the viewer's words for it.
   *
   * @returns {string|null}
   */
  getHostRuntime() {
    return this._runtime;
  }

  /**
   * The short name of the program serving the viewer ("Jupyter", "Cellucid
   * server", "R"; `VIEWER_HOST_RUNTIMES`), or null before it answered.
   *
   * @returns {string|null}
   */
  getHostLabel() {
    return viewerHostWords(this._runtime).label;
  }

  _assertAlive() {
    if (this._destroyed) {
      throw Object.assign(new Error('Viewer host source has been destroyed.'), { code: 'viewer-host-destroyed' });
    }
  }

  /**
   * Announce one notebook-initiated command that failed, or whose answer
   * could not be given, to the person watching.
   *
   * A console entry inside an embedded iframe is not a user surface, so the
   * notification is what the person watching sees; the host learns of it by
   * a `command_error` event when it accepts one. Every reporting step is
   * guarded: none may turn the channel's message handler or a promise
   * rejection handler into a thrown failure.
   *
   * @param {unknown} command - The command's parsed frame (anything)
   * @param {unknown} error
   */
  _reportMessageFailure(command, error) {
    const commandType = describeViewerHostCommandType(command);
    const action = commandType === 'action' && isViewerActionType(command.action) ? command.action : null;
    const failure = describeViewerHostCommandFailure(commandType, error, action, this._runtime);
    try {
      console.error(`[ViewerHost] ${failure.message}`, error);
    } catch {
      // Console reporting is observational only.
    }
    if (
      commandType !== null &&
      this._connected &&
      this._protocol.events.has('command_error') &&
      this._protocol.commands.has(commandType)
    ) {
      try {
        this._sendEvent({
          type: 'command_error',
          command: commandType,
          requestId: describeViewerHostRequestId(command),
          reason: describeViewerHostFailureReason(error),
          ...viewerCommandErrorCodeAndKind(error)
        });
      } catch (deliveryError) {
        try {
          console.error(
            '[ViewerHost] Notebook command failure delivery failed:',
            deliveryError
          );
        } catch {
          // Nothing further is available to report through.
        }
      }
    }
    // The page said it where it happened (a coloring's notice, a load's card).
    if (isReported(error)) return;
    try {
      // Nothing is left to put right once the host is gone: said, and gone by itself.
      if (error instanceof ViewerAnswerNotSent && error.hostGone) {
        notices.info(failure.message, { category: 'connectivity', title: failure.title });
      } else {
        notices.error(failure.message, {
          category: 'connectivity',
          title: failure.title,
          duration: 0
        });
      }
    } catch (notificationError) {
      try {
        console.error(
          '[ViewerHost] Host command failure notice failed:',
          notificationError
        );
      } catch {
        // Nothing further is available to report through.
      }
    }
  }

  /**
   * Run one command from the host, reporting a failure where the person and
   * the host see it.
   *
   * @param {Object} command
   */
  _observeCommand(command) {
    if (this._heldCommands !== null) {
      this._heldCommands.push(command);
      return;
    }
    if (this._heldDatasetCommands !== null && DATASET_COMMANDS.has(command?.type)) {
      this._heldDatasetCommands.push(command);
      return;
    }
    let result;
    try {
      result = this._handleCommand(command);
    } catch (error) {
      this._reportMessageFailure(command, error);
      return;
    }
    if (
      result !== null &&
      (
        typeof result === 'object' ||
        typeof result === 'function'
      ) &&
      typeof result.then === 'function'
    ) {
      void Promise.resolve(result).catch(error => {
        this._reportMessageFailure(command, error);
      });
    }
  }

  /**
   * Start running the host's commands: the app calls this once every handler
   * it registers with `onAction`/`onMessage` is in place. Commands that
   * arrived before run now, in order; those of the host's dataset once it is
   * open (`acceptDatasetCommands`).
   */
  acceptCommands() {
    const held = this._heldCommands;
    if (held === null) return;
    this._heldCommands = null;
    for (const command of held) this._observeCommand(command);
  }

  /**
   * Start running the commands of the host's dataset: the app calls this
   * once its first opening has ended. Commands that arrived before run now,
   * in order, up to a session file, which holds those after it until it has
   * loaded; when that opening did not show the host's dataset (it failed, or
   * the person chose another) each is refused, and its caller told so. An
   * agent's call runs on whatever is shown then, as one made later does.
   */
  acceptDatasetCommands() {
    const held = this._heldDatasetCommands;
    if (held === null) return;
    this._heldDatasetCommands = null;
    while (held.length > 0 && this._heldDatasetCommands === null) this._observeCommand(held.shift());
    this._heldDatasetCommands?.push(...held);
  }

  /**
   * Register what runs when the viewer channel ends for good: the host
   * stopped the viewer, the viewer was opened again elsewhere, the host
   * became unreachable, or a frame broke the protocol.
   *
   * @param {(end: import('./viewer-channel.js').ViewerChannelEnd) => void} callback
   */
  onChannelEnd(callback) {
    if (typeof callback !== 'function') {
      throw viewerRefusal('host-channel-end-callback', 'Viewer host channel-end callback must be a function');
    }
    this._endCallbacks.add(callback);
  }

  /**
   * Register what runs when the viewer channel, dropped (the network, a
   * proxy restarting), was opened again: the viewer sends the host its
   * results snapshot again.
   *
   * @param {() => void} callback
   */
  onChannelReopen(callback) {
    if (typeof callback !== 'function') {
      throw viewerRefusal('host-channel-reopen-callback', 'Viewer host channel-reopen callback must be a function');
    }
    this._reopenCallbacks.add(callback);
  }

  _channelEnded(channel, end) {
    if (this._channel !== channel) return;
    this._connected = false;
    this._endCallbacks.notify(end);
  }

  _assertLifecycle(revision, label) {
    if (
      this._destroyed ||
      revision !== this._lifecycleRevision
    ) {
      throw viewerHostLifecycleSuperseded(label);
    }
  }

  _captureConnection(label) {
    this._assertAlive();
    if (!this._connected || this._config === null) {
      throw Object.assign(new Error(`${label} requires an initialized connection.`), { code: 'viewer-host-not-initialized' });
    }
    return {
      config: this._config,
      lifecycleRevision: this._lifecycleRevision
    };
  }

  _assertConnection(owner, label) {
    this._assertLifecycle(owner.lifecycleRevision, label);
    if (
      !this._connected ||
      this._config !== owner.config
    ) {
      throw viewerHostLifecycleSuperseded(label);
    }
  }

  _assertCatalog(owner, label) {
    this._assertConnection(owner, label);
    if (
      owner.catalogRevision !== this._catalogRevision ||
      owner.catalogController !== this._catalogController ||
      owner.catalogController?.signal.aborted
    ) {
      throw viewerHostLifecycleSuperseded(label);
    }
  }

  /**
   * Check if available (opened by a viewer host)
   * @returns {Promise<boolean>}
   */
  async isAvailable() {
    return this._declaredConfig !== null && this._connected;
  }

  /**
   * Whether a notebook widget embeds this viewer (`?viewer=embedded`).
   * @returns {boolean}
   */
  isEmbedded() {
    return this._declaredConfig === EMBEDDED_VIEWER_HOST;
  }

  /**
   * Reach the host: at once for a served viewer, whose address names it;
   * for an embedded one, once the widget that embeds the page connected it
   * (`connectEmbeddedHost`), which waits for nothing but the notebook: the
   * kernel answers the widget between cells, so this has no deadline.
   *
   * @returns {Promise<void>}
   */
  async connectHost() {
    this._assertAlive();
    if (this._hostConnection !== null || this._declaredConfig === null) return;
    if (this.isEmbedded()) {
      const { config, WebSocketImpl } = await connectEmbeddedHost();
      this._assertAlive();
      this._hostConnection = { config: captureViewerHostRuntimeConfig(config), WebSocketImpl };
      return;
    }
    this._hostConnection = { config: this._declaredConfig, WebSocketImpl: undefined };
  }

  /**
   * Connect to the host the page declares and read what it serves.
   *
   * @param {{signal?: AbortSignal|null}} [options] - What else stops the
   *   initialization (startup's step): its requests have no clock of their own
   * @returns {Promise<boolean>} Whether the page declares one; one that does not answer throws
   */
  async initialize({ signal = null } = {}) {
    this._assertAlive();
    if (this._declaredConfig === null) {
      return false;
    }
    // A served viewer's requests start at once; an embedded one waits for
    // the widget (`main.js` connects it first, outside any deadline).
    if (this._hostConnection === null) {
      if (this.isEmbedded()) await this.connectHost();
      else this._hostConnection = { config: this._declaredConfig, WebSocketImpl: undefined };
    }
    const { config, WebSocketImpl } = this._hostConnection;

    const revision = ++this._lifecycleRevision;
    const previousController = this._initializationController;
    const controller = new AbortController();
    this._initializationController = controller;
    const stopRelay = onAbort(signal, () => controller.abort(abortReason(signal)));
    cancel(previousController, 'superseded', 'Viewer host initialization was superseded.');
    // What belongs to this lifecycle, not to one listing (the listing an
    // opening reads to name its store): the next initialization or a
    // disconnect ends it.
    cancel(this._lifecycleController, 'superseded', 'A newer viewer host lifecycle replaced this one.');
    this._lifecycleController = new AbortController();
    this._endCatalogGeneration(
      'Viewer host catalog was retired by initialization'
    );
    this._closeChannel();
    this._connected = false;
    this._config = null;
    this._protocol = EMPTY_VIEWER_HOST_PROTOCOL;
    this._runtime = null;
    this._datasetCache.clear();
    this._summaries.clear();
    this._datasetEntries.clear();
    this._releaseAnnData();
    let adopted = false;
    try {
      const health = await requestViewerHostHealth(config, controller.signal);
      this._assertLifecycle(revision, 'Viewer host initialization');
      const [document, info] = await Promise.allSettled([
        requestViewerHostProtocol(config, controller.signal),
        requestViewerHostInfo(config, health, controller.signal),
      ]);
      this._assertLifecycle(revision, 'Viewer host initialization');
      if (this._initializationController !== controller) {
        throw viewerHostLifecycleSuperseded(
          'Viewer host initialization'
        );
      }
      if (document.status === 'rejected') throw document.reason;
      const connection = {
        serverUrl: config.serverUrl,
        viewerId: config.viewerId,
        viewerToken: config.viewerToken,
        WebSocketImpl,
      };
      const hostSchema = viewerHostSchema(document.value);
      if (hostSchema !== VIEWER_PROTOCOL_SCHEMA) {
        // Its info may be of another release too: the words without it name no program.
        const runtime = info.status === 'fulfilled' ? info.value : null;
        // A host that compares the number hears this viewer's, and tells whoever waits there.
        if (hostSchema !== null) sayHelloToOtherRelease({ ...connection, runtime });
        throw viewerOtherRelease(hostSchema, runtime);
      }
      if (info.status === 'rejected') throw info.reason;
      const protocol = requireViewerHostProtocolPayload(document.value);
      const runtime = info.value;
      const channel = new ViewerChannel({
        ...connection,
        channelPath: protocol.channel,
        onCommand: command => {
          if (this._channel === channel) this._observeCommand(command);
        },
        onEnd: end => this._channelEnded(channel, end),
        onReopen: () => {
          if (this._channel !== channel) return;
          this._reopenCallbacks.notify();
        },
        runtime,
        isHostAlive: async () => {
          try {
            // Under the lifecycle: a disconnect stops the question.
            await requestViewerHostHealth(config, this._lifecycleController?.signal ?? null);
            return true;
          } catch {
            return false;
          }
        },
      });
      this._channel = channel;
      await channel.open();
      this._assertLifecycle(revision, 'Viewer host initialization');
      if (this._channel !== channel) {
        throw viewerHostLifecycleSuperseded('Viewer host initialization');
      }
      this._config = config;
      this._protocol = protocol;
      this._runtime = runtime;
      this._connected = true;
      this._beginCatalogGeneration(
        'Viewer host catalog was initialized'
      );
      adopted = true;
      return true;
    } catch (error) {
      if (
        revision !== this._lifecycleRevision ||
        this._initializationController !== controller
      ) {
        throw viewerHostLifecycleSuperseded(
          'Viewer host initialization'
        );
      }
      if (revision === this._lifecycleRevision) {
        this._closeChannel();
        this._connected = false;
        this._config = null;
        this._protocol = EMPTY_VIEWER_HOST_PROTOCOL;
      }
      throw error;
    } finally {
      stopRelay();
      // A failed initialization stops every request it started that is
      // still under way (it asks for the protocol and the host's info at
      // once): nothing waits for them any more.
      if (!adopted) cancel(controller, 'superseded', 'Viewer host initialization failed: nothing waits for its other requests.');
      if (this._initializationController === controller) {
        this._initializationController = null;
      }
    }
  }

  /**
   * Open a served AnnData store (once per connection and store) and return
   * the metadata the reader reads from it.
   *
   * @private
   */
  async _openAnnDataMetadata(owner, dataset) {
    const serverUrl = owner.config.serverUrl;
    const key = servedStoreKey(serverUrl, dataset);
    if (this._annData?.key === key) return this._annData.metadata;
    const opened = await openServedAnnData({
      serverUrl,
      dataset,
      sourceType: this.type,
    });
    if (
      owner.lifecycleRevision !== this._lifecycleRevision ||
      owner.config !== this._config
    ) {
      opened.release();
      throw viewerHostLifecycleSuperseded('Viewer host AnnData store');
    }
    this._releaseAnnData();
    this._annData = { key, datasetId: dataset.id, ...opened };
    return opened.metadata;
  }

  /**
   * Whether the host accepts one event type from this viewer, as its
   * `/_cellucid/protocol` lists it.
   *
   * @param {string} type
   * @returns {boolean}
   */
  acceptsEvent(type) {
    if (!this._connected) {
      throw Object.assign(new Error('Viewer host data source is not connected.'), { code: 'viewer-host-not-connected' });
    }
    return this._protocol.events.has(type);
  }

  /**
   * Run one command the host sent on the viewer channel. The channel is
   * authenticated, so a command carries no credentials; its keys are exactly
   * its type's (`VIEWER_COMMAND_FIELDS`, and for a binary command its header's
   * and `cells`).
   *
   * @param {Object} data
   * @private
   */
  _handleCommand(data) {
    if (!this._connected || this._config === null) return;
    const config = requireViewerHostRuntimeConfig(this._config);
    requireExactText(data.type, 'Viewer host command type');

    switch (data.type) {
      case 'ping':
        requireExactKeys(
          data,
          ['type', 'requestId'],
          'Viewer host ping message'
        );
        requireExactText(data.requestId, 'Viewer host ping requestId');
        return this._sendEvent({
          type: 'pong',
          requestId: data.requestId,
          t: Date.now()
        });

      case 'debug_snapshot':
        requireExactKeys(
          data,
          ['type', 'requestId'],
          'Viewer host debug snapshot message'
        );
        requireExactText(
          data.requestId,
          'Viewer host debug snapshot requestId'
        );
        return this._sendEvent({
          type: 'debug_snapshot',
          requestId: data.requestId,
          ts: new Date().toISOString(),
          // Where the page is, without what grants access: a data link in
          // public form, and no viewer token (a snapshot is printed in a
          // notebook's output, which is saved with it).
          locationHref: snapshotAddress(window.location.href),
          origin: window.location.origin,
          serverUrl: config.serverUrl,
          connected: this._connected,
          userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : null
        });

      case 'action':
        // A text frame as it came, or a binary one with its arrays in place
        // in its parameters (`decodeViewerBinaryCommand`).
        requireExactKeys(data, VIEWER_COMMAND_FIELDS.action, 'Viewer host action');
        requireViewerActionCommand(data);
        return this._runAction(data);

      case 'take_files':
        // Said just before the action of its `requestId`: what that action
        // writes is the host's (`_runAction`).
        requireExactKeys(data, VIEWER_COMMAND_FIELDS.take_files, 'Viewer host file request');
        requireExactText(data.requestId, 'Viewer host file request requestId');
        this._fileTakers.add(data.requestId);
        return;

      case 'agent_list':
      case 'agent_call':
      case 'agent_cancel':
      case 'agent_answer':
        // An agent app's call through the host's `cellucid mcp`: run as the
        // agent through a local connection (`onAgent`), answered by its own
        // events, never a `command_error` once it is read.
        requireExactKeys(data, VIEWER_COMMAND_FIELDS[data.type], `Viewer host ${data.type}`);
        requireViewerAgentCommand(data);
        return this._runAgentCommand(data);

      case 'load_session':
        // Only ever a binary frame (`decodeViewerBinaryCommand`): the file as
        // its body.
        requireExactKeys(data, ['type', 'requestId', 'name', 'replay', 'file'], 'Viewer host session load');
        requireViewerLoadSession(data);
        return this._runLoadSession(data);

      case 'freeze':
        requireExactKeys(
          data,
          ['type'],
          'Viewer host freeze message'
        );
        return deliverCallbacks(this._messageCallbacks, [data]);

      case 'requestSessionBundle':
        requireExactKeys(
          data,
          ['type', 'requestId'],
          'Viewer host session-bundle request'
        );
        requireExactText(
          data.requestId,
          'Viewer host session-bundle requestId'
        );
        this._requireHostDatasetShown();
        return deliverCallbacks(this._messageCallbacks, [data]);

      default:
        // The type is not echoed: it is the host's text, and this message
        // reaches the person watching.
        throw viewerRefusal('host-command-unknown',
          'This viewer does not know that host command; reload the page to load the current viewer.'
        );
    }
  }

  /**
   * Send the answer of a command that was carried out (`send`). What fails
   * here is the answer alone (`ViewerAnswerNotSent`).
   *
   * @template T
   * @param {() => T} send
   * @returns {T}
   * @private
   */
  _answer(send) {
    try {
      return send();
    } catch (error) {
      throw new ViewerAnswerNotSent(error, { hostGone: !this._connected });
    }
  }

  /**
   * Run one host action through the app's handler (`onAction`) and answer it
   * with its `action_result`: its outcome (a read's result) as JSON in the
   * frame's body, the history step it made, and why a change made none
   * (`unrecorded`, `VIEWER_ACTION_UNRECORDED`), and what was understood by
   * the names given (`said`). The files it writes go to the
   * host first where the host takes them (`take_files`). A failure reaches it
   * as the `command_error` of its `requestId` (`_observeCommand`).
   *
   * @param {{requestId: string, action: string, params: object}} command
   * @private
   */
  async _runAction(command) {
    const takesFiles = this._fileTakers.delete(command.requestId);
    if (this._actionHandler === null) {
      throw Object.assign(new Error('This viewer cannot carry out actions yet; reload the page.'), { code: 'viewer-actions-not-ready' });
    }
    const answer = await this._actionHandler({
      action: command.action, params: command.params, turn: command.turn, turnLabel: command.turnLabel,
      saveFile: takesFiles ? (blob, name) => this._sendActionFile(command.requestId, blob, name) : null,
    });
    this._answer(() => {
      requireExactKeys(answer, ['outcome', 'step', 'unrecorded', 'said'], 'Viewer host action answer');
      this._sendActionResult(command.requestId, answer);
    });
  }

  /**
   * One agent command through the app's agent handler (`onAgent`): the tool
   * list (`agent_tools`), a call (its `agent_result`, whatever happens), a
   * stop, or the person's answer given in the agent's app.
   *
   * @param {object} command - an agent command, its keys checked (`requireViewerAgentCommand`)
   * @private
   */
  _runAgentCommand(command) {
    if (this._agentHandler === null) {
      throw Object.assign(new Error('This viewer cannot take agent calls yet; reload the page.'), { code: 'viewer-agent-not-ready' });
    }
    switch (command.type) {
      case 'agent_list':
        return this._sendAgentJson('agent_tools', command.requestId, this._agentHandler.list(command.connection));
      case 'agent_call':
        return this._agentHandler.call({
          id: command.requestId, tool: command.tool, args: command.args, agent: command.agent, connection: command.connection,
        });
      case 'agent_cancel': {
        const held = this._heldDatasetCommands?.findIndex(({ type, requestId }) => type === 'agent_call' && requestId === command.requestId) ?? -1;
        if (held === -1) return this._agentHandler.cancel(command.requestId);
        this._heldDatasetCommands.splice(held, 1);
        return this._sendAgentJson('agent_result', command.requestId, AGENT_CALL_NEVER_BEGAN);
      }
      default:
        return this._agentHandler.answer(command.requestId, command.allowed);
    }
  }

  /**
   * Send a binary agent event whose body is JSON (`agent_tools`,
   * `agent_result`), when the host accepts it.
   *
   * @param {'agent_tools'|'agent_result'} type
   * @param {string} requestId
   * @param {unknown} body - JSON
   * @returns {boolean} Whether it was sent
   * @private
   */
  _sendAgentJson(type, requestId, body) {
    this._captureConnection(`Viewer host ${type}`);
    requireExactText(requestId, `Viewer host ${type} requestId`);
    requireExactJsonValue(body, `Viewer host ${type} body`);
    if (!this._protocol.events.has(type)) return false;
    this._channel.sendBinary({ type, requestId }, new Blob([JSON.stringify(body)]));
    return true;
  }

  /**
   * Load the session file a host pushed (`load_session`), or replay a
   * history of it (`replay`), through the app's handler (`onLoadSession`) and
   * answer it with `session_loaded`: the history shown, its step shown and a
   * replay's report. A failure reaches the host as the `command_error` of
   * its `requestId` (`_observeCommand`).
   *
   * @param {{requestId: string, name: string, replay: {history: string|null, branch: string|null, mapping: object|null}|null, file: Uint8Array}} command
   * @private
   */
  async _runLoadSession(command) {
    if (this._loadSessionHandler === null) {
      throw Object.assign(new Error('This viewer cannot load a session yet; reload the page.'), { code: 'viewer-session-not-ready' });
    }
    this._heldDatasetCommands = [];
    try {
      const answer = await this._loadSessionHandler({ name: command.name, replay: command.replay, file: command.file });
      this._answer(() => {
        requireExactKeys(answer, ['history', 'head', 'report'], 'Viewer host session load answer');
        requireExactKeys(answer.history, VIEWER_SESSION_LOADED_HISTORY_FIELDS, 'Viewer host session load history');
        requireExactText(answer.history.id, 'Viewer host session load history id');
        requireExactText(answer.history.name, 'Viewer host session load history name', { allowWhitespace: true });
        requireExactText(answer.head, 'Viewer host session load head');
        requireExactJsonValue(answer.report, 'Viewer host session replay report');
        this._sendEvent({
          type: 'session_loaded',
          requestId: command.requestId,
          history: { id: answer.history.id, name: answer.history.name },
          head: answer.head,
          report: answer.report
        });
      });
    } finally {
      this.acceptDatasetCommands();
    }
  }

  /**
   * Send a file an action wrote to the host that takes its files
   * (`take_files`), before the action's answer.
   *
   * @param {string} requestId
   * @param {Blob} blob - The file
   * @param {string} name - Its name, without a folder
   * @private
   */
  _sendActionFile(requestId, blob, name) {
    this._captureConnection('Viewer host action file');
    if (!isFileName(name)) throw viewerRefusal('host-action-file', 'An action\'s file is named by its name, without a folder');
    if (!(blob instanceof Blob)) throw viewerRefusal('host-action-file', 'An action\'s file is one Blob');
    this._channel.sendBinary({ type: 'action_file', requestId, name }, blob);
  }

  /**
   * Send an action's answer, when the host accepts it.
   *
   * @param {string} requestId
   * @param {{outcome: unknown, step: {id: string, label: string}|null, unrecorded: string|null, said: string[]}} answer -
   *   `outcome`: JSON (null: nothing to report); `unrecorded`: why a change
   *   made no step (a key of `VIEWER_ACTION_UNRECORDED`), null beside a step
   *   and for no change; `said`: what was understood by the names given
   * @returns {boolean} Whether it was sent
   * @private
   */
  _sendActionResult(requestId, { outcome, step, unrecorded, said }) {
    this._captureConnection('Viewer host action answer');
    requireExactText(requestId, 'Viewer host action requestId');
    if (step !== null) {
      requireExactKeys(step, VIEWER_ACTION_STEP_FIELDS, 'Viewer host action step');
      requireExactText(step.id, 'Viewer host action step id');
      requireExactText(step.label, 'Viewer host action step label', { allowWhitespace: true });
    }
    if (unrecorded !== null && (typeof unrecorded !== 'string' || !Object.hasOwn(VIEWER_ACTION_UNRECORDED, unrecorded))) {
      throw viewerRefusal('host-action-unrecorded', `Viewer host action unrecorded must be null or one of ${Object.keys(VIEWER_ACTION_UNRECORDED).join(', ')}`);
    }
    if (step !== null && unrecorded !== null) {
      throw viewerRefusal('host-action-unrecorded-step', 'Viewer host action unrecorded must be null when the action made a step');
    }
    if (!Array.isArray(said)) throw viewerRefusal('record-type', 'Viewer host action said must be a list of sentences');
    for (const sentence of said) requireExactText(sentence, 'Viewer host action said', { allowWhitespace: true });
    requireExactJsonValue(outcome, 'The action\'s outcome');
    if (!this._protocol.events.has('action_result')) return false;
    this._channel.sendBinary({
      type: 'action_result',
      requestId,
      step,
      unrecorded,
      said
    }, new Blob([JSON.stringify(outcome)]));
    return true;
  }

  /**
   * Send one event to the host on the viewer channel, when the host accepts
   * its type (its `/_cellucid/protocol` lists it).
   *
   * @param {Object} event - Event data with a non-empty type, without credentials
   * @returns {boolean} Whether the event was sent (or queued while the
   *   channel reconnects).
   * @private
   */
  _sendEvent(event) {
    this._captureConnection('Viewer host event delivery');
    if (
      !isPlainRecord(event) ||
      typeof event.type !== 'string' ||
      event.type.length === 0 ||
      event.type !== event.type.trim() ||
      /\s/.test(event.type) ||
      Object.hasOwn(event, 'viewerId') ||
      Object.hasOwn(event, 'viewerToken')
    ) {
      throw viewerRefusal('host-event-type',
        'Viewer host event must have one exact type and must not supply routing credentials'
      );
    }
    requireExactJsonValue(event, 'Viewer host event');
    if (!this._protocol.events.has(event.type)) return false;
    this._channel.sendEvent(event);
    return true;
  }

  /**
   * A session goes to the host only while the viewer shows the host's own
   * dataset, as hover, click, selection and results do: a session of another
   * dataset (a local file, a Drive file, a link opened in the viewer) is
   * that dataset's, and is refused as a `command_error` the host reports.
   * Where an agent opens the datasets, each is the host's.
   *
   * @private
   */
  _requireHostDatasetShown() {
    if (this.getShownHostDataset() === null && !agentOpensDatasets(this._runtime)) {
      const { name } = viewerHostWords(this._runtime);
      throw Object.assign(new Error(
        `the viewer does not show the dataset ${name} gave it, so its session is not sent; ` +
        `open the dataset of ${name} in the viewer again to capture its session`
      ), { code: 'viewer-host-other-dataset' });
    }
  }

  /**
   * Send the session bundle the host asked for with `requestSessionBundle`.
   *
   * @param {string} requestId
   * @param {Blob} bundle - The `.cellucid-session` file
   * @returns {boolean} Whether it was sent
   */
  sendSessionBundle(requestId, bundle) {
    this._answer(() => this._captureConnection('Viewer host session delivery'));
    // Checked again here: the person may have opened another dataset while
    // the session was captured.
    this._requireHostDatasetShown();
    requireExactText(requestId, 'Viewer host session-bundle requestId');
    if (!(bundle instanceof Blob) || bundle.size <= 0) {
      throw viewerRefusal('host-session-bundle', 'A session bundle must be one non-empty Blob');
    }
    if (!this._protocol.events.has('session_bundle')) return false;
    this._channel.sendBinary({
      type: 'session_bundle',
      requestId,
    }, bundle);
    return true;
  }

  // =========================================================================
  // PYTHON NOTIFICATION METHODS (Frontend → Python)
  // =========================================================================
  // These methods send events to the host on the viewer channel.
  /**
   * Notify Python of cell selection change
   * @param {Uint32Array} cellIndices - Selected cells in subset positions,
   *   ascending, at least one. The host receives their original positions.
   * @param {string} source - Selection source ('lasso', 'box', 'knn', 'proximity', 'annotation')
   */
  async notifySelection(cellIndices, source) {
    if (!this._connected) {
      throw Object.assign(new Error('Viewer host event source is not connected'), { code: 'viewer-host-not-connected' });
    }
    encodeViewerCells(cellIndices, 'Viewer host selection cells');
    if (this.getShownHostDataset() === null) return false;
    // Open cells in another order than their original one (a priority-ordered
    // dataset) are named ascending, as the protocol names a cell set.
    const body = encodeViewerCells(
      this._cellIdentity().toOriginal(cellIndices).sort(),
      'Viewer host selection cells'
    );
    requireExactText(source, 'Viewer host selection source');
    this._captureConnection('Viewer host selection delivery');
    if (!this._protocol.events.has('selection')) return false;
    this._channel.sendBinary({
      type: 'selection',
      source,
    }, body);
    return true;
  }

  /**
   * Notify Python of cell hover (debounced internally)
   * @param {number|null} cellIndex - Hovered cell index, or null if not hovering
   * @param {{x: number, y: number, z: number}|null} position - World coordinates
   */
  async notifyHover(cellIndex, position) {
    if (!this._connected) {
      throw Object.assign(new Error('Viewer host event source is not connected'), { code: 'viewer-host-not-connected' });
    }
    if (cellIndex !== null) {
      requireNonNegativeInteger(cellIndex, 'Viewer host hover cell');
    }
    if (this.getShownHostDataset() === null) return false;
    const cell = cellIndex === null ? null : this._cellIdentity().toOriginal([cellIndex])[0];
    if (position !== null) {
      requireExactKeys(
        position,
        ['x', 'y', 'z'],
        'Viewer host hover position'
      );
      for (const axis of ['x', 'y', 'z']) {
        if (!Number.isFinite(position[axis])) {
          throw viewerRefusal('host-hover-position',
            `Viewer host hover position ${axis} must be finite`
          );
        }
      }
    }
    return this._sendEvent({
      type: 'hover',
      cell,
      position
    });
  }

  /**
   * Notify Python of cell click
   * @param {number} cellIndex - Clicked cell index
   * @param {Object} options - Click options
   * @param {number} options.button - Mouse button (0=left, 1=middle, 2=right)
   * @param {boolean} options.shift - Shift key held
   * @param {boolean} options.ctrl - Ctrl/Cmd key held
   */
  async notifyClick(cellIndex, options) {
    if (!this._connected) {
      throw Object.assign(new Error('Viewer host event source is not connected'), { code: 'viewer-host-not-connected' });
    }
    requireNonNegativeInteger(cellIndex, 'Viewer host click cell');
    requireExactKeys(
      options,
      ['button', 'shift', 'ctrl'],
      'Viewer host click options'
    );
    if (
      !Number.isInteger(options.button) ||
      options.button < 0 ||
      options.button > 2
    ) {
      throw viewerRefusal('host-click-button',
        'Viewer host click button must be the integer 0, 1, or 2'
      );
    }
    if (
      typeof options.shift !== 'boolean' ||
      typeof options.ctrl !== 'boolean'
    ) {
      throw viewerRefusal('host-click-modifiers',
        'Viewer host click shift and ctrl must be booleans'
      );
    }
    if (this.getShownHostDataset() === null) return false;
    const event = {
      type: 'click',
      cell: this._cellIdentity().toOriginal([cellIndex])[0],
      button: options.button,
      shift: options.shift,
      ctrl: options.ctrl
    };
    return this._sendEvent(event);
  }

  /**
   * Tell Python which data mapping the viewer shows, when the notebook's
   * `cellucid` accepts the `data_mapping` event.
   *
   * @param {{origin: string, mapping: Object}} report - `origin` is why the
   *   mapping is what it is (`notebook`: the host's own `mapping.set`)
   * @returns {Promise<boolean>} Whether the event was sent.
   */
  async notifyDataMapping(report) {
    if (!this._connected) {
      throw Object.assign(new Error('Viewer host event source is not connected'), { code: 'viewer-host-not-connected' });
    }
    requireExactKeys(
      report,
      ['origin', 'mapping'],
      'Viewer host data-mapping report'
    );
    if (!VIEWER_HOST_DATA_MAPPING_ORIGINS.includes(report.origin)) {
      throw viewerRefusal('host-data-mapping-origin',
        `Viewer host data-mapping origin must be one of ${VIEWER_HOST_DATA_MAPPING_ORIGINS.join(', ')}`
      );
    }
    const mapping = validateDataMapping(report.mapping, {
      label: 'Viewer host data-mapping report'
    });
    return this._sendEvent({
      type: 'data_mapping',
      origin: report.origin,
      mapping
    });
  }

  /**
   * Notify Python that viewer is ready with dataset info
   * @param {Object} info - Dataset info
   * @param {number|null} info.dimensions - The dimension of the embedding
   *   shown (1, 2, or 3), or null when none is (the dataset stores none).
   *   The cells open and in the dataset come from the cell identity.
   */
  async notifyReady(info) {
    if (!this._connected) {
      throw Object.assign(new Error('Viewer host event source is not connected'), { code: 'viewer-host-not-connected' });
    }
    requireExactKeys(
      info,
      ['dimensions'],
      'Viewer host ready info'
    );
    const identity = this._cellIdentity();
    // Null: the viewer opened with no embedding shown (the dataset stores none).
    if (
      info.dimensions !== 1 &&
      info.dimensions !== 2 &&
      info.dimensions !== 3 &&
      info.dimensions !== null
    ) {
      throw viewerRefusal('host-ready-dimensions',
        'Viewer host ready dimensions must be exactly 1, 2, 3, or null'
      );
    }
    const event = {
      type: 'ready',
      n_cells: identity.n,
      n_obs: identity.nOriginal,
      dimensions: info.dimensions
    };
    return this._sendEvent(event);
  }

  /**
   * Send one result (`encodeViewerResult`), when the host accepts results.
   * Its cells are already original positions: the results publisher
   * (`app/viewer-host/results.js`) names them.
   *
   * @param {Parameters<typeof encodeViewerResult>[0]} result
   * @returns {boolean} Whether it was sent
   */
  notifyResult(result) {
    this._captureConnection('Viewer host result delivery');
    const { header, body } = encodeViewerResult(result);
    if (!this._protocol.events.has('result')) return false;
    this._channel.sendBinary(header, new Blob(body));
    return true;
  }

  /**
   * Say a result is gone.
   *
   * @param {{epoch: string, revision: number, kind: string, id: string}} removal
   * @returns {boolean} Whether it was sent
   */
  notifyResultRemoved(removal) {
    requireExactKeys(removal, ['epoch', 'revision', 'kind', 'id'], 'Viewer host result removal');
    if (!isViewerResultEpoch(removal.epoch)) throw viewerRefusal('host-result-removal-epoch', 'Viewer host result removal epoch must be an epoch');
    requireNonNegativeInteger(removal.revision, 'Viewer host result removal revision');
    if (!Object.hasOwn(VIEWER_RESULT_META_FIELDS, removal.kind)) {
      throw viewerRefusal('host-result-removal-kind', 'Viewer host result removal kind must be a result kind');
    }
    requireExactText(removal.id, 'Viewer host result removal id', { allowWhitespace: true });
    return this._sendEvent({
      type: 'result_removed',
      epoch: removal.epoch,
      revision: removal.revision,
      kind: removal.kind,
      id: removal.id
    });
  }

  /**
   * Send the inventory of every result of `epoch` at `revision`: the end of
   * a snapshot (a dataset opened, the channel opened again). `dataset` is the
   * host's dataset they describe, or null (the viewer shows another dataset,
   * and `items` is empty).
   *
   * @param {{epoch: string, dataset: string|null, revision: number, nObs: number,
   *   items: Array<{kind: string, id: string, revision: number}>}} inventory
   * @returns {boolean} Whether it was sent
   */
  notifyResults(inventory) {
    requireExactKeys(inventory, ['epoch', 'dataset', 'revision', 'nObs', 'items'], 'Viewer host results inventory');
    if (!isViewerResultEpoch(inventory.epoch)) throw viewerRefusal('host-results-epoch', 'Viewer host results epoch must be an epoch');
    if (inventory.dataset !== null) requireExactText(inventory.dataset, 'Viewer host results dataset');
    requireNonNegativeInteger(inventory.revision, 'Viewer host results revision');
    requireNonNegativeInteger(inventory.nObs, 'Viewer host results nObs');
    if (!Array.isArray(inventory.items)) throw viewerRefusal('host-results-items', 'Viewer host results items must be a list');
    if (inventory.dataset === null && inventory.items.length > 0) {
      throw viewerRefusal('host-results-other-dataset', 'Viewer host results of another dataset list nothing');
    }
    for (const item of inventory.items) {
      requireExactKeys(item, ['kind', 'id', 'revision'], 'Viewer host results item');
    }
    return this._sendEvent({
      type: 'results',
      epoch: inventory.epoch,
      dataset: inventory.dataset,
      revision: inventory.revision,
      nObs: inventory.nObs,
      items: inventory.items
    });
  }

  /**
   * Say which field the viewer colors by now.
   *
   * @param {{field: string|null, source: 'obs'|'var'|null, symbol: string|null}} colorBy
   *   `field` a gene's identifier (the var index) or an obs key; `symbol` the
   *   name the viewer shows for a gene when it differs from its identifier (a
   *   var column names the genes), else null
   * @returns {boolean} Whether it was sent
   */
  notifyColorBy(colorBy) {
    requireExactKeys(colorBy, ['field', 'source', 'symbol', 'cells_read'], 'Viewer host color-by report');
    const { field, source, symbol, cells_read: cellsRead } = colorBy;
    if ((field === null) !== (source === null)) {
      throw viewerRefusal('host-color-by-pair', 'Viewer host color-by names a field and its source, or neither');
    }
    if (symbol !== null && source !== 'var') {
      throw viewerRefusal('host-color-by-symbol', 'Viewer host color-by names a symbol only for a gene');
    }
    if (field !== null) {
      if (!isNameText(field)) throw viewerRefusal('host-text', 'Viewer host color-by field must be the name of a column or a gene');
      if (source !== 'obs' && source !== 'var') throw viewerRefusal('host-color-by-source', 'Viewer host color-by source must be obs or var');
    }
    if (symbol !== null && !isNameText(symbol)) throw viewerRefusal('host-text', 'Viewer host color-by symbol must be the name of a gene');
    // A gene read for the first open cells only (a gene sample): how many.
    if (cellsRead !== null && (source !== 'var' || !Number.isSafeInteger(cellsRead) || cellsRead < 0)) {
      throw viewerRefusal('host-color-by-cells', 'Viewer host color-by names the cells read only for a gene, as a count');
    }
    return this._sendEvent({
      type: 'color_by',
      field,
      source,
      symbol,
      cells_read: cellsRead
    });
  }

  // =========================================================================
  // PYTHON EVENT CALLBACKS (Python → Frontend)
  // =========================================================================

  /**
   * Register what carries out the host's actions: `handler({action, params})`
   * applies (or reads) the catalog's action `action` -- its parameters
   * checked by the action's schema, its typed arrays in place -- and resolves
   * to `{outcome, step}`: the action's outcome (JSON; a read's result) and
   * the history step it made as `{id, label}`, or null. A rejection is the
   * host's `command_error`. One handler: each action is answered once.
   *
   * @param {(action: {action: string, params: object}) => Promise<{outcome: unknown, step: {id: string, label: string}|null}>} handler
   */
  onAction(handler) {
    if (typeof handler !== 'function') {
      throw viewerRefusal('host-action-handler', 'Viewer host action handler must be a function');
    }
    if (this._actionHandler !== null) {
      throw viewerRefusal('host-action-handler-twice', 'Viewer host actions already have a handler');
    }
    this._actionHandler = handler;
  }

  /**
   * Register what runs an agent app's calls that come through the host
   * (`cellucid mcp`): `list(connection)` returns the MCP tools as that
   * connection may use them; `call({id, tool, args, agent, connection})`
   * runs one and answers it later with `sendAgentResult(id, result)`;
   * `cancel(id)` stops it; `answer(id, allowed)` answers the person's
   * question about it from the agent's app. One handler
   * (`app/agent/bridge/agent-calls.js` behind it).
   *
   * @param {{list: Function, call: Function, cancel: Function, answer: Function}} handler
   */
  onAgent(handler) {
    for (const name of ['list', 'call', 'cancel', 'answer']) {
      if (typeof handler?.[name] !== 'function') throw viewerRefusal('host-agent-handler', `Viewer host agent handler needs ${name}()`);
    }
    if (this._agentHandler !== null) {
      throw viewerRefusal('host-agent-handler-twice', 'Viewer host agent calls already have a handler');
    }
    this._agentHandler = handler;
  }

  /**
   * Answer an agent call (`agent_result`): its MCP tool result.
   * @param {string} requestId
   * @param {{content: object[], isError: boolean}} result
   * @returns {boolean} Whether it was sent
   */
  sendAgentResult(requestId, result) {
    if (!this._connected) return false;
    return this._sendAgentJson('agent_result', requestId, result);
  }

  /** What agent call `requestId`, which takes long, is doing now, in a line (`agent_progress`). */
  sendAgentProgress(requestId, message) {
    if (!this._connected) return false;
    requireExactText(requestId, 'Viewer host agent_progress requestId');
    return this._sendEvent({ type: 'agent_progress', requestId, message: String(message) });
  }

  /**
   * The person is asked about agent call `requestId` (`agent_asking`):
   * the card's question in one sentence, and what makes it cost (or null).
   * @param {string} requestId
   * @param {{message: string, detail: string|null}} question
   */
  sendAgentAsking(requestId, { message, detail = null }) {
    if (!this._connected) return false;
    requireExactText(requestId, 'Viewer host agent_asking requestId');
    return this._sendEvent({
      type: 'agent_asking',
      requestId,
      message: String(message),
      detail: detail === null ? null : String(detail)
    });
  }

  /** The person answered the question about agent call `requestId` (`agent_answered`). */
  sendAgentAnswered(requestId, allowed) {
    if (!this._connected) return false;
    requireExactText(requestId, 'Viewer host agent_answered requestId');
    return this._sendEvent({
      type: 'agent_answered',
      requestId,
      allowed: allowed === true
    });
  }

  /**
   * Register what loads a session file the host pushed: `handler({name,
   * replay, file})` loads the `.cellucid-session` bytes `file` (named `name`)
   * into the open dataset's history, or with `replay` applies one of its
   * histories again on the dataset, and resolves to `{history: {id, name},
   * head, report}`: the history shown, its step shown and what became of
   * every step replayed (null for a load). A rejection is the host's
   * `command_error`. One handler.
   *
   * @param {(load: {name: string, replay: {history: string|null, branch: string|null, mapping: object|null}|null, file: Uint8Array}) =>
   *   Promise<{history: {id: string, name: string}, head: string, report: object[]|null}>} handler
   */
  onLoadSession(handler) {
    if (typeof handler !== 'function') {
      throw viewerRefusal('host-session-load-handler', 'Viewer host session-load handler must be a function');
    }
    if (this._loadSessionHandler !== null) {
      throw viewerRefusal('host-session-load-handler-twice', 'Viewer host session loads already have a handler');
    }
    this._loadSessionHandler = handler;
  }

  /**
   * Tell the host the history changed (`history_changed`), when it accepts
   * that event and the viewer shows the host's dataset: a history of another
   * dataset is not the host's.
   *
   * @param {{kind: string, history: string, head: string, step: string|null, branch: string|null}} change
   * @returns {boolean} Whether it was sent
   */
  notifyHistoryChanged(change) {
    requireExactKeys(change, ['kind', 'history', 'head', 'step', 'branch'], 'Viewer host history change');
    const event = requireViewerHistoryChanged({
      type: 'history_changed',
      kind: change.kind,
      history: change.history,
      head: change.head,
      step: change.step,
      branch: change.branch
    });
    if (this.getShownHostDataset() === null) return false;
    return this._sendEvent(event);
  }

  /**
   * Register callback for generic messages
   * @param {Function} callback
   */
  onMessage(callback) {
    if (typeof callback !== 'function') {
      throw viewerRefusal('host-message-callback', 'Viewer host message callback must be a function');
    }
    this._messageCallbacks.add(callback);
  }

  /**
   * List datasets from server
   * @returns {Promise<DatasetMetadata[]>}
   */
  async listDatasets() {
    if (!this._connected || !this._config) {
      throw new DataSourceError(
        'Viewer host dataset listing requires an initialized connection',
        'viewer-host-not-connected',
        this.type
      );
    }
    const catalogOwner = this._beginCatalogGeneration(
      'Viewer host dataset listing was superseded'
    );
    const owner = {
      config: this._config,
      lifecycleRevision: this._lifecycleRevision,
      catalogRevision: catalogOwner.revision,
      catalogController: catalogOwner.controller,
    };

    try {
      const datasetList = await fetchDatasetList(
        owner.config.serverUrl,
        catalogOwner.controller.signal
      );
      this._assertCatalog(owner, 'Viewer host dataset listing');
      // The listing describes each store; it does not open one. Listing is a
      // startup step that holds the data controls, and opening belongs to
      // the dataset load (`getMetadata`), which a newer choice replaces.
      const summaries = await loadMetadataBatchAtomically(
        datasetList,
        catalogOwner.controller.signal,
        (dataset, signal) => this._describeStore(owner.config.serverUrl, dataset, signal),
        'Viewer host catalog metadata loading'
      );
      this._assertCatalog(owner, 'Viewer host dataset listing');

      this._beginCatalogGeneration(
        'Viewer host dataset listing was adopted'
      );
      this._datasetEntries = new Map(
        datasetList.map(dataset => [dataset.id, dataset])
      );
      this._datasetCache = new Map();
      return summaries;
    } catch (error) {
      if (
        catalogOwner.controller.signal.aborted ||
        owner.lifecycleRevision !== this._lifecycleRevision ||
        owner.catalogRevision !== this._catalogRevision ||
        owner.catalogController !== this._catalogController
      ) {
        throw viewerHostLifecycleSuperseded(
          'Viewer host dataset listing'
        );
      }
      throw error;
    }
  }

  /**
   * What the host reads at `name` as a path of its computer
   * (`requestHostDataset`), or null: this host reads none.
   *
   * @param {string} name
   * @returns {Promise<Readonly<{name: string, url: string}>|Readonly<{refused: string}>|null>}
   */
  async datasetAt(name) {
    if (this._config === null || !RUNTIMES_READING_PATHS.has(this._runtime)) return null;
    return requestHostDataset(this._config, name, this._lifecycleController?.signal ?? null);
  }

  _requireDatasetId(datasetId) {
    return requireExactText(
      datasetId,
      'Viewer host dataset id',
      { allowWhitespace: true }
    );
  }

  /**
   * One dataset as the server's listing names it now (`fetchDatasetList`),
   * adopted as the connection's entry for it.
   * @private
   */
  async _declaredNow(owner, id) {
    if (owner.signal === null) throw viewerHostLifecycleSuperseded('Viewer host dataset metadata');
    const datasetList = await fetchDatasetList(owner.config.serverUrl, owner.signal);
    this._assertConnection(owner, 'Viewer host dataset metadata');
    const dataset = datasetList.find(entry => entry.id === id);
    if (dataset === undefined) {
      throw new DataSourceError(
        `Viewer host dataset ${JSON.stringify(id)} is not declared by the current listing`,
        'viewer-host-no-such-dataset',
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
        `Viewer host dataset ${JSON.stringify(id)} is not declared by the current listing`,
        'viewer-host-no-such-dataset',
        this.type,
        { datasetId: id }
      );
    }
    return this._datasetEntries.get(id);
  }

  /**
   * Check if a specific dataset exists
   * @param {string} datasetId - Dataset ID
   * @returns {Promise<boolean>}
   */
  async hasDataset(datasetId) {
    if (!this._connected || !this._config) {
      throw new DataSourceError(
        'Viewer host dataset lookup requires an initialized connection',
        'viewer-host-not-connected',
        this.type
      );
    }
    const id = this._requireDatasetId(datasetId);

    if (this._datasetEntries.has(id)) {
      return true;
    }

    const datasets = await this.listDatasets();
    return datasets.some(dataset => dataset.id === id);
  }

  /**
   * Get metadata for a dataset
   * @param {string} datasetId
   * @returns {Promise<DatasetMetadata>}
   */
  async getMetadata(datasetId) {
    if (!this._connected || !this._config) {
      throw new DataSourceError(
        'Not connected',
        'viewer-host-not-connected',
        this.type
      );
    }
    const id = this._requireDatasetId(datasetId);

    // Opening the store belongs to the connection, not to one listing: the
    // dataset list is read again while a dataset opens (the controls list
    // every source when they start), and that must not cancel the open. The
    // open stands while the connection lasts and the dataset still names
    // the same store.
    const owner = {
      config: this._config,
      lifecycleRevision: this._lifecycleRevision,
      signal: this._lifecycleController?.signal ?? null,
    };
    // The store the server names now, asked at each opening: a file
    // rewritten since an earlier listing has another ETag, so it opens as
    // its new version, never as the one that listing named.
    const dataset = await this._declaredNow(owner, id);
    const key = servedStoreKey(owner.config.serverUrl, dataset);
    const opened = this._datasetCache.get(id);
    if (opened?.key === key) return opened.metadata;
    const existing = this._metadataInFlight.get(key);
    if (
      existing?.config === owner.config &&
      existing.lifecycleRevision === owner.lifecycleRevision
    ) {
      return existing.promise;
    }

    const inFlight = {
      config: owner.config,
      lifecycleRevision: owner.lifecycleRevision,
      promise: null,
    };
    inFlight.promise = (async () => {
      try {
        const metadata = await this._openAnnDataMetadata(owner, dataset);
        this._assertConnection(owner, 'Viewer host dataset metadata');
        const declared = this._datasetEntries.get(id);
        if (
          declared === undefined ||
          servedStoreKey(owner.config.serverUrl, declared) !== key
        ) {
          throw viewerHostLifecycleSuperseded(
            'Viewer host dataset metadata'
          );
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
    if (!this._connected || !this._config) {
      throw new DataSourceError(
        'Viewer host dataset URL requires an initialized connection',
        'viewer-host-not-connected',
        this.type
      );
    }
    const id = this._requireDeclaredDataset(datasetId).id;
    if (this._annData?.datasetId !== id) {
      throw new DataSourceError(
        `Viewer host dataset ${JSON.stringify(id)} is not open; load its metadata first`,
        'viewer-host-dataset-not-open',
        this.type,
        { datasetId: id }
      );
    }
    this.datasetId = id;
    return this._annData.source.getBaseUrl(id);
  }

  /**
   * Check if currently connected
   * @returns {boolean}
   */
  isConnected() {
    return this._connected && this._config !== null;
  }

  /**
   * Get connection info
   * @returns {{serverUrl: string|null, viewerId: string|null, status: string}}
   */
  getConnectionInfo() {
    return {
      serverUrl: this._config?.serverUrl || null,
      viewerId: this._config?.viewerId || null,
      status: this._connected ? 'connected' : 'disconnected'
    };
  }

  /**
   * Refresh cached data
   */
  refresh() {
    this._beginCatalogGeneration(
      'Viewer host metadata cache was refreshed'
    );
    this._datasetCache.clear();
    this._summaries.clear();
  }

  /**
   * Cleanup and disconnect
   */
  disconnect() {
    this._lifecycleRevision += 1;
    this._endCatalogGeneration(
      'Viewer host catalog was retired by disconnect'
    );
    cancel(this._initializationController, 'closed', 'Viewer host initialization was canceled by disconnect.');
    this._initializationController = null;
    cancel(this._lifecycleController, 'closed', 'The viewer host was disconnected.');
    this._lifecycleController = null;
    this._closeChannel();
    this._connected = false;
    this._config = null;
    this._protocol = EMPTY_VIEWER_HOST_PROTOCOL;
    this._datasetCache.clear();
    this._summaries.clear();
    this._datasetEntries.clear();
    this._releaseAnnData();
    this._messageCallbacks.clear();
    this._actionHandler = null;
    this._loadSessionHandler = null;
    this._agentHandler = null;
    this._endCallbacks.clear();
    this._reopenCallbacks.clear();
  }

  _closeChannel() {
    const channel = this._channel;
    this._channel = null;
    channel?.close();
  }

  destroy() {
    if (this._destroyed) return;
    this.disconnect();
    this._destroyed = true;
  }
}

/**
 * Create a ViewerHostDataSource instance
 * @param {ViewerHostConfig|null} [config]
 * @returns {ViewerHostDataSource}
 */
export function createViewerHostBridgeDataSource(
  config = getViewerHostConfig()
) {
  return new ViewerHostDataSource(config);
}
