/**
 * @fileoverview Where a worker's script comes from, and who hears when one
 * does not start (not while the page is being left: `startWorker`).
 *
 * Every worker the app starts, and every module a worker imports by URL, is
 * named in `assets/workers/scripts.js`, which the generator writes beside the
 * bundles (`scripts/generate-web-asset-inventory.mjs`,
 * `scripts/build-worker-bundles.mjs`). Each entry has two addresses:
 *
 * - its **source**, the module under `assets/js/` with its imports, as it is
 *   on disk;
 * - its **bundle**, one self-contained file in `assets/workers/` whose name
 *   is the SHA-256 of its bytes.
 *
 * A page never meets a worker's graph through an import map (no engine gives
 * workers one), so a worker started from its source asks for each import by
 * its plain path, and a host that caches by path can answer one of them from
 * the build before a deploy. A bundle cannot be split that way: it is one
 * request at an address no other build uses. So a page of a deployed site
 * starts every worker from its bundle.
 *
 * A server of the working tree (`npm run serve`, the browser tests' server,
 * the measuring scripts: `scripts/lib/working-tree-page.mjs`) serves the
 * files as they are now and marks the page it serves with the origin it
 * serves it at (`SOURCES_MARK`). A page whose mark names its own origin runs
 * its sources, and starts its workers from theirs: an edit to a worker's code
 * is then live on the next reload, with nothing to build, and the bundles
 * only have to be current when the tree is committed (`--check` refuses a
 * stale one). Every other page starts them from their bundles: a deployed
 * site, and the Python and R packages' viewers, whose servers serve a
 * published build as it is (a copy filled from a working tree's server keeps
 * that server's mark, which names another origin than the copy's). A worker
 * starts the workers it names the way it was started itself, and outside a
 * browser (Node's tests) workers start from their sources.
 *
 * Nothing else differs between the two: the same code runs, from one URL or
 * the other.
 *
 * @module workers/worker-script
 */

import { createListenerSet } from '../utils/listener-set.js';
import { pageLeaving } from '../utils/page-leave.js';

/**
 * The name of the meta element by which a server of the working tree marks
 * the page it serves as one that runs its sources; its content is the
 * origin the server serves the page at (`scripts/lib/working-tree-page.mjs`).
 * No shipped page carries one. The page's own code follows the same rule
 * (index.html's boot script, written from this name by
 * `scripts/generate-web-asset-inventory.mjs`): its sources where the mark
 * names the page's own origin, the page bundle (`assets/page/`) anywhere
 * else.
 */
export const SOURCES_MARK = 'cellucid-sources';

/** The file name of `assets/workers/scripts.js`, which a bundle holding a copy of it does not have. */
const WORKER_SCRIPTS_FILE = 'scripts.js';

/**
 * Whether the page of `scope` runs its sources: its mark (`SOURCES_MARK`)
 * names its own origin.
 *
 * @param {{ document?: { querySelector(selector: string): { getAttribute(name: string): string | null } | null }, location?: { origin?: string } }} scope
 * @returns {boolean}
 */
function pageRunsSources(scope) {
  const mark = scope.document?.querySelector(`meta[name="${SOURCES_MARK}"]`) ?? null;
  return mark !== null && mark.getAttribute('content') === scope.location?.origin;
}

/**
 * Whether the code that names a worker here starts it from its bundle: the
 * way this thread's own code was loaded. On a page, unless the page runs its
 * sources (`pageRunsSources`). In a worker, and outside a browser, as `base`
 * says: a bundle holding a copy of `assets/workers/scripts.js` names
 * bundles, `scripts.js` itself (a worker started from its source, Node's
 * tests) names sources.
 *
 * @param {string | URL} base `import.meta.url` of `assets/workers/scripts.js`,
 *   or of the bundle beside it that holds a copy of it
 * @param {{ document?: unknown, location?: { origin?: string } }} [scope]
 * @returns {boolean}
 */
export function startsFromBundles(base, scope = globalThis) {
  if (scope.document !== undefined) return !pageRunsSources(/** @type {Parameters<typeof pageRunsSources>[0]} */ (scope));
  return new URL(base).pathname.split('/').pop() !== WORKER_SCRIPTS_FILE;
}

/**
 * The URL a worker script (or a module a worker imports) is loaded from.
 *
 * @param {string} base `import.meta.url` of `assets/workers/scripts.js`, or of
 *   the bundle beside it that holds a copy of it
 * @param {string} source the entry's source, relative to `base`
 * @param {string} bundle its bundle, relative to `base`
 * @returns {URL}
 */
export function workerScript(base, source, bundle) {
  return new URL(startsFromBundles(base) ? bundle : source, base);
}

const failureListeners = createListenerSet('a worker\'s script failing');

/**
 * Hear about every worker of this thread whose script fails to load or run
 * (`startWorker`). The page uses it to ask whether the site was updated under
 * it (`app/app-code.js`).
 *
 * @param {(event: Event) => void} listener
 * @returns {() => void} removes the listener
 */
export function onWorkerScriptFailure(listener) {
  return failureListeners.add(listener);
}

/**
 * What this thread hands to every worker it starts, by key: each a function
 * read at the worker's start (`startWorker`), whose value (plain data; none
 * when undefined) the worker reads back with `handedByStarter` as its first
 * modules run -- before a message could reach it.
 * @type {Map<string, () => unknown>}
 */
const handed = new Map();

/** Begins the fragment of a worker's address that holds what it was handed. */
const HANDED_MARK = '#handed=';

/**
 * Hand `read()` to every worker this thread starts from now on, under
 * `key`: what it returns when the worker starts, when that is not
 * undefined. One reader a key (`utils/machine.js`: the machine's held
 * measures, which a worker's plans must begin with).
 *
 * It travels in the fragment of the worker's address
 * (`self.location.hash`), which the worker's scope holds before its first
 * message and no request for its script carries: the same script is asked
 * for, at the same address, as without it, and the worker keeps the name
 * its caller gave it. What travels is the thread's, never one worker's own:
 * of workers started together from one script that the service worker
 * answers, WebKit may give one the fragment of another. Beside it travels
 * whether the worker's end is watched (`startWorker`); a worker handed
 * nothing at all (no Web Locks either) is started at its script's address as
 * it is.
 *
 * @param {string} key
 * @param {() => unknown} read
 */
export function handToWorkers(key, read) {
  if (typeof key !== 'string' || key === '') throw new TypeError('What is handed to workers has a key.');
  if (typeof read !== 'function') throw new TypeError('What is handed to workers is read when one starts: a function.');
  handed.set(key, read);
}

/**
 * What the thread that started this worker handed it under `key`
 * (`handToWorkers`), or undefined: nothing, or this is no worker (a page's
 * fragment is whatever its link said, and is never read).
 *
 * @param {string} key
 * @param {typeof globalThis} [scope]
 * @returns {unknown}
 */
export function handedByStarter(key, scope = globalThis) {
  const Scope = scope.DedicatedWorkerGlobalScope;
  if (typeof Scope !== 'function' || !(scope instanceof Scope)) return undefined;
  const fragment = scope.location?.hash;
  if (typeof fragment !== 'string' || !fragment.startsWith(HANDED_MARK)) return undefined;
  const record = JSON.parse(decodeURIComponent(fragment.slice(HANDED_MARK.length)));
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** `script` with what this thread hands its workers (`handToWorkers`, and `extra`) as its fragment; `script` itself when it hands nothing. */
function withHanded(script, extra = {}) {
  const record = { ...extra };
  for (const [key, read] of handed) {
    const value = read();
    if (value !== undefined) record[key] = value;
  }
  if (Object.keys(record).length === 0) return script;
  const address = new URL(script);
  address.hash = `${HANDED_MARK}${encodeURIComponent(JSON.stringify(record))}`;
  return address;
}

/** The `error` events `startWorker` held while the page was being left and passed on once it stayed. */
const passedOn = new WeakSet();

/** An `error` event like `event`, to be dispatched again: what an `ErrorEvent` says, or a plain one. */
function againOf(event) {
  if (event instanceof ErrorEvent) {
    const { message, filename, lineno, colno, error } = event;
    return new ErrorEvent('error', { message, filename, lineno, colno, error, cancelable: true });
  }
  return new Event('error', { cancelable: true });
}

/** The key a worker is asked under to hold a Web Lock for as long as it runs (`true`), and says that lock's name under (`startWorker`). */
const ALIVE_KEY = 'cellucidAlive';

/** The `code` of the failure an `error` event carries for a worker that ended with no event of the browser (`startWorker`). */
const WORKER_ENDED = 'worker-ended';

/** What a worker that ended with no event of the browser is said as, after "… worker failed: " (`startWorker`). */
const ENDED_UNHEARD = 'it stopped without a word (the browser may have ended it for memory); used again, it starts anew';

/** Whether `event`, an `error` of a worker `startWorker` started, says the worker ended unheard: nothing it was asked will be answered. */
export function workerEndedUnheard(event) {
  return event?.error?.code === WORKER_ENDED;
}

/**
 * Hold a Web Lock of this worker's own for as long as it runs, and say its
 * name to the worker's starter, which asks for the lock once it is held and
 * is granted it once this worker has ended. Runs as this module is evaluated
 * in the worker, whatever its own code does. A worker not started by
 * `startWorker`, a page and a scope without Web Locks hold nothing.
 */
function holdWhileRunning(scope = globalThis) {
  if (handedByStarter(ALIVE_KEY, scope) !== true || typeof scope.navigator?.locks?.request !== 'function') return;
  // Web Locks are a secure context's, and `crypto.randomUUID()` is there wherever they are. The name is minted here, not
  // by `utils/opaque-id.js`: what this module imports is loaded apart from the page bundle (`PAGE_EXTERNALS`,
  // `scripts/build-page-bundle.mjs`).
  const name = `cellucid-worker/${scope.crypto.randomUUID()}`;
  void scope.navigator.locks.request(name, () => {
    scope.postMessage({ [ALIVE_KEY]: name });
    return new Promise(() => {});
  }).catch(() => {});
}
holdWhileRunning();

/**
 * Hear `worker` end when no event of the browser says so: the browser stops
 * a worker for memory, or its own code closes it, and every call waiting on
 * it would wait for ever. It holds a Web Lock while it runs
 * (`holdWhileRunning`) and says which in a message of its own, kept from the
 * caller's listeners; the request made then is granted once it has ended.
 * One this page ended (`terminate`) is let go as it was; any other gets an
 * `error` event whose `error` has the code `worker-ended`
 * (`workerEndedUnheard`), which the caller hears as every failure of its
 * worker: what waits on it fails, and the next use starts a new one.
 *
 * @param {Worker} worker
 */
function watchEnd(worker) {
  let ended = false;
  const terminate = worker.terminate.bind(worker);
  worker.terminate = () => {
    ended = true;
    terminate();
  };
  const heldBy = event => {
    const name = event.data?.[ALIVE_KEY];
    if (typeof name !== 'string') return;
    event.stopImmediatePropagation();
    worker.removeEventListener('message', heldBy);
    void globalThis.navigator.locks.request(name, () => {
      if (ended) return;
      ended = true;
      const error = Object.assign(new Error(ENDED_UNHEARD), { code: WORKER_ENDED });
      worker.dispatchEvent(new ErrorEvent('error', { message: ENDED_UNHEARD, error, cancelable: true }));
    }).catch(() => {});
  };
  worker.addEventListener('message', heldBy);
}

/**
 * Start a worker from `script` (an entry of `assets/workers/scripts.js`). Every entry is an
 * ES module, so `options.type` is `'module'`. The worker is handed what this
 * thread hands its workers (`handToWorkers`). Its end is heard even when no
 * event of the browser says it (`watchEnd`), but for one that ends before it
 * holds its lock: while it still loads its script, or while the browser's
 * storage, which Chromium asks before it grants a lock, gives no answer.
 *
 * Its `error` events follow the page's rule for a load that fails while the
 * page is being left (`utils/page-leave.js`): WebKit fails a worker still
 * loading its script as a navigation starts, while the page still runs. Such
 * an event is held, before any listener of the caller hears it (this
 * function's listener is the worker's first): once the page is left, nobody
 * hears it and the worker is ended; once the page shows it stays, it is
 * dispatched again, as the failure it is. Every other `error` reaches the
 * caller's listeners as it comes. Each one the caller hears is told to the
 * listeners of worker failures too (`onWorkerScriptFailure`), but for a
 * worker that ended unheard (`watchEnd`), which follows the same rule.
 *
 * @param {URL} script
 * @param {WorkerOptions} options
 * @returns {Worker}
 */
export function startWorker(script, options) {
  // A page served over plain HTTP has no Web Locks, and watches no worker's end.
  const watched = typeof globalThis.navigator?.locks?.request === 'function';
  const worker = new globalThis.Worker(withHanded(script, watched ? { [ALIVE_KEY]: true } : {}), options);
  worker.addEventListener('error', event => {
    const leaving = passedOn.has(event) ? null : pageLeaving();
    if (leaving === null) {
      // A worker that ended unheard is no script that failed: the page asks nothing about its code.
      if (!workerEndedUnheard(event)) failureListeners.notify(event);
      return;
    }
    event.stopImmediatePropagation();
    event.preventDefault();
    void leaving.then(left => {
      if (left) {
        worker.terminate();
        return;
      }
      const again = againOf(event);
      passedOn.add(again);
      worker.dispatchEvent(again);
    });
  });
  if (watched) watchEnd(worker);
  return worker;
}
