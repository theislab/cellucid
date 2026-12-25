// Single source of truth for the loopback ports the browser-test servers bind,
// and for how the application is served there (under the isolation headers
// or without them).
//
// The Playwright config and the static server it launches resolve their
// addresses here, so a run can be moved to a free port in one place. The
// defaults are used by a run that sets nothing.
//
// The specs resolve their addresses here too, through
// `tests/browser/helpers/origins.mjs`, which wraps this module for the two
// origins and the encoded fixture roots they carry in query parameters. That is
// what makes an override work end to end rather than only moving the servers:
// a page served at the new address asks for its fixtures there as well.
// `tests/browser-test-port-contract.test.mjs` sweeps `tests/browser/` for a
// reintroduced literal.

import { readFileSync } from 'node:fs';

export const BROWSER_TEST_HOST = '127.0.0.1';
export const DEFAULT_BROWSER_TEST_PORT = 4173;
export const BROWSER_TEST_PORT_VARIABLE = 'CELLUCID_BROWSER_TEST_PORT';
export const BROWSER_TEST_SAMPLE_PORT_VARIABLE =
  'CELLUCID_BROWSER_TEST_SAMPLE_PORT';
// The name the application is opened at. Under this machine's own names
// (`127.0.0.1`, `localhost`, `[::1]`: `servesSources`) the server serves the
// working tree's page, marked to run its sources and start its workers from
// theirs (`scripts/lib/working-tree-page.mjs`); under any other name it serves
// the page as deployed, which runs the page bundle and starts its workers
// from their bundles (`assets/js/workers/worker-script.js`). Every engine
// resolves `<name>.localhost` to this machine itself, so
// `CELLUCID_BROWSER_TEST_APP_HOST=deployed.localhost` runs the specs against
// the same server as a deployed site. The servers bind `BROWSER_TEST_HOST`
// either way.
export const BROWSER_TEST_APP_HOST_VARIABLE = 'CELLUCID_BROWSER_TEST_APP_HOST';
/** The name a spec opens to see the app as a deployed site, whatever the run's own. */
export const DEPLOYED_BROWSER_TEST_HOST = 'deployed.localhost';
/** This machine's own names, as `URL.hostname` spells them: the names the server serves the sources under. */
const SOURCES_HOSTS = new Set([BROWSER_TEST_HOST, 'localhost', '[::1]']);

/**
 * Whether the browser tests' server serves the working tree's sources to a
 * page it is asked for under `hostname` (`URL.hostname`), rather than the
 * page as deployed.
 *
 * @param {string} hostname
 * @returns {boolean}
 */
export function servesSources(hostname) {
  return SOURCES_HOSTS.has(hostname);
}

/**
 * Whether the application is served under the isolation headers
 * (`ISOLATION_HEADERS`): `1` every answer of the application port carries
 * them, `0` none does. A host decides this for the real site (a rule of its
 * proxy; the Python and R packages' servers), and the app runs either way, so
 * the suites run either way: the same specs, served the other way.
 */
export const BROWSER_TEST_ISOLATED_VARIABLE = 'CELLUCID_BROWSER_TEST_ISOLATED';
/**
 * How a run is served when it does not say (`BROWSER_TEST_ISOLATED_VARIABLE`
 * unset): the one place that decides it, for the server, the config and the
 * specs alike.
 */
const ISOLATED_BY_DEFAULT = false;
/**
 * What a host sends to make its tabs cross-origin isolated, on every answer:
 * the opener and embedder policies isolate the page; a worker's script must
 * declare the embedder policy itself; the resource policy lets a page of
 * another site that is itself isolated frame the app.
 */
export const ISOLATION_HEADERS = Object.freeze({
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'cross-origin',
});
/**
 * A cookie of the application's origin that serves one browser the other
 * way, whatever the run's: `1` under the headers, `0` without. A spec sets
 * it to be an isolated page in a plain run, or to turn the headers on for a
 * browser that visited without them (`tests/browser/helpers/isolation.mjs`).
 * It reaches every request a page, its workers and its service worker make
 * of their own origin with credentials, which is every one whose answer's
 * policy matters: the document and each worker's script.
 */
export const ISOLATION_COOKIE = 'cellucid-browser-test-isolated';
/**
 * A cookie of the application's origin that serves one browser the page as a
 * later deploy of the same files: the page names this build id
 * (`cellucid-web-build-id`), and so does every page it registers the code
 * cache from. A spec sets it to deploy a new build while a browser holds the
 * code cache of the earlier one (`tests/browser/code-cache.spec.mjs`).
 */
export const BUILD_COOKIE = 'cellucid-browser-test-build';

/**
 * The build id the request's cookie deploys (`BUILD_COOKIE`), or null.
 *
 * @param {string} [cookie] the request's `Cookie` header
 * @returns {string | null}
 */
export function deployedBuild(cookie = '') {
  const asked = cookie.split(';')
    .map(pair => pair.trim().split('='))
    .find(([name]) => name === BUILD_COOKIE)?.[1];
  return asked !== undefined && /^\d{4}-\d{2}-\d{2}\.[0-9a-f]{8}$/.test(asked) ? asked : null;
}

const LOWEST_PORT = 1024;
const HIGHEST_PORT = 65535;

// HTTP(S) requests to these ports are network errors by definition, even when
// a local server bound the address successfully: the Fetch Standard's bad
// ports, in the one list the packages' servers read too.
const FETCH_BAD_PORTS = new Set(JSON.parse(
  readFileSync(new URL('../tests/fixtures/browser-refused-ports.json', import.meta.url), 'utf8'),
).ports);

function describePortRange(variable) {
  return (
    `${variable} must be a whole number between ${LOWEST_PORT} and ` +
    `${HIGHEST_PORT}`
  );
}

function readPort(environment, variable, fallback) {
  const raw = environment[variable];
  if (raw === undefined || raw === '') return fallback;
  if (!/^[0-9]+$/.test(raw)) {
    throw Object.assign(new RangeError(
      `${describePortRange(variable)}; received ${JSON.stringify(raw)}.`
    ), { code: 'test-port-value' });
  }
  return Number(raw);
}

function assertPortInRange(value, variable, derivedFrom) {
  if (Number.isInteger(value) && value >= LOWEST_PORT && value <= HIGHEST_PORT) {
    return;
  }
  const origin = derivedFrom === undefined
    ? `received ${value}`
    : `derived ${value} from ${derivedFrom}`;
  throw Object.assign(new RangeError(`${describePortRange(variable)}; ${origin}.`), { code: 'test-port-range' });
}

/**
 * Whether HTTP(S) navigation to a port is forbidden by the Fetch Standard.
 *
 * @param {number} port
 * @returns {boolean}
 */
export function isBrowserBlockedPort(port) {
  return FETCH_BAD_PORTS.has(port);
}

function assertPortUsableByBrowsers(value, variable) {
  if (isBrowserBlockedPort(value)) {
    throw Object.assign(new RangeError(
      `${variable} must not use browser-blocked HTTP(S) port ${value}.`
    ), { code: 'test-port-blocked' });
  }
}

function readIsolated(environment) {
  const raw = environment[BROWSER_TEST_ISOLATED_VARIABLE];
  if (raw === undefined || raw === '') return ISOLATED_BY_DEFAULT;
  if (raw !== '0' && raw !== '1') {
    throw Object.assign(new RangeError(
      `${BROWSER_TEST_ISOLATED_VARIABLE} must be 1 (served under the isolation headers) or 0 ` +
        `(without them); received ${JSON.stringify(raw)}.`
    ), { code: 'test-isolation-flag' });
  }
  return raw === '1';
}

/**
 * Whether an answer carries the isolation headers: never for a page the
 * site serves without them (the web asset inventory's
 * `pages_without_isolation_headers`, written by
 * `scripts/generate-web-asset-inventory.mjs`); for any other path as the
 * request's cookie says (`ISOLATION_COOKIE`), else as the run is served.
 *
 * @param {{ pathname: string, cookie?: string, isolated: boolean, unisolatedPages: readonly string[] }} request
 *   its path, its `Cookie` header, how the run is served, and the
 *   inventory's pages served without the headers (inventory paths: no
 *   leading slash)
 * @returns {boolean}
 */
export function answersIsolated({ pathname, cookie = '', isolated, unisolatedPages }) {
  // The file the path is answered with: a folder's address is its index page.
  const served = pathname.replace(/^\//, '').replace(/(^|\/)$/, '$1index.html');
  if (unisolatedPages.includes(served)) return false;
  const asked = cookie.split(';')
    .map(pair => pair.trim().split('='))
    .find(([name]) => name === ISOLATION_COOKIE)?.[1];
  return asked === '1' || (asked !== '0' && isolated);
}

function readAppHost(environment) {
  const raw = environment[BROWSER_TEST_APP_HOST_VARIABLE];
  if (raw === undefined || raw === '') return BROWSER_TEST_HOST;
  if (raw !== BROWSER_TEST_HOST && !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.localhost$/.test(raw)) {
    throw Object.assign(new RangeError(
      `${BROWSER_TEST_APP_HOST_VARIABLE} must be ${BROWSER_TEST_HOST} or a <name>.localhost ` +
        `name, which every engine resolves to this machine; received ${JSON.stringify(raw)}.`
    ), { code: 'test-app-host' });
  }
  return raw;
}

/**
 * Resolve the two loopback ports a browser-test run uses.
 *
 * The main server hosts the application; the sample server hosts the same tree
 * with permissive CORS so cross-origin data-source paths can be exercised. The
 * sample port defaults to the port immediately after the main one.
 *
 * @param {Record<string, string | undefined>} [environment]
 * `isolated`: whether the application port answers under the isolation
 * headers (`BROWSER_TEST_ISOLATED_VARIABLE`). The sample port never does: it
 * stands for a dataset host, which sends CORS headers and nothing else.
 *
 * @returns {Readonly<{
 *   host: string,
 *   appHost: string,
 *   port: number,
 *   samplePort: number,
 *   origin: string,
 *   sampleOrigin: string,
 *   isolated: boolean,
 * }>}
 */
export function resolveBrowserTestPorts(environment = process.env) {
  const port = readPort(
    environment,
    BROWSER_TEST_PORT_VARIABLE,
    DEFAULT_BROWSER_TEST_PORT
  );
  assertPortInRange(port, BROWSER_TEST_PORT_VARIABLE);
  assertPortUsableByBrowsers(port, BROWSER_TEST_PORT_VARIABLE);

  const samplePort = readPort(
    environment,
    BROWSER_TEST_SAMPLE_PORT_VARIABLE,
    port + 1
  );
  assertPortInRange(
    samplePort,
    BROWSER_TEST_SAMPLE_PORT_VARIABLE,
    environment[BROWSER_TEST_SAMPLE_PORT_VARIABLE] === undefined ||
      environment[BROWSER_TEST_SAMPLE_PORT_VARIABLE] === ''
      ? `${BROWSER_TEST_PORT_VARIABLE}=${port}`
      : undefined
  );
  assertPortUsableByBrowsers(samplePort, BROWSER_TEST_SAMPLE_PORT_VARIABLE);
  if (samplePort === port) {
    throw Object.assign(new RangeError(
      `${BROWSER_TEST_SAMPLE_PORT_VARIABLE} must differ from ` +
        `${BROWSER_TEST_PORT_VARIABLE}; both resolved to ${port}.`
    ), { code: 'test-ports-equal' });
  }

  const appHost = readAppHost(environment);
  return Object.freeze({
    host: BROWSER_TEST_HOST,
    appHost,
    port,
    samplePort,
    origin: `http://${appHost}:${port}`,
    sampleOrigin: `http://${BROWSER_TEST_HOST}:${samplePort}`,
    isolated: readIsolated(environment),
  });
}

/** The option of the runners that serves a run the way it would not be served (`servedTheOtherWay`). */
export const OTHER_WAY = '--served-the-other-way';

/**
 * `environment` with the application served the way a run in it would not be:
 * without the isolation headers where it is served under them, under them where
 * it is not.
 *
 * @param {Record<string, string | undefined>} environment
 */
export function servedTheOtherWay(environment) {
  return { ...environment, [BROWSER_TEST_ISOLATED_VARIABLE]: resolveBrowserTestPorts(environment).isolated ? '0' : '1' };
}

/**
 * The message a run sees when the port it asked for is already taken.
 *
 * A browser-test run that collides must say so and stop, because the cost of
 * the alternative is measured in lost engine coverage: a second run that
 * silently blocks on the port leaves no evidence of why it produced nothing.
 *
 * @param {string} role
 * @param {number} port
 * @param {string} variable
 * @returns {string}
 */
export function describePortInUse(role, port, variable) {
  return (
    `Browser-test ${role} server cannot bind ${BROWSER_TEST_HOST}:${port}: ` +
    'the address is already in use, most likely by another browser-test run. ' +
    `Set ${variable} to a free port and run again ` +
    `(${BROWSER_TEST_SAMPLE_PORT_VARIABLE} defaults to ` +
    `${BROWSER_TEST_PORT_VARIABLE} + 1).`
  );
}
