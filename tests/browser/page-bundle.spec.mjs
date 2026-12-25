/**
 * Where the page's code comes from (index.html, CELLUCID_PAGE_BOOT).
 *
 * A deployed site runs the page bundle (`assets/page/`, built by
 * scripts/build-page-bundle.mjs): the entry and every file it imports at
 * startup are asked for at once from the head, the parts the app imports on
 * demand come from the bundle as well, and no module of the sources is
 * requested but the few that read their own address (`PAGE_EXTERNALS`) and
 * the classic scripts the head names. The page its working tree's server
 * marks as its own (`scripts/lib/working-tree-page.mjs`) runs the sources and
 * asks for nothing of the bundle. The test server marks it under this
 * machine's own names and serves the page as deployed under any other, so
 * the deployed page's tests open it at `deployed.localhost`, which every
 * engine resolves to the same server. (A package's viewer, which serves a
 * published build as it is, runs the bundle: `r-viewer-channel.spec.mjs`,
 * `mcp-local.spec.mjs`.)
 */
import { readFileSync } from 'node:fs';

import { expect, test } from './helpers/test.mjs';
import { DEPLOYED_APP_ORIGIN, ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { PAGE_EXTERNALS } from '../../scripts/build-page-bundle.mjs';

const ROOT = new URL('../../', import.meta.url);
const INDEX_HTML = readFileSync(new URL('index.html', ROOT), 'utf8');
const BOOT = /<script id="cellucid-page-boot">([\s\S]*?)<\/script>/.exec(INDEX_HTML)[1];
// The entry and its startup files, as the boot script lists them.
const STARTUP_FILES = [...BOOT.matchAll(/"(assets\/page\/[^"]+)"/g)].map(match => `/${match[1]}`);
// The classic scripts the page names itself.
const PAGE_SCRIPTS = [...INDEX_HTML.matchAll(/<script\b[^>]*\bsrc="([^"?]+)/g)].map(match => `/${match[1]}`);
const LOCAL_DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`;
const DEPLOYED_DATASET_URL = `${DEPLOYED_APP_ORIGIN}/?sampleCatalog=${encodeURIComponent(
  `${DEPLOYED_APP_ORIGIN}/tests/browser/fixtures/catalog/`,
)}&dataset=current-ui`;

/** Every script request of the page, workers' included, by path. */
function observeScripts(page) {
  const requests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('.js')) requests.push({ path: url.pathname, type: request.resourceType() });
  });
  return requests;
}

test('a deployed page runs the page bundle: its startup files at once, nothing of the sources; until they are in it stands painted and cannot be pressed', async ({ page }) => {
  expect(STARTUP_FILES.length).toBeGreaterThan(1);
  const scripts = observeScripts(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let arrive;
  const arrived = new Promise(resolve => { arrive = resolve; });
  await page.route(`**${STARTUP_FILES.at(-1)}`, async route => {
    await arrived;
    await route.continue();
  });
  await page.goto(DEPLOYED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  const sidebar = page.locator('#sidebar');
  const inert = () => sidebar.evaluate(element => element.inert);
  await expect(sidebar).toBeVisible();
  expect(await inert(), 'a control with no listener yet cannot be pressed').toBe(true);
  // Preloaded from the head: every startup file is asked for before the
  // document has finished loading.
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('link[rel="modulepreload"]')]
    .map(link => new URL(link.href).pathname))).toEqual(STARTUP_FILES);
  arrive();
  await expectStarted(page);
  await expect.poll(inert).toBe(false);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await expect(page.locator('html')).toHaveAttribute('data-code-started', 'true');
  expect(scripts.map(({ path }) => path)).toEqual(expect.arrayContaining(STARTUP_FILES));

  // A part imported on demand comes from the bundle too.
  await openCollapsedPanels(page);
  await page.locator('#benchmark-section > summary').click();
  await expect.poll(() => scripts.some(({ path }) => /^\/assets\/page\/benchmark\.[A-Z2-7]{8}\.js$/.test(path))).toBe(true);

  const allowed = new Set([...PAGE_EXTERNALS.map(path => `/${path}`), ...PAGE_SCRIPTS]);
  expect(scripts
    .filter(({ path }) => path.startsWith('/assets/js/') && !allowed.has(path))
    .map(({ path }) => path)).toEqual([]);
  expect(errors).toEqual([]);

  // A test that asks this page by a module's path, and not by what the page holds, would be answered by a second
  // instance of it: the server says so instead (`scripts/serve-browser-tests.mjs` `HELD_BY_THE_PAGE`).
  await expect(page.evaluate(() => import('/assets/js/app/actions/index.js'))).rejects.toThrow('Ask the page: window._cellucidActions');
});

test('the page its working tree\'s server marks as its own runs its sources and asks for nothing of the page bundle', async ({ page }) => {
  const scripts = observeScripts(page);
  await page.goto(LOCAL_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  expect(scripts.map(({ path }) => path)).toContain('/assets/js/app/main.js');
  expect(scripts.filter(({ path }) => path.startsWith('/assets/page/')).map(({ path }) => path)).toEqual([]);
  expect(await page.locator('link[rel="modulepreload"]').count()).toBe(0);
});

test('a deployed page whose startup file does not download says so instead of starting forever', async ({ page }) => {
  await page.route(`**${STARTUP_FILES.at(-1)}`, route => route.abort());
  await page.goto(DEPLOYED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  const failure = page.locator('#cellucid-startup-failure');
  await expect(failure).toBeVisible();
  await expect(failure).toHaveAttribute('data-code-failure', 'download');
  await expect(failure.locator('.brand-title')).toHaveText('Cellucid could not load');
  await expect(failure.locator('.brand-details-text')).toContainText('did not download');
  await expect(page.locator('html')).not.toHaveAttribute('data-code-started', /.*/);
});
