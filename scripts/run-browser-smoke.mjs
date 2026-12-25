/**
 * `npm run test:browser:smoke -- [--project=<engine>] [Playwright arguments]`:
 * the smoke specs (`scripts/test-suites.mjs`) in the engines named, or in
 * every engine one after another. It sets `CELLUCID_BROWSER_SET=smoke`, which
 * `playwright.config.mjs` reads, and runs the browser tests with the arguments
 * it was given (`scripts/run-browser-tests.mjs`): a script, so that the
 * variable is set the same way on every system.
 *
 * `npm run test:browser:smoke:other` (`--served-the-other-way`, first) runs
 * them with the application served the way this run would not be: without
 * the isolation headers where a run is served under them, under them where
 * it is not (`servedTheOtherWay`, `scripts/browser-test-ports.mjs`, which
 * alone decides how a run that says nothing is served). The full suite holds
 * one way; this holds that the app still starts, opens, analyzes and exports
 * the other way. The test workflow runs the same set in parts, by
 * `run-browser-shard-bounded.mjs`.
 */

import { OTHER_WAY, servedTheOtherWay } from './browser-test-ports.mjs';
import { runBrowserTests } from './run-browser-tests.mjs';

const otherWay = process.argv[2] === OTHER_WAY;

await runBrowserTests(process.argv.slice(otherWay ? 3 : 2), {
  ...(otherWay ? servedTheOtherWay(process.env) : process.env),
  CELLUCID_BROWSER_SET: 'smoke',
});
