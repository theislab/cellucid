/**
 * Data Source Interface and Base Utilities
 *
 * Provides a unified abstraction for data access that allows the app
 * to work with different data backends (the sample catalog, a file on this
 * computer, a link, a Cellucid server, a viewer opened by Python or R).
 */

import {
  getMetadataLoadSignal,
} from './metadata-load-contract.js';
import { compareCodePoints } from './data-mapping.js';
import { parseMappingEmbeddingPath } from './data-mapping-candidates.js';
import { validateFieldKey } from './field-key.js';
import { getTransferLog } from './transfer-log.js';
import {
  BYTE_SOURCE_FAILURES,
  ByteSourceError,
  fetchOnce,
  HOST_FAULTS,
  hostFaultOfStatus,
  hostFaultSentence,
  isTransientAnswer,
  ownFaultOf,
  isWebPageAnswer,
  spreadOf,
  transientStatusError,
  unansweredFault,
  withRetries,
} from '../formats/io/byte-source.js';
import { ResponseClock } from '../formats/io/link.js';
import { streamBytes } from '../formats/io/whole-bytes.js';
import { realmHosts, retryAfterMilliseconds } from '../formats/io/hosts.js';
import { isObjectRecord, requireObjectKeys } from '../utils/exact-record.js';
import { formatCountOf } from '../utils/format-units.js';
import { publicLink } from '../formats/io/link-credentials.js';
import { fileNameOfUrl, textWithPublicLinks } from '../formats/io/link-text.js';
import { throwIfAborted } from '../utils/abort.js';
import { ContractError } from '../utils/errors.js';

/**
 * @typedef {Object} DatasetStats
 * @property {number} n_cells - Number of cells/points
 * @property {number} n_genes - Number of genes
 * @property {number} n_obs_fields - Number of observation fields
 * @property {number} n_categorical_fields - Number of categorical fields
 * @property {number} n_continuous_fields - Number of continuous fields
 * @property {boolean} has_connectivity - Whether KNN data exists
 * @property {number|null} n_edges - Edge count; null without connectivity, or for a graph read straight from a file until its edges are read
 */

/**
 * @typedef {Object} DatasetObsField
 * @property {string} key - Field key/name
 * @property {'category'|'continuous'} kind - Field type
 * @property {number|null} [n_categories] - Number of categories (for
 *   categorical); null when they are found on first load (a direct AnnData
 *   string or boolean column)
 */

/**
 * @typedef {Object} DatasetSource
 * @property {string} name - Where the data comes from
 * @property {string} [url] - Its address
 * @property {string} [filename] - The file it was read from
 */

/**
 * @typedef {Object} DatasetCitation
 * @property {string} text - How to cite the dataset
 * @property {string} [url] - Its DOI or page
 */

/**
 * The identity of one open dataset: what the AnnData adapter states about the
 * file it reads (`BaseAnnDataAdapter.finalizeDirectIdentity`).
 *
 * @typedef {Object} DatasetMetadata
 * @property {string} id - The dataset id
 * @property {string} name - Human-readable display name
 * @property {string} description - Description (may be empty)
 * @property {DatasetStats} stats - Dataset statistics
 * @property {Object} embeddings - Exact available/default embedding metadata
 * @property {DatasetObsField[]} obs_fields - List of observation fields
 * @property {DatasetSource} [source] - Data source information
 * @property {DatasetCitation} [citation] - How to cite it
 * @property {string} [vector_field_default] - The vector field the dataset
 *   opens with (a launch's `vectorFieldDefault`)
 */

/**
 * What a dataset list shows about a dataset before it is opened: a catalog
 * describes its files from their metadata (`sources/anndata-catalog.js`); a
 * source that has opened its dataset lists the identity, which holds the
 * same members.
 *
 * @typedef {Object} DatasetSummary
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {{n_cells: number|null, n_genes: number|null}} stats - Null where a catalog lists the dataset and does not say
 * @property {ReadonlyArray<number>|null} [dimensions] - Of the embeddings it can be shown on; null where nobody said
 */

// ============================================================================
// PAYLOAD SIZES
// ============================================================================
// A response read whole (a catalog, a session, a served dataset list) is not
// capped by a fixed number: the only limit is the memory the browser grants,
// and a refused allocation is reported as a TOO_LARGE load error naming the
// bytes. A caller that knows a document's exact bound passes it.

/**
 * The exact error a byte ceiling refuses with.
 *
 * A ceiling fires on well-formed data that is merely too big, so the refusal
 * has to be told apart from a malformed document. It carries a code for the
 * same reason every other loader failure does: the UI names a cause from the
 * code and never from the message text, so a refusal that published no code
 * would be given somebody else's advice — "re-export it", which regenerates a
 * byte-identical file, or "check your network", which worked.
 *
 * @param {string} message
 * @param {Object} [details]
 * @returns {DataSourceError}
 */
export function payloadTooLargeError(message, details = {}) {
  return new DataSourceError(
    message,
    'payload-too-large',
    null,
    details
  );
}

/**
 * Allocate a payload buffer, reporting a refused allocation as a TOO_LARGE
 * load error that names the bytes (the browser's memory, not a fixed cap,
 * is the limit).
 *
 * @param {number} byteLength
 * @param {string} label
 * @returns {Uint8Array}
 */
export function allocatePayloadBytes(byteLength, label) {
  try {
    return new Uint8Array(byteLength);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw payloadTooLargeError(
      `${label}: the browser could not allocate ${formatCountOf(byteLength, 'byte')} ` +
      'for this payload (not enough memory)',
      { label, declaredBytes: byteLength }
    );
  }
}

function requireByteCeiling(maxBytes, label) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw Object.assign(new RangeError(
      `${label}: byte ceiling must be a non-negative safe integer, ` +
      `received ${String(maxBytes)}`
    ), { code: 'byte-ceiling' });
  }
  return maxBytes;
}

/**
 * Read a response body into one Uint8Array, canceling the source stream the
 * moment it grows past `maxBytes` or the read fails for any other reason.
 *
 * This enforces a *ceiling*, which is deliberately not the same contract as
 * the exact-output-length reader owned by the session gzip codec
 * (`app/session/codecs/gzip.js`): a transfer's encoded size is not known
 * before it arrives, so it can only be capped. Exact-length enforcement of
 * decompressed payloads is delegated to that codec's `gzipDecompress()`.
 *
 * @param {Response} response
 * @param {Object} options
 * @param {string} options.label - Payload identity for error messages
 * @param {number} options.maxBytes - Hard ceiling on transferred bytes
 * @param {AbortSignal|null} [options.signal]
 * @param {((loadedBytes: number, totalBytes: number|null) => void)|null} [options.onProgress]
 * @param {number|null} [options.totalBytes] - Declared transfer size, used for
 *   progress and as the preallocation size for the body buffer
 * @returns {Promise<Uint8Array>}
 */
export async function readBoundedBody(response, options) {
  const {
    label,
    maxBytes,
    signal = null,
    onProgress = null,
    totalBytes = null,
  } = options;
  requireByteCeiling(maxBytes, label);

  const body = response.body;
  if (
    body === null ||
    body === undefined ||
    typeof body.getReader !== 'function'
  ) {
    throw new DataSourceError(
      `${label}: response carried no readable body`,
      'response-no-body',
      null,
      { label }
    );
  }

  // A declared size within the ceiling is preallocated once, so the body is
  // copied straight into its final buffer. Without one (or when the body
  // outgrows it) chunks are kept and joined once at the end.
  const sizeHint = Number.isSafeInteger(totalBytes) && totalBytes > 0
    ? Math.min(totalBytes, maxBytes)
    : 0;
  let preallocated = sizeHint > 0 ? allocatePayloadBytes(sizeHint, label) : null;
  const chunks = [];
  let loadedBytes = 0;
  const reader = body.getReader();
  try {
    for (;;) {
      throwIfAborted(signal);
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array
        ? value
        : new Uint8Array(value);
      if (chunk.byteLength === 0) continue;
      const nextLoadedBytes = loadedBytes + chunk.byteLength;
      if (nextLoadedBytes > maxBytes) {
        throw payloadTooLargeError(
          `${label}: transfer of at least ${formatCountOf(nextLoadedBytes, 'byte')} exceeds ` +
          `its ${maxBytes}-byte ceiling`,
          { label, loadedBytes: nextLoadedBytes, maxBytes }
        );
      }
      if (preallocated !== null && nextLoadedBytes > preallocated.byteLength) {
        chunks.push(preallocated.subarray(0, loadedBytes));
        preallocated = null;
      }
      if (preallocated !== null) {
        preallocated.set(chunk, loadedBytes);
      } else {
        chunks.push(chunk);
      }
      loadedBytes = nextLoadedBytes;
      if (onProgress !== null) onProgress(loadedBytes, totalBytes);
    }
    throwIfAborted(signal);
  } catch (error) {
    // Whatever ended the read (ceiling, abort, a throwing progress callback,
    // or a network error) stops the transfer instead of letting it run on.
    await reader.cancel(error).catch(() => {});
    throw error;
  }

  if (preallocated !== null) {
    return loadedBytes === preallocated.byteLength
      ? preallocated
      : preallocated.slice(0, loadedBytes);
  }
  if (chunks.length === 1) return chunks[0];
  const merged = allocatePayloadBytes(loadedBytes, label);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Parse one JSON document, naming the only real limit on its size: the
 * engine's longest string (about 2^29 UTF-16 units in V8, 2^30 in Firefox).
 * A document longer than that cannot be parsed by any reader, so it is
 * reported as too large rather than as malformed.
 *
 * @param {Uint8Array} bytes
 * @param {string} label
 * @returns {any}
 */
export function parseJsonBytes(bytes, label) {
  let text;
  try {
    text = new TextDecoder().decode(bytes);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw payloadTooLargeError(
      `${label} (${formatCountOf(bytes.byteLength, 'byte')}) is longer than ` +
      'the longest text this browser can hold',
      { label, loadedBytes: bytes.byteLength }
    );
  }
  return JSON.parse(text);
}

/**
 * Read a response body as JSON. A metadata document has no fixed size limit;
 * a caller that knows a document's exact bound passes it as `maxBytes`.
 *
 * @param {Response} response
 * @param {Object} options
 * @param {string} options.label - Payload identity for error messages
 * @param {AbortSignal|null} [options.signal]
 * @param {number} [options.maxBytes]
 * @returns {Promise<any>}
 */
export async function readBoundedJson(response, options) {
  const {
    label,
    signal = null,
    maxBytes = Number.MAX_SAFE_INTEGER,
  } = options;
  const bytes = await readBoundedBody(response, {
    label,
    maxBytes,
    signal,
  });
  return parseJsonBytes(bytes, label);
}

// ============================================================================
// CATALOG FILES
// ============================================================================

/**
 * The one HTTP cache mode of every file a dataset catalog names
 * (`datasets.json`, a default session): revalidated with its host on every
 * request. A catalog republished at the same address lists files by path, and
 * a session is pinned by its digest; a copy reused without asking the host
 * (hosts such as GitHub Pages cache for minutes) would pair a new catalog with
 * an old session and refuse it. An unchanged file costs a conditional request
 * answered with 304.
 */
export const CATALOG_FILE_CACHE = 'no-cache';

/**
 * `fetch` that is never left hanging and rides out a host's transient
 * failures: a request is made again (`withRetries`, the byte reader's
 * repeats, their waits grown from the link's retransmission timeout) while
 * the host answers that it is busy or failing (HTTP 408, 429, 5xx, or a
 * rate limit it answers with 403), while its connection fails (GitHub Pages
 * answers a burst of requests with an occasional 503 that carries no CORS
 * headers, which a page sees only as a failed connection), and when it
 * stalls (no answer and no byte for the link's timeout, `ResponseClock`),
 * unless the failure shows it will stay (`worthAskingAgain`: the same error
 * status twice, or no answer twice), which is reported at once. It is sent
 * within its host's request budget (`formats/io/hosts.js`), and a wait the
 * host names (`Retry-After` where the host lets this page read it, a
 * budget's reset) is waited for exactly, never counted. The last answer is
 * returned as it is, busy or not, with its body already read; the caller
 * reports it. A connection still failing once the repeats are spent rejects
 * with an error naming the URL.
 *
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {{clock?: import('../formats/io/link.js').ResponseClock}} [options] - `clock`: the
 *   link the waits grow from and run on (a fresh one of real time; tests give a virtual one)
 * @returns {Promise<Response>}
 */
export async function fetchWhenNotBusy(url, init = {}, { clock = new ResponseClock() } = {}) {
  const { signal = null, ...rest } = init;
  // The last busy answer: returned as it is once asking again is over.
  let busy = null;
  let answer;
  try {
    answer = await withRetries(async () => {
      const got = await sendOnce(url, rest, signal, clock);
      const status = got.response.status;
      const said = got.bytes !== null && status >= 400 ? new TextDecoder().decode(got.bytes) : got.said;
      if (isTransientAnswer(got.response, said)) {
        busy = got;
        throw transientStatusError(got.response, url, said);
      }
      return got;
    }, { signal, clock, random: spreadOf(url) });
  } catch (error) {
    const answered = error instanceof ByteSourceError &&
      (error.code === BYTE_SOURCE_FAILURES.RATE_LIMITED || error.code === BYTE_SOURCE_FAILURES.UNAVAILABLE);
    if (!answered || busy === null || signal?.aborted) throw error;
    answer = busy;
  }
  return responseOf(answer);
}

/**
 * The one request of `fetchWhenNotBusy` and `fetchAnswer`, through the one
 * transport (`fetchOnce`), its body read (none for a `HEAD`).
 */
function sendOnce(url, init, signal, clock) {
  return fetchOnce(url, init, { fetchImpl: globalThis.fetch, signal, clock, wantsBody: () => init.method !== 'HEAD' });
}

/** A `fetchOnce` answer as a `Response`, its body the bytes read. */
function responseOf({ response, bytes }) {
  const bodiless = [101, 103, 204, 205, 304].includes(response.status);
  const answered = new Response(bodiless ? null : bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
  // The final address after redirects, as `fetch` reports it.
  if (response.url) Object.defineProperty(answered, 'url', { value: response.url });
  return answered;
}

/**
 * `fetch` asked once, whatever it answers, through the one transport
 * (`fetchOnce`): sent within its host's request budget, never left hanging
 * (a host that stops answering fails it as stalled), and a request that got
 * no answer fails as one (`isUnanswered`, with its host, for the sentence
 * that says who is at fault), never as the browser's bare `TypeError`. For a
 * request never asked again: a person's "Try again" (`fetchCatalogFile`),
 * a Cellucid server's (`remote-source.js`: its failures are terminal).
 *
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {{clock?: import('../formats/io/link.js').ResponseClock}} [options]
 * @returns {Promise<Response>}
 */
export async function fetchAnswer(url, init = {}, { clock = new ResponseClock() } = {}) {
  const { signal = null, ...rest } = init;
  return responseOf(await sendOnce(url, rest, signal, clock));
}

/**
 * Fetch one file a dataset catalog names, revalidated with its host
 * ({@link CATALOG_FILE_CACHE}); a caller cannot choose another cache mode.
 * What it transfers is counted in the Transfers log under the link that owns
 * the URL, if any.
 *
 * A busy host is asked again ({@link fetchWhenNotBusy}) unless `askOnce` is
 * set. A person's "Try again" sets it: once a failure is on screen the person
 * decides when to ask again, so their retry is one request whose answer is
 * shown at once, not a schedule of requests running behind their notice
 * ({@link fetchAnswer}: still within the host's budget, never left hanging,
 * and a request without an answer said as one).
 *
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {{askOnce?: boolean}} [options]
 * @returns {Promise<Response>}
 */
export async function fetchCatalogFile(url, init, options = {}) {
  if (init !== undefined && init !== null && Object.hasOwn(init, 'cache')) {
    throw new ContractError('catalog-cache-mode',
      'Catalog files are always revalidated; a request cannot choose its cache mode.'
    );
  }
  const askOnce = requireAskOnce(options, 'Catalog file request');
  const request = { ...init, cache: CATALOG_FILE_CACHE };
  const response = await (askOnce ? fetchAnswer(url, request) : fetchWhenNotBusy(url, request));
  const length = Number(response.headers?.get?.('Content-Length'));
  getTransferLog().record(url, { bytes: Number.isSafeInteger(length) ? length : 0 });
  return response;
}

/**
 * The kinds of data source failure: the category a reader acts on (which
 * advice, whether asking again may help), read from a failure's `kind`.
 */
export const DataSourceErrorKind = {
  NOT_FOUND: 'NOT_FOUND',
  FILE_NOT_FOUND: 'FILE_NOT_FOUND',
  INVALID_FORMAT: 'INVALID_FORMAT',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  NETWORK_ERROR: 'NETWORK_ERROR',
  // A well-formed payload that is simply bigger than a browser ceiling. Kept
  // apart from INVALID_FORMAT because the two need opposite advice: one asks
  // for a re-export, the other says the export is fine and the browser is not.
  TOO_LARGE: 'TOO_LARGE',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNSUPPORTED: 'UNSUPPORTED'
};

/**
 * The rules a data source failure is raised by: each failure's `code`, with
 * the kind of failure it is (`DataSourceErrorKind`, or null for one whose
 * cause is told as it is). A failure of another class that a reader treats
 * as a data source's (a refused allocation, a file the reader cannot open)
 * carries a code and kind of this table too.
 */
export const DATA_SOURCE_ERROR_CODES = Object.freeze({
  // NOT_FOUND: what was asked for is not there.
  'catalog-no-such-dataset': DataSourceErrorKind.NOT_FOUND,
  'cellxgene-not-in-census': DataSourceErrorKind.NOT_FOUND,
  'fetch-no-such-resource': DataSourceErrorKind.NOT_FOUND,
  'fetch-web-page': DataSourceErrorKind.NOT_FOUND,
  'figshare-no-such-doi': DataSourceErrorKind.NOT_FOUND,
  'figshare-no-such-file': DataSourceErrorKind.NOT_FOUND,
  'figshare-no-such-item': DataSourceErrorKind.NOT_FOUND,
  'file-source-other-dataset': DataSourceErrorKind.NOT_FOUND,
  'geo-no-files': DataSourceErrorKind.NOT_FOUND,
  'geo-no-such-file': DataSourceErrorKind.NOT_FOUND,
  'github-no-such-item': DataSourceErrorKind.NOT_FOUND,
  'host-no-such-file': DataSourceErrorKind.NOT_FOUND,
  'huggingface-no-such-dataset': DataSourceErrorKind.NOT_FOUND,
  'huggingface-no-such-file': DataSourceErrorKind.NOT_FOUND,
  'link-dataset-not-open': DataSourceErrorKind.NOT_FOUND,
  'link-folder-no-such-file': DataSourceErrorKind.NOT_FOUND,
  'link-no-such-dataset': DataSourceErrorKind.NOT_FOUND,
  'link-not-a-catalog': DataSourceErrorKind.NOT_FOUND,
  'local-no-file': DataSourceErrorKind.NOT_FOUND,
  'local-no-such-dataset': DataSourceErrorKind.NOT_FOUND,
  'no-dataset-open': DataSourceErrorKind.NOT_FOUND,
  'sample-dataset-not-open': DataSourceErrorKind.NOT_FOUND,
  'sample-no-such-dataset': DataSourceErrorKind.NOT_FOUND,
  'server-dataset-changed': DataSourceErrorKind.NOT_FOUND,
  'server-dataset-not-open': DataSourceErrorKind.NOT_FOUND,
  'server-no-such-dataset': DataSourceErrorKind.NOT_FOUND,
  'server-not-cellucid': DataSourceErrorKind.NOT_FOUND,
  'source-type-unknown': DataSourceErrorKind.NOT_FOUND,
  'viewer-host-dataset-not-open': DataSourceErrorKind.NOT_FOUND,
  'viewer-host-no-such-dataset': DataSourceErrorKind.NOT_FOUND,
  'zenodo-no-such-record': DataSourceErrorKind.NOT_FOUND,
  // FILE_NOT_FOUND: a file of this computer is not where it was.
  'folder-entry-gone': DataSourceErrorKind.FILE_NOT_FOUND,
  'handle-gone': DataSourceErrorKind.FILE_NOT_FOUND,
  // INVALID_FORMAT: what was given is not in a form Cellucid reads.
  'anndata-defaults-value': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-address': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-address-outside': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-address-spelling': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-citation-text': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-cells': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-citation-url': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-dataset-id': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-dataset-id-twice': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-default': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-dimensions': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-empty': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-entry-unlisted': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-file-version': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-keys': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-license': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-list-facts': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-name': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-names-no-default': DataSourceErrorKind.NOT_FOUND,
  'catalog-path-format': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-path-twice': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-record': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-schema': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-session-bytes': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-session-path': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-session-sha256': DataSourceErrorKind.INVALID_FORMAT,
  'catalog-version': DataSourceErrorKind.INVALID_FORMAT,
  'cellxgene-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'cellxgene-no-release': DataSourceErrorKind.INVALID_FORMAT,
  'dropbox-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'figshare-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'file-source-file-set-form': DataSourceErrorKind.INVALID_FORMAT,
  'file-source-input-form': DataSourceErrorKind.INVALID_FORMAT,
  'file-source-store-address': DataSourceErrorKind.INVALID_FORMAT,
  'gdrive-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'geo-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'github-path-form': DataSourceErrorKind.INVALID_FORMAT,
  'http-catalog-query': DataSourceErrorKind.INVALID_FORMAT,
  'http-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'huggingface-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'huggingface-no-commit': DataSourceErrorKind.INVALID_FORMAT,
  'identity-connectivity-flag': DataSourceErrorKind.INVALID_FORMAT,
  'identity-count': DataSourceErrorKind.INVALID_FORMAT,
  'identity-dataset-id': DataSourceErrorKind.INVALID_FORMAT,
  'identity-default-dimension': DataSourceErrorKind.INVALID_FORMAT,
  'identity-default-dimension-without-embedding': DataSourceErrorKind.INVALID_FORMAT,
  'identity-description': DataSourceErrorKind.INVALID_FORMAT,
  'identity-display-name': DataSourceErrorKind.INVALID_FORMAT,
  'identity-edges-without-graph': DataSourceErrorKind.INVALID_FORMAT,
  'identity-embedding-columns': DataSourceErrorKind.INVALID_FORMAT,
  'identity-embedding-default-item': DataSourceErrorKind.INVALID_FORMAT,
  'identity-embedding-defaults': DataSourceErrorKind.INVALID_FORMAT,
  'identity-embedding-defaults-dimensions': DataSourceErrorKind.INVALID_FORMAT,
  'identity-embedding-dimension': DataSourceErrorKind.INVALID_FORMAT,
  'identity-embedding-items': DataSourceErrorKind.INVALID_FORMAT,
  'identity-embedding-order': DataSourceErrorKind.INVALID_FORMAT,
  'identity-embedding-path': DataSourceErrorKind.INVALID_FORMAT,
  'identity-field-counts': DataSourceErrorKind.INVALID_FORMAT,
  'identity-id-differs': DataSourceErrorKind.INVALID_FORMAT,
  'identity-keys': DataSourceErrorKind.INVALID_FORMAT,
  'identity-listed-dataset': DataSourceErrorKind.INVALID_FORMAT,
  'identity-obs-field': DataSourceErrorKind.INVALID_FORMAT,
  'identity-obs-field-kind': DataSourceErrorKind.INVALID_FORMAT,
  'identity-obs-field-kinds-counted': DataSourceErrorKind.INVALID_FORMAT,
  'identity-obs-field-twice': DataSourceErrorKind.INVALID_FORMAT,
  'identity-obs-fields': DataSourceErrorKind.INVALID_FORMAT,
  'identity-obs-fields-length': DataSourceErrorKind.INVALID_FORMAT,
  'identity-record': DataSourceErrorKind.INVALID_FORMAT,
  'identity-stats': DataSourceErrorKind.INVALID_FORMAT,
  'identity-text': DataSourceErrorKind.INVALID_FORMAT,
  'link-empty': DataSourceErrorKind.INVALID_FORMAT,
  'link-not-a-session': DataSourceErrorKind.INVALID_FORMAT,
  'link-not-web-address': DataSourceErrorKind.INVALID_FORMAT,
  'link-provider-reference-form': DataSourceErrorKind.INVALID_FORMAT,
  'link-session-unread': DataSourceErrorKind.INVALID_FORMAT,
  'link-unrecognized': DataSourceErrorKind.INVALID_FORMAT,
  'local-file-not-openable': DataSourceErrorKind.INVALID_FORMAT,
  'local-folder-not-openable': DataSourceErrorKind.INVALID_FORMAT,
  'onedrive-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'onedrive-page': DataSourceErrorKind.INVALID_FORMAT,
  'response-no-body': DataSourceErrorKind.INVALID_FORMAT,
  'sample-catalog-misconfigured': DataSourceErrorKind.INVALID_FORMAT,
  'sample-catalog-unset': DataSourceErrorKind.INVALID_FORMAT,
  'server-answer-json': DataSourceErrorKind.INVALID_FORMAT,
  'server-content-type': DataSourceErrorKind.INVALID_FORMAT,
  'source-no-base-url': DataSourceErrorKind.INVALID_FORMAT,
  'source-no-dataset-id': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-address': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-defaults': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-dimensions': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-element': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-encoding': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-id': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-integer-unsafe': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-keys': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-outliers': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-outliers-fields': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-outliers-incomplete': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-outliers-min-points': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-outliers-vector': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-record': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-schema': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-text': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-text-invisible': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-text-padded': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-totals': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-totals-incomplete': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-totals-over': DataSourceErrorKind.INVALID_FORMAT,
  'uns-cellucid-value-type': DataSourceErrorKind.INVALID_FORMAT,
  'zenodo-link-form': DataSourceErrorKind.INVALID_FORMAT,
  'zenodo-no-file-listing': DataSourceErrorKind.INVALID_FORMAT,
  // PERMISSION_DENIED: who holds it does not let this site read it.
  'figshare-private-link': DataSourceErrorKind.PERMISSION_DENIED,
  'folder-entry-refused': DataSourceErrorKind.PERMISSION_DENIED,
  'gdrive-download-off': DataSourceErrorKind.PERMISSION_DENIED,
  'gdrive-flagged': DataSourceErrorKind.PERMISSION_DENIED,
  'gdrive-not-shared': DataSourceErrorKind.PERMISSION_DENIED,
  'gdrive-private': DataSourceErrorKind.PERMISSION_DENIED,
  'handle-refused': DataSourceErrorKind.PERMISSION_DENIED,
  'handle-unread': DataSourceErrorKind.PERMISSION_DENIED,
  'handle-unreadable': DataSourceErrorKind.PERMISSION_DENIED,
  'host-file-no-cors': DataSourceErrorKind.PERMISSION_DENIED,
  'host-no-cors': DataSourceErrorKind.PERMISSION_DENIED,
  'host-refused': DataSourceErrorKind.PERMISSION_DENIED,
  'onedrive-not-shared': DataSourceErrorKind.PERMISSION_DENIED,
  // NETWORK_ERROR: the host or the connection did not give it.
  'api-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'cellxgene-releases-unreadable': DataSourceErrorKind.NETWORK_ERROR,
  'fetch-failed': DataSourceErrorKind.NETWORK_ERROR,
  'fetch-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'figshare-bot-check': DataSourceErrorKind.NETWORK_ERROR,
  'figshare-host-unreachable': DataSourceErrorKind.NETWORK_ERROR,
  'figshare-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'figshare-unreachable': DataSourceErrorKind.NETWORK_ERROR,
  'gdrive-download-limited': DataSourceErrorKind.NETWORK_ERROR,
  'gdrive-held-back': DataSourceErrorKind.NETWORK_ERROR,
  'gdrive-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'gdrive-quota-spent': DataSourceErrorKind.NETWORK_ERROR,
  'geo-unreachable': DataSourceErrorKind.NETWORK_ERROR,
  'github-read-failed': DataSourceErrorKind.NETWORK_ERROR,
  'github-size-unknown': DataSourceErrorKind.NETWORK_ERROR,
  'github-unreachable': DataSourceErrorKind.NETWORK_ERROR,
  'host-connection': DataSourceErrorKind.NETWORK_ERROR,
  'host-failing': DataSourceErrorKind.NETWORK_ERROR,
  'host-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'host-limiting': DataSourceErrorKind.NETWORK_ERROR,
  'host-no-answer': DataSourceErrorKind.NETWORK_ERROR,
  'host-offline': DataSourceErrorKind.NETWORK_ERROR,
  'host-refusing': DataSourceErrorKind.NETWORK_ERROR,
  'host-silent': DataSourceErrorKind.NETWORK_ERROR,
  'host-unreachable': DataSourceErrorKind.NETWORK_ERROR,
  'host-unreachable-or-no-cors': DataSourceErrorKind.NETWORK_ERROR,
  'huggingface-unreachable': DataSourceErrorKind.NETWORK_ERROR,
  'link-copy-changed': DataSourceErrorKind.NETWORK_ERROR,
  'link-copy-none': DataSourceErrorKind.NETWORK_ERROR,
  'link-copy-part': DataSourceErrorKind.NETWORK_ERROR,
  'link-copy-unread': DataSourceErrorKind.NETWORK_ERROR,
  'link-download-failed': DataSourceErrorKind.NETWORK_ERROR,
  'link-download-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'link-download-short': DataSourceErrorKind.NETWORK_ERROR,
  'link-host-silent': DataSourceErrorKind.NETWORK_ERROR,
  'link-none-open': DataSourceErrorKind.NETWORK_ERROR,
  'link-unanswered': DataSourceErrorKind.NETWORK_ERROR,
  'onedrive-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'onedrive-item-incomplete': DataSourceErrorKind.NETWORK_ERROR,
  'server-connecting': DataSourceErrorKind.NETWORK_ERROR,
  'server-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'server-not-connected': DataSourceErrorKind.NETWORK_ERROR,
  'server-refusal': DataSourceErrorKind.NETWORK_ERROR,
  'server-request-failed': DataSourceErrorKind.NETWORK_ERROR,
  'viewer-channel-lost': DataSourceErrorKind.NETWORK_ERROR,
  'viewer-host-http-error': DataSourceErrorKind.NETWORK_ERROR,
  'viewer-host-not-connected': DataSourceErrorKind.NETWORK_ERROR,
  'zenodo-unreachable': DataSourceErrorKind.NETWORK_ERROR,
  // TOO_LARGE: well formed, but larger than this browser can hold.
  'allocation-refused': DataSourceErrorKind.TOO_LARGE,
  'graph-build-too-large': DataSourceErrorKind.TOO_LARGE,
  'graph-check-too-large': DataSourceErrorKind.TOO_LARGE,
  'payload-too-large': DataSourceErrorKind.TOO_LARGE,
  // VALIDATION_ERROR: readable, but not what it says it is or must be.
  'anndata-no-cells': DataSourceErrorKind.VALIDATION_ERROR,
  'catalog-id-mismatch': DataSourceErrorKind.VALIDATION_ERROR,
  'gdrive-other-file-picked': DataSourceErrorKind.VALIDATION_ERROR,
  'geo-files-incomplete': DataSourceErrorKind.VALIDATION_ERROR,
  'geo-several-datasets': DataSourceErrorKind.VALIDATION_ERROR,
  'field-name-undisplayable': DataSourceErrorKind.VALIDATION_ERROR,
  'handle-changed': DataSourceErrorKind.VALIDATION_ERROR,
  'launch-link-conflict': DataSourceErrorKind.VALIDATION_ERROR,
  'launch-link-dataset': DataSourceErrorKind.VALIDATION_ERROR,
  'launch-link-no-data': DataSourceErrorKind.VALIDATION_ERROR,
  'launch-link-parameter': DataSourceErrorKind.VALIDATION_ERROR,
  'launch-link-viewer': DataSourceErrorKind.VALIDATION_ERROR,
  'link-folder-several-openable': DataSourceErrorKind.VALIDATION_ERROR,
  'sample-catalog-link-form': DataSourceErrorKind.VALIDATION_ERROR,
  'served-dataset-mismatch': DataSourceErrorKind.VALIDATION_ERROR,
  'server-answer-contract': DataSourceErrorKind.VALIDATION_ERROR,
  // UNSUPPORTED: readable, but not something Cellucid opens this way.
  'catalog-compression-unreadable': DataSourceErrorKind.UNSUPPORTED,
  'cellxgene-collection': DataSourceErrorKind.UNSUPPORTED,
  'cellxgene-version-link': DataSourceErrorKind.UNSUPPORTED,
  'dropbox-folder': DataSourceErrorKind.UNSUPPORTED,
  'figshare-doi-elsewhere': DataSourceErrorKind.UNSUPPORTED,
  'figshare-download-link': DataSourceErrorKind.UNSUPPORTED,
  'file-archive-of-other-data': DataSourceErrorKind.UNSUPPORTED,
  'file-breaks-format': DataSourceErrorKind.UNSUPPORTED,
  'file-container-no-format': DataSourceErrorKind.UNSUPPORTED,
  'file-empty': DataSourceErrorKind.UNSUPPORTED,
  'file-feature-unreadable': DataSourceErrorKind.UNSUPPORTED,
  'file-hdf5-damaged': DataSourceErrorKind.UNSUPPORTED,
  'file-incomplete': DataSourceErrorKind.UNSUPPORTED,
  'file-layout-refused': DataSourceErrorKind.UNSUPPORTED,
  'file-lfs-pointer': DataSourceErrorKind.UNSUPPORTED,
  'file-name-bytes-disagree': DataSourceErrorKind.UNSUPPORTED,
  'file-not-hdf5': DataSourceErrorKind.UNSUPPORTED,
  'file-parquet-damaged': DataSourceErrorKind.UNSUPPORTED,
  'file-rds-damaged': DataSourceErrorKind.UNSUPPORTED,
  'file-store-damaged': DataSourceErrorKind.UNSUPPORTED,
  'file-store-incomplete': DataSourceErrorKind.UNSUPPORTED,
  'file-stream-format-unnamed': DataSourceErrorKind.UNSUPPORTED,
  'file-web-page': DataSourceErrorKind.UNSUPPORTED,
  'folder-format-needs-folder': DataSourceErrorKind.UNSUPPORTED,
  'folder-no-count-matrix': DataSourceErrorKind.UNSUPPORTED,
  'folder-of-stores': DataSourceErrorKind.UNSUPPORTED,
  'gdrive-document': DataSourceErrorKind.UNSUPPORTED,
  'gdrive-folder': DataSourceErrorKind.UNSUPPORTED,
  'gdrive-key-refused': DataSourceErrorKind.UNSUPPORTED,
  'gdrive-not-configured': DataSourceErrorKind.UNSUPPORTED,
  'geo-dataset-incomplete': DataSourceErrorKind.UNSUPPORTED,
  'geo-file-not-a-dataset': DataSourceErrorKind.UNSUPPORTED,
  'geo-file-unread': DataSourceErrorKind.UNSUPPORTED,
  'geo-nothing-openable': DataSourceErrorKind.UNSUPPORTED,
  'host-other-release': DataSourceErrorKind.UNSUPPORTED,
  'link-file-not-openable': DataSourceErrorKind.UNSUPPORTED,
  'link-folder-nothing-openable': DataSourceErrorKind.UNSUPPORTED,
  'link-format-refused': DataSourceErrorKind.UNSUPPORTED,
  'link-is-a-session': DataSourceErrorKind.UNSUPPORTED,
  'link-web-page': DataSourceErrorKind.UNSUPPORTED,
  'onedrive-folder': DataSourceErrorKind.UNSUPPORTED,
  'onedrive-needs-sign-in': DataSourceErrorKind.UNSUPPORTED,
  'onedrive-not-a-file': DataSourceErrorKind.UNSUPPORTED,
  'storage-full': DataSourceErrorKind.UNSUPPORTED,
  'subsample-column-past-width': DataSourceErrorKind.UNSUPPORTED,
  'subsample-embedding-not-numeric': DataSourceErrorKind.UNSUPPORTED,
  'subsample-field-not-categorical': DataSourceErrorKind.UNSUPPORTED,
  'subsample-no-2d-embedding': DataSourceErrorKind.UNSUPPORTED,
  'subsample-no-such-embedding': DataSourceErrorKind.UNSUPPORTED,
  'subsample-no-such-field': DataSourceErrorKind.UNSUPPORTED,
  'zarr-array-not-store': DataSourceErrorKind.UNSUPPORTED,
  'zarr-metadata-hidden': DataSourceErrorKind.UNSUPPORTED,
  'zarr-not-served': DataSourceErrorKind.UNSUPPORTED,
  // null: no category: the cause is told as it is.
  'catalog-entry-unopened': null,
  'link-open-failed': null,
  'opening-failed': null,
});

const DATA_SOURCE_ERROR_KINDS = new Set(Object.values(DataSourceErrorKind));
for (const [code, kind] of Object.entries(DATA_SOURCE_ERROR_CODES)) {
  if (kind !== null && !DATA_SOURCE_ERROR_KINDS.has(kind)) throw new ContractError('data-source-kind-unknown', `The data source code ${code} names no kind of failure: ${kind}.`);
}

/**
 * The code of the data source failure an error is, when it carries one of
 * `DATA_SOURCE_ERROR_CODES`, else `otherwise`: a failure raised again in
 * other words keeps the rule its cause broke.
 *
 * @param {unknown} error
 * @param {string} otherwise - A code of `DATA_SOURCE_ERROR_CODES`
 * @returns {string}
 */
export function dataSourceCodeOf(error, otherwise) {
  const code = error !== null && typeof error === 'object' ? /** @type {{code?: unknown}} */ (error).code : undefined;
  return typeof code === 'string' && Object.hasOwn(DATA_SOURCE_ERROR_CODES, code) ? code : otherwise;
}

/** Error details with the links they name (`input`, `url`) in public form. */
function publicDetails(details) {
  if (details === null || typeof details !== 'object') return details;
  const named = {};
  for (const key of ['input', 'url']) {
    if (typeof details[key] === 'string') named[key] = publicLink(details[key]);
  }
  return Object.keys(named).length === 0 ? details : { ...details, ...named };
}

/**
 * Custom error class for data source operations.
 *
 * A failure names a link by its public form (`textWithPublicLinks`,
 * `formats/io/link-text.js`) in its message and in `details.input` and
 * `details.url`: what is shown and logged never holds a link's access key,
 * whichever site raised it.
 */
export class DataSourceError extends Error {
  /**
   * @param {string} message - Error message
   * @param {string} code - The rule it is raised by: a key of
   *   `DATA_SOURCE_ERROR_CODES`, whose kind becomes `kind`
   * @param {string|null} [source] - Source type that generated the error
   * @param {Object} [details] - Additional error details
   */
  constructor(message, code, source, details = {}) {
    if (!Object.hasOwn(DATA_SOURCE_ERROR_CODES, code)) {
      throw new ContractError('data-source-error-code', `A data source failure names its rule by a code of DATA_SOURCE_ERROR_CODES, not ${JSON.stringify(code)}`);
    }
    super(textWithPublicLinks(message));
    this.name = 'DataSourceError';
    this.code = code;
    /** @type {string|null} */
    this.kind = DATA_SOURCE_ERROR_CODES[code];
    this.source = source;
    this.details = publicDetails(details);
  }

}

/**
 * A failure whose message is written for the person who asked for the data:
 * it says what is wrong with *their* data and what to do (a link that names
 * two files, a file with no cells, an AnnData file too old to read).
 * It is shown as it is, never replaced by a generic cause. The mark is a
 * detail, so it survives the AnnData reader worker's error serialization.
 *
 * @param {string} message
 * @param {string} code - A key of `DATA_SOURCE_ERROR_CODES`
 * @param {string|null} [source]
 * @param {Object} [details]
 * @returns {DataSourceError}
 */
export function explainedFailure(message, code, source, details = {}) {
  return new DataSourceError(message, code, source, { ...details, explained: true });
}

/**
 * A dataset asked of a source that does not hold it (any more): a session
 * file, a kept entry or a listing of before names one that was renamed or
 * taken out since. `place` begins the sentence with its verb ("The samples hold").
 *
 * @param {string} place
 * @param {string} code
 * @param {string} source
 * @param {string} datasetId
 * @returns {DataSourceError}
 */
export function datasetGoneFailure(place, code, source, datasetId) {
  return explainedFailure(`${place} no such dataset now; it may have been renamed or taken out.`, code, source, { datasetId });
}

/** The data source code of each host fault (`HOST_FAULTS`). */
const HOST_FAULT_CODES = Object.freeze({
  failing: 'host-failing',
  limiting: 'host-limiting',
  refusing: 'host-refusing',
  silent: 'host-silent',
  refused: 'host-refused',
  missing: 'host-no-such-file',
  own: 'server-refusal',
  offline: 'host-offline',
  connection: 'host-connection',
});

/**
 * The host faults asking again may cure (the person is offered Try again
 * first): a Cellucid server's own once what it says was done.
 */
export const PASSING_HOST_FAULTS = Object.freeze(new Set(['failing', 'limiting', 'refusing', 'silent', 'own', 'offline', 'connection']));

/**
 * A host that did not give what was asked for, said as who is at fault
 * (`hostFaultSentence`, `HOST_FAULTS`): the host failing or limiting on its
 * side, refusing this network for now, the link's permissions, nothing at
 * the address, or this computer offline. A failure written for the person
 * (`explainedFailure`); the faults that may pass (`PASSING_HOST_FAULTS`) are
 * never settled (`classifyDataSourceFailure`), so Try again comes first.
 * `details.hostFault` keeps what built it, so the link source names the
 * provider the host serves (`LinkDataSource`: "NCBI GEO
 * (ftp.ncbi.nlm.nih.gov)") and turns a refusal of a provider whose files
 * are all public into `refusing`.
 *
 * @param {{kind?: string, host: string, status?: number|null, what: string,
 *   service?: string|null, retryAfterMs?: number|null, also?: string|null, code?: string|null, words?: string|null}} fault
 *   `kind`: from `HOST_FAULTS`, by default the status's (`hostFaultOfStatus`);
 *   `what`: what was asked for, a noun phrase ("GSE1_x.h5ad", "the file list
 *   of GSE1"); `service`: the provider the host serves, when known; `code`,
 *   `words`: a Cellucid server's own (`ownFaultOf`)
 * @param {Object} [details] - `cause`: what it keeps under Details (the
 *   requests that met it, `hostFaultCause`), or null
 * @returns {DataSourceError}
 */
export function hostFaultFailure({ kind = null, host, status = null, what, service = null, retryAfterMs = null, also = null, code = null, words = null }, { cause = null, ...details } = {}) {
  const fault = {
    kind: kind ?? hostFaultOfStatus(status), host, status, what, service, retryAfterMs,
    ...(also === null ? {} : { also }), ...(code === null ? {} : { code, words }),
  };
  if (!HOST_FAULTS.includes(fault.kind)) throw new ContractError('host-fault-status', `No host fault for HTTP ${status}.`);
  return explainedFailure(hostFaultSentence(fault), HOST_FAULT_CODES[fault.kind], 'link', {
    ...details,
    ...(cause === null ? {} : { cause }),
    ...(status === null ? {} : { status }),
    host,
    hostFault: fault,
  });
}

/**
 * A failure with a sentence said after its own, wherever it is said again
 * (a host fault: `details.hostFault.also`; one a caller words anew:
 * `details.also`).
 *
 * @param {any} error
 * @param {string} words
 * @returns {any}
 */
export function alsoSaid(error, words) {
  const fault = error?.details?.hostFault ?? null;
  if (fault !== null) {
    const { hostFault, cause, ...details } = error.details;
    return hostFaultFailure({ ...fault, also: words }, { ...details, also: words, cause: hostFaultCause(error) });
  }
  if (!(error instanceof Error)) return error;
  error.message = `${error.message} ${words}`;
  /** @type {any} */ (error).details = { .../** @type {any} */ (error).details, also: words };
  return error;
}

/**
 * A provider's answer that is not OK, as its host fault, or null when its
 * status names none (`hostFaultOfStatus`: a 5xx, 408 or 429): the wait a
 * limiting host names (`Retry-After`) is said with it.
 *
 * @param {Response} response
 * @param {string} what
 * @param {Object} [details]
 * @returns {DataSourceError|null}
 */
export function hostFaultOfResponse(response, what, details = {}) {
  if (hostFaultOfStatus(response.status) === null) return null;
  const url = response.url || details.url || null;
  if (url === null || !URL.canParse(url)) return null;
  return hostFaultFailure({
    host: new URL(url).host,
    status: response.status,
    what,
    retryAfterMs: retryAfterMilliseconds(response.headers?.get?.('Retry-After') ?? null),
  }, details);
}

/**
 * What a host fault keeps under Details: the requests that met it (the
 * cause of one said so already, `withRetries`, `hostFaultFailure`), else
 * the failure itself; null for one said so that carries none. A failure
 * said again for the person (with the provider's name) takes it as its
 * cause, never the sentence it replaces.
 *
 * @param {unknown} error
 * @returns {unknown}
 */
export function hostFaultCause(error) {
  if (error?.details?.hostFault === undefined) return error;
  return error.cause ?? error.details?.cause ?? null;
}

/**
 * The refusal of a document a Cellucid server was asked for (its health, its
 * dataset list) in the server's own words, or null where the answer is no
 * refusal of one (`ownFaultOf`).
 *
 * @param {Response} response - An answer that is not OK, its body unread
 * @param {string} url - The address asked
 * @returns {Promise<DataSourceError|null>}
 */
export async function ownRefusalOf(response, url) {
  if (ownFaultOf(response, null, url) === null) return null;
  const fault = ownFaultOf(response, new TextDecoder().decode(await streamBytes(response.body)), url);
  return hostFaultFailure(fault, { url });
}

/**
 * The host fault (`hostFaultFailure`'s fields, without `what`) a failure
 * stands for, or null: one said so already (`hostFaultFailure`, or a read
 * the byte layer gave up on, `withRetries`, also as rebuilt from a reader
 * worker's answer, `utils/error-wire.js`), or any other failure that
 * carries a host-side status (`hostFaultOfStatus`) and the host or address
 * it came from (a catalog's `datasets.json`, `fetchJson`).
 *
 * @param {unknown} error
 * @returns {{kind: string, host: string, status: number|null, service: string|null, retryAfterMs: number|null, also?: string,
 *   code?: string, words?: string|null}|null}
 */
export function hostFaultOf(error) {
  if (error instanceof AggregateError && error.errors.length > 0) return hostFaultOf(error.errors[0]);
  const details = error?.details;
  if (details === null || typeof details !== 'object') return null;
  if (details.hostFault !== undefined && details.hostFault !== null) {
    const { kind, host, status = null, service = null, retryAfterMs = null, also = null, code = null, words = null } = details.hostFault;
    const more = { ...(also === null ? {} : { also }), ...(code === null ? {} : { code, words }) };
    return { kind, host, status, service, retryAfterMs, ...more };
  }
  const status = Number.isInteger(details.status) ? details.status : error?.status;
  const kind = hostFaultOfStatus(status);
  if (kind === null) return null;
  const host = typeof details.host === 'string' && details.host !== ''
    ? details.host
    : typeof details.url === 'string' && URL.canParse(details.url) ? new URL(details.url).host : null;
  return host === null ? null : { kind, host, status, service: null, retryAfterMs: null };
}

/**
 * What a failure that a host answered says to the person, by whose problem
 * it is, wherever it is shown (the sample catalog's notice, a served
 * source's or a notebook's connection, the startup panel, a notification):
 * a host fault said already (`hostFaultOf`), or any failure that carries the
 * host's status and the address it answered for (`details.status`,
 * `details.url`: a catalog's `datasets.json`, `cellucid serve`, a notebook
 * kernel's server): 5xx/408 failing, 429 limiting, 401/403 refused, 404/410
 * missing. Null when the failure names no host's answer (Cellucid's own
 * refusal of what it read, or a cause it cannot tell).
 *
 * @param {unknown} error
 * @param {string|null} [asked] - What was asked for, said in place of the one address the failure names (several
 *   datasets one host did not answer for)
 * @returns {{kind: string, sentence: string}|null}
 */
export function describeHostFault(error, asked = null) {
  if (error instanceof AggregateError && error.errors.length > 0) return describeHostFault(error.errors[0], asked);
  const said = error?.details?.hostFault;
  if (said !== undefined && said !== null) {
    return { kind: said.kind, sentence: hostFaultSentence(asked === null ? said : { ...said, what: asked }) };
  }
  const details = error?.details;
  const status = Number.isInteger(details?.status) ? details.status : null;
  if (status === null || typeof details.url !== 'string' || !URL.canParse(details.url, globalThis.location?.href)) return null;
  const kind = hostFaultOfStatus(status) ??
    (status === 401 || status === 403 ? 'refused' : status === 404 || status === 410 ? 'missing' : null);
  if (kind === null) return null;
  const address = new URL(details.url, globalThis.location?.href);
  return { kind, sentence: hostFaultSentence({ kind, host: address.host, status, what: asked ?? fileNameOfUrl(address) }) };
}

/**
 * Whether a failure (or the first of an AggregateError) is explained.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isExplainedFailure(error) {
  if (error instanceof AggregateError && error.errors.length > 0) {
    return isExplainedFailure(error.errors[0]);
  }
  return error?.details?.explained === true || isChangedOnHost(error);
}

/**
 * What an explained failure (the first of an AggregateError) says to the
 * person: its own sentence. A source that names the file in front of it for
 * the console and a notification's Details keeps that sentence apart
 * (`details.sentence`): the person asked for the dataset by its name.
 *
 * @param {any} error - `isExplainedFailure`
 * @returns {string}
 */
export function explainedSentence(error) {
  if (error instanceof AggregateError && error.errors.length > 0) return explainedSentence(error.errors[0]);
  return typeof error.details?.sentence === 'string' ? error.details.sentence : error.message;
}

/**
 * Whether a read failed because the file or store changed on its host while
 * it was open (`BYTE_SOURCE_FAILURES.CHANGED`, a sentence written for the
 * person). Reading again in this session gives the same answer: it keeps what
 * it was first answered with, so a host that redeploys the same bytes under
 * new validators counts as changed too (it cannot be told apart from new
 * bytes). Opening the data again reads what is there now. A dataset opened
 * from this browser's copy that its host names another version of
 * (`link-copy.js`) is changed the same way.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isChangedOnHost(error) {
  if (error instanceof AggregateError && error.errors.length > 0) return isChangedOnHost(error.errors[0]);
  return error?.code === BYTE_SOURCE_FAILURES.CHANGED || error?.code === 'link-copy-changed';
}

/**
 * Resolve a relative URL against a base URL
 * @param {string} base - Base URL
 * @param {string} relative - Relative path
 * @returns {string} Resolved absolute URL
 */
export function resolveUrl(base, relative) {
  if (typeof base !== 'string' || base.length === 0) {
    throw new ContractError('url-base', 'URL base must be a non-empty string');
  }
  if (typeof relative !== 'string' || relative.length === 0) {
    throw new ContractError('url-relative-path', 'URL relative path must be a non-empty string');
  }

  const documentUrl = (
    typeof globalThis.window?.location?.href === 'string'
  )
    ? globalThis.window.location.href
    : undefined;
  const baseUrl = documentUrl === undefined
    ? new URL(base)
    : new URL(base, documentUrl);
  return new URL(relative, baseUrl).toString();
}

/**
 * Read `options.askOnce` of a catalog request: absent, or a boolean.
 *
 * @param {Object} options
 * @param {string} label
 * @returns {boolean}
 */
function requireAskOnce(options, label) {
  requireObjectKeys(options, [], ['askOnce'], `${label} options`);
  const askOnce = Object.hasOwn(options, 'askOnce') ? options.askOnce : false;
  if (typeof askOnce !== 'boolean') {
    throw new ContractError('ask-once-flag', `${label} options.askOnce must be a boolean`);
  }
  return askOnce;
}

/**
 * Fetch JSON data from a URL with error handling
 * @param {string} url - URL to fetch
 * @param {string} [sourceType] - Source type for error context
 * @param {{signal?: AbortSignal|null, askOnce?: boolean}} [options] - Exact
 *   request owner, and whether a busy host is asked only once
 *   ({@link fetchCatalogFile})
 * @returns {Promise<any>}
 */
export async function fetchJson(url, sourceType, options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new ContractError('json-loader-options', 'JSON loader options must be an object');
  }
  const { askOnce = false, ...signalOptions } = options;
  if (typeof askOnce !== 'boolean') {
    throw new ContractError('ask-once-flag', 'JSON loader options.askOnce must be a boolean');
  }
  const signal = getMetadataLoadSignal(signalOptions, 'JSON loader');
  try {
    throwIfAborted(signal);
    // Revalidated like every catalog file (CATALOG_FILE_CACHE).
    const response = await fetchCatalogFile(
      url,
      signal === null ? undefined : { signal },
      { askOnce }
    );
    throwIfAborted(signal);
    if (!response.ok) {
      const own = await ownRefusalOf(response, url);
      if (own !== null) throw own;
      if (response.status === 404) {
        throw new DataSourceError(
          `Resource not found: ${url}`,
          'fetch-no-such-resource',
          sourceType,
          { url, status: response.status }
        );
      }
      throw new DataSourceError(
        `Failed to fetch: ${response.statusText}`,
        'fetch-http-error',
        sourceType,
        { url, status: response.status }
      );
    }
    if (isWebPageAnswer(response)) {
      // A site's page for a path it has nothing at (a single-page site
      // answers every unknown path with it, 200), or a sign-in page, its own
      // or the network's: what was asked for is not there, as after a 404,
      // and which of them it is only the page itself says.
      const address = new URL(url, globalThis.location?.href);
      throw explainedFailure(
        `${address.host} answered with a web page instead of ${fileNameOfUrl(address)}: a sign-in page, ` +
        'an error page, or a site with no datasets there. Open the address in a new tab to see which.',
        'fetch-web-page',
        sourceType,
        { url }
      );
    }
    const payload = await readBoundedJson(response, {
      label: `Metadata ${url}`,
      signal,
    });
    throwIfAborted(signal);
    return payload;
  } catch (err) {
    throwIfAborted(signal);
    if (err instanceof DataSourceError) throw err;
    // A request no answer came back for says whose problem it is where that
    // is known: this computer offline, its connection down, a host that
    // answered this site before (`unansweredFault`).
    const fault = err?.details?.hostFault ?? unansweredFault(err, realmHosts);
    if (fault != null) throw hostFaultFailure(fault, { url, cause: err });
    throw new DataSourceError(
      `Network error: ${err.message}`,
      'fetch-failed',
      sourceType,
      // The byte layer's own failure, so a caller can say who is at fault.
      { url, originalError: err.message, cause: err }
    );
  }
}

/** A refusal of a dataset identity: `code` names the rule it breaks (`DATA_SOURCE_ERROR_CODES`). */
function invalidDatasetIdentity(code, message, sourceType, details = {}) {
  return new DataSourceError(
    `Invalid dataset identity: ${message}`,
    code,
    sourceType,
    details
  );
}

function requireIdentityKeys(value, required, optional, label, sourceType) {
  return requireObjectKeys(value, required, optional, label, (message, detail) =>
    invalidDatasetIdentity(detail.reason === 'keys' ? 'identity-keys' : 'identity-record', message, sourceType, { label, ...detail }));
}

function requireNonEmptyString(value, label, sourceType) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw invalidDatasetIdentity(
      'identity-text',
      `${label} must be a non-empty string`,
      sourceType,
      { label, value }
    );
  }
}

/**
 * Validate one exact dataset id shared by catalogs, identities, manager
 * selections, and browser URL publication.
 *
 * @param {unknown} value
 * @param {string} [label]
 * @returns {string}
 */
export function validateDatasetId(value, label = 'Dataset id') {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new ContractError('dataset-text',
      `${label} must be one non-empty, unpadded string without control characters.`
    );
  }
  return value;
}

function requireCount(value, label, sourceType) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw invalidDatasetIdentity(
      'identity-count',
      `${label} must be a non-negative safe integer`,
      sourceType,
      { label, value }
    );
  }
}

function validateIdentityStats(stats, sourceType) {
  const countKeys = [
    'n_cells',
    'n_genes',
    'n_obs_fields',
    'n_categorical_fields',
    'n_continuous_fields',
  ];
  requireIdentityKeys(
    stats,
    [...countKeys, 'has_connectivity', 'n_edges'],
    [],
    'stats',
    sourceType
  );
  for (const key of countKeys) {
    requireCount(stats[key], `stats.${key}`, sourceType);
  }
  if (
    stats.n_obs_fields !==
    stats.n_categorical_fields + stats.n_continuous_fields
  ) {
    throw invalidDatasetIdentity(
      'identity-field-counts',
      'stats.n_obs_fields must equal categorical plus continuous fields',
      sourceType,
      {
        n_obs_fields: stats.n_obs_fields,
        n_categorical_fields: stats.n_categorical_fields,
        n_continuous_fields: stats.n_continuous_fields,
      }
    );
  }
  if (typeof stats.has_connectivity !== 'boolean') {
    throw invalidDatasetIdentity(
      'identity-connectivity-flag',
      'stats.has_connectivity must be a boolean',
      sourceType,
      { value: stats.has_connectivity }
    );
  }
  if (stats.has_connectivity) {
    // Null: a graph read straight from a file, counted when its edges are
    // first read.
    if (stats.n_edges !== null) requireCount(stats.n_edges, 'stats.n_edges', sourceType);
  } else if (stats.n_edges !== null) {
    throw invalidDatasetIdentity(
      'identity-edges-without-graph',
      'stats.n_edges must be null when has_connectivity is false',
      sourceType,
      { value: stats.n_edges }
    );
  }
}

function requireDisplayIdentity(value, label, sourceType) {
  try {
    validateFieldKey(value);
  } catch (error) {
    throw invalidDatasetIdentity(
      'identity-display-name',
      `${label} ${JSON.stringify(value)} cannot be displayed exactly: ${error.message}`,
      sourceType,
      { label, value }
    );
  }
}

function validateEmbeddingSource(source, dimension, label, sourceType) {
  requireIdentityKeys(source, ['key', 'columns'], [], `${label}.source`, sourceType);
  requireNonEmptyString(source.key, `${label}.source.key`, sourceType);
  const columns = source.columns;
  if (
    !Array.isArray(columns) ||
    columns.length !== dimension ||
    columns.some(column => !Number.isSafeInteger(column) || column < 0) ||
    new Set(columns).size !== columns.length
  ) {
    throw invalidDatasetIdentity(
      'identity-embedding-columns',
      `${label}.source.columns must be ${dimension} distinct 0-based column indices`,
      sourceType,
      { value: columns }
    );
  }
}

/**
 * The sole `embeddings` rule of a dataset identity.
 *
 * `embeddings` holds exactly `default_dimension`, `defaults`, and `items`:
 * - every item id obeys the field-identity rule; items are ordered by
 *   dimension ascending, then id in code-point order;
 * - an item holds exactly `label` (display text), `dimension` (1, 2 or 3),
 *   `path` (its `obsm/{i}/{cols}` route, `mappingEmbeddingPath`) and `source`
 *   (`key`: the `obsm` key; `columns`: `dimension` distinct 0-based indices,
 *   the columns its path reads);
 * - `defaults` has exactly one key per item dimension, ascending, each naming
 *   an item of that dimension;
 * - `default_dimension` is a key of `defaults`.
 *
 * A dataset that stores no embedding (it opens with nothing drawn) has
 * exactly `{items: {}, defaults: {}, default_dimension: null}`: the same
 * rules, over no item.
 *
 * @param {unknown} embeddings
 * @param {string} [sourceType]
 */
function validateIdentityEmbeddings(embeddings, sourceType) {
  requireIdentityKeys(
    embeddings,
    ['default_dimension', 'defaults', 'items'],
    [],
    'embeddings',
    sourceType
  );
  const items = embeddings.items;
  if (!isObjectRecord(items)) {
    throw invalidDatasetIdentity('identity-embedding-items', 'embeddings.items must be an object', sourceType);
  }
  const dimensions = [];
  let previous = null;
  for (const [id, item] of Object.entries(items)) {
    const label = `embeddings.items.${id}`;
    requireDisplayIdentity(id, 'Embedding id', sourceType);
    requireIdentityKeys(item, ['label', 'dimension', 'path', 'source'], [], label, sourceType);
    requireDisplayIdentity(item.label, `${label}.label`, sourceType);
    if (!Number.isSafeInteger(item.dimension) || item.dimension < 1 || item.dimension > 3) {
      throw invalidDatasetIdentity(
        'identity-embedding-dimension',
        `${label}.dimension must be 1, 2, or 3`,
        sourceType,
        { value: item.dimension }
      );
    }
    if (
      previous !== null &&
      (
        previous.dimension > item.dimension ||
        (previous.dimension === item.dimension && compareCodePoints(previous.id, id) >= 0)
      )
    ) {
      throw invalidDatasetIdentity(
        'identity-embedding-order',
        'embeddings.items must be ordered by dimension, then id in code-point order',
        sourceType,
        { previous: previous.id, next: id }
      );
    }
    validateEmbeddingSource(item.source, item.dimension, label, sourceType);
    const route = parseMappingEmbeddingPath(item.path);
    if (
      route === null ||
      route.columns.length !== item.source.columns.length ||
      route.columns.some((column, position) => column !== item.source.columns[position])
    ) {
      throw invalidDatasetIdentity(
        'identity-embedding-path',
        `${label}.path must be the obsm route of its source columns`,
        sourceType,
        { value: item.path }
      );
    }
    if (dimensions[dimensions.length - 1] !== item.dimension) {
      dimensions.push(item.dimension);
    }
    previous = { id, dimension: item.dimension };
  }

  const defaults = embeddings.defaults;
  if (!isObjectRecord(defaults)) {
    throw invalidDatasetIdentity('identity-embedding-defaults', 'embeddings.defaults must be an object', sourceType);
  }
  const expectedSlots = dimensions.map(dimension => `${dimension}d`);
  const actualSlots = Object.keys(defaults);
  if (actualSlots.join(',') !== expectedSlots.join(',')) {
    throw invalidDatasetIdentity(
      'identity-embedding-defaults-dimensions',
      'embeddings.defaults must name exactly one item per embedding dimension, ascending',
      sourceType,
      { expected: expectedSlots, actual: actualSlots }
    );
  }
  for (const slot of expectedSlots) {
    const id = defaults[slot];
    if (
      typeof id !== 'string' ||
      !Object.hasOwn(items, id) ||
      `${items[id].dimension}d` !== slot
    ) {
      throw invalidDatasetIdentity(
        'identity-embedding-default-item',
        `embeddings.defaults.${slot} must name an item of that dimension`,
        sourceType,
        { value: id }
      );
    }
  }
  if (expectedSlots.length === 0) {
    if (embeddings.default_dimension !== null) {
      throw invalidDatasetIdentity(
        'identity-default-dimension-without-embedding',
        'embeddings.default_dimension must be null when the dataset has no embedding',
        sourceType,
        { value: embeddings.default_dimension }
      );
    }
    return;
  }
  if (
    !Number.isSafeInteger(embeddings.default_dimension) ||
    !Object.hasOwn(defaults, `${embeddings.default_dimension}d`)
  ) {
    throw invalidDatasetIdentity(
      'identity-default-dimension',
      'embeddings.default_dimension must be a dimension named in embeddings.defaults',
      sourceType,
      { value: embeddings.default_dimension }
    );
  }
}

function validateIdentitySource(source, sourceType) {
  requireIdentityKeys(
    source,
    ['name'],
    ['url', 'filename'],
    'source',
    sourceType
  );
  requireNonEmptyString(source.name, 'source.name', sourceType);
  for (const key of ['url', 'filename']) {
    if (Object.hasOwn(source, key)) {
      requireNonEmptyString(
        source[key],
        `source.${key}`,
        sourceType
      );
    }
  }
}

function validateIdentityCitation(citation, sourceType) {
  requireIdentityKeys(citation, ['text'], ['url'], 'citation', sourceType);
  requireNonEmptyString(citation.text, 'citation.text', sourceType);
  if (Object.hasOwn(citation, 'url')) {
    requireNonEmptyString(citation.url, 'citation.url', sourceType);
  }
}

function validateIdentityObsFields(obsFields, stats, sourceType) {
  if (!Array.isArray(obsFields)) {
    throw invalidDatasetIdentity(
      'identity-obs-fields',
      'obs_fields must be an array',
      sourceType
    );
  }
  if (obsFields.length !== stats.n_obs_fields) {
    throw invalidDatasetIdentity(
      'identity-obs-fields-length',
      'obs_fields length must equal stats.n_obs_fields',
      sourceType,
      { actual: obsFields.length, expected: stats.n_obs_fields }
    );
  }

  const keys = new Set();
  let categoricalCount = 0;
  let continuousCount = 0;
  for (let index = 0; index < obsFields.length; index++) {
    const field = obsFields[index];
    const label = `obs_fields[${index}]`;
    if (!isObjectRecord(field)) {
      throw invalidDatasetIdentity(
        'identity-obs-field',
        `${label} must be an object`,
        sourceType
      );
    }
    if (field.kind === 'category') {
      requireIdentityKeys(
        field,
        ['key', 'kind', 'n_categories'],
        [],
        label,
        sourceType
      );
      // Null: a string or boolean column, whose categories are found when
      // it is first loaded.
      if (field.n_categories !== null) {
        requireCount(
          field.n_categories,
          `${label}.n_categories`,
          sourceType
        );
      }
      categoricalCount++;
    } else if (field.kind === 'continuous') {
      requireIdentityKeys(
        field,
        ['key', 'kind'],
        [],
        label,
        sourceType
      );
      continuousCount++;
    } else {
      throw invalidDatasetIdentity(
        'identity-obs-field-kind',
        `${label}.kind must be 'category' or 'continuous'`,
        sourceType,
        { value: field.kind }
      );
    }
    requireNonEmptyString(field.key, `${label}.key`, sourceType);
    if (keys.has(field.key)) {
      throw invalidDatasetIdentity(
        'identity-obs-field-twice',
        `obs_fields contains duplicate key '${field.key}'`,
        sourceType,
        { key: field.key }
      );
    }
    keys.add(field.key);
  }
  if (
    categoricalCount !== stats.n_categorical_fields ||
    continuousCount !== stats.n_continuous_fields
  ) {
    throw invalidDatasetIdentity(
      'identity-obs-field-kinds-counted',
      'obs_fields kinds must agree with categorical and continuous stats',
      sourceType,
      {
        categoricalCount,
        continuousCount,
        expectedCategorical: stats.n_categorical_fields,
        expectedContinuous: stats.n_continuous_fields,
      }
    );
  }
}

/**
 * Validate one dataset identity, as the AnnData adapter builds it.
 *
 * @param {unknown} identity
 * @param {string} datasetId
 * @param {string} [sourceType]
 * @returns {Object}
 */
export function validateDatasetIdentity(
  identity,
  datasetId,
  sourceType
) {
  try {
    validateDatasetId(datasetId, 'Catalog dataset id');
  } catch (error) {
    throw invalidDatasetIdentity(
      'identity-dataset-id',
      error.message,
      sourceType,
      { datasetId }
    );
  }
  requireIdentityKeys(
    identity,
    [
      'id',
      'name',
      'description',
      'stats',
      'embeddings',
      'obs_fields',
    ],
    [
      'source',
      'citation',
      'vector_field_default',
    ],
    'dataset identity',
    sourceType
  );
  requireNonEmptyString(identity.name, 'name', sourceType);
  if (typeof identity.description !== 'string') {
    throw invalidDatasetIdentity(
      'identity-description',
      'description must be a string',
      sourceType,
      { value: identity.description }
    );
  }
  try {
    validateDatasetId(identity.id, 'Dataset identity id');
  } catch (error) {
    throw invalidDatasetIdentity(
      'identity-dataset-id',
      error.message,
      sourceType,
      { value: identity.id }
    );
  }
  if (identity.id !== datasetId) {
    throw invalidDatasetIdentity(
      'identity-id-differs',
      `id '${identity.id}' does not match catalog id '${datasetId}'`,
      sourceType,
      { identityId: identity.id, datasetId }
    );
  }

  validateIdentityStats(identity.stats, sourceType);
  validateIdentityEmbeddings(identity.embeddings, sourceType);
  validateIdentityObsFields(
    identity.obs_fields,
    identity.stats,
    sourceType
  );

  if (Object.hasOwn(identity, 'source')) {
    validateIdentitySource(identity.source, sourceType);
  }
  if (Object.hasOwn(identity, 'citation')) {
    validateIdentityCitation(identity.citation, sourceType);
  }
  if (Object.hasOwn(identity, 'vector_field_default')) {
    requireDisplayIdentity(identity.vector_field_default, 'vector_field_default', sourceType);
  }
  return identity;
}

/**
 * Validate what a dataset list shows about one dataset (`DatasetSummary`): a
 * catalog's description of a file, or an open dataset's identity, which
 * holds the same members.
 *
 * @param {unknown} summary
 * @param {string} [sourceType]
 * @returns {DatasetSummary}
 */
export function validateDatasetSummary(summary, sourceType) {
  if (!isObjectRecord(summary)) {
    throw invalidDatasetIdentity('identity-listed-dataset', 'a listed dataset must be an object', sourceType);
  }
  try {
    validateDatasetId(summary.id, 'Listed dataset id');
  } catch (error) {
    throw invalidDatasetIdentity('identity-dataset-id', error.message, sourceType, { value: summary.id });
  }
  requireNonEmptyString(summary.name, 'name', sourceType);
  if (typeof summary.description !== 'string') {
    throw invalidDatasetIdentity('identity-description', 'description must be a string', sourceType, { value: summary.description });
  }
  if (!isObjectRecord(summary.stats)) {
    throw invalidDatasetIdentity('identity-stats', 'stats must be an object', sourceType);
  }
  for (const count of ['n_cells', 'n_genes']) {
    if (summary.stats[count] !== null) requireCount(summary.stats[count], `stats.${count}`, sourceType);
  }
  return summary;
}

/**
 * The data source interface (duck typed: a source is any object with these
 * methods). Every dataset a source offers is read by the AnnData reader
 * through an `anndata-file-source.js` source, whatever format it arrived in.
 *
 * Required:
 * - `getType(): string` -- the source type ('local-demo', 'local-user',
 *   'link', 'remote', 'jupyter').
 * - `listDatasets(): Promise<DatasetSummary[]>` -- what the dataset list
 *   shows; an open dataset's identity is a summary too.
 * - `getMetadata(datasetId): Promise<DatasetMetadata>` -- the dataset's
 *   identity, opening its file first when a catalog lists it unopened.
 * - `getBaseUrl(datasetId): string` -- its `anndata://<id>/`
 *   base, under which the data loaders address its parts.
 *
 * Optional:
 * - `isAvailable(): Promise<boolean>`, `hasDataset(datasetId)`, `refresh()`.
 * - `unlistedDatasets(): UnlistedDataset[]` -- what a catalog holds and the
 *   last `listDatasets()` could not read, each with why; `refresh()` then asks
 *   for those alone (`sources/anndata-catalog.js`).
 * - `getAnnDataSource(datasetId)` -- the `AnnDataFileSource` a wrapper
 *   source reads `datasetId` from (`anndata-provider.js`).
 * - `getStateDescriptor(datasetId)` -- the default view a catalog names for a
 *   dataset (`app/session/catalog-default-session.js`), or null.
 * - `releaseExcept(datasetIds)` -- release every dataset open or opening but
 *   these: the one shown and those being opened, which the manager knows
 *   (`data-source-manager.js` `_giveBack`).
 */
