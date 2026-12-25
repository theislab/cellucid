/**
 * The Transfers log: every read of linked data, where it comes from, why it
 * is read, how much has come in, and where the bytes go.
 *
 * Linked data is read in place: only what a view needs is requested from the
 * host. An entry starts when a link opens a file or a catalog and counts the
 * bytes and requests made for it. Its subscribers are the Dataset box's read
 * line (`ui/modules/dataset-card.js`), the opening progress
 * (`opening-progress.js`) and the startup steps' progress and stall messages
 * (`app/main.js`); each start and finish is also written to the console as
 * `[cellucid:transfer]`. Nothing here is a limit: the log only reports.
 *
 * An entry's `key` is the URL its reads go to: a file's URL, or a catalog's
 * base URL, which every file of the catalog starts with. No entry ever holds
 * a token or a signed query string: `from` is host and path only.
 *
 * @module data/transfer-log
 */

import { formatBytes, formatCountOf } from '../utils/format-units.js';
import { PLACES, placePath } from '../words/place-names.js';
import { createListenerSet } from '../utils/listener-set.js';

/**
 * @typedef {Object} TransferEntry
 * @property {string} key - URL (file) or URL prefix (catalog) the reads go to
 * @property {string} label - What is read, as the app names it
 * @property {string} from - Host and path, without a query string
 * @property {string} why - Why the bytes are read, in plain words
 * @property {'in-place'|'download'} mode
 * @property {number} bytes - Bytes received so far, a download's that started over included
 * @property {number} fileBytes - Those of them that are here now: how far a file read whole is
 *   (`startOver`)
 * @property {number} requests - Requests made so far
 * @property {number|null} total - Size of the file, when known
 * @property {'active'|'closed'|'failed'} status
 * @property {string|null} detail - The failure, for a failed entry
 * @property {number|null} lastArrivalAt - When bytes last arrived (`performance.now()`), null before any
 * @property {string|null} retrying - Why a request is being made again, naming it, until bytes arrive again
 * @property {string|null} waiting - A wait the host named (its request budget, a `Retry-After`: a
 *   server preparing what was asked for, in its own words), until it ends or bytes arrive again;
 *   not a failure
 */

/**
 * Where the bytes go, as the console says it: the same account as the privacy
 * policy's (`privacy.html`, "Your data") and the documentation's privacy model.
 */
export const WHERE_READ_BYTES_GO =
  'into this tab\'s memory; the downloaded parts of a file whose version its host names are also kept in ' +
  'this browser\'s storage for the next visit (never for a server on this computer, a notebook or a ' +
  `Python or R viewer); ${placePath(PLACES.session, PLACES.stored)} lists and removes them`;

/** A URL's address without its query string or fragment: what a file is named by wherever it is shown. */
export function addressOf(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return String(url);
  }
}

function describeOrigin(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return String(url);
  }
}

export class TransferLog {
  constructor({ console: output = globalThis.console } = {}) {
    /** @type {Map<string, TransferEntry>} */
    this._entries = new Map();
    this._listeners = createListenerSet('the transfers');
    this._console = output;
  }

  /**
   * Start (or restart) the entry for one key.
   *
   * @param {{key: string, label: string, why: string,
   *   mode?: 'in-place'|'download', total?: number|null}} options
   * @returns {TransferEntry}
   */
  begin({ key, label, why, mode = 'in-place', total = null }) {
    if (typeof key !== 'string' || key.length === 0) {
      throw new TypeError('A transfer needs the URL its reads go to.');
    }
    const entry = {
      key,
      label,
      from: describeOrigin(key),
      why,
      mode,
      bytes: 0,
      fileBytes: 0,
      requests: 0,
      total,
      status: 'active',
      detail: null,
      lastArrivalAt: null,
      retrying: null,
      waiting: null,
    };
    this._entries.delete(key);
    this._entries.set(key, entry);
    this._console?.info?.(
      `[cellucid:transfer] ${mode === 'download' ? 'downloading' : 'reading in place'} ` +
      `${label} from ${entry.from}` +
      (total === null ? '' : ` (${formatBytes(total)} file)`) +
      ` — ${why}; ${WHERE_READ_BYTES_GO}.`
    );
    this._publish();
    return entry;
  }

  /**
   * The active entry a URL belongs to: its own entry, the entry of the same
   * address with another query string (the Dataset box names a file by its
   * address alone: a Google Drive file is read at `…/files/<id>?alt=media`),
   * or the catalog whose base URL it starts with.
   *
   * @param {string} url
   * @returns {TransferEntry|null}
   */
  entryFor(url) {
    const exact = this._entries.get(url);
    if (exact?.status === 'active') return exact;
    const address = addressOf(url);
    for (const entry of this._entries.values()) {
      if (entry.status !== 'active') continue;
      if (entry.key.endsWith('/') && url.startsWith(entry.key)) return entry;
      if (addressOf(entry.key) === address) return entry;
    }
    return null;
  }

  /**
   * Count received bytes for a URL. Absolute totals (from the reader worker,
   * which counts per file) replace; increments add.
   *
   * @param {string} url
   * @param {{bytes: number, requests?: number, absolute?: boolean}} reading
   */
  record(url, { bytes, requests = 1, absolute = false }) {
    const entry = this.entryFor(url);
    if (entry === null || !Number.isFinite(bytes) || bytes < 0) return;
    if (absolute) {
      entry.bytes = bytes;
      entry.fileBytes = bytes;
      entry.requests = requests;
    } else {
      entry.bytes += bytes;
      entry.fileBytes += bytes;
      entry.requests += requests;
    }
    entry.lastArrivalAt = performance.now();
    entry.retrying = null;
    entry.waiting = null;
    this._publish();
  }

  /**
   * A file's download starts over: the `bytes` it had brought were received
   * and are thrown away. Nothing arrives by it, so why it is made again
   * (`retrying`) stands.
   *
   * @param {string} url
   * @param {number} bytes
   */
  startOver(url, bytes) {
    const entry = this.entryFor(url);
    if (entry === null) return;
    entry.fileBytes -= bytes;
    this._publish();
  }

  /**
   * A request for a URL waits for a wait its host named (`formats/io/hosts.js`
   * request budget, a `Retry-After`; `byte-source.js` `HostWait`): what it
   * waits for, in a sentence (the host's own words when it sent some), until
   * the wait ends (`message` null) or bytes arrive again. Not a failure: the
   * request is asked again exactly when the host said.
   *
   * @param {string} url
   * @param {string|null} message
   */
  waiting(url, message) {
    const entry = this.entryFor(url);
    if (entry === null) return;
    const next = message === null ? null : String(message);
    if (entry.waiting === next) return;
    entry.waiting = next;
    if (next !== null) this._console?.info?.(`[cellucid:transfer] ${entry.label}: ${next}`);
    this._publish();
  }

  /**
   * A request for a URL failed for a moment and is made again: why, naming
   * the request (`retrying`), until bytes arrive again.
   *
   * @param {string} url
   * @param {string} message
   */
  retrying(url, message) {
    const entry = this.entryFor(url);
    if (entry === null) return;
    entry.retrying = String(message);
    this._console?.warn?.(`[cellucid:transfer] ${entry.label}: ${entry.retrying}`);
    this._publish();
  }

  /**
   * Bytes of a request still under way arrive for a URL: its entry is
   * receiving (`lastArrivalAt`), and listeners hear of it (a read of one large
   * request shows that it is alive before it completes).
   *
   * @param {string} url
   */
  arriving(url) {
    const entry = this.entryFor(url);
    if (entry === null) return;
    entry.lastArrivalAt = performance.now();
    entry.retrying = null;
    entry.waiting = null;
    this._publish();
  }

  /**
   * Name an entry as the app names its dataset, once that is known.
   *
   * @param {TransferEntry} entry - As returned by `begin`
   * @param {string} label
   */
  rename(entry, label) {
    if (this._entries.get(entry?.key) !== entry || typeof label !== 'string' || label === '') return;
    entry.label = label;
    this._publish();
  }

  /**
   * Close an entry: the dataset was closed, or its reads failed. Only the
   * entry `begin` returned is closed, never a newer one for the same URL.
   *
   * @param {TransferEntry} entry - As returned by `begin`
   * @param {{error?: Error|null}} [options]
   */
  finish(entry, { error = null } = {}) {
    if (this._entries.get(entry?.key) !== entry || entry.status !== 'active') return;
    entry.status = error === null ? 'closed' : 'failed';
    entry.detail = error === null ? null : String(error?.message ?? error);
    this._console?.info?.(
      `[cellucid:transfer] ${entry.status === 'failed' ? 'failed' : 'closed'} ` +
      `${entry.label} from ${entry.from}: ${formatBytes(entry.bytes)} in ` +
      `${formatCountOf(entry.requests, 'request')}` +
      (entry.detail === null ? '.' : ` — ${entry.detail}`)
    );
    this._publish();
  }

  /** @returns {ReadonlyArray<Readonly<TransferEntry>>} newest first */
  entries() {
    return Object.freeze(
      [...this._entries.values()].reverse().map(entry => Object.freeze({ ...entry }))
    );
  }

  /** Drop finished entries. */
  clearFinished() {
    for (const [key, entry] of this._entries) {
      if (entry.status !== 'active') this._entries.delete(key);
    }
    this._publish();
  }

  /**
   * @param {(entries: ReadonlyArray<TransferEntry>) => void} listener
   * @returns {() => void} unsubscribe
   */
  subscribe(listener) {
    return this._listeners.add(listener);
  }

  _publish() {
    if (this._listeners.size === 0) return;
    this._listeners.notify(this.entries());
  }
}

let defaultLog = null;

/** @returns {TransferLog} */
export function getTransferLog() {
  defaultLog ??= new TransferLog();
  return defaultLog;
}
