/**
 * Two browser-test runs on one machine are possible: the static server and
 * the Playwright config would each hard-code 4173 and 4174, and the second run
 * would either lose the race for the address or be refused by a config that
 * has no way to ask for a different one.
 *
 * The address comes from one module that both halves read, defaulting to
 * 4173 and 4174 so an existing run is unaffected. A taken address is named,
 * with the variable that moves it, instead of being discovered as silence.
 *
 * The failure artifacts have the same shape of collision: Playwright empties
 * `outputDir` when a run starts, so two runs sharing it delete each other's
 * evidence. The directory is keyed by port for the same reason the address is,
 * and stays inside an ignored path.
 *
 * Moving the servers is only half of it. An absolute URL in `tests/browser/`
 * that spells a port out (most of them percent-encoded inside the
 * `sampleCatalog` query parameter that tells the application where to fetch
 * its fixtures) would make a moved run serve the page at the new address and
 * ask it for fixtures at the old one. The specs derive every origin from
 * `tests/browser/helpers/origins.mjs`, and the sweep below keeps a new one from
 * introducing a literal.
 *
 * A run's scratch has the same shape again: what its workers, their browsers
 * and the programs its specs start write in the temporary folder is a folder
 * of the run's own, gone when the run ends, and one a run killed outright
 * left goes when the next run starts, while a running run's stays. The
 * profile of a browser that keeps what it stores lies there too, under a name
 * short enough for the paths a browser makes on Windows.
 */

// A case reads the run's folder in a child process, as Playwright's workers do.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BROWSER_TEST_APP_HOST_VARIABLE,
  BROWSER_TEST_HOST,
  BROWSER_TEST_ISOLATED_VARIABLE,
  BROWSER_TEST_PORT_VARIABLE,
  BROWSER_TEST_SAMPLE_PORT_VARIABLE,
  DEFAULT_BROWSER_TEST_PORT,
  ISOLATION_COOKIE,
  answersIsolated,
  describePortInUse,
  resolveBrowserTestPorts,
  servedTheOtherWay,
} from '../scripts/browser-test-ports.mjs';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { listenForBrowsers } from './browser/helpers/free-port.mjs';
import { runChild } from './helpers/sync-child.mjs';

const CONFIG_URL = new URL('../playwright.config.mjs', import.meta.url);
const SERVER_URL = new URL(
  '../scripts/serve-browser-tests.mjs',
  import.meta.url
);
const GITIGNORE_URL = new URL('../.gitignore', import.meta.url);
const BROWSER_TESTS_ROOT = fileURLToPath(
  new URL('./browser/', import.meta.url)
);
// The extensions a port can hide in. Fixture payloads are binary and carry no
// URL, so reading them would only slow the sweep down.
const SEARCHABLE_EXTENSIONS = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.md',
  '.mjs',
]);

async function* searchableFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      yield* searchableFiles(full);
    } else if (
      entry.isFile() &&
      SEARCHABLE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
    ) {
      yield full;
    }
  }
}

const [configSource, serverSource, gitignore] = await Promise.all([
  readFile(CONFIG_URL, 'utf8'),
  readFile(SERVER_URL, 'utf8'),
  readFile(GITIGNORE_URL, 'utf8'),
]);

test('the default addresses are the ones that were literals', () => {
  const { isolated, ...ports } = resolveBrowserTestPorts({});
  assert.equal(typeof isolated, 'boolean');
  assert.deepEqual(ports, {
    host: '127.0.0.1',
    appHost: '127.0.0.1',
    port: 4173,
    samplePort: 4174,
    origin: 'http://127.0.0.1:4173',
    sampleOrigin: 'http://127.0.0.1:4174',
  });
  assert.equal(DEFAULT_BROWSER_TEST_PORT, 4173);
  assert.equal(BROWSER_TEST_HOST, '127.0.0.1');

  // An empty variable is not a request for port zero.
  assert.equal(
    resolveBrowserTestPorts({ [BROWSER_TEST_PORT_VARIABLE]: '' }).port,
    4173
  );
});

test('one override moves both servers, and the sample port moves alone', () => {
  const moved = resolveBrowserTestPorts({
    [BROWSER_TEST_PORT_VARIABLE]: '4183',
  });
  assert.equal(moved.port, 4183);
  assert.equal(moved.samplePort, 4184);
  assert.equal(moved.origin, 'http://127.0.0.1:4183');
  assert.equal(moved.sampleOrigin, 'http://127.0.0.1:4184');

  const split = resolveBrowserTestPorts({
    [BROWSER_TEST_PORT_VARIABLE]: '4183',
    [BROWSER_TEST_SAMPLE_PORT_VARIABLE]: '4199',
  });
  assert.equal(split.port, 4183);
  assert.equal(split.samplePort, 4199);
});

test('the app can be opened under a .localhost name, as a deployed site, from the same server', () => {
  const deployed = resolveBrowserTestPorts({
    [BROWSER_TEST_APP_HOST_VARIABLE]: 'deployed.localhost',
  });
  assert.equal(deployed.host, '127.0.0.1');
  assert.equal(deployed.appHost, 'deployed.localhost');
  assert.equal(deployed.origin, 'http://deployed.localhost:4173');
  assert.equal(deployed.sampleOrigin, 'http://127.0.0.1:4174');
  for (const value of ['example.com', 'localhost', 'a.b.localhost', '-x.localhost', 'X.localhost']) {
    assert.throws(
      () => resolveBrowserTestPorts({ [BROWSER_TEST_APP_HOST_VARIABLE]: value }),
      { code: 'test-app-host' },
      `${JSON.stringify(value)} must be refused by name`
    );
  }
});

test('a run is served one way, said in one variable; one browser may be served the other way; a page the site serves without the headers never has them', () => {
  const served = value => resolveBrowserTestPorts({ [BROWSER_TEST_ISOLATED_VARIABLE]: value }).isolated;
  assert.equal(served('1'), true);
  assert.equal(served('0'), false);
  // A run that says nothing is served as the module decides, and an empty variable says nothing.
  assert.equal(served(''), resolveBrowserTestPorts({}).isolated);
  for (const value of ['true', 'yes', '2', ' 1']) {
    assert.throws(() => served(value), { code: 'test-isolation-flag' }, `${JSON.stringify(value)} must be refused by name`);
  }

  // A run served the other way is served neither as one that says nothing nor as its own environment says.
  for (const environment of [{}, { [BROWSER_TEST_ISOLATED_VARIABLE]: '1' }, { [BROWSER_TEST_ISOLATED_VARIABLE]: '0' }]) {
    assert.equal(resolveBrowserTestPorts(servedTheOtherWay(environment)).isolated, !resolveBrowserTestPorts(environment).isolated);
  }
  assert.equal(servedTheOtherWay({ PATH: '/bin' }).PATH, '/bin');

  // The inventory's pages served without the headers, as it lists them.
  const unisolatedPages = ['assets/auth/window.html'];
  for (const isolated of [false, true]) {
    const answers = (pathname, cookie) => answersIsolated({ pathname, cookie, isolated, unisolatedPages });
    assert.equal(answers('/'), isolated);
    assert.equal(answers('/', 'theme=dark'), isolated);
    assert.equal(answers('/', `theme=dark; ${ISOLATION_COOKIE}=1`), true);
    assert.equal(answers('/', `${ISOLATION_COOKIE}=0; theme=dark`), false);
    assert.equal(answers('/assets/auth/window.html', `${ISOLATION_COOKIE}=1`), false);
    assert.equal(answers('/assets/auth/callback.html', `${ISOLATION_COOKIE}=1`), true);
  }
  // A listed page is the file served, so a folder's address is its index page.
  const folder = pathname => answersIsolated({ pathname, isolated: true, unisolatedPages: ['index.html', 'docs/index.html'] });
  assert.equal(folder('/'), false);
  assert.equal(folder('/docs/'), false);
  assert.equal(folder('/docs/page.html'), true);
});

test('an unusable address is named rather than accepted', () => {
  for (const value of ['abc', '', ' 4183', '4183.5', '-1', '80', '65536']) {
    if (value === '') continue;
    assert.throws(
      () => resolveBrowserTestPorts({ [BROWSER_TEST_PORT_VARIABLE]: value }),
      error => ['test-port-value', 'test-port-range'].includes(error.code),
      `${JSON.stringify(value)} must be refused by name`
    );
  }

  // 65535 + 1 is not a port, and the message has to say where it came from.
  assert.throws(
    () => resolveBrowserTestPorts({ [BROWSER_TEST_PORT_VARIABLE]: '65535' }),
    { code: 'test-port-range' }
  );

  assert.throws(
    () =>
      resolveBrowserTestPorts({
        [BROWSER_TEST_PORT_VARIABLE]: '4183',
        [BROWSER_TEST_SAMPLE_PORT_VARIABLE]: '4183',
      }),
    { code: 'test-ports-equal' }
  );

  for (const blockedPort of [4190, 5060, 5061, 10080]) {
    assert.throws(
      () => resolveBrowserTestPorts({
        [BROWSER_TEST_PORT_VARIABLE]: String(blockedPort),
        [BROWSER_TEST_SAMPLE_PORT_VARIABLE]: '12000',
      }),
      { code: 'test-port-blocked' },
    );
    assert.throws(
      () => resolveBrowserTestPorts({
        [BROWSER_TEST_PORT_VARIABLE]: '12000',
        [BROWSER_TEST_SAMPLE_PORT_VARIABLE]: String(blockedPort),
      }),
      { code: 'test-port-blocked' },
    );
  }
});

test('a server that a page opens is not left on a port that browsers refuse', async () => {
  const server = createServer();
  const place = server.address.bind(server);
  const refused = [1723, 6000];
  server.address = () => ({ ...place(), ...(refused.length > 0 ? { port: refused.shift() } : {}) });
  let listened = 0;
  server.on('listening', () => { listened += 1; });
  try {
    const port = await listenForBrowsers(server);
    assert.equal(listened, 3, 'asked again after each');
    assert.deepEqual(place(), { address: '127.0.0.1', family: 'IPv4', port });
  } finally {
    server.close();
  }
});

test('a taken address reports the port and the way to move it', () => {
  const message = describePortInUse('application', 4173, BROWSER_TEST_PORT_VARIABLE);
  assert.match(message, /127\.0\.0\.1:4173/);
  assert.match(message, /already in use/);
  assert.match(message, new RegExp(BROWSER_TEST_PORT_VARIABLE));
  assert.match(message, new RegExp(BROWSER_TEST_SAMPLE_PORT_VARIABLE));
});

test('the server and the config read the address from the one module', async () => {
  for (const [name, source] of [
    ['playwright.config.mjs', configSource],
    ['scripts/serve-browser-tests.mjs', serverSource],
  ]) {
    assert.match(
      source,
      /browser-test-ports\.mjs/,
      `${name} must resolve its address from the shared module`
    );
    assert.doesNotMatch(
      source,
      /\b417[34]\b/,
      `${name} must not carry a hard-coded browser-test port`
    );
  }

  const config = (await import('../playwright.config.mjs')).default;
  const { origin } = resolveBrowserTestPorts();
  assert.equal(config.use.baseURL, origin);
  assert.equal(config.webServer.url, `${origin}/`);
  assert.equal(
    config.webServer.reuseExistingServer,
    false,
    'adopting another run\'s server would strand this run when that run ends'
  );
});

test('no browser test spells a browser-test port out', async () => {
  const { port, samplePort } = resolveBrowserTestPorts({});
  // Both the plain and the percent-encoded loopback forms, because most of
  // these addresses travel inside a query-parameter value. A bare number is not
  // enough to match on: `tests/browser` legitimately names other ports.
  const forbidden = [port, samplePort].flatMap(value => [
    `${BROWSER_TEST_HOST}:${value}`,
    `${encodeURIComponent(BROWSER_TEST_HOST)}%3A${value}`,
  ]);

  const offenders = [];
  for await (const file of searchableFiles(BROWSER_TESTS_ROOT)) {
    const source = await readFile(file, 'utf8');
    const relative = relativePath(BROWSER_TESTS_ROOT, file);
    for (const needle of forbidden) {
      if (source.includes(needle)) offenders.push(`${relative}: ${needle}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'a browser test must derive its origin from helpers/origins.mjs, ' +
      'because a run moved to a free port still serves its fixtures from ' +
      'the port it was moved to'
  );
});

test('the origins helper derives what the specs import', async () => {
  const helper = await readFile(
    path.join(BROWSER_TESTS_ROOT, 'helpers', 'origins.mjs'),
    'utf8'
  );
  assert.match(
    helper,
    /browser-test-ports\.mjs/,
    'the helper must resolve its address from the shared module'
  );

  const origins = await import('./browser/helpers/origins.mjs');
  const { host, port, samplePort, origin, sampleOrigin } =
    resolveBrowserTestPorts();
  assert.equal(origins.APP_HOST, host);
  assert.equal(origins.APP_PORT, port);
  assert.equal(origins.SAMPLE_PORT, samplePort);
  assert.equal(origins.APP_ORIGIN, origin);
  assert.equal(origins.SAMPLE_ORIGIN, sampleOrigin);
  assert.equal(
    origins.SAMPLE_CATALOG_URL,
    `${origin}/tests/browser/fixtures/catalog/`
  );

  // The encoded form is produced by encoding the resolved URL, so moving the
  // port cannot corrupt the escape sequences around it.
  assert.equal(
    origins.ENCODED_SAMPLE_CATALOG_URL,
    encodeURIComponent(origins.SAMPLE_CATALOG_URL)
  );
  assert.equal(
    origins.encodedAppUrl('/tests/browser/fixtures/catalog/'),
    origins.ENCODED_SAMPLE_CATALOG_URL
  );
  assert.equal(origins.appUrl('/_cellucid/health'), `${origin}/_cellucid/health`);
  assert.equal(origins.sampleUrl('/datasets.json'), `${sampleOrigin}/datasets.json`);

  // A path that is not root-relative would silently concatenate into a
  // different host, so it is refused rather than joined.
  assert.throws(() => origins.appUrl('tests/browser/'), /must be absolute/);
  assert.throws(() => origins.sampleUrl('tests/browser/'), /must be absolute/);
});

test('failure artifacts are per-run and inside an ignored path', async () => {
  const config = (await import('../playwright.config.mjs')).default;
  const { port } = resolveBrowserTestPorts();
  // A folder of the run's own in its port's slot, named once: the workers
  // inherit the name the runner made, so every process of a run writes there.
  const run = process.env.CELLUCID_BROWSER_TEST_RUN;
  assert.match(run, /^\d{4}-\d\d-\d\dT[\d-]+Z-\d+$/);
  assert.equal(config.outputDir, `./test-results/${port}/${run}`);
  const inherited = runChild(process.execPath, [
    '--input-type=module', '-e',
    `const { runOutputDir } = await import(${JSON.stringify(new URL('../tests/browser/helpers/run-results.mjs', import.meta.url).href)}); process.stdout.write(runOutputDir(${port}));`,
  ], { env: process.env, encoding: 'utf8' });
  assert.equal(inherited.status, 0, inherited.stderr);
  assert.equal(inherited.stdout, config.outputDir);
  assert.equal(config.globalSetup, './tests/browser/helpers/run-results.mjs');

  const rules = gitignore
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('#'));
  assert.ok(
    rules.includes('/test-results*/'),
    'the ignore rule must cover every test-results output directory, ' +
      'not one exact name'
  );
});

test('a run clears what it and the earlier runs of its slot left but their failures, which stay whole, and nothing that is not a run\'s', async t => {
  const { clearEarlierRuns, clearRunOutput } = await import('./browser/helpers/run-results.mjs');
  const slot = await mkdtemp(path.join(tmpdir(), 'cellucid-run-results-'));
  t.after(() => rm(slot, { recursive: true, force: true }));
  const put = async (relative, text = 'x') => {
    await mkdir(path.dirname(path.join(slot, relative)), { recursive: true });
    await writeFile(path.join(slot, relative), text);
  };
  // A run that passed: a test's own outputs, a folder in a folder, the run's record.
  await put('2026-11-20T10-00-00-000Z-11/.last-run.json');
  await put('2026-11-20T10-00-00-000Z-11/spec-a-passing-chromium/picture.png');
  await put('2026-11-20T10-00-00-000Z-11/made-by-a-test/inside/picture.png');
  // A run that failed once: the failure's evidence and what the test wrote beside it, and a test that passed.
  const failed = '2026-11-20T11-00-00-000Z-12/spec-b-failing-chromium';
  for (const name of ['test-failed-1.png', 'error-context.md', 'trace.zip', 'session.cellucid-session']) await put(`${failed}/${name}`);
  await put('2026-11-20T11-00-00-000Z-12/spec-c-passing-chromium/picture.png');
  await put('2026-11-20T11-00-00-000Z-12/made-by-a-test/inside/picture.png');
  // Files of the config's own beside its output folder: not a run's, so left alone.
  await put('notes.md');
  await put('perf-config/perf.config.mjs');
  const current = '2026-11-20T12-00-00-000Z-13';
  await put(`${current}/spec-e-chromium/picture.png`);

  const kept = await clearEarlierRuns(slot, current);
  assert.deepEqual(kept, [path.join(slot, failed)]);
  // Each name left under the slot, '/'-separated on every system.
  const left = async folder => (await readdir(path.join(slot, folder), { recursive: true })).map(name => name.split(path.sep).join('/')).sort();
  assert.deepEqual(await left(''), [
    '2026-11-20T11-00-00-000Z-12', failed, ...['error-context.md', 'session.cellucid-session', 'test-failed-1.png', 'trace.zip'].map(name => `${failed}/${name}`),
    current, `${current}/spec-e-chromium`, `${current}/spec-e-chromium/picture.png`,
    'notes.md', 'perf-config', 'perf-config/perf.config.mjs',
  ].sort());
  // A slot no run has used yet.
  assert.deepEqual(await clearEarlierRuns(path.join(slot, 'unused'), current), []);

  // When a run ends, its own folder is cleared the same way: a passing run leaves nothing, a failure stays whole.
  await put(`${current}/spec-f-failing-chromium/error-context.md`);
  await clearRunOutput(path.join(slot, current));
  assert.deepEqual(await left(current), ['spec-f-failing-chromium', 'spec-f-failing-chromium/error-context.md']);
  // A slot whose only run passed goes with it, since the next run may be given another port.
  const alone = await mkdtemp(path.join(tmpdir(), 'cellucid-run-slot-'));
  t.after(() => rm(alone, { recursive: true, force: true }));
  const passed = path.join(alone, '2026-11-20T13-00-00-000Z-14');
  await mkdir(path.join(passed, 'spec-g-passing-webkit'), { recursive: true });
  await writeFile(path.join(passed, 'spec-g-passing-webkit', 'picture.png'), 'x');
  await clearRunOutput(passed);
  assert.equal(existsSync(alone), false, 'a slot left empty is removed');
  // A run that wrote nothing.
  await clearRunOutput(path.join(alone, 'never-made'));
});

test('a browser\'s profile lies in the run\'s scratch, and one whose files Windows could not open is refused with the name it would have there', async t => {
  const { expectPathsFitWindows, makeProfile } = await import('./browser/helpers/browser-profile.mjs');
  // What Chromium makes of a cache: a file for each entry, 133 characters below the profile, and its index, 139 below.
  const cache = path.join('Default', 'Service Worker', 'CacheStorage', 'c'.repeat(40), 'd'.repeat(36));
  const plant = async profile => {
    t.after(() => rm(profile, { recursive: true, force: true }));
    await mkdir(path.join(profile, cache, 'index-dir'), { recursive: true });
    for (const file of [`${'e'.repeat(16)}_0`, path.join('index-dir', 'the-real-index')]) await writeFile(path.join(profile, cache, file), 'x');
    return profile;
  };
  const [profile, another] = [await makeProfile(), await makeProfile()];
  t.after(() => rm(another, { recursive: true, force: true }));
  assert.equal(path.dirname(profile), tmpdir());
  assert.notEqual(profile, another, 'each test has a profile of its own');
  await expectPathsFitWindows(await plant(profile));

  // The longest name that leaves the index its 259 characters there, and one longer.
  await expectPathsFitWindows(await plant(path.join(tmpdir(), 'n'.repeat(64))));
  await assert.rejects(plant(path.join(tmpdir(), 'n'.repeat(65))).then(expectPathsFitWindows),
    ({ message }) => /could not have made 1 of its files: .* and this one 260: C:\\.*\\index-dir\\the-real-index$/.test(message));
});

test('a browser run writes its scratch in a folder of its own, removed when it ends; an ended run\'s goes when the next starts, another computer\'s or container\'s stays', async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'cellucid-run-scratch-'));
  // Where a process id names one process: this computer and its process-id namespace (Linux's /proc/self/ns/pid).
  const machine = `${hostname()}.${process.platform === 'linux' ? /[0-9]+/.exec(readlinkSync('/proc/self/ns/pid'))[0] : ''}`;
  // A runner that is still running, and one that has ended.
  const live = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)'], { stdio: 'ignore' });
  t.after(() => {
    live.kill('SIGKILL');
    rmSync(root, { recursive: true, force: true });
  });
  const ended = runChild(process.execPath, ['-e', '']).pid;
  const plant = (folder, owner) => {
    mkdirSync(path.join(root, folder, 'playwright_firefoxdev_profile-x'), { recursive: true });
    writeFileSync(path.join(root, folder, 'playwright_firefoxdev_profile-x', 'cache'), 'x');
    if (owner !== undefined) writeFileSync(path.join(root, folder, 'owner'), owner);
  };
  plant('cellucid-pended', `${machine}.${ended}`);
  plant('cellucid-plives', `${machine}.${live.pid}`);
  // Another computer's, or another container's of this one (namespace 1): whether their runner runs cannot be asked.
  plant('cellucid-paway0', `another-computer.${machine.split('.').at(-1)}.${ended}`);
  plant('cellucid-pboxed', `${hostname()}.1.${ended}`);
  // A folder that names no owner, as one named by a process id alone: whose it is cannot be told.
  plant(`cellucid-p${ended}`);
  // `npm test`'s own folders are its runner's to sweep.
  plant('cellucid-tended', `${machine}.${ended}`);
  plant('cellucid-r-viewer-unowned');

  // Playwright's runner, in a process of its own: it names the run, runs the
  // global setup, reports what a worker would inherit, then the teardown.
  const runner = `
    import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
    import os from 'node:os';
    import path from 'node:path';
    const results = await import(${JSON.stringify(new URL('./browser/helpers/run-results.mjs', import.meta.url).href)});
    const teardown = await results.default({ projects: [] });
    const scratch = results.browserTestScratch();
    const webkitHome = results.webkitEnvironment().CFFIXED_USER_HOME;
    writeFileSync(path.join(os.tmpdir(), 'made-in-the-run'), 'x');
    const owner = readFileSync(path.join(scratch, 'owner'), 'utf8');
    const during = { scratch, tmpdir: os.tmpdir(), TEMP: process.env.TEMP, TMP: process.env.TMP, webkitHome, made: readdirSync(scratch), owner,
      shaderFiles: results.webkitEnvironment().MESA_SHADER_CACHE_DISABLE !== 'true' };
    await teardown();
    process.stdout.write(JSON.stringify({ ...during, left: existsSync(scratch) }));
  `;
  const { CELLUCID_BROWSER_TEST_SCRATCH: _inherited, ...env } = process.env;
  const run = runChild(process.execPath, ['--input-type=module', '-e', runner], {
    encoding: 'utf8', env: { ...env, TMPDIR: root, TEMP: root, TMP: root },
  });
  assert.equal(run.status, 0, run.stderr);
  const seen = JSON.parse(run.stdout);
  assert.equal(path.dirname(seen.scratch), root);
  assert.match(path.basename(seen.scratch), /^cellucid-p[0-9a-z]{5}$/);
  assert.equal(seen.owner, `${machine}.${run.pid}`, 'the run\'s scratch names the runner as its owner');
  for (const name of ['tmpdir', 'TEMP', 'TMP']) assert.equal(seen[name], seen.scratch, `${name}: the run's scratch is its temporary folder`);
  assert.equal(path.dirname(seen.webkitHome), seen.scratch, 'WebKit keeps its website data in the run\'s scratch');
  assert.equal(seen.shaderFiles, false, 'a browser of the run waits for no disk to compile a shader');
  assert.deepEqual(seen.made.sort(), ['made-in-the-run', 'owner']);
  assert.equal(seen.left, false, 'the run\'s scratch is gone when it ends');
  assert.deepEqual(readdirSync(root).sort(), [
    'cellucid-plives', 'cellucid-paway0', 'cellucid-pboxed', `cellucid-p${ended}`, 'cellucid-tended', 'cellucid-r-viewer-unowned',
  ].sort());
  assert.equal(existsSync(path.join(root, 'cellucid-plives', 'playwright_firefoxdev_profile-x', 'cache')), true);

  // The browsers of a run take it from the config: WebKit's home is in the
  // scratch the workers inherit.
  const config = (await import('../playwright.config.mjs')).default;
  const { browserTestScratch } = await import('./browser/helpers/run-results.mjs');
  const webkit = config.projects.find(project => project.name === 'webkit');
  assert.equal(path.dirname(webkit.use.launchOptions.env.CFFIXED_USER_HOME), browserTestScratch());
});
