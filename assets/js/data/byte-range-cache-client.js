/**
 * The page's side of its byte range cache: the cache lives in a worker of its
 * own (`byte-range-cache-worker.js`), so it answers reader workers at once,
 * not between the page's tasks, and each reader worker of a host's files is
 * handed a channel to it (`connectByteRangeCache`).
 *
 * The worker is started with the first reader of a host's files (one of
 * this computer's never reaches it) and lives as long as the page; the
 * page's memory state and releases reach it as they reach every worker, and
 * what it keeps is counted under `range-cache`
 * (`connectMemoryWorker`). A worker that ends without a word (the browser
 * ended it for memory, `workerEndedUnheard`) is started anew and every
 * reader still connected is handed a channel to the new one: what was kept
 * is gone, and is fetched again as it is asked for. One whose script fails
 * to load is let go, its readers are told that they reach no cache (a null
 * port: they keep nothing for it), and the next reader starts another. With
 * its channel a reader is told whether the cache runs already: one still
 * starting holds nothing, and is asked nothing until it says that it runs
 * (`formats/io/range-cache.js`), so no opening waits for its script.
 *
 * @module data/byte-range-cache-client
 */

import { byteRangeCacheWorkerScript } from '../../workers/scripts.js';
import { ContractError } from '../utils/errors.js';
import { noteWorkerScript } from '../workers/worker-failure.js';
import { startWorker, workerEndedUnheard } from '../workers/worker-script.js';
import { connectMemoryWorker } from './memory-budget.js';

function createDefaultWorker() {
  return noteWorkerScript(startWorker(byteRangeCacheWorkerScript(), { type: 'module', name: 'cellucid-byte-range-cache' }), byteRangeCacheWorkerScript());
}

/** Starts the cache's worker (Node's tests: in process, `tests/helpers/byte-range-cache-in-process.mjs`). */
let workerFactory = createDefaultWorker;

/**
 * The cache's worker, its memory connection and the readers it serves (by
 * id: how each is handed a port); null until a reader asks for it, and
 * after it ended.
 * `running`: whether it has spoken, so its code runs.
 *
 * @type {{worker: Worker, running: boolean, memory: {receive: Function, disconnect: Function}, readers: Map<number, {hand: (port: MessagePort|null, running: boolean) => void, host: object|null}>}|null}
 */
let host = null;
let nextReader = 1;

/**
 * Start the cache's worker with `factory` from now on; a worker started
 * before is ended, and every reader connected to it is handed a channel to
 * the new one.
 *
 * @param {() => Worker} factory
 */
export function setByteRangeCacheWorkerFactory(factory) {
  if (typeof factory !== 'function') throw new ContractError('byte-range-cache-worker-factory', 'A byte range cache worker factory is a function.');
  workerFactory = factory;
  const old = host;
  if (old !== null) letGo(old, { replace: true });
}

/**
 * Let `old` go, and hand every reader it served a channel to a new worker, or
 * no port when none is asked for (`replace` false) or none starts: a reader
 * left with a port nobody reads would copy every byte it fetches into it for
 * as long as it lives.
 */
function letGo(old, { replace }) {
  if (host === old) host = null;
  old.memory.disconnect();
  old.worker.terminate();
  const next = replace && old.readers.size > 0 ? ensureHost() : null;
  for (const [id, reader] of old.readers) {
    reader.host = null;
    if (next === null) reader.hand(null, false);
    else open(next, id, reader);
  }
  old.readers.clear();
}

/** The cache's worker, started now if none runs; null where none can start (Node without a factory). */
function ensureHost() {
  if (host !== null) return host;
  let worker;
  try {
    worker = workerFactory();
  } catch {
    return null;
  }
  /** @type {NonNullable<typeof host>} */
  const own = { worker, running: false, memory: connectMemoryWorker(worker, { label: 'range-cache' }), readers: new Map() };
  // It speaks once its code has run (its first memory report, which answers
  // the state handed to it first): an error before that is a script that did
  // not load.
  worker.addEventListener('message', event => {
    own.running = true;
    if (event.data?.event === 'memory') own.memory.receive(event.data);
  });
  worker.addEventListener('error', event => {
    event?.preventDefault?.();
    if (host !== own) return;
    // One that ended is started anew; one whose script did not load is not: the readers it was to serve ask their hosts.
    const ended = workerEndedUnheard(event);
    if (ended || !own.running) {
      letGo(own, { replace: ended });
      return;
    }
    // A stray error in a live worker: it goes on answering.
    console.error('[byte-range-cache] The cache\'s worker reported an error:', event?.message ?? event);
  });
  host = own;
  return own;
}

/** A channel from reader `id` to the cache of `own`: one end to the cache's worker, the other to the reader (`hand`). */
function open(own, id, reader) {
  const { port1, port2 } = new MessageChannel();
  own.worker.postMessage({ connect: id, port: port1 }, [port1]);
  own.readers.set(id, reader);
  reader.host = own;
  reader.hand(port2, own.running);
}

/**
 * Hand a reader worker a channel to the page's byte range cache:
 * `hand(port, running)` posts `port` to the reader, which adopts it
 * (`adoptRangeCachePort`), with whether the cache runs already, now and
 * again whenever the cache's worker is started anew; a null port says that
 * the reader reaches no cache any more. Returns the closer, called once the
 * reader's worker has ended (`AnnDataReaderClient`): the cache's end of the
 * channel closes, so no port outlives its reader. A reader that left ended the
 * channel itself, after the last range it told the cache to keep
 * (`endRangeCachePort`): said so (`ended`), the cache only forgets it, for the
 * page's word comes on another port and could overtake that range. Null where
 * no cache can be reached (no `MessageChannel`, no worker starts here).
 *
 * @param {(port: MessagePort|null, running: boolean) => void} hand
 * @returns {((ended?: boolean) => void)|null}
 */
export function connectByteRangeCache(hand) {
  if (typeof MessageChannel !== 'function') return null;
  const own = ensureHost();
  if (own === null) return null;
  const id = nextReader++;
  const reader = { hand, host: null };
  open(own, id, reader);
  return (ended = false) => {
    const served = reader.host;
    if (served === null) return;
    reader.host = null;
    served.readers.delete(id);
    try {
      served.worker.postMessage({ disconnect: id, ended });
    } catch {
      // The cache's worker is gone, and the channel with it.
    }
  };
}
