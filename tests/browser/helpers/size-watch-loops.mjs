/**
 * "ResizeObserver loop completed with undelivered notifications" in WebKit,
 * where no size watcher of the page changed a size.
 *
 * A browser tells size watchers in rounds: after each round it lays the page
 * out again and tells what changed meanwhile, one level further down each
 * time; what changed further up waits for the next frame, and the page gets
 * this error. It means a watcher that changes what is watched.
 *
 * In WebKit it also comes without one. An answer of the private file system,
 * of `navigator.storage.estimate()`, of a digest or of a blob's read settles
 * its promise without running what waits for it: that runs at the next point
 * where the engine runs promises, and the end of a watcher's callback is one.
 * So the code after an `await` of the storage, which has nothing to do with
 * the watcher, runs between two rounds, and a line it shows is a size changed
 * there (measured:
 * 38_decisions_testing_and_hosted_runners/03_hosted_runners_and_engines.md).
 * Chromium and Firefox run it before the frame. Nothing is lost for a person:
 * what was not told in this frame is told in the next one.
 *
 * So in WebKit the error is stopped, on the window, before the page or
 * Playwright hears it, where no watcher's callback of that frame wrote
 * anything into the document. One that did is reported as before.
 *
 * @module tests/browser/helpers/size-watch-loops
 */

import { addInitScriptOnce } from './init-scripts.mjs';

/** Contexts handled already: the fixture meets a test's own context twice. */
const handled = new WeakSet();

/**
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string} browserName
 */
export async function setAsideLoopsNoWatcherMade(context, browserName) {
  if (browserName !== 'webkit' || handled.has(context)) return;
  handled.add(context);
  await addInitScriptOnce(context, '__cellucidSizeWatchLoops', () => {
    const writes = new MutationObserver(() => {});
    let watched = null;
    /** Whether the document was written into since this was asked last. */
    const written = () => {
      if (watched !== document) {
        watched = document;
        writes.disconnect();
        writes.observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
      }
      return writes.takeRecords().length > 0;
    };
    /** The frame a watcher last wrote in: the page's clock stands still for the whole of one. */
    let wroteIn = null;
    const Native = window.ResizeObserver;
    window.ResizeObserver = class ResizeObserver extends Native {
      constructor(callback) {
        super((entries, observer) => {
          written();
          try {
            callback.call(observer, entries, observer);
          } finally {
            if (written()) wroteIn = document.timeline.currentTime;
          }
        });
      }
    };
    window.addEventListener('error', event => {
      if (!event.message.startsWith('ResizeObserver loop') || wroteIn === document.timeline.currentTime) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true });
  });
}
