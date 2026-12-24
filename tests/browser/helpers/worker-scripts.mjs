// The URL each worker starts from, as the page under test computes it.
//
// `assets/workers/scripts.js` (generated) names every worker entry's source
// and bundle; `assets/js/workers/worker-script.js` decides which one a page
// starts from the way the page's own code was loaded: the source where the
// page runs its sources, which the test server's page does under this
// machine's own names (`servesSources`), the bundle anywhere else (a
// `.localhost` name such as `deployed.localhost`, the
// `CELLUCID_BROWSER_TEST_APP_HOST` of a run). A spec that waits for or routes a
// worker's script asks here, so it names the exact file in either mode.

import { readFileSync } from 'node:fs';

import { servesSources } from '../../../scripts/browser-test-ports.mjs';
import { APP_ORIGIN } from './origins.mjs';

const SCRIPTS = readFileSync(new URL('../../../assets/workers/scripts.js', import.meta.url), 'utf8');

/** Each entry's source and bundle path, by entry name (`decodeWorker`, …). */
export const WORKER_SCRIPTS = new Map(
  [...SCRIPTS.matchAll(
    /export const (\w+)Script = \(\) => workerScript\(import\.meta\.url, '\.\.\/([^']+)', '\.\/([^']+)'\);/g,
  )].map(([, name, source, bundle]) => [name, Object.freeze({
    source: `/assets/${source}`,
    bundle: `/assets/workers/${bundle}`,
  })]),
);

/**
 * The path a page of the test server at `origin` starts the worker entry
 * `name` from.
 *
 * @param {string} name
 * @param {string} [origin]
 * @returns {string}
 */
export function workerScriptPath(name, origin = APP_ORIGIN) {
  const entry = WORKER_SCRIPTS.get(name);
  if (entry === undefined) throw new TypeError(`No worker entry is named ${JSON.stringify(name)}.`);
  return servesSources(new URL(origin).hostname) ? entry.source : entry.bundle;
}

/**
 * A pattern matching exactly the URL of that script (no query: worker scripts
 * are not in the import map), with or without a fragment: a thread hands what
 * it holds of the machine to the workers it starts in the fragment of their
 * address (`handToWorkers` in `assets/js/workers/worker-script.js`), which
 * names the same script. A request for the script never carries the fragment,
 * so a route on this pattern matches as before; a worker's own `url()` does.
 *
 * @param {string} name
 * @param {string} [origin]
 * @returns {RegExp}
 */
export function workerScriptPattern(name, origin = APP_ORIGIN) {
  const path = workerScriptPath(name, origin).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return new RegExp(`${path}(?:#.*)?$`);
}
