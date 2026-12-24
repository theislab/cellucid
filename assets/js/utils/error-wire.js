/**
 * Errors across a thread boundary: the one wire format every worker of the
 * app answers a failed request with (the reader, decode, analysis and
 * figure-export workers). An error keeps there what decides how it is
 * shown, so the page tells it apart exactly as the thread that raised it did:
 *
 * - its class (`name`: `RangeError` for a refused allocation, `TypeError`,
 *   a `ContractError`, a class the receiver names in `classes`) and its words;
 * - a cancellation's kind (`utils/abort.js`): rebuilt as the same kind of
 *   cancellation, never as a failure;
 * - its code and kind (the rule it broke and its category,
 *   `data/data-source.js` `DATA_SOURCE_ERROR_CODES`), details (an explained
 *   failure's mark among them), the facts a refusal by a code names
 *   (`numerics/refusal.js`), what it is about (`key`, `columns`, `feature`,
 *   `offset`, `bytes`, `status`, `url`), what a failure changed before it
 *   failed (`folderChanges`: a save into a folder, undone,
 *   `withFolderChanges`) and whether it was already shown
 *   (`utils/errors.js`);
 * - its cause chain and an AggregateError's errors;
 * - where it was raised: its own stack, the thread that raised it and the
 *   request it was answering (`toWire`'s `context`), and the read it
 *   failed in and the file it could not read (`read`, `path`). The rebuilt
 *   error's stack is the receiver's followed by the raising thread's, under
 *   a line naming that thread and request, so a failure logged or reported
 *   on the page shows the frames that raised it.
 *
 * Structured clone alone drops all of this but the name and message.
 *
 * @module utils/error-wire
 */

import { cancellationKind, cancelled, isCancellation } from './abort.js';
import { ContractError, isReported, markReported } from './errors.js';

/** The properties an error keeps across the wire (cloned; text when not clonable). */
const KEPT = ['code', 'kind', 'key', 'reason', 'bytes', 'details', 'facts', 'columns', 'feature', 'offset', 'status', 'url', 'folderChanges', 'read', 'path'];

const STANDARD = { RangeError, TypeError, SyntaxError, EvalError, ReferenceError, URIError };

/**
 * One error as a plain, structured-clonable record.
 *
 * @param {unknown} error
 * @param {{thread?: string, request?: string}} [context] - The thread that raised it (`'the AnnData reader
 *   worker'`) and the request it was answering (`'fillObsValues'`)
 * @returns {Object}
 */
export function toWire(error, context = {}) {
  return recordOf(error, context, new Set());
}

function recordOf(error, context, seen) {
  if (error === null || typeof error !== 'object' || typeof error.message !== 'string') {
    return { name: 'Error', message: String(error), ...contextOf(context) };
  }
  const record = { name: typeof error.name === 'string' ? error.name : 'Error', message: error.message, ...contextOf(context) };
  if (typeof error.stack === 'string' && error.stack !== '') record.stack = error.stack;
  // A cause chain crosses whole; an error met again (a cycle) is not followed.
  seen.add(error);
  const kind = cancellationKind(error);
  if (kind !== null) record.kind = kind;
  if (isReported(error)) record.reported = true;
  if (typeof error.source === 'string') record.sourceType = error.source;
  for (const key of KEPT) {
    // A DOMException's `code` is the platform's number for its name (20 for AbortError), not a code of ours.
    if (key === 'code' && typeof DOMException === 'function' && error instanceof DOMException) continue;
    if (error[key] === undefined) continue;
    try {
      record[key] = structuredClone(error[key]);
    } catch {
      record[key] = String(error[key]);
    }
  }
  if (error.cause !== undefined && !seen.has(error.cause)) record.cause = recordOf(error.cause, context, seen);
  if (Array.isArray(error.errors)) record.errors = error.errors.filter(item => !seen.has(item)).map(item => recordOf(item, context, seen));
  return record;
}

/** The thread and request of `context` that are words. */
function contextOf({ thread, request } = {}) {
  return {
    ...(typeof thread === 'string' && thread !== '' ? { thread } : {}),
    ...(typeof request === 'string' && request !== '' ? { request } : {}),
  };
}

/**
 * The stack of an error rebuilt here from `record`: its own (where the
 * receiver rebuilt it) followed by the raising thread's frames, under a line
 * naming the thread, the request and the read. The raising thread's stack
 * begins with the error's name and message in V8; that line is said once.
 */
function joinedStack(local, record) {
  if (typeof record.stack !== 'string') return local;
  const header = `${record.name}: ${record.message}`;
  const frames = record.stack.startsWith(header) ? record.stack.slice(header.length).replace(/^\n/, '') : record.stack;
  const where = [
    typeof record.thread === 'string' ? `in ${record.thread}` : 'in the thread that raised it',
    typeof record.request === 'string' ? `answering ${record.request}` : null,
    typeof record.read === 'string' ? `reading ${record.read}` : null,
    typeof record.path === 'string' ? `at ${record.path}` : null,
  ].filter(part => part !== null).join(', ');
  return `${typeof local === 'string' ? local : header}\n  raised ${where}:\n${frames}`;
}

/**
 * The error `record` (`toWire`) describes, rebuilt: a cancellation of its
 * kind, a `TimeoutError`, a `ContractError`, a standard error class, or a class of `classes`
 * (`{name: (record, cause) => Error}`, for the receiver's own classes).
 *
 * @param {Object} record
 * @param {Object<string, (record: Object, cause: Error|undefined) => Error>} [classes]
 * @returns {Error}
 */
export function fromWire(record, classes = {}) {
  if (record === null || typeof record !== 'object') return new Error(String(record));
  const cause = record.cause === undefined ? undefined : fromWire(record.cause, classes);
  const message = typeof record.message === 'string' ? record.message : String(record.message);
  let error;
  if (isCancellation(record)) {
    error = cancelled(typeof record.kind === 'string' ? record.kind : 'user', message || 'The work was canceled.', cause);
  } else if (record.name === 'TimeoutError' && typeof DOMException === 'function') {
    error = new DOMException(message, 'TimeoutError');
  } else if (Object.hasOwn(classes, record.name)) {
    error = classes[record.name](record, cause);
  } else if (record.name === 'ContractError') {
    // A `TypeError` in the thread that raised it, and here: what is told apart by that class is told apart alike.
    error = new ContractError(record.code, message, cause === undefined ? undefined : { cause });
  } else if (record.name === 'AggregateError') {
    error = new AggregateError((record.errors ?? []).map(item => fromWire(item, classes)), message, cause === undefined ? undefined : { cause });
  } else {
    const Type = STANDARD[record.name] ?? Error;
    error = new Type(message, cause === undefined ? undefined : { cause });
    if (!(record.name in STANDARD) && record.name !== 'Error' && typeof record.name === 'string') error.name = record.name;
  }
  if (cause !== undefined && error.cause === undefined) {
    Object.defineProperty(error, 'cause', { value: cause, configurable: true, writable: true });
  }
  if (typeof record.sourceType === 'string' && error.source === undefined) error.source = record.sourceType;
  for (const key of KEPT) {
    if (record[key] === undefined || error[key] !== undefined) continue;
    if (key === 'code' && typeof DOMException === 'function' && error instanceof DOMException) continue;
    error[key] = record[key];
  }
  if (record.reported === true) markReported(error);
  for (const key of ['thread', 'request']) {
    if (typeof record[key] === 'string' && error[key] === undefined) error[key] = record[key];
  }
  if (typeof record.stack === 'string') {
    try {
      Object.defineProperty(error, 'stack', { value: joinedStack(error.stack, record), configurable: true, writable: true });
    } catch {
      // A class of the receiver's that fixes its own stack keeps it.
    }
  }
  return error;
}

/**
 * Mark `error` with what the work that failed changed before it failed
 * (`folderChanges`): a save into a folder of this computer that was undone
 * changed the folder (the lists its undoing rewrote, what it hid and removed,
 * `data/anndata/write/in-place.js`), and the reader took that in before it
 * answered (`data/anndata-reader-worker.js`). It crosses with the error
 * (`toWire`), so whoever follows the folder takes it in as after a save.
 *
 * @param {Error} error
 * @param {Object} changes
 * @returns {Error} `error`
 */
export function withFolderChanges(error, changes) {
  error.folderChanges = changes;
  return error;
}

/**
 * What the work that failed with `error` changed of a folder before it failed
 * (`withFolderChanges`): on the error, or on one it explains (its cause
 * chain: a reader's failure is said in the words of the format open);
 * null when nothing.
 *
 * @param {unknown} error
 * @returns {Object|null}
 */
export function folderChangesOf(error) {
  const seen = new Set();
  for (let at = error; at !== null && typeof at === 'object' && !seen.has(at); at = at.cause) {
    seen.add(at);
    if (at.folderChanges !== undefined && at.folderChanges !== null) return at.folderChanges;
  }
  return null;
}
