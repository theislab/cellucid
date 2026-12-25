/**
 * @fileoverview Whether the page is being left: the one rule for a load
 * that fails while it is.
 *
 * A page being left stops the loads it still has going, and WebKit fails
 * each as the navigation starts, before the page hides: a part of the app's
 * code still loading (an `import()`, Plotly) or a worker still loading its
 * script, when the person reloads, would be said to have failed by a page
 * that is going. `beforeunload` is the first thing every engine says when
 * the page is navigated away from (a reload, a link, the address bar; the
 * Navigation API's `navigate` is not fired for a reload from the browser),
 * before any load is stopped; only WebKit, whose next page is another
 * site's, stops the loads and says nothing. The app says that leaving itself
 * where it is the one who leaves (`beginPageLeave`: the GitHub sign-in);
 * a person who goes to another site from the address bar is not seen to
 * leave there. A page that loads itself anew because a Back stopped its code
 * says so too (`cellucid-loads-anew`, `app/ui/core/code-load-watch.js`): the
 * browser's `beforeunload` comes some milliseconds after the reload is asked for.
 * A load that fails from then on is a failure
 * only if the page stays: it is held until the page hides (left: said
 * nowhere) or shows it stays (the person presses a key or a pointer on it,
 * it comes back from the back/forward cache, or the browser reports the
 * navigation failed, `navigateerror`: the failure, said). A navigation can
 * be stopped, answered with a download, or declined at the question of
 * unkept work, so `beforeunload` alone does not mean the page goes; no
 * engine reports the end of one answered with no content or a download, so
 * that failure is said at the next key or pointer press (developer docs,
 * record 38).
 *
 * The page's code (`app/app-code.js`) and every worker the page starts
 * (`workers/worker-script.js` `startWorker`) follow this rule; the start's
 * own load, before any module runs, is held the same way by the code-load
 * watch (`ui/core/code-load-watch.js`, a classic script with no imports).
 * A worker's thread is never left as a page is: there `pageLeaving` is
 * always null.
 *
 * A deployed page loads this module at its own address, beside the page
 * bundle (`scripts/build-page-bundle.mjs` `PAGE_EXTERNALS`), as it loads
 * `workers/worker-script.js`: the page's code and its worker starts read one
 * watch.
 *
 * @module utils/page-leave
 */

import { promiseWithResolvers } from './promise-resolvers.js';

/** @type {{leaving: () => Promise<boolean>|null, begin: () => void}|null} The page's watch, once its start has made it. */
let watch = null;

/**
 * Watch whether `windowOwner`'s page is being left (module overview), for
 * `pageLeaving`. The page makes it once, as its code starts, before it
 * loads anything on demand or starts a worker (`app/app-code.js`).
 *
 * @param {Pick<Window, 'addEventListener'> & {navigation?: Pick<EventTarget, 'addEventListener'>|null}} windowOwner
 */
export function watchPageLeave(windowOwner) {
  /** @type {{promise: Promise<boolean>, resolve: (left: boolean) => void}|null} */
  let leave = null;
  const stays = () => {
    if (leave === null) return;
    leave.resolve(false);
    leave = null;
  };
  const begin = () => { leave ??= promiseWithResolvers(); };
  for (const type of ['beforeunload', 'cellucid-loads-anew']) windowOwner.addEventListener(type, begin);
  windowOwner.addEventListener('pagehide', event => {
    // Into the back/forward cache, the page may come back (`pageshow`).
    if (/** @type {PageTransitionEvent} */ (event).persisted) return;
    leave ??= promiseWithResolvers();
    leave.resolve(true);
  });
  windowOwner.addEventListener('pageshow', event => {
    if (/** @type {PageTransitionEvent} */ (event).persisted) stays();
  });
  for (const type of ['pointerdown', 'keydown']) windowOwner.addEventListener(type, stays, { capture: true });
  // A navigation that ends without leaving (Stay at the question of unkept
  // work) is reported where the engine reports it, as `navigateerror`.
  windowOwner.navigation?.addEventListener('navigateerror', stays);
  watch = { leaving: () => leave?.promise ?? null, begin };
}

/**
 * Say that the page is being left, just before the app itself navigates it
 * to another site: WebKit gives such a page no `beforeunload` (module
 * overview). It ends as every leaving does.
 */
export function beginPageLeave() {
  watch?.begin();
}

/**
 * Null while the page is not being left (and always in a worker's thread);
 * from `beforeunload` or `beginPageLeave` on, a promise that resolves true once the page hides
 * for good and false once it shows it stays, and from then on null again,
 * until the next `beforeunload` (module overview).
 *
 * @returns {Promise<boolean>|null}
 */
export function pageLeaving() {
  return watch?.leaving() ?? null;
}

/** A promise that never settles: what a page that is gone waits for. */
const never = new Promise(() => {});

/**
 * Resolves once the page is not being left: at once while it is not (and
 * always in a worker's thread), or once it shows it stays; never once it is
 * left. Work the app starts on its own schedule rather than for something
 * asked now waits for it before each start, so a page being left starts
 * nothing more: a load it began then would only be stopped by the leaving,
 * and WebKit reports a worker's script refused meanwhile (a host that
 * answers the next page under other isolation headers) as an error of the
 * page itself, which no listener of the worker can withhold. The worker
 * pool's starts, one a frame (`app/worker-pool/worker-pool.js`), are such
 * work.
 *
 * @returns {Promise<void>}
 */
export async function untilPageStays() {
  for (let leaving = pageLeaving(); leaving !== null; leaving = pageLeaving()) {
    if (await leaving) return never;
  }
}
