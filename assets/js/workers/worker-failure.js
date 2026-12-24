/**
 * @fileoverview What a worker's `error` event says went wrong, in words a
 * notice can carry after "… worker failed: ".
 *
 * An error the worker's own code raised arrives as an `ErrorEvent` with its
 * message. A script that could not be loaded (the network is gone, the
 * server no longer has it, a module of its graph failed, the browser could
 * not start one more thread) arrives as a plain `Event`, with no message in
 * any engine: it is said so, and that this browser is offline when it is,
 * never as an unknown error (a spatial-tree worker started after the browser
 * went offline would otherwise report "Background spatial index worker
 * failed: unknown error").
 *
 * The browser says no more than that, so `explainWorkerFailure` asks for
 * the worker's script itself, as the worker did, and names what it gets: no
 * answer and why, the server's status (a page that outlived its deploy asks
 * for a bundle the server no longer has: 404), a type that is not a script,
 * or the script served as it should be, which leaves a module it imports
 * (a worker started from its sources, `worker-script.js`) or the browser's
 * refusal to start another thread. A reader worker that fails to start would
 * otherwise say only "The AnnData reader could not start (its code could not
 * be loaded)", and nothing would tell which of those it was.
 *
 * `worker-script.js` says where a worker's script comes from; what a
 * failure to start one is said as is here. So the address a worker was
 * started from is noted here, by whoever starts it (`noteWorkerScript`).
 *
 * The script is asked for as every request to a web host is (`fetchOnce`):
 * a server that stops answering is said as such once its silence outlasts
 * the stall watch, so the failure it explains is said, never held.
 *
 * @module workers/worker-failure
 */

import { BYTE_SOURCE_FAILURES, fetchOnce } from '../formats/io/byte-source.js';
import { ResponseClock } from '../formats/io/link.js';
import { formatDuration } from '../utils/format-units.js';

/** The address each worker was started from (`noteWorkerScript`). @type {WeakMap<object, URL>} */
const scripts = new WeakMap();

/**
 * @param {(Event & {message?: unknown})|null|undefined} event - An `ErrorEvent` has a message; a plain event none
 * @returns {string} what the event itself says, trimmed; empty when nothing
 */
function eventMessage(event) {
  return typeof event?.message === 'string' ? event.message.trim() : '';
}

/**
 * @param {Event|ErrorEvent|null|undefined} event
 * @param {{ navigator?: { onLine?: boolean } }} [scope]
 * @returns {string}
 */
export function workerFailureReason(event, scope = globalThis) {
  const message = eventMessage(event);
  if (message.length > 0) return message;
  return scope.navigator?.onLine === false
    ? 'its code could not be loaded: this browser is offline'
    : 'its code could not be loaded';
}

/**
 * Note the address `worker` was started from, for `explainWorkerFailure`.
 *
 * @template {object} W
 * @param {W} worker
 * @param {URL|string} script
 * @returns {W} the worker
 */
export function noteWorkerScript(worker, script) {
  scripts.set(worker, new URL(script));
  return worker;
}

/**
 * Why `worker` failed, as `workerFailureReason` says it, and, when the
 * browser said nothing (its code could not be loaded), what asking for its
 * script again finds. A worker whose address was not noted, or a browser
 * that is offline, is said as `workerFailureReason` says it.
 *
 * @param {object|null} worker
 * @param {Event|ErrorEvent|null|undefined} event
 * @param {{ navigator?: { onLine?: boolean }, fetch?: typeof fetch }} [scope]
 * @param {{ clock?: ResponseClock }} [options] - the timers the request's
 *   stall watch runs on (`fetchOnce`)
 * @returns {Promise<string>}
 */
export async function explainWorkerFailure(worker, event, scope = globalThis, { clock = new ResponseClock() } = {}) {
  const said = workerFailureReason(event, scope);
  const script = worker === null || worker === undefined ? undefined : scripts.get(worker);
  if (eventMessage(event).length > 0 || scope.navigator?.onLine === false) return said;
  if (script === undefined || typeof scope.fetch !== 'function') return said;
  // Only a script a server answers for can be asked for again (not a
  // module file of Node's tests, a blob or a data address).
  if (script.protocol !== 'http:' && script.protocol !== 'https:') return said;
  // The fragment carries what the worker was handed (`worker-script.js`); no
  // request carries it.
  const address = new URL(script);
  address.hash = '';
  const name = address.pathname;
  let response;
  try {
    // Only the answer's head is read: its body is let go.
    ({ response } = await fetchOnce(address.href, { cache: 'no-store', credentials: 'same-origin' }, {
      fetchImpl: (url, init) => scope.fetch(url, init),
      wantsBody: () => false,
      label: name,
      clock,
    }));
  } catch (error) {
    if (error?.code === BYTE_SOURCE_FAILURES.STALLED) {
      return `${said}: ${name} could not be fetched (no answer for ${formatDuration(error.details.silentMs)})`;
    }
    const failure = error?.cause ?? error;
    const why = typeof failure?.message === 'string' && failure.message.trim() !== '' ? failure.message.trim() : String(failure);
    return `${said}: ${name} could not be fetched (${why})`;
  }
  if (!response.ok) return `${said}: the server answered ${response.status} for ${name}`;
  const type = response.headers?.get?.('content-type') ?? '';
  if (!/\b(?:java|ecma)script\b/i.test(type)) {
    return `${said}: ${name} is served as ${type === '' ? 'no type' : type}, not as a script`;
  }
  return `${said}, though ${name} is served: a module it imports did not load, or this browser could not start another worker`;
}
