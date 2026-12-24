// Serving one browser the application under the isolation headers, or
// without them, whatever the run's own way.
//
// A host decides whether Cellucid's pages are cross-origin isolated: it sends
// `Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy` and
// `Cross-Origin-Resource-Policy` on every answer, or none of them, and the app
// runs either way. A run of the suite is served one way
// (`CELLUCID_BROWSER_TEST_ISOLATED`, `helpers/origins.mjs` `RUN_ISOLATED`). A
// spec about the headers themselves must not depend on the run: it says how
// its own browser is served, with a cookie the test server reads
// (`scripts/browser-test-ports.mjs` `ISOLATION_COOKIE`). Setting it again
// with the other value is the day a host turns the headers on, or off, for a
// browser that has already visited.

import { ISOLATION_COOKIE } from '../../../scripts/browser-test-ports.mjs';
import { holdNextNavigations } from './navigation-hold.mjs';
import { APP_ORIGIN, DEPLOYED_APP_ORIGIN } from './origins.mjs';

/**
 * From now on, serve `context`'s browser the application under the isolation
 * headers (`isolated` true) or without them, at each name the app is opened
 * at. Each open page's next navigation may cross from one to the other, so
 * WebKit holds it (`navigation-hold.mjs`).
 *
 * @param {import('@playwright/test').BrowserContext} context
 * @param {boolean} isolated
 * @returns {Promise<void>}
 */
export async function serveIsolated(context, isolated) {
  await context.addCookies([...new Set([APP_ORIGIN, DEPLOYED_APP_ORIGIN])].map(url => ({
    name: ISOLATION_COOKIE,
    value: isolated ? '1' : '0',
    url,
  })));
  holdNextNavigations(context);
}
