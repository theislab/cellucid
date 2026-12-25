/**
 * @fileoverview Code the app loads after it has started: the one place a
 * failed `import()` is told apart from a page that outlived its build.
 *
 * Every module URL names its bytes (index.html, CELLUCID_MODULE_VERSIONS), so
 * a page never mixes builds it fetches itself. A page kept open across a
 * deploy still asks for the modules of its own build when it imports a part
 * it has not loaded yet, and the server now has only the next build's: the
 * import can fail to link, or the file can be gone. A failed load asks the
 * server which build it serves; when that is not this page's, a notice says
 * Cellucid was updated and offers to reload. The caller's own handling of
 * the failure runs either way, and says why the part did not load where that
 * is known: this browser is offline, or Cellucid was updated (the engine's
 * own error, a `TypeError` or a `SyntaxError` of the module graph, would be
 * said as a problem inside Cellucid, `utils/errors.js`). Any other failure is
 * passed on unchanged.
 *
 * Workers are the same case: a deployed page starts each from its bundle,
 * whose name is its bytes (`workers/worker-script.js`), and a page that
 * outlived its build asks for a bundle the server no longer has. Every worker
 * the page starts reports a script that fails to load or run here, and gets
 * the same check.
 *
 * A load cut off by the page being left is no failure (`utils/page-leave.js`:
 * it is held until the page hides or shows it stays). The page's watch of
 * its leaving is made here, as its code starts: this module is part of the
 * start, before anything is loaded on demand or a worker is started. A part
 * of the code that did not load while the page was left ends as a
 * `page-left` cancellation, said nowhere; a worker's script that did not load
 * then is held by `startWorker` itself.
 *
 * @module app-code
 */

import { notices } from '../utils/notices.js';
import { onWorkerScriptFailure } from '../workers/worker-script.js';
import { PLACES, placePath } from '../words/place-names.js';
import { cancelled } from '../utils/abort.js';
import { createDeadline } from '../utils/deadline.js';
import { pageLeaving, watchPageLeave } from '../utils/page-leave.js';
import { realmHosts } from '../formats/io/hosts.js';

const BUILD_ID_META = /<meta\s+name="cellucid-web-build-id"\s+content="([^"]+)"/;
const UPDATE_NOTICE_ID = 'cellucid-code-updated';
/**
 * How long the server may take to say which build it serves. The failure that
 * asks is held until then, and it must be said: a proxy that takes the request
 * and never answers would leave it unsaid.
 */
const BUILD_CHECK_MS = 5_000;

/**
 * The build the server answers for this page's address now, or null when it
 * cannot be read (no connection, no answer in `BUILD_CHECK_MS`, a page
 * without the build stamp).
 *
 * @param {{ fetchImpl?: typeof fetch, locationRef?: Location }} [options]
 * @returns {Promise<string|null>}
 */
async function readDeployedBuildId({
  fetchImpl = globalThis.fetch,
  locationRef = globalThis.location
} = {}) {
  const deadline = createDeadline(BUILD_CHECK_MS);
  try {
    const response = await fetchImpl(locationRef.pathname, {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: deadline.signal
    });
    if (!response.ok) return null;
    return BUILD_ID_META.exec(await response.text())?.[1] ?? null;
  } catch {
    return null;
  } finally {
    deadline.release();
  }
}

/** This page's build, as its head names it. */
function pageBuildId(documentOwner = globalThis.document) {
  return documentOwner.querySelector('meta[name="cellucid-web-build-id"]')
    ?.getAttribute('content') ?? null;
}

let updateCheck = null;

/**
 * Say once, when the server serves another build than this page's, that
 * Cellucid was updated and the page must be reloaded to load the rest of
 * its code.
 *
 * @returns {Promise<boolean>} whether the page outlived its build
 */
function announceIfUpdated({
  documentOwner = globalThis.document,
  fetchImpl = globalThis.fetch,
  locationRef = globalThis.location,
  notifications = notices
} = {}) {
  updateCheck ??= readDeployedBuildId({ fetchImpl, locationRef }).then(deployed => {
    const page = pageBuildId(documentOwner);
    const updated = deployed !== null && page !== null && deployed !== page;
    if (!updated) {
      // A failure on the current build is the caller's to report; a later
      // one asks again.
      updateCheck = null;
      return false;
    }
    documentOwner.documentElement.dataset.codeUpdated = 'true';
    if (!notifications.hasNotification(UPDATE_NOTICE_ID)) {
      notifications.error(
        'This page was opened before Cellucid was updated, so it cannot load the rest of its ' +
          'code. Reload to use the current version. Reloading starts over: to keep what you ' +
          `have open, save a session file first (${placePath(PLACES.state, PLACES.sessionFile)} › Save…, Save file).`,
        {
          id: UPDATE_NOTICE_ID,
          title: 'Cellucid has been updated',
          action: { label: 'Reload', run: () => locationRef.reload() }
        }
      );
    }
    return true;
  });
  return updateCheck;
}

onWorkerScriptFailure(() => {
  void announceIfUpdated();
});

if (typeof globalThis.window?.addEventListener === 'function') watchPageLeave(globalThis.window);

/**
 * A part of the code that did not load, said by why: the words a worker
 * whose script did not load says (`workers/worker-failure.js`). The engine's
 * own error goes to the console: its words name a file, not a reason.
 */
function codeNotLoaded(failure, why) {
  console.warn(`[Cellucid] A part of Cellucid's code did not load (${why}):`, failure);
  return new Error(`its code could not be loaded: ${why}`);
}

/**
 * What a part of the app's code that did not load ends with (module
 * overview): when the page was being left and is left, a `page-left`
 * cancellation, never said; offline, or on a page that outlived its build
 * (`announceIfUpdated`), a failure that says so; else `failure` itself.
 * Resolves once that is known.
 *
 * @param {unknown} failure
 * @returns {Promise<unknown>}
 */
export async function failedLoad(failure) {
  const isLeft = async () => (await pageLeaving()) === true;
  const left = () => cancelled('page-left', 'The page was left before this part of Cellucid loaded.', failure);
  if (await isLeft()) return left();
  if (!realmHosts.online()) return codeNotLoaded(failure, 'this browser is offline');
  if (await announceIfUpdated().catch(() => false)) {
    return codeNotLoaded(failure, 'Cellucid has been updated since this page was opened; reload it');
  }
  // The page may have been left while the server answered: a Back in WebKit stops the loads some milliseconds before it
  // tells the page, which loads itself anew then (`ui/core/code-load-watch.js`).
  return await isLeft() ? left() : failure;
}

/**
 * Load a part of the app that is imported on demand. It rejects with what
 * `failedLoad` makes of a failure: a load cut off by the page being left is
 * a `page-left` cancellation.
 *
 * @template T
 * @param {() => Promise<T>} load the `import()` itself, written at the call
 *   site so its specifier resolves against the importing module
 * @returns {Promise<T>}
 */
export async function loadAppCode(load) {
  try {
    return await load();
  } catch (error) {
    throw await failedLoad(error);
  }
}
